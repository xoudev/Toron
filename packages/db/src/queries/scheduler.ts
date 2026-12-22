import { sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import type { TenantTx } from '../tenant.ts';

/** Travaux périodiques ; leurs périodes sont fixées dans claim_due_tenant (migration 0053). */
export const SCHEDULER_JOBS = ['instantane', 'connecteurs', 'automatisations', 'rappels'] as const;
export type SchedulerJob = (typeof SCHEDULER_JOBS)[number];

/** Réclame l'organisation la plus en retard pour ce travail, ou null si toutes sont à jour. */
export async function claimDueTenant(db: Db, job: SchedulerJob): Promise<string | null> {
  const rows = (await db.execute(sql`SELECT claim_due_tenant(${job}) AS tenant_id`)) as unknown as { tenant_id: string | null }[];
  return rows[0]?.tenant_id ?? null;
}

export interface CurrentTenant {
  id: string;
  name: string;
  slug: string;
  weeklyDigestEnabled: boolean;
}

/** L'organisation du contexte courant (RLS : elle seule est visible). */
export async function getCurrentTenant(tx: TenantTx): Promise<CurrentTenant | null> {
  const rows = (await tx.execute(sql`
    SELECT id, name, slug, weekly_digest_enabled FROM tenants WHERE id = current_setting('app.tenant_id')::uuid
  `)) as unknown as { id: string; name: string; slug: string; weekly_digest_enabled: boolean }[];
  const r = rows[0];
  return r ? { id: r.id, name: r.name, slug: r.slug, weeklyDigestEnabled: r.weekly_digest_enabled } : null;
}
