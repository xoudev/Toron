import { NextResponse } from 'next/server';

import { env } from '@/lib/env';
import { buildOpenApiSpec } from '@/lib/openapi-spec';

export const dynamic = 'force-dynamic';

export async function GET() {
  const spec = buildOpenApiSpec(env().BETTER_AUTH_URL);
  return NextResponse.json(spec, {
    headers: {
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
