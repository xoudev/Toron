import { NextResponse } from 'next/server';

import { SCIM_CONTENT_TYPE, authenticateScimRequest, readScimBody, scimError } from '@/lib/scim-auth';
import { listScimMembers, parseScimCreate, provisionScimMember, toScimUser } from '@/lib/scim-users';

export const dynamic = 'force-dynamic';

/**
 * SCIM 2.0 GET /Users : membres de l'organisation, filtre userName facultatif.
 */
export async function GET(req: Request) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const filter = (url.searchParams.get('filter') ?? '').slice(0, 400);
  const startIndex = Math.max(1, Number.parseInt(url.searchParams.get('startIndex') ?? '1', 10) || 1);
  const count = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('count') ?? '100', 10) || 100));

  const members = await listScimMembers(auth.scim);
  const wanted = /^\s?userName eq "([^"]+)"/i.exec(filter)?.[1]?.trim().toLowerCase();
  const filtered = wanted === undefined ? members : members.filter((m) => m.email.toLowerCase() === wanted);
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
 * SCIM 2.0 POST /Users : ajoute une personne à l'organisation (201), ou rend
 * le membre existant sans le modifier (200).
 */
export async function POST(req: Request) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  const body = await readScimBody(req, auth.headers);
  if (!body.ok) return body.response;
  const input = parseScimCreate(body.value);
  if (!input.ok) return scimError(400, input.detail, 'invalidValue', auth.headers);

  const { created, member } = await provisionScimMember(auth.scim, input.value);
  return NextResponse.json(toScimUser(member), {
    status: created ? 201 : 200,
    headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers },
  });
}
