import type { MembershipRole, SsoProviderPreset } from '@toron/core';
import { eq, sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

export interface TenantSsoConfigRow {
  id: string;
  enabled: boolean;
  providerPreset: SsoProviderPreset;
  providerName: string;
  issuerUrl: string;
  clientId: string;
  hasClientSecret: boolean;
  scopes: string;
  emailDomains: string[];
  jitProvisioning: boolean;
  defaultRole: MembershipRole;
  enforceSso: boolean;
  lastTestedAt: Date | null;
  lastTestOk: boolean | null;
}

export interface UpsertTenantSsoInput {
  tenantId: string;
  enabled: boolean;
  providerPreset: SsoProviderPreset;
  providerName: string;
  issuerUrl: string;
  clientId: string;
  /** Nouveau secret chiffré, ou null pour conserver l'existant. */
  clientSecretEnc?: string | null;
  scopes: string;
  emailDomains: string[];
  jitProvisioning: boolean;
  defaultRole: MembershipRole;
  enforceSso: boolean;
}

export async function getTenantSsoConfig(tx: TenantTx): Promise<TenantSsoConfigRow | null> {
  const [row] = await tx
    .select({
      id: schema.tenantSsoConfigs.id,
      enabled: schema.tenantSsoConfigs.enabled,
      providerPreset: schema.tenantSsoConfigs.providerPreset,
      providerName: schema.tenantSsoConfigs.providerName,
      issuerUrl: schema.tenantSsoConfigs.issuerUrl,
      clientId: schema.tenantSsoConfigs.clientId,
      clientSecretEnc: schema.tenantSsoConfigs.clientSecretEnc,
      scopes: schema.tenantSsoConfigs.scopes,
      emailDomains: schema.tenantSsoConfigs.emailDomains,
      jitProvisioning: schema.tenantSsoConfigs.jitProvisioning,
      defaultRole: schema.tenantSsoConfigs.defaultRole,
      enforceSso: schema.tenantSsoConfigs.enforceSso,
      lastTestedAt: schema.tenantSsoConfigs.lastTestedAt,
      lastTestOk: schema.tenantSsoConfigs.lastTestOk,
    })
    .from(schema.tenantSsoConfigs);
  if (!row) return null;
  return {
    id: row.id,
    enabled: row.enabled,
    providerPreset: row.providerPreset as SsoProviderPreset,
    providerName: row.providerName,
    issuerUrl: row.issuerUrl,
    clientId: row.clientId,
    hasClientSecret: Boolean(row.clientSecretEnc),
    scopes: row.scopes,
    emailDomains: row.emailDomains ?? [],
    jitProvisioning: row.jitProvisioning,
    defaultRole: row.defaultRole as MembershipRole,
    enforceSso: row.enforceSso,
    lastTestedAt: row.lastTestedAt ?? null,
    lastTestOk: row.lastTestOk ?? null,
  };
}

export async function upsertTenantSsoConfig(tx: TenantTx, input: UpsertTenantSsoInput): Promise<void> {
  const [existing] = await tx
    .select({ id: schema.tenantSsoConfigs.id, clientSecretEnc: schema.tenantSsoConfigs.clientSecretEnc })
    .from(schema.tenantSsoConfigs);

  const secretEnc = input.clientSecretEnc ?? existing?.clientSecretEnc;
  if (!secretEnc) {
    throw new Error('Client secret OIDC requis lors de la première configuration.');
  }

  if (existing) {
    await tx
      .update(schema.tenantSsoConfigs)
      .set({
        enabled: input.enabled,
        providerPreset: input.providerPreset,
        providerName: input.providerName,
        issuerUrl: input.issuerUrl,
        clientId: input.clientId,
        clientSecretEnc: secretEnc,
        scopes: input.scopes,
        emailDomains: input.emailDomains,
        jitProvisioning: input.jitProvisioning,
        defaultRole: input.defaultRole,
        enforceSso: input.enforceSso,
      })
      .where(sql`${schema.tenantSsoConfigs.id} = ${existing.id}`);
  } else {
    await tx.insert(schema.tenantSsoConfigs).values({
      tenantId: input.tenantId,
      enabled: input.enabled,
      providerPreset: input.providerPreset,
      providerName: input.providerName,
      issuerUrl: input.issuerUrl,
      clientId: input.clientId,
      clientSecretEnc: secretEnc,
      scopes: input.scopes,
      emailDomains: input.emailDomains,
      jitProvisioning: input.jitProvisioning,
      defaultRole: input.defaultRole,
      enforceSso: input.enforceSso,
    });
  }
}

export async function recordTenantSsoTest(tx: TenantTx, ok: boolean): Promise<void> {
  await tx.update(schema.tenantSsoConfigs).set({ lastTestedAt: new Date(), lastTestOk: ok });
}

export async function deleteTenantSsoConfig(tx: TenantTx): Promise<void> {
  await tx.delete(schema.tenantSsoConfigs);
}

// ── Fonctions pré-authentification (SECURITY DEFINER) ────────────────────

export interface PublicSsoProvider {
  tenantSlug: string;
  tenantName: string;
  providerName: string;
  providerPreset: SsoProviderPreset;
  emailDomains: string[];
}

export async function listPublicSsoProviders(db: Db): Promise<PublicSsoProvider[]> {
  const rows = await db.execute(sql`SELECT * FROM list_public_sso_providers()`);
  return (rows as unknown as {
    tenant_slug: string;
    tenant_name: string;
    provider_name: string;
    provider_preset: SsoProviderPreset;
    email_domains: string[] | null;
  }[]).map((r) => ({
    tenantSlug: r.tenant_slug,
    tenantName: r.tenant_name,
    providerName: r.provider_name,
    providerPreset: r.provider_preset,
    emailDomains: r.email_domains ?? [],
  }));
}

export interface ResolvedSsoConfig {
  tenantId: string;
  tenantSlug: string;
  providerPreset: SsoProviderPreset;
  providerName: string;
  issuerUrl: string;
  clientId: string;
  clientSecretEnc: string;
  scopes: string;
  emailDomains: string[];
  jitProvisioning: boolean;
  defaultRole: MembershipRole;
}

export async function resolveSsoConfig(
  db: Db,
  lookup: { tenantSlug?: string | null; emailDomain?: string | null },
): Promise<ResolvedSsoConfig | null> {
  const rows = await db.execute(
    sql`SELECT * FROM resolve_sso_config(${lookup.tenantSlug ?? null}, ${lookup.emailDomain ?? null})`,
  );
  const r = (rows as unknown as {
    tenant_id: string;
    tenant_slug: string;
    provider_preset: SsoProviderPreset;
    provider_name: string;
    issuer_url: string;
    client_id: string;
    client_secret_enc: string;
    scopes: string;
    email_domains: string[] | null;
    jit_provisioning: boolean;
    default_role: MembershipRole;
  }[])[0];
  if (!r) return null;
  return {
    tenantId: r.tenant_id,
    tenantSlug: r.tenant_slug,
    providerPreset: r.provider_preset,
    providerName: r.provider_name,
    issuerUrl: r.issuer_url,
    clientId: r.client_id,
    clientSecretEnc: r.client_secret_enc,
    scopes: r.scopes,
    emailDomains: r.email_domains ?? [],
    jitProvisioning: r.jit_provisioning,
    defaultRole: r.default_role,
  };
}

export async function jitProvisionSsoMembership(
  db: Db,
  tenantId: string,
  userId: string,
  role: MembershipRole,
): Promise<void> {
  await db.execute(sql`SELECT jit_provision_sso_membership(${tenantId}::uuid, ${userId}::uuid, ${role}::membership_role)`);
}

/**
 * Renomme un compte pour l'annuaire d'une organisation (rôle d'identité). Un
 * compte est commun à toute l'instance : l'annuaire d'une organisation n'en
 * dispose que si la personne n'appartient à aucune autre.
 */
export async function renameManagedUser(db: Db, input: { tenantId: string; userId: string; name: string }): Promise<boolean> {
  const rows = await db.execute(sql`
    UPDATE users SET name = ${input.name}
     WHERE id = ${input.userId}::uuid AND name <> ${input.name}
       AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.tenant_id = ${input.tenantId}::uuid)
       AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.tenant_id <> ${input.tenantId}::uuid)
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/** Ferme les sessions ouvertes par le SSO d'une organisation (rôle d'identité). */
export async function revokeSsoSessions(db: Db, tenantId: string): Promise<number> {
  const rows = await db.delete(schema.sessions).where(eq(schema.sessions.ssoTenantId, tenantId)).returning({ id: schema.sessions.id });
  return rows.length;
}
