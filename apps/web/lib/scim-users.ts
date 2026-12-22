import 'server-only';

import { MEMBERSHIP_ROLES, normalizeEmail, type MembershipRole } from '@toron/core';
import {
  jitProvisionSsoMembership,
  listTenantMemberDetails,
  removeMember,
  renameManagedUser,
  schema,
  setMemberExpiration,
  updateMemberRole,
  withTenant,
  writeAuditEntry,
  type Db,
  type TenantMemberDetail,
} from '@toron/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

// Provisionnement SCIM : contrôle des corps reçus et effets sur les membres,
// séparés des routes pour être testés contre une vraie base.

export interface ScimContext {
  /** Rôle applicatif : membres et journal de l'organisation. */
  app: Db;
  /** Rôle d'identité : comptes, communs à toute l'instance. */
  auth: Db;
  tenantId: string;
  tokenName: string;
}

const NAME_MAX = 120;
const shortText = z.string().trim().max(200);
/** Entra ID envoie « True » et « False » en texte. */
const active = z.preprocess(
  (v) => (typeof v === 'string' ? ({ true: true, false: false } as Record<string, boolean>)[v.trim().toLowerCase()] ?? v : v),
  z.boolean(),
);
const roles = z.array(z.object({ value: z.string().trim().max(60) })).max(20);

const ScimUserBody = z.object({
  userName: z.string().trim().max(254).nullish(),
  displayName: shortText.nullish(),
  name: z.object({ formatted: shortText.nullish(), givenName: shortText.nullish(), familyName: shortText.nullish() }).nullish(),
  emails: z.array(z.object({ value: z.string().trim().max(254) })).max(20).nullish(),
  roles: roles.nullish(),
  active: active.nullish(),
});
type ScimUserBody = z.infer<typeof ScimUserBody>;

const ScimPatchBody = z.object({
  Operations: z.array(z.object({ op: z.string().max(20), path: z.string().max(200).nullish(), value: z.unknown() })).min(1).max(50),
});

const Email = z.string().max(254).pipe(z.email());

/** Le rôle de propriétaire ne s'attribue jamais depuis un annuaire. */
function provisionableRole(requested: string | undefined): MembershipRole | null {
  return requested !== 'owner' && (MEMBERSHIP_ROLES as readonly string[]).includes(requested ?? '') ? (requested as MembershipRole) : null;
}

function displayName(body: ScimUserBody): string | null {
  const name = body.displayName || body.name?.formatted || [body.name?.givenName, body.name?.familyName].filter(Boolean).join(' ');
  return name ? name.slice(0, NAME_MAX) : null;
}

export interface ScimChange {
  active: boolean | null;
  name: string | null;
  role: MembershipRole | null;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; detail: string };

const INVALID_BODY = 'Request body does not match the SCIM User schema.';

export function parseScimCreate(raw: unknown): Parsed<{ email: string; name: string; role: MembershipRole }> {
  const body = ScimUserBody.safeParse(raw);
  if (!body.success) return { ok: false, detail: INVALID_BODY };
  const candidates = [body.data.userName, ...(body.data.emails ?? []).map((e) => e.value)];
  const email = candidates.map((c) => Email.safeParse(normalizeEmail(c ?? ''))).find((c) => c.success)?.data;
  if (!email) return { ok: false, detail: 'userName (valid email) is required.' };
  return {
    ok: true,
    value: { email, name: displayName(body.data) ?? email.split('@')[0]!.slice(0, NAME_MAX), role: provisionableRole(body.data.roles?.[0]?.value) ?? 'lecteur' },
  };
}

/** PUT : seuls les attributs présents changent, comme pour PATCH. */
export function parseScimReplace(raw: unknown): Parsed<ScimChange> {
  const body = ScimUserBody.safeParse(raw);
  if (!body.success) return { ok: false, detail: INVALID_BODY };
  return { ok: true, value: { active: body.data.active ?? null, name: displayName(body.data), role: provisionableRole(body.data.roles?.[0]?.value) } };
}

export function parseScimPatch(raw: unknown): Parsed<ScimChange> {
  const body = ScimPatchBody.safeParse(raw);
  if (!body.success) return { ok: false, detail: 'Operations (1 to 50) are required.' };
  const change: ScimChange = { active: null, name: null, role: null };
  for (const op of body.data.Operations) {
    if (op.op.toLowerCase() === 'remove') continue;
    // Une opération sans chemin porte un objet partiel ; avec chemin, un seul attribut.
    const attribute = ({ active: 'active', displayname: 'displayName', roles: 'roles' } as Record<string, string>)[(op.path ?? '').toLowerCase()];
    if (op.path && !attribute) continue;
    const value = ScimUserBody.safeParse(attribute ? { [attribute]: op.value } : op.value);
    if (!value.success) return { ok: false, detail: `Invalid value for ${op.path || 'operation'}.` };
    change.active = value.data.active ?? change.active;
    change.name = displayName(value.data) ?? change.name;
    change.role = provisionableRole(value.data.roles?.[0]?.value) ?? change.role;
  }
  return { ok: true, value: change };
}

export function toScimUser(u: Pick<TenantMemberDetail, 'userId' | 'email' | 'name' | 'role' | 'memberSince' | 'expiresAt'>) {
  const [givenName = '', ...rest] = u.name.trim().split(/\s+/);
  return {
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
    id: u.userId,
    userName: u.email,
    displayName: u.name,
    name: { formatted: u.name, givenName, familyName: rest.join(' ') },
    emails: [{ value: u.email, primary: true, type: 'work' }],
    active: isActive(u),
    roles: [{ value: u.role, primary: true }],
    meta: { resourceType: 'User', created: u.memberSince.toISOString(), location: `/api/scim/v2/Users/${u.userId}` },
  };
}

function isActive(member: { expiresAt: Date | null }): boolean {
  return !member.expiresAt || member.expiresAt.getTime() > Date.now();
}

export function listScimMembers(ctx: ScimContext): Promise<TenantMemberDetail[]> {
  return withTenant(ctx.app, ctx.tenantId, (tx) => listTenantMemberDetails(tx));
}

export async function findScimMember(ctx: ScimContext, userId: string): Promise<TenantMemberDetail | null> {
  if (!z.uuid().safeParse(userId).success) return null;
  return (await listScimMembers(ctx)).find((m) => m.userId === userId) ?? null;
}

async function accountIdFor(ctx: ScimContext, email: string): Promise<string | undefined> {
  const [row] = await ctx.auth.select({ id: schema.users.id }).from(schema.users).where(sql`lower(${schema.users.email}) = ${email}`).limit(1);
  return row?.id;
}

/** Crée le compte si besoin et l'ajoute à l'organisation. Un membre existant est rendu tel quel. */
export async function provisionScimMember(
  ctx: ScimContext,
  input: { email: string; name: string; role: MembershipRole },
): Promise<{ created: boolean; member: TenantMemberDetail }> {
  let userId = await accountIdFor(ctx, input.email);
  if (!userId) {
    // L'annuaire d'une organisation affirme cette adresse, il ne la prouve pas.
    await ctx.auth.insert(schema.users).values({ email: input.email, name: input.name, emailVerified: false }).onConflictDoNothing();
    userId = (await accountIdFor(ctx, input.email))!;
  }
  const existing = await findScimMember(ctx, userId);
  if (existing) return { created: false, member: existing };

  await jitProvisionSsoMembership(ctx.app, ctx.tenantId, userId, input.role);
  await withTenant(ctx.app, ctx.tenantId, (tx) => writeAuditEntry(tx, {
    tenantId: ctx.tenantId, action: 'scim.user_provisioned', objectType: 'user', objectId: userId,
    after: { email: input.email, role: input.role, tokenName: ctx.tokenName },
  }));
  return { created: true, member: (await findScimMember(ctx, userId))! };
}

/** Applique un changement d'annuaire. Un propriétaire ne peut être ni désactivé ni rétrogradé par ce canal. */
export async function applyScimChange(ctx: ScimContext, current: TenantMemberDetail, change: ScimChange): Promise<TenantMemberDetail> {
  const { userId } = current;
  const protectedOwner = current.role === 'owner';
  const renamed = change.name !== null && (await renameManagedUser(ctx.auth, { tenantId: ctx.tenantId, userId, name: change.name }));

  await withTenant(ctx.app, ctx.tenantId, async (tx) => {
    const trace = (action: string, after: Record<string, unknown>) => writeAuditEntry(tx, {
      tenantId: ctx.tenantId, action, objectType: 'user', objectId: userId,
      after: { email: current.email, ...after, tokenName: ctx.tokenName },
    });
    if (renamed) await trace('scim.user_renamed', { from: current.name, to: change.name });
    if (change.active === false && !protectedOwner && isActive(current)) {
      await setMemberExpiration(tx, userId, new Date(Date.now() - 1000));
      await trace('scim.user_deactivated', {});
    }
    // Un accès encore valide garde son échéance : seul un accès fermé est rouvert.
    if (change.active === true && !isActive(current)) {
      await setMemberExpiration(tx, userId, null);
      await trace('scim.user_reactivated', {});
    }
    if (change.role && !protectedOwner && change.role !== current.role) {
      await updateMemberRole(tx, { tenantId: ctx.tenantId, userId, role: change.role });
      await trace('scim.role_changed', { from: current.role, to: change.role });
    }
  });
  return (await findScimMember(ctx, userId)) ?? current;
}

export async function removeScimMember(ctx: ScimContext, member: TenantMemberDetail): Promise<void> {
  await withTenant(ctx.app, ctx.tenantId, async (tx) => {
    await removeMember(tx, { tenantId: ctx.tenantId, userId: member.userId });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId, action: 'scim.user_deleted', objectType: 'user', objectId: member.userId,
      after: { email: member.email, tokenName: ctx.tokenName },
    });
  });
}
