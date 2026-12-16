import 'server-only';

import { hasApiScope, hashApiKey, type ApiKeyScope } from '@toron/core';
import { resolveApiKeyByHash, type ResolvedApiKey } from '@toron/db';
import { NextResponse } from 'next/server';

import { appDb } from './db';
import { checkRateLimit, extractClientIp, incrementMetric, rateLimitHeaders } from './rate-limit';

export type ApiAuthResult =
  | { ok: true; key: ResolvedApiKey; headers: Record<string, string> }
  | { ok: false; response: NextResponse };

export async function authenticateApiRequest(
  req: Request,
  requiredScope: ApiKeyScope,
): Promise<ApiAuthResult> {
  incrementMetric('apiRequestsTotal');
  const ip = extractClientIp(req);

  const authHeader = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(trn_live_[A-Za-z0-9_-]{16,80})$/.exec(authHeader.trim());
  if (!match) {
    const ipRl = checkRateLimit(`api:anon:${ip}`, 30, 60_000);
    if (!ipRl.allowed) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: 'Trop de requêtes non authentifiées. Réessayez plus tard.' },
          { status: 429, headers: rateLimitHeaders(ipRl) },
        ),
      };
    }
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Clé API manquante ou mal formée (en-tête Authorization: Bearer trn_live_...).' },
        { status: 401, headers: rateLimitHeaders(ipRl) },
      ),
    };
  }

  const keyHash = hashApiKey(match[1]!);
  const keyRl = checkRateLimit(`api:key:${keyHash.slice(0, 16)}`, 120, 60_000);
  if (!keyRl.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Limite de débit atteinte (120 requêtes/minute par clé API).' },
        { status: 429, headers: rateLimitHeaders(keyRl) },
      ),
    };
  }

  const resolved = await resolveApiKeyByHash(appDb().db, keyHash);
  if (!resolved) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Clé API invalide, révoquée ou expirée.' },
        { status: 401, headers: rateLimitHeaders(keyRl) },
      ),
    };
  }

  if (!hasApiScope(resolved.scopes, requiredScope)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Permission insuffisante : portée '${requiredScope}' requise.` },
        { status: 403, headers: rateLimitHeaders(keyRl) },
      ),
    };
  }

  return { ok: true, key: resolved, headers: rateLimitHeaders(keyRl) };
}
