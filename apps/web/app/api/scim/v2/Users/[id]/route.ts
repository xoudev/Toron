import { MEMBERSHIP_ROLES, type MembershipRole } from '@toron/core';
import {
  listTenantMemberDetails,
  removeMember,
  schema,
  setMemberExpiration,
  updateMemberRole,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { appDb, authDb } from '@/lib/db';
import { SCIM_CONTENT_TYPE, authenticateScimRequest, scimError } from '@/lib/scim-auth';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toScimUser(u: { userId: string; email: string; name: string; role: string; memberSince: Date; expiresAt: Date | null }) {
  const parts = u.name.trim().split(/\s+/);
  return {
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
    id: u.userId,
    userName: u.email,
    displayName: u.name,
    name: { formatted: u.name, givenName: parts[0] ?? '', familyName: parts.slice(1).join(' ') },
    emails: [{ value: u.email, primary: true, type: 'work' }],
    active: !u.expiresAt || u.expiresAt.getTime() > Date.now(),
    roles: [{ value: u.role, primary: true }],
    meta: { resourceType: 'User', created: u.memberSince.toISOString(), location: `/api/scim/v2/Users/${u.userId}` },
  };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return scimError(404, 'User not found.', undefined, auth.headers);

  const members = await withTenant(appDb().db, auth.tenantId, (tx) => listTenantMemberDetails(tx));
  const m = members.find((x) => x.userId === id);
  if (!m) return scimError(404, 'User not found in tenant.', undefined, auth.headers);

  return NextResponse.json(toScimUser(m), {
    headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers },
  });
}

/**
 * SCIM 2.0 PATCH /Users/:id — supports active=false offboarding, displayName update & role sync.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return scimError(404, 'User not found.', undefined, auth.headers);

  let body: { Operations?: { op?: string; path?: string; value?: unknown }[] };
  try {
    body = (await req.json()) as { Operations?: { op?: string; path?: string; value?: unknown }[] };
  } catch {
    return scimError(400, 'Invalid JSON body.', 'invalidSyntax', auth.headers);
  }

  const members = await withTenant(appDb().db, auth.tenantId, (tx) => listTenantMemberDetails(tx));
  const current = members.find((x) => x.userId === id);
  if (!current) return scimError(404, 'User not found in tenant.', undefined, auth.headers);

  let nextActive: boolean | null = null;
  let nextName: string | null = null;
  let nextRole: MembershipRole | null = null;

  for (const op of body.Operations ?? []) {
    const path = (op.path ?? '').toLowerCase();
    if (path === 'active') {
      nextActive = op.value === true || op.value === 'true';
    } else if (path === 'displayname' && typeof op.value === 'string') {
      nextName = op.value.trim();
    } else if (!path && op.value && typeof op.value === 'object') {
      const v = op.value as Record<string, unknown>;
      if (typeof v.active === 'boolean') nextActive = v.active;
      if (typeof v.displayName === 'string') nextName = v.displayName.trim();
    } else if (path === 'roles' && Array.isArray(op.value)) {
      const r = String((op.value[0] as { value?: unknown })?.value ?? '');
      if ((MEMBERSHIP_ROLES as readonly string[]).includes(r) && r !== 'owner') nextRole = r as MembershipRole;
    }
  }

  if (nextName) {
    await authDb().db.update(schema.users).set({ name: nextName }).where(eq(schema.users.id, id));
  }

  await withTenant(appDb().db, auth.tenantId, async (tx) => {
    if (nextActive === false && current.role !== 'owner') {
      // Immediate offboarding: expire membership now & audit
      await setMemberExpiration(tx, id, new Date(Date.now() - 1000));
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        action: 'scim.user_deactivated',
        objectType: 'user',
        objectId: id,
        after: { email: current.email, tokenName: auth.tokenName },
      });
    } else if (nextActive === true) {
      await setMemberExpiration(tx, id, null);
    }
    if (nextRole && current.role !== 'owner') {
      await updateMemberRole(tx, { tenantId: auth.tenantId, userId: id, role: nextRole });
    }
  });

  const updated = (await withTenant(appDb().db, auth.tenantId, (tx) => listTenantMemberDetails(tx))).find((x) => x.userId === id);
  if (!updated) return scimError(404, 'User not found.', undefined, auth.headers);

  return NextResponse.json(toScimUser(updated), {
    headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers },
  });
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return scimError(404, 'User not found.', undefined, auth.headers);

  let body: { active?: boolean; displayName?: string };
  try {
    body = (await req.json()) as { active?: boolean; displayName?: string };
  } catch {
    return scimError(400, 'Invalid JSON body.', 'invalidSyntax', auth.headers);
  }

  const members = await withTenant(appDb().db, auth.tenantId, (tx) => listTenantMemberDetails(tx));
  const current = members.find((x) => x.userId === id);
  if (!current) return scimError(404, 'User not found in tenant.', undefined, auth.headers);

  if (typeof body.displayName === 'string' && body.displayName.trim()) {
    await authDb().db.update(schema.users).set({ name: body.displayName.trim() }).where(eq(schema.users.id, id));
  }
  if (typeof body.active === 'boolean' && current.role !== 'owner') {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      await setMemberExpiration(tx, id, body.active ? null : new Date(Date.now() - 1000));
    });
  }

  const updated = (await withTenant(appDb().db, auth.tenantId, (tx) => listTenantMemberDetails(tx))).find((x) => x.userId === id);
  return NextResponse.json(toScimUser(updated ?? current), {
    headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers },
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return scimError(404, 'User not found.', undefined, auth.headers);

  const members = await withTenant(appDb().db, auth.tenantId, (tx) => listTenantMemberDetails(tx));
  const current = members.find((x) => x.userId === id);
  if (!current) return scimError(404, 'User not found in tenant.', undefined, auth.headers);
  if (current.role === 'owner') {
    return scimError(403, 'Cannot remove tenant owner via SCIM.', 'mutability', auth.headers);
  }

  await withTenant(appDb().db, auth.tenantId, async (tx) => {
    await removeMember(tx, { tenantId: auth.tenantId, userId: id });
    await writeAuditEntry(tx, {
      tenantId: auth.tenantId,
      action: 'scim.user_deleted',
      objectType: 'user',
      objectId: id,
      after: { email: current.email, tokenName: auth.tokenName },
    });
  });

  return new NextResponse(null, { status: 204, headers: auth.headers });
}
