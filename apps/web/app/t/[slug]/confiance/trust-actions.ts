'use server';

import {
  canConfigureOrganisation,
  generateTrustAccessToken,
  type TrustCertification,
  type TrustFaqItem,
} from '@toron/core';
import { reviewTrustAccessRequest, upsertTrustCenterConfig, withTenant, writeAuditEntry } from '@toron/db';
import { revalidatePath } from 'next/cache';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { getTenantContext } from '@/lib/tenant-context-cache';

export async function saveTrustCenterAction(
  slug: string,
  payload: {
    enabled: boolean;
    headline: string;
    intro: string;
    securityEmail: string;
    ndaText: string;
    subprocessorsVisible: boolean;
    controlsVisible: boolean;
    certifications: TrustCertification[];
    faq: TrustFaqItem[];
  },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, message: 'Droits insuffisants pour modifier le centre de confiance.' };
  }
  const headline = payload.headline.trim();
  if (headline.length < 3) return { ok: false, message: 'Titre du portail requis.' };

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await upsertTrustCenterConfig(tx, ctx.tenantId, {
      enabled: payload.enabled,
      headline,
      intro: payload.intro.trim(),
      securityEmail: payload.securityEmail.trim() || null,
      ndaText: payload.ndaText.trim(),
      subprocessorsVisible: payload.subprocessorsVisible,
      controlsVisible: payload.controlsVisible,
      certifications: payload.certifications.filter((c) => c.name.trim().length > 0),
      faq: payload.faq.filter((f) => f.question.trim().length > 0 && f.answer.trim().length > 0),
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'trust_center.updated',
      objectType: 'trust_center',
      objectId: ctx.tenantId,
      after: { enabled: payload.enabled, headline, certCount: payload.certifications.length },
    });
  });

  revalidatePath(`/t/${slug}/confiance`);
  revalidatePath(`/confiance/${slug}`);
  return { ok: true };
}

export async function reviewTrustRequestAction(
  slug: string,
  requestId: string,
  decision: 'approuvee' | 'refusee' | 'revoquee',
  validDays = 30,
): Promise<{ ok: true; accessUrl?: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  let accessUrl: string | undefined;
  let tokenHash: string | null = null;
  let expiresAt: Date | null = null;

  if (decision === 'approuvee') {
    const generated = generateTrustAccessToken();
    tokenHash = generated.hash;
    expiresAt = new Date(Date.now() + Math.max(1, Math.min(180, validDays)) * 86_400_000);
    const base = env().BETTER_AUTH_URL.replace(/\/$/, '');
    accessUrl = `${base}/confiance/${slug}?token=${generated.plaintext}`;
  }

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await reviewTrustAccessRequest(tx, {
      requestId,
      status: decision,
      reviewedBy: ctx.userId,
      accessTokenHash: tokenHash,
      expiresAt,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: `trust_request.${decision}`,
      objectType: 'trust_access_request',
      objectId: requestId,
      after: { decision, expiresAt: expiresAt?.toISOString() ?? null },
    });
  });

  revalidatePath(`/t/${slug}/confiance`);
  return { ok: true, accessUrl };
}
