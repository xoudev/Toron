import { sql } from 'drizzle-orm';

import type { Db } from '../client.ts';

// ── Cycle de vie du compte administrateur temporaire (auto-hébergement) ─
// Requêtes exécutées sous le rôle d'identité toron_auth.

export interface BootstrapAdminStatus {
  active: boolean;
  bootstrapUsers: { id: string; email: string; name: string }[];
  realOwnerCount: number;
}

export async function getBootstrapAdminStatus(db: Db): Promise<BootstrapAdminStatus> {
  const bootstrapRows = (await db.execute(sql`
    SELECT id, email, name
      FROM users
     WHERE is_bootstrap = true
     ORDER BY created_at ASC
  `)) as unknown as { id: string; email: string; name: string }[];

  const ownerRows = (await db.execute(sql`
    SELECT count(DISTINCT m.user_id)::integer AS n
      FROM memberships m
      JOIN users u ON u.id = m.user_id
     WHERE m.role = 'owner'
       AND u.is_bootstrap = false
       AND u.bootstrap_revoked_at IS NULL
  `)) as unknown as { n: number | string }[];

  return {
    active: bootstrapRows.length > 0,
    bootstrapUsers: bootstrapRows,
    realOwnerCount: Number(ownerRows[0]?.n ?? 0),
  };
}

export type RevokeBootstrapOutcome = 'revoque' | 'proprietaire_requis' | 'aucun';

export interface RevokeBootstrapResult {
  outcome: RevokeBootstrapOutcome;
  revokedCount: number;
  realOwnerCount: number;
}

export async function revokeBootstrapAdmins(
  db: Db,
  allowForce = false,
): Promise<RevokeBootstrapResult> {
  const rows = (await db.execute(sql`
    SELECT outcome, revoked_count, real_owner_count
      FROM revoke_bootstrap_admins(${allowForce})
  `)) as unknown as {
    outcome: RevokeBootstrapOutcome;
    revoked_count: number | string;
    real_owner_count: number | string;
  }[];

  const row = rows[0];
  return {
    outcome: row?.outcome ?? 'aucun',
    revokedCount: Number(row?.revoked_count ?? 0),
    realOwnerCount: Number(row?.real_owner_count ?? 0),
  };
}
