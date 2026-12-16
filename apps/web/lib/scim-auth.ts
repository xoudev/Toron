import 'server-only';

import { hashScimToken } from '@toron/core';
import { resolveScimTokenByHash } from '@toron/db';
import { NextResponse } from 'next/server';

import { appDb } from './db';
import { checkRateLimit, extractClientIp, incrementMetric, rateLimitHeaders } from './rate-limit';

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
  | { ok: true; tokenId: string; tenantId: string; tokenName: string; headers: Record<string, string> }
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

  return { ok: true, ...resolved, headers: rateLimitHeaders(rl) };
}
