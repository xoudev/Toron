'use server';

import {
  TICKET_PROVIDERS,
  TICKET_PROVIDER_META,
  canConfigureOrganisation,
  type TicketProvider,
} from '@toron/core';
import {
  deleteTicketIntegration,
  getTicketIntegrationRaw,
  listTicketIntegrations,
  recordTicketIntegrationTest,
  upsertTicketIntegration,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { encryptIntegrationSecret, testTicketIntegration, validateTicketBaseUrl } from '@toron/integrations';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { integrationRuntime, outboundPolicy } from '@/lib/integrations';
import { getTenantContext } from '@/lib/tenant-context-cache';

const SaveTicketSchema = z.object({
  id: z.string().uuid().optional(),
  provider: z.enum(TICKET_PROVIDERS),
  name: z.string().trim().min(2, 'Nom requis (2 caractères minimum).').max(120),
  baseUrl: z.string().trim().max(500),
  accountEmail: z.string().trim().max(254).optional(),
  secret: z.string().trim().max(1000).optional(),
  projectKey: z.string().trim().min(1, 'Clé de projet ou dépôt requis.').max(120),
  issueType: z.string().trim().max(80).optional(),
  defaultLabels: z.string().trim().max(240).optional(),
  enabled: z.boolean(),
});

export async function saveTicketIntegrationAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; id: string; message: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, message: 'Droits insuffisants pour configurer le ticketing.' };
  }

  const rawId = String(formData.get('id') ?? '').trim();
  const parsed = SaveTicketSchema.safeParse({
    id: rawId || undefined,
    provider: String(formData.get('provider') ?? 'jira').trim(),
    name: String(formData.get('name') ?? '').trim(),
    baseUrl: String(formData.get('baseUrl') ?? '').trim(),
    accountEmail: String(formData.get('accountEmail') ?? '').trim() || undefined,
    secret: String(formData.get('secret') ?? '').trim() || undefined,
    projectKey: String(formData.get('projectKey') ?? '').trim(),
    issueType: String(formData.get('issueType') ?? '').trim() || undefined,
    defaultLabels: String(formData.get('defaultLabels') ?? '').trim(),
    enabled: formData.get('enabled') === 'on' || formData.get('enabled') === 'true',
  });

  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return { ok: false, message: firstIssue?.message ?? 'Paramètres ticketing invalides.' };
  }

  const d = parsed.data;
  const provider = d.provider as TicketProvider;
  const urlCheck = validateTicketBaseUrl(d.baseUrl, provider, outboundPolicy());
  if (!urlCheck.ok) {
    return { ok: false, message: urlCheck.reason };
  }

  if (d.accountEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.accountEmail)) {
    return { ok: false, message: 'Adresse e-mail du compte invalide.' };
  }

  const existing = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    if (d.id) return getTicketIntegrationRaw(tx, d.id);
    const list = await listTicketIntegrations(tx);
    const sameProvider = list.find((item) => item.provider === provider);
    return sameProvider ? getTicketIntegrationRaw(tx, sameProvider.id) : null;
  });

  if (!d.secret && !existing?.secretEnc) {
    return { ok: false, message: `${TICKET_PROVIDER_META[provider].secretLabel} requis.` };
  }

  const secretEnc = d.secret ? encryptIntegrationSecret(d.secret, env().BETTER_AUTH_SECRET) : undefined;
  const issueType = d.issueType || TICKET_PROVIDER_META[provider].defaultIssueType;
  const defaultLabels = d.defaultLabels !== undefined && d.defaultLabels !== '' ? d.defaultLabels : 'toron,grc';

  const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const savedId = await upsertTicketIntegration(tx, ctx.tenantId, {
      id: d.id ?? existing?.id,
      provider,
      name: d.name,
      baseUrl: urlCheck.url,
      accountEmail: provider === 'jira' ? d.accountEmail ?? null : null,
      secretEnc,
      projectKey: d.projectKey,
      issueType,
      defaultLabels,
      enabled: d.enabled,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'ticketing.config_saved',
      objectType: 'ticket_integration',
      objectId: savedId,
      after: {
        provider,
        name: d.name,
        baseUrl: urlCheck.url,
        projectKey: d.projectKey,
        issueType,
        enabled: d.enabled,
      },
    });
    return savedId;
  });

  revalidatePath(`/t/${slug}/parametres`);
  revalidatePath(`/t/${slug}/plan-action`);
  revalidatePath(`/t/${slug}/automatisations`);

  return {
    ok: true,
    id,
    message: `Connecteur ${TICKET_PROVIDER_META[provider].label} enregistré (${d.projectKey}).`,
  };
}

export async function testTicketIntegrationAction(
  slug: string,
  id: string,
): Promise<{
  ok: boolean;
  message: string;
  projects: { key: string; name: string }[];
}> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, message: 'Droits insuffisants.', projects: [] };
  }

  if (!z.string().uuid().safeParse(id).success) {
    return { ok: false, message: 'Identifiant de connecteur invalide.', projects: [] };
  }

  const raw = await withTenant(appDb().db, ctx.tenantId, (tx) => getTicketIntegrationRaw(tx, id));
  if (!raw) {
    return { ok: false, message: 'Connecteur ticketing introuvable.', projects: [] };
  }

  const res = await testTicketIntegration(integrationRuntime(), {
    provider: raw.provider as TicketProvider,
    baseUrl: raw.baseUrl,
    accountEmail: raw.accountEmail,
    secretEnc: raw.secretEnc,
    projectKey: raw.projectKey,
    issueType: raw.issueType,
    defaultLabels: raw.defaultLabels,
  });

  await withTenant(appDb().db, ctx.tenantId, (tx) => recordTicketIntegrationTest(tx, id, res.ok));
  revalidatePath(`/t/${slug}/parametres`);

  return {
    ok: res.ok,
    message: res.message,
    projects: res.projects ?? [],
  };
}

export async function deleteTicketIntegrationAction(
  slug: string,
  id: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  if (!z.string().uuid().safeParse(id).success) {
    return { ok: false, message: 'Identifiant invalide.' };
  }

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await deleteTicketIntegration(tx, id);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'ticketing.config_deleted',
      objectType: 'ticket_integration',
      objectId: id,
    });
  });

  revalidatePath(`/t/${slug}/parametres`);
  revalidatePath(`/t/${slug}/plan-action`);
  revalidatePath(`/t/${slug}/automatisations`);
  return { ok: true };
}
