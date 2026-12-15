import { listPublicSsoProviders } from '@toron/db';
import { NextResponse } from 'next/server';

import { authDb } from '@/lib/db';
import { getOidcConfig } from '@/lib/oidc';

export const dynamic = 'force-dynamic';

export async function GET() {
  const envCfg = getOidcConfig();
  let providers: Awaited<ReturnType<typeof listPublicSsoProviders>> = [];
  try {
    providers = await listPublicSsoProviders(authDb().db);
  } catch {
    providers = [];
  }

  return NextResponse.json(
    {
      enabled: Boolean(envCfg) || providers.length > 0,
      providerName: envCfg?.providerName ?? providers[0]?.providerName ?? null,
      globalEnabled: Boolean(envCfg),
      globalProviderName: envCfg?.providerName ?? null,
      providers,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
