import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { appDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

/**
 * Kubernetes / load-balancer readiness probe.
 * Verifies live PostgreSQL connectivity and measures query latency.
 */
export async function GET() {
  const started = Date.now();
  try {
    await appDb().db.execute(sql`SELECT 1 AS ok`);
    const latencyMs = Date.now() - started;
    return NextResponse.json(
      {
        status: 'ready',
        database: 'ok',
        latencyMs,
        timestamp: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      {
        status: 'degraded',
        database: 'error',
        error: err instanceof Error ? err.message : 'Database unreachable',
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
