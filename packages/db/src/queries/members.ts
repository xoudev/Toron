import { parseCustomPermissions, type Access, type MembershipRole } from '@toron/core';
import { and, eq, sql, type SQL } from 'drizzle-orm';

import type { Db } from '../client.ts';
import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

// ── Membres du tenant courant ───────────────────────────────────────────
// Alimente les sélecteurs de propriétaire / d'assigné (risques, actions…)
// et l'administration des accès (écran 14). RLS active : memberships est
// filtré sur le tenant courant, users n'est visible que pour ses membres.

export interface TenantMember {
  userId: string;
  name: string;
  role: string;
}

export interface TenantMemberDetail {
  userId: string;
  name: string;
  email: string;
  role: MembershipRole;
  customRoleId: string | null;
  twoFactorEnabled: boolean;
  memberSince: Date;
  expiresAt: Date | null;
}

/** Membres du tenant courant, triés par nom. */
export async function listTenantMembers(tx: TenantTx): Promise<TenantMember[]> {
  const rows = await tx.execute(sql`
    SELECT u.id AS user_id, u.name, m.role
    FROM memberships m
    JOIN users u ON u.id = m.user_id
    ORDER BY u.name
  `);
  return (rows as unknown as { user_id: string; name: string; role: string }[]).map((r) => ({
    userId: r.user_id,
    name: r.name,
    role: r.role,
  }));
}

/** true si l'utilisateur est membre du tenant courant (RLS sur memberships). */
export async function isTenantMember(tx: TenantTx, userId: string): Promise<boolean> {
  const rows = await tx.execute(sql`SELECT 1 FROM memberships WHERE user_id = ${userId}`);
  return (rows as unknown as unknown[]).length > 0;
}

/** Vue administration : adresse, double authentification, ancienneté, expiration éventuelle. */
export async function listTenantMemberDetails(tx: TenantTx): Promise<TenantMemberDetail[]> {
  const rows = await tx.select({
    userId: schema.users.id, name: schema.users.name, email: schema.users.email,
    role: schema.memberships.role, customRoleId: schema.memberships.customRoleId, twoFactorEnabled: schema.users.twoFactorEnabled,
    memberSince: schema.memberships.createdAt, expiresAt: schema.memberships.expiresAt,
  }).from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .orderBy(schema.users.name);
  return rows.map((r) => ({ ...r, role: r.role as MembershipRole }));
}

export async function getMembership(tx: TenantTx, userId: string): Promise<{ role: MembershipRole; customRoleId: string | null; expiresAt: Date | null } | null> {
  const [row] = await tx.select({
    role: schema.memberships.role, customRoleId: schema.memberships.customRoleId, expiresAt: schema.memberships.expiresAt,
  }).from(schema.memberships).where(eq(schema.memberships.userId, userId));
  return row ? { ...row, role: row.role as MembershipRole } : null;
}

export interface MemberAccess {
  access: Access;
  expiresAt: Date | null;
}

/**
 * Droits effectifs d'une personne dans une organisation, ou null si elle n'en
 * est pas membre. Rôle d'identité, avant tout contexte tenant : le filtre sur
 * l'organisation est donc explicite ici.
 */
export async function resolveMemberAccess(db: Db, tenantId: string, userId: string): Promise<MemberAccess | null> {
  return readMemberAccess(db, and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.userId, userId)));
}

/** Même lecture dans le contexte d'une organisation : la politique RLS borne le résultat. */
export async function getMemberAccess(tx: TenantTx, userId: string): Promise<MemberAccess | null> {
  return readMemberAccess(tx, eq(schema.memberships.userId, userId));
}

async function readMemberAccess(db: Pick<Db, 'select'>, member: SQL | undefined): Promise<MemberAccess | null> {
  const [row] = await db.select({
    role: schema.memberships.role, expiresAt: schema.memberships.expiresAt,
    customId: schema.customRoles.id, customName: schema.customRoles.name, customPermissions: schema.customRoles.permissions,
  }).from(schema.memberships)
    .leftJoin(schema.customRoles, and(
      eq(schema.customRoles.id, schema.memberships.customRoleId),
      eq(schema.customRoles.tenantId, schema.memberships.tenantId),
    ))
    .where(member);
  if (!row) return null;
  const custom = row.customId && row.customName
    ? { id: row.customId, name: row.customName, permissions: parseCustomPermissions(row.customPermissions) }
    : null;
  return { access: { role: row.role as MembershipRole, custom }, expiresAt: row.expiresAt };
}

export async function countOwners(tx: TenantTx): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::integer` }).from(schema.memberships)
    .where(eq(schema.memberships.role, 'owner'));
  return row?.n ?? 0;
}

/** Un rôle personnalisé s'attribue avec le rôle système « lecteur » ; un rôle système le remplace. */
export async function updateMemberRole(tx: TenantTx, input: {
  tenantId: string; userId: string; role: MembershipRole; customRoleId?: string | null;
}): Promise<boolean> {
  const rows = await tx.update(schema.memberships).set({ role: input.role, customRoleId: input.customRoleId ?? null })
    .where(and(eq(schema.memberships.tenantId, input.tenantId), eq(schema.memberships.userId, input.userId)))
    .returning({ id: schema.memberships.id });
  return rows.length > 0;
}

export async function removeMember(tx: TenantTx, input: { tenantId: string; userId: string }): Promise<boolean> {
  const rows = await tx.delete(schema.memberships)
    .where(and(eq(schema.memberships.tenantId, input.tenantId), eq(schema.memberships.userId, input.userId)))
    .returning({ id: schema.memberships.id });
  return rows.length > 0;
}
