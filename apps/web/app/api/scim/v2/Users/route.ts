import { MEMBERSHIP_ROLES, type MembershipRole } from '@toron/core';
import {
  jitProvisionSsoMembership,
  listTenantMemberDetails,
  schema,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { appDb, authDb } from '@/lib/db';
import { SCIM_CONTENT_TYPE, authenticateScimRequest, scimError } from '@/lib/scim-auth';

export const dynamic = 'force-dynamic';

function toScimUser(u: { userId: string; email: string; name: string; role: string; memberSince: Date; expiresAt: Date | null }) {
  const parts = u.name.trim().split(/\s+/);
  const givenName = parts[0] ?? '';
  const familyName = parts.slice(1).join(' ');
  const active = !u.expiresAt || u.expiresAt.getTime() > Date.now();
  return {
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
    id: u.userId,
    userName: u.email,
    displayName: u.name,
    name: { formatted: u.name, givenName, familyName },
    emails: [{ value: u.email, primary: true, type: 'work' }],
    active,
    roles: [{ value: u.role, primary: true }],
    meta: {
      resourceType: 'User',
      created: u.memberSince.toISOString(),
      location: `/api/scim/v2/Users/${u.userId}`,
    },
  };
}

/**
 * SCIM 2.0 GET /Users — lists tenant members with optional userName filter.
 */
export async function GET(req: Request) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const filter = url.searchParams.get('filter') ?? '';
  const startIndex = Math.max(1, Number.parseInt(url.searchParams.get('startIndex') ?? '1', 10) || 1);
  const count = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('count') ?? '100', 10) || 100));

  const members = await withTenant(appDb().db, auth.tenantId, (tx) => listTenantMemberDetails(tx));

  let filtered = members;
  const eqMatch = /userName\s+eq\s+"([^"]+)"/i.exec(filter);
  if (eqMatch?.[1]) {
    const target = eqMatch[1].trim().toLowerCase();
    filtered = members.filter((m) => m.email.toLowerCase() === target);
  }

  const slice = filtered.slice(startIndex - 1, startIndex - 1 + count);

  return NextResponse.json(
    {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: filtered.length,
      startIndex,
      itemsPerPage: slice.length,
      Resources: slice.map(toScimUser),
    },
    { headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers } },
  );
}

/**
 * SCIM 2.0 POST /Users — provisions or updates user + tenant membership idempotently.
 */
export async function POST(req: Request) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return scimError(400, 'Invalid JSON body.', 'invalidSyntax', auth.headers);
  }

  const rawEmail =
    typeof body.userName === 'string' && body.userName.includes('@')
      ? body.userName
      : Array.isArray(body.emails) && typeof (body.emails[0] as { value?: unknown })?.value === 'string'
        ? String((body.emails[0] as { value: string }).value)
        : '';
  const email = rawEmail.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return scimError(400, 'userName (valid email) is required.', 'invalidValue', auth.headers);
  }

  const nameObj = (body.name ?? {}) as { formatted?: string; givenName?: string; familyName?: string };
  const displayName =
    (typeof body.displayName === 'string' && body.displayName.trim()) ||
    nameObj.formatted?.trim() ||
    [nameObj.givenName, nameObj.familyName].filter(Boolean).join(' ').trim() ||
    email.split('@')[0]!;

  const requestedRole =
    Array.isArray(body.roles) && typeof (body.roles[0] as { value?: unknown })?.value === 'string'
      ? String((body.roles[0] as { value: string }).value)
      : 'lecteur';
  const safeRole: MembershipRole =
    (MEMBERSHIP_ROLES as readonly string[]).includes(requestedRole) && requestedRole !== 'owner'
      ? (requestedRole as MembershipRole)
      : 'lecteur';

  // Ensure user exists via toron_auth role
  const existing = await authDb().db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  let userId: string;
  if (existing[0]) {
    userId = existing[0].id;
    if (displayName && existing[0].name !== displayName) {
      await authDb().db.update(schema.users).set({ name: displayName }).where(eq(schema.users.id, userId));
    }
  } else {
    const [created] = await authDb()
      .db.insert(schema.users)
      .values({ email, name: displayName, emailVerified: true })
      .returning({ id: schema.users.id });
    userId = created!.id;
  }

  // Provision membership idempotently via SECURITY DEFINER function
  await jitProvisionSsoMembership(appDb().db, auth.tenantId, userId, safeRole);

  await withTenant(appDb().db, auth.tenantId, async (tx) => {
    await writeAuditEntry(tx, {
      tenantId: auth.tenantId,
      action: 'scim.user_provisioned',
      objectType: 'user',
      objectId: userId,
      after: { email, displayName, role: safeRole, tokenName: auth.tokenName },
    });
  });

  const resource = toScimUser({
    userId,
    email,
    name: displayName,
    role: safeRole,
    memberSince: new Date(),
    expiresAt: null,
  });

  return NextResponse.json(resource, {
    status: 201,
    headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers },
  });
}
