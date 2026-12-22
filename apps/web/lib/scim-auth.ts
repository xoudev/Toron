import 'server-only';

import { hashScimToken } from '@toron/core';
import { resolveScimTokenByHash } from '@toron/db';
import { NextResponse } from 'next/server';

import { appDb, authDb } from './db';
import { readJsonBody } from './json-body';
import { checkRateLimit, extractClientIp, incrementMetric, rateLimitHeaders } from './rate-limit';
import type { ScimContext } from './scim-users';

export const SCIM_CONTENT_TYPE = 'application/scim+json; charset=utf-8';

export function scimError(status: number, detail: string, scimType?: string, extraHeaders?: Record<string, string>) {
  return NextResponse.json(
    {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
      status: String(status),
      ...(scimType ? { scimType } : {}),
      detail,
    },
    {
      status,
      headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...extraHeaders },
    },
  );
}

export type ScimAuthResult =
  | { ok: true; scim: ScimContext; headers: Record<string, string> }
  | { ok: false; response: NextResponse };

export async function authenticateScimRequest(req: Request): Promise<ScimAuthResult> {
  incrementMetric('scimRequestsTotal');
  const ip = extractClientIp(req);
  const authHeader = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(trn_scim_[A-Za-z0-9_-]{16,96})$/.exec(authHeader.trim());

  if (!match) {
    const ipRl = checkRateLimit(`scim:anon:${ip}`, 30, 60_000);
    if (!ipRl.allowed) return { ok: false, response: scimError(429, 'Rate limit exceeded.', undefined, rateLimitHeaders(ipRl)) };
    return {
      ok: false,
      response: scimError(401, 'Missing or invalid SCIM bearer token (expected trn_scim_...).', undefined, rateLimitHeaders(ipRl)),
    };
  }

  const hash = hashScimToken(match[1]!);
  const rl = checkRateLimit(`scim:tok:${hash.slice(0, 16)}`, 120, 60_000);
  if (!rl.allowed) {
    return { ok: false, response: scimError(429, 'SCIM rate limit exceeded (120 req/min).', undefined, rateLimitHeaders(rl)) };
  }

  const resolved = await resolveScimTokenByHash(appDb().db, hash);
  if (!resolved) {
    return { ok: false, response: scimError(401, 'Invalid or revoked SCIM token.', undefined, rateLimitHeaders(rl)) };
  }

  const { tenantId, tokenName } = resolved;
  return { ok: true, scim: { app: appDb().db, auth: authDb().db, tenantId, tokenName }, headers: rateLimitHeaders(rl) };
}

const MAX_SCIM_BODY_BYTES = 256 * 1024;

export async function readScimBody(
  req: Request,
  headers: Record<string, string>,
): Promise<{ ok: true; value: unknown } | { ok: false; response: NextResponse }> {
  const body = await readJsonBody(req, MAX_SCIM_BODY_BYTES);
  if (body.ok) return body;
  return {
    ok: false,
    response: body.reason === 'trop_volumineux'
      ? scimError(413, 'Request body too large (256 KB maximum).', undefined, headers)
      : scimError(400, 'Invalid JSON body.', 'invalidSyntax', headers),
  };
}
