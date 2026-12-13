'use server';

import {
  API_KEY_SCOPES,
  WEBHOOK_EVENTS,
  canConfigureOrganisation,
  generateApiKey,
  generateWebhookSecret,
  validateWebhookUrl,
  type ApiKeyScope,
  type WebhookEvent,
} from '@toron/core';
import {
  createApiKeyRecord,
  createWebhookRecord,
  deleteWebhookRecord,
  listWebhooks,
  revokeApiKeyRecord,
  setWebhookActive,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { revalidatePath } from 'next/cache';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { getTenantContext } from '@/lib/tenant-context-cache';
import { sendTestWebhook } from '@/lib/webhooks';

export async function createApiKeyAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; plaintext: string; name: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants pour créer une clé API.' };
  }
  const name = String(formData.get('name') ?? '').trim();
  if (name.length < 2 || name.length > 120) {
    return { ok: false, message: 'Nom de clé requis (2 à 120 caractères).' };
  }
  const rawScopes = formData.getAll('scopes').map(String);
  const scopes = rawScopes.filter((s): s is ApiKeyScope => (API_KEY_SCOPES as readonly string[]).includes(s));
  if (scopes.length === 0) {
    return { ok: false, message: 'Sélectionnez au moins une permission.' };
  }

  const generated = generateApiKey();
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createApiKeyRecord(tx, {
      tenantId: ctx.tenantId,
      name,
      keyPrefix: generated.prefix,
      keyHash: generated.keyHash,
      scopes,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'api_key.created',
      objectType: 'api_key',
      objectId: id,
      after: { name, prefix: generated.prefix, scopes },
    });
  });

  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true, plaintext: generated.plaintext, name };
}

export async function revokeApiKeyAction(
  slug: string,
  id: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await revokeApiKeyRecord(tx, id);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'api_key.revoked',
      objectType: 'api_key',
      objectId: id,
    });
  });
  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true };
}

export async function createWebhookAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; secret: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants pour créer un webhook.' };
  }
  const name = String(formData.get('name') ?? '').trim();
  const rawUrl = String(formData.get('url') ?? '').trim();
  if (name.length < 2 || name.length > 120) {
    return { ok: false, message: 'Nom du webhook requis (2 à 120 caractères).' };
  }
  const urlCheck = validateWebhookUrl(rawUrl, env().TORON_ENV === 'local');
  if (!urlCheck.ok) {
    return { ok: false, message: urlCheck.reason };
  }
  const rawEvents = formData.getAll('events').map(String);
  const events = rawEvents.filter((e): e is WebhookEvent => (WEBHOOK_EVENTS as readonly string[]).includes(e));
  if (events.length === 0) {
    return { ok: false, message: 'Sélectionnez au moins un événement.' };
  }

  const secret = generateWebhookSecret();
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createWebhookRecord(tx, {
      tenantId: ctx.tenantId,
      name,
      url: urlCheck.url,
      secret,
      events,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'webhook.created',
      objectType: 'webhook',
      objectId: id,
      after: { name, url: urlCheck.url, events },
    });
  });
  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true, secret };
}

export async function toggleWebhookAction(slug: string, id: string, active: boolean) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.role)) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await setWebhookActive(tx, id, active);
  });
  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true as const };
}

export async function deleteWebhookAction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.role)) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await deleteWebhookRecord(tx, id);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'webhook.deleted',
      objectType: 'webhook',
      objectId: id,
    });
  });
  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true as const };
}

export async function testWebhookAction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.role)) return { ok: false as const, message: 'Droits insuffisants.' };
  const hooks = await withTenant(appDb().db, ctx.tenantId, (tx) => listWebhooks(tx));
  const hook = hooks.find((h) => h.id === id);
  if (!hook) return { ok: false as const, message: 'Webhook introuvable.' };
  const res = await sendTestWebhook(ctx.tenantId, hook);
  revalidatePath(`/t/${slug}/parametres`);
  return res.ok
    ? { ok: true as const, message: `Test réussi (HTTP ${res.statusCode}).` }
    : { ok: false as const, message: `Échec du test (${res.error ?? `HTTP ${res.statusCode ?? '?'}`}).` };
}
