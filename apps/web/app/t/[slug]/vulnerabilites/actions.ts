'use server';

import {
  VULNERABILITY_SEVERITIES,
  VULNERABILITY_SOURCES,
  VULNERABILITY_STATUSES,
  canEditModule,
  severityFromCvss,
  suggestedVulnerabilityDueDate,
  type VulnerabilitySeverity,
  type VulnerabilitySource,
  type VulnerabilityStatus,
} from '@toron/core';
import {
  createAction,
  createVulnerability,
  deleteVulnerability,
  updateVulnerability,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { revalidatePath } from 'next/cache';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export type VulnActionResult = { ok: true; id?: string } | { ok: false; message: string };

export async function createVulnerabilityAction(
  slug: string,
  formData: FormData,
): Promise<VulnActionResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'vulnerabilites')) {
    return { ok: false, message: 'Droits insuffisants pour enregistrer une vulnérabilité.' };
  }

  const title = String(formData.get('title') ?? '').trim();
  if (title.length < 2 || title.length > 240) {
    return { ok: false, message: 'Indiquez un intitulé (2 à 240 caractères).' };
  }

  const rawSource = String(formData.get('source') ?? 'pentest') as VulnerabilitySource;
  const source: VulnerabilitySource = (VULNERABILITY_SOURCES as readonly string[]).includes(rawSource)
    ? rawSource
    : 'pentest';

  const rawCvss = String(formData.get('cvssScore') ?? '').trim().replace(',', '.');
  const cvssScore = rawCvss ? Number(rawCvss) : null;
  if (cvssScore !== null && (!Number.isFinite(cvssScore) || cvssScore < 0 || cvssScore > 10)) {
    return { ok: false, message: 'Le score CVSS doit être compris entre 0,0 et 10,0.' };
  }

  const rawSeverity = String(formData.get('severity') ?? '') as VulnerabilitySeverity;
  const severity: VulnerabilitySeverity = (VULNERABILITY_SEVERITIES as readonly string[]).includes(rawSeverity)
    ? rawSeverity
    : severityFromCvss(cvssScore);

  const detectedAt = String(formData.get('detectedAt') ?? '').trim() || todayParis();
  const dueDate = String(formData.get('dueDate') ?? '').trim() || suggestedVulnerabilityDueDate(detectedAt, severity);
  const campaignName = String(formData.get('campaignName') ?? '').trim() || null;
  const cveId = String(formData.get('cveId') ?? '').trim().toUpperCase() || null;
  const affectedAssetId = String(formData.get('affectedAssetId') ?? '').trim() || null;
  const linkedRiskId = String(formData.get('linkedRiskId') ?? '').trim() || null;
  const ownerUserId = String(formData.get('ownerUserId') ?? '').trim() || null;
  const description = String(formData.get('description') ?? '').trim() || null;

  const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const createdId = await createVulnerability(tx, {
      tenantId: ctx.tenantId,
      title,
      source,
      campaignName,
      cveId,
      cvssScore,
      severity,
      detectedAt,
      dueDate,
      affectedAssetId,
      linkedRiskId,
      ownerUserId,
      description,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'vulnerability.created',
      objectType: 'vulnerability',
      objectId: createdId,
      after: { title, severity, source, cveId, dueDate },
    });
    return createdId;
  });

  if (severity === 'critique' || severity === 'elevee') {
    void dispatchTenantWebhooks(ctx.tenantId, 'vulnerability.critical', {
      id,
      title,
      severity,
      cvssScore,
      cveId,
      dueDate,
    });
  }

  revalidatePath(`/t/${slug}/vulnerabilites`);
  revalidatePath(`/t/${slug}/calendrier`);
  return { ok: true, id };
}

export async function updateVulnerabilityStatusAction(
  slug: string,
  input: { id: string; status: VulnerabilityStatus; remediationNotes?: string },
): Promise<VulnActionResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'vulnerabilites')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  if (!(VULNERABILITY_STATUSES as readonly string[]).includes(input.status)) {
    return { ok: false, message: 'Statut invalide.' };
  }

  const remediatedAt = input.status === 'corrigee' ? todayParis() : undefined;
  const n = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const count = await updateVulnerability(tx, {
      id: input.id,
      status: input.status,
      remediatedAt,
      remediationNotes: input.remediationNotes,
    });
    if (count > 0) {
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'vulnerability.updated',
        objectType: 'vulnerability',
        objectId: input.id,
        after: { status: input.status },
      });
    }
    return count;
  });

  if (n === 0) return { ok: false, message: 'Vulnérabilité introuvable.' };
  revalidatePath(`/t/${slug}/vulnerabilites`);
  revalidatePath(`/t/${slug}/calendrier`);
  return { ok: true };
}

export async function createActionFromVulnerability(
  slug: string,
  input: { vulnerabilityId: string; title: string; severity: VulnerabilitySeverity; dueDate: string | null; ownerUserId: string | null },
): Promise<VulnActionResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'vulnerabilites')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const priority = input.severity === 'critique' || input.severity === 'elevee' ? 'p1' : input.severity === 'moyenne' ? 'p2' : 'p3';
  const actionId = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createAction(tx, {
      tenantId: ctx.tenantId,
      title: `Corriger : ${input.title}`.slice(0, 200),
      description: 'Action corrective créée depuis le registre des vulnérabilités et pentests.',
      originType: 'vulnerability',
      originId: input.vulnerabilityId,
      priority,
      ownerUserId: input.ownerUserId,
      dueDate: input.dueDate,
    });
    await updateVulnerability(tx, {
      id: input.vulnerabilityId,
      linkedActionId: id,
      status: 'en_cours',
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'vulnerability.action_created',
      objectType: 'vulnerability',
      objectId: input.vulnerabilityId,
      after: { linkedActionId: id, priority },
    });
    return id;
  });

  revalidatePath(`/t/${slug}/vulnerabilites`);
  revalidatePath(`/t/${slug}/plan-action`);
  return { ok: true, id: actionId };
}

export async function deleteVulnerabilityAction(slug: string, id: string): Promise<VulnActionResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'vulnerabilites')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await deleteVulnerability(tx, id);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'vulnerability.deleted',
      objectType: 'vulnerability',
      objectId: id,
    });
  });
  revalidatePath(`/t/${slug}/vulnerabilites`);
  revalidatePath(`/t/${slug}/calendrier`);
  return { ok: true };
}
