import { NextResponse } from 'next/server';

import { getOidcConfig } from '@/lib/oidc';

export const dynamic = 'force-dynamic';

export function GET() {
  const cfg = getOidcConfig();
  if (!cfg) {
    return NextResponse.json({ enabled: false }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json(
    { enabled: true, providerName: cfg.providerName },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
