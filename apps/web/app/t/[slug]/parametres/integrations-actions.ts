'use server';

import {
  API_KEY_SCOPES,
  MEMBERSHIP_ROLES,
  SSO_PROVIDER_PRESETS,
  WEBHOOK_EVENTS,
  appError,
  canConfigureOrganisation,
  canManageMembers,
  generateApiKey,
  generateScimToken,
  generateWebhookSecret,
  validateOutboundUrl,
  type ApiKeyScope,
  type MembershipRole,
  type SsoProviderPreset,
  type WebhookEvent,
} from '@toron/core';
import {
  createApiKeyRecord,
  createScimTokenRecord,
  createWebhookRecord,
  deleteTenantSsoConfig,
  deleteWebhookRecord,
  getTenantSsoConfig,
  listWebhookTargets,
  recordTenantSsoTest,
  revokeApiKeyRecord,
  revokeScimTokenRecord,
  revokeSsoSessions,
  setWebhookActive,
  upsertTenantSsoConfig,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { encryptIntegrationSecret } from '@toron/integrations';
import { revalidatePath } from 'next/cache';

import { logFailure } from '@/lib/action-guard';
import { appDb, authDb } from '@/lib/db';
import { env } from '@/lib/env';
import { outboundPolicy } from '@/lib/integrations';
import { testOidcConnection, validateOidcIssuerUrl } from '@/lib/oidc';
import { getTenantContext } from '@/lib/tenant-context-cache';
import { sendTestWebhook } from '@/lib/webhooks';

export async function createApiKeyAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; plaintext: string; name: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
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
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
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

export async function createScimTokenAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; plaintext: string; name: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageMembers(ctx.access.role)) {
    return { ok: false, message: 'Les accès (SSO, SCIM, membres) sont réservés au propriétaire et à la direction.' };
  }
  const name = String(formData.get('name') ?? '').trim();
  if (name.length < 2 || name.length > 120) {
    return { ok: false, message: 'Nom du jeton SCIM requis (2 à 120 caractères).' };
  }
  const generated = generateScimToken();
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createScimTokenRecord(tx, {
      tenantId: ctx.tenantId,
      name,
      tokenPrefix: generated.prefix,
      tokenHash: generated.hash,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'scim_token.created',
      objectType: 'scim_token',
      objectId: id,
      after: { name, prefix: generated.prefix },
    });
  });
  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true, plaintext: generated.plaintext, name };
}

export async function revokeScimTokenAction(
  slug: string,
  id: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageMembers(ctx.access.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await revokeScimTokenRecord(tx, id);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'scim_token.revoked',
      objectType: 'scim_token',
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
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, message: 'Droits insuffisants pour créer un webhook.' };
  }
  const name = String(formData.get('name') ?? '').trim();
  const rawUrl = String(formData.get('url') ?? '').trim();
  if (name.length < 2 || name.length > 120) {
    return { ok: false, message: 'Nom du webhook requis (2 à 120 caractères).' };
  }
  const urlCheck = validateOutboundUrl(rawUrl, outboundPolicy());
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
      secret: encryptIntegrationSecret(secret, env().BETTER_AUTH_SECRET),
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
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await setWebhookActive(tx, id, active);
  });
  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true as const };
}

export async function deleteWebhookAction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) return { ok: false as const, message: 'Droits insuffisants.' };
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
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) return { ok: false as const, message: 'Droits insuffisants.' };
  const hooks = await withTenant(appDb().db, ctx.tenantId, (tx) => listWebhookTargets(tx));
  const hook = hooks.find((h) => h.id === id);
  if (!hook) return { ok: false as const, message: 'Webhook introuvable.' };
  const res = await sendTestWebhook(ctx.tenantId, hook);
  revalidatePath(`/t/${slug}/parametres`);
  return res.ok
    ? { ok: true as const, message: `Test réussi (HTTP ${res.statusCode}).` }
    : { ok: false as const, message: `Échec du test (${res.error ?? `HTTP ${res.statusCode ?? '?'}`}).` };
}

export async function saveTenantSsoAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageMembers(ctx.access.role)) {
    return { ok: false, message: 'Les accès (SSO, SCIM, membres) sont réservés au propriétaire et à la direction.' };
  }

  const enabled = formData.get('enabled') === 'on';
  const presetRaw = String(formData.get('providerPreset') ?? 'oidc');
  const providerPreset: SsoProviderPreset = (SSO_PROVIDER_PRESETS as readonly string[]).includes(presetRaw)
    ? (presetRaw as SsoProviderPreset)
    : 'oidc';
  const providerName = String(formData.get('providerName') ?? '').trim();
  const rawIssuer = String(formData.get('issuerUrl') ?? '').trim();
  const clientId = String(formData.get('clientId') ?? '').trim();
  const rawSecret = String(formData.get('clientSecret') ?? '').trim();
  const scopes = String(formData.get('scopes') ?? 'openid email profile').trim() || 'openid email profile';
  const rawDomains = String(formData.get('emailDomains') ?? '');
  const emailDomains = Array.from(
    new Set(
      rawDomains
        .split(/[\s,;]+/)
        .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
        .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)),
    ),
  );
  const jitProvisioning = formData.get('jitProvisioning') === 'on';
  const rawRole = String(formData.get('defaultRole') ?? 'lecteur');
  const defaultRole: MembershipRole = (MEMBERSHIP_ROLES as readonly string[]).includes(rawRole) && rawRole !== 'owner'
    ? (rawRole as MembershipRole)
    : 'lecteur';
  const enforceSso = formData.get('enforceSso') === 'on';

  if (providerName.length < 2 || providerName.length > 120) {
    return { ok: false, message: 'Nom du fournisseur SSO requis (2 à 120 caractères).' };
  }
  const issuerCheck = validateOidcIssuerUrl(rawIssuer, outboundPolicy());
  if (!issuerCheck.ok) {
    return { ok: false, message: issuerCheck.reason };
  }
  if (!clientId) {
    return { ok: false, message: 'Identifiant client (Client ID) requis.' };
  }

  try {
    const secretEnc = rawSecret ? encryptIntegrationSecret(rawSecret, env().BETTER_AUTH_SECRET) : null;
    const previous = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
      const before = await getTenantSsoConfig(tx);
      await upsertTenantSsoConfig(tx, {
        tenantId: ctx.tenantId,
        enabled,
        providerPreset,
        providerName,
        issuerUrl: issuerCheck.url,
        clientId,
        clientSecretEnc: secretEnc,
        scopes,
        emailDomains,
        jitProvisioning,
        defaultRole,
        enforceSso,
      });
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'sso.config_updated',
        objectType: 'tenant_sso',
        objectId: ctx.tenantId,
        after: { enabled, providerPreset, providerName, issuerUrl: issuerCheck.url, emailDomains, jitProvisioning, defaultRole },
      });
      return before;
    });
    // SSO coupé ou confié à un autre fournisseur : ses sessions ne valent plus.
    if (!enabled || (previous && (previous.issuerUrl !== issuerCheck.url || previous.clientId !== clientId))) {
      await revokeSsoSessions(authDb().db, ctx.tenantId);
    }
    revalidatePath(`/t/${slug}/parametres`);
    return { ok: true, message: enabled ? 'Configuration SSO OIDC enregistrée et activée.' : 'Configuration SSO enregistrée (inactive).' };
  } catch (err) {
    const error = logFailure(err, appError('ERREUR_INTERNE', 'La configuration SSO n’a pas été enregistrée. Réessayez ; si l’erreur persiste, transmettez la référence à votre administrateur.'));
    return { ok: false, message: `${error.message} (réf. ${error.correlationId})` };
  }
}

export async function testTenantSsoAction(
  slug: string,
  issuerOverride?: string,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageMembers(ctx.access.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const saved = await withTenant(appDb().db, ctx.tenantId, (tx) => getTenantSsoConfig(tx));
  const issuer = (issuerOverride?.trim() || saved?.issuerUrl || '').trim();
  if (!issuer) return { ok: false, message: 'Renseignez d’abord l’URL d’émetteur OIDC.' };
  const result = await testOidcConnection(issuer, outboundPolicy());
  if (saved) {
    await withTenant(appDb().db, ctx.tenantId, (tx) => recordTenantSsoTest(tx, result.ok));
    revalidatePath(`/t/${slug}/parametres`);
  }
  return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.message };
}

export async function deleteTenantSsoAction(slug: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageMembers(ctx.access.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await deleteTenantSsoConfig(tx);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'sso.config_deleted',
      objectType: 'tenant_sso',
      objectId: ctx.tenantId,
    });
  });
  await revokeSsoSessions(authDb().db, ctx.tenantId);
  revalidatePath(`/t/${slug}/parametres`);
  return { ok: true };
}
