import { eq, sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

// ── Clés API REST ────────────────────────────────────────────────────────

export interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface ResolvedApiKey {
  keyId: string;
  tenantId: string;
  keyName: string;
  scopes: string[];
  createdBy: string | null;
}

export async function listApiKeys(tx: TenantTx): Promise<ApiKeyRow[]> {
  const rows = await tx.execute(sql`
    SELECT id, name, key_prefix, scopes,
           last_used_at::text AS last_used_at,
           expires_at::text AS expires_at,
           revoked_at::text AS revoked_at,
           created_at::text AS created_at
      FROM api_keys
     ORDER BY revoked_at IS NOT NULL, created_at DESC
  `);
  return (rows as unknown as {
    id: string;
    name: string;
    key_prefix: string;
    scopes: string[];
    last_used_at: string | null;
    expires_at: string | null;
    revoked_at: string | null;
    created_at: string;
  }[]).map((r) => ({
    id: r.id,
    name: r.name,
    keyPrefix: r.key_prefix,
    scopes: r.scopes ?? [],
    lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : null,
    expiresAt: r.expires_at ? new Date(r.expires_at) : null,
    revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
    createdAt: new Date(r.created_at),
  }));
}

export async function createApiKeyRecord(
  tx: TenantTx,
  input: {
    tenantId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
    scopes: string[];
    expiresAt?: Date | null;
    createdBy: string;
  },
): Promise<string> {
  const [row] = await tx
    .insert(schema.apiKeys)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      keyPrefix: input.keyPrefix,
      keyHash: input.keyHash,
      scopes: input.scopes,
      expiresAt: input.expiresAt ?? null,
      createdBy: input.createdBy,
    })
    .returning({ id: schema.apiKeys.id });
  return row!.id;
}

export async function revokeApiKeyRecord(tx: TenantTx, id: string): Promise<number> {
  const u = await tx
    .update(schema.apiKeys)
    .set({ revokedAt: new Date() })
    .where(eq(schema.apiKeys.id, id))
    .returning({ id: schema.apiKeys.id });
  return u.length;
}

/** Résolution d'une clé API Bearer hors contexte tenant via fonction SECURITY DEFINER. */
export async function resolveApiKeyByHash(db: Db, keyHash: string): Promise<ResolvedApiKey | null> {
  const rows = await db.execute(sql`
    SELECT key_id, tenant_id, key_name, scopes, created_by
      FROM resolve_api_key(${keyHash})
  `);
  const list = rows as unknown as {
    key_id: string;
    tenant_id: string;
    key_name: string;
    scopes: string[];
    created_by: string | null;
  }[];
  const first = list[0];
  if (!first) return null;
  return {
    keyId: first.key_id,
    tenantId: first.tenant_id,
    keyName: first.key_name,
    scopes: first.scopes ?? [],
    createdBy: first.created_by,
  };
}

// ── Webhooks sortants signés HMAC-SHA256 ────────────────────────────────

export interface WebhookRow {
  id: string;
  name: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: Date;
  lastStatus: number | null;
  lastOk: boolean | null;
  lastDeliveredAt: Date | null;
}

export async function listWebhooks(tx: TenantTx): Promise<WebhookRow[]> {
  const rows = await tx.execute(sql`
    SELECT w.id, w.name, w.url, w.events, w.active, w.created_at::text AS created_at,
           d.status_code AS last_status, d.ok AS last_ok, d.delivered_at::text AS last_delivered_at
      FROM webhooks w
      LEFT JOIN LATERAL (
        SELECT status_code, ok, delivered_at
          FROM webhook_deliveries
         WHERE webhook_id = w.id
         ORDER BY delivered_at DESC
         LIMIT 1
      ) d ON true
     ORDER BY w.active DESC, w.created_at DESC
  `);
  return (rows as unknown as {
    id: string;
    name: string;
    url: string;
    events: string[];
    active: boolean;
    created_at: string;
    last_status: number | null;
    last_ok: boolean | null;
    last_delivered_at: string | null;
  }[]).map((r) => ({
    id: r.id,
    name: r.name,
    url: r.url,
    events: r.events ?? [],
    active: r.active,
    createdAt: new Date(r.created_at),
    lastStatus: r.last_status,
    lastOk: r.last_ok,
    lastDeliveredAt: r.last_delivered_at ? new Date(r.last_delivered_at) : null,
  }));
}

export interface WebhookTarget {
  id: string;
  name: string;
  url: string;
  /** Chiffré avec le secret applicatif ; en clair pour un webhook créé avant ce chiffrement. */
  signingSecret: string;
  events: string[];
  active: boolean;
}

/** Destinataires avec leur secret de signature : pour l'envoi seulement, jamais pour un écran. */
export async function listWebhookTargets(tx: TenantTx): Promise<WebhookTarget[]> {
  return tx
    .select({
      id: schema.webhooks.id, name: schema.webhooks.name, url: schema.webhooks.url,
      signingSecret: schema.webhooks.secret, events: schema.webhooks.events, active: schema.webhooks.active,
    })
    .from(schema.webhooks);
}

export async function createWebhookRecord(
  tx: TenantTx,
  input: {
    tenantId: string;
    name: string;
    url: string;
    /** Secret de signature déjà chiffré. */
    secret: string;
    events: string[];
    createdBy: string;
  },
): Promise<string> {
  const [row] = await tx
    .insert(schema.webhooks)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      url: input.url,
      secret: input.secret,
      events: input.events,
      active: true,
      createdBy: input.createdBy,
    })
    .returning({ id: schema.webhooks.id });
  return row!.id;
}

export async function setWebhookActive(tx: TenantTx, id: string, active: boolean): Promise<number> {
  const u = await tx
    .update(schema.webhooks)
    .set({ active })
    .where(eq(schema.webhooks.id, id))
    .returning({ id: schema.webhooks.id });
  return u.length;
}

export async function deleteWebhookRecord(tx: TenantTx, id: string): Promise<number> {
  const d = await tx
    .delete(schema.webhooks)
    .where(eq(schema.webhooks.id, id))
    .returning({ id: schema.webhooks.id });
  return d.length;
}

export async function recordWebhookDelivery(
  tx: TenantTx,
  input: {
    tenantId: string;
    webhookId: string;
    event: string;
    statusCode: number | null;
    ok: boolean;
    errorMessage?: string | null;
  },
): Promise<void> {
  await tx.insert(schema.webhookDeliveries).values({
    tenantId: input.tenantId,
    webhookId: input.webhookId,
    event: input.event,
    statusCode: input.statusCode,
    ok: input.ok,
    errorMessage: input.errorMessage?.slice(0, 490) ?? null,
  });
}
