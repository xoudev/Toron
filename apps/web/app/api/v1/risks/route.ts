import { listRisks, withTenant } from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { authenticateApiRequest } from '@/lib/api-v1-auth';
import { appDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:all');
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const rawScopeId = url.searchParams.get('scopeId')?.trim() || undefined;
  if (rawScopeId && !z.string().uuid().safeParse(rawScopeId).success) {
    return NextResponse.json(
      { error: 'Paramètre scopeId invalide (UUID attendu).' },
      { status: 400, headers: auth.headers },
    );
  }

  const rows = await withTenant(appDb().db, auth.key.tenantId, (tx) => listRisks(tx, rawScopeId));
  return NextResponse.json({ count: rows.length, items: rows }, { headers: auth.headers });
}
