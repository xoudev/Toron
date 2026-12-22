import { NextResponse } from 'next/server';

import { SCIM_CONTENT_TYPE, authenticateScimRequest, readScimBody, scimError } from '@/lib/scim-auth';
import {
  applyScimChange,
  findScimMember,
  parseScimPatch,
  parseScimReplace,
  removeScimMember,
  toScimUser,
  type Parsed,
  type ScimChange,
} from '@/lib/scim-users';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

async function authorizeMember(req: Request, { params }: Context) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth;
  const member = await findScimMember(auth.scim, (await params).id);
  if (!member) return { ok: false as const, response: scimError(404, 'User not found in tenant.', undefined, auth.headers) };
  return { ...auth, member };
}

export async function GET(req: Request, ctx: Context) {
  const auth = await authorizeMember(req, ctx);
  if (!auth.ok) return auth.response;
  return NextResponse.json(toScimUser(auth.member), {
    headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers },
  });
}

async function change(req: Request, ctx: Context, parse: (raw: unknown) => Parsed<ScimChange>) {
  const auth = await authorizeMember(req, ctx);
  if (!auth.ok) return auth.response;
  const body = await readScimBody(req, auth.headers);
  if (!body.ok) return body.response;
  const wanted = parse(body.value);
  if (!wanted.ok) return scimError(400, wanted.detail, 'invalidValue', auth.headers);

  return NextResponse.json(toScimUser(await applyScimChange(auth.scim, auth.member, wanted.value)), {
    headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers },
  });
}

/**
 * SCIM 2.0 PATCH /Users/:id : départ (active=false), retour, nom et rôle.
 */
export async function PATCH(req: Request, ctx: Context) {
  return change(req, ctx, parseScimPatch);
}

export async function PUT(req: Request, ctx: Context) {
  return change(req, ctx, parseScimReplace);
}

export async function DELETE(req: Request, ctx: Context) {
  const auth = await authorizeMember(req, ctx);
  if (!auth.ok) return auth.response;
  if (auth.member.role === 'owner') {
    return scimError(403, 'Cannot remove tenant owner via SCIM.', 'mutability', auth.headers);
  }
  await removeScimMember(auth.scim, auth.member);
  return new NextResponse(null, { status: 204, headers: auth.headers });
}
