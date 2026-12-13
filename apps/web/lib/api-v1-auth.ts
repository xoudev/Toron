import 'server-only';

import { hasApiScope, hashApiKey, type ApiKeyScope } from '@toron/core';
import { resolveApiKeyByHash, type ResolvedApiKey } from '@toron/db';
import { NextResponse } from 'next/server';

import { appDb } from './db';

export type ApiAuthResult =
  | { ok: true; key: ResolvedApiKey }
  | { ok: false; response: NextResponse };

export async function authenticateApiRequest(
  req: Request,
  requiredScope: ApiKeyScope,
): Promise<ApiAuthResult> {
  const authHeader = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(trn_live_[A-Za-z0-9_-]{16,80})$/.exec(authHeader.trim());
  if (!match) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Clé API manquante ou mal formée (en-tête Authorization: Bearer trn_live_...).' },
        { status: 401 },
      ),
    };
  }

  const keyHash = hashApiKey(match[1]!);
  const resolved = await resolveApiKeyByHash(appDb().db, keyHash);
  if (!resolved) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Clé API invalide, révoquée ou expirée.' },
        { status: 401 },
      ),
    };
  }

  if (!hasApiScope(resolved.scopes, requiredScope)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Permission insuffisante : portée '${requiredScope}' requise.` },
        { status: 403 },
      ),
    };
  }

  return { ok: true, key: resolved };
}
