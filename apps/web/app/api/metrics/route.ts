import { timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';

import { appDb } from '@/lib/db';
import { getRuntimeMetrics } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Prometheus exposition endpoint (/api/metrics).
 * If METRICS_TOKEN is configured in the environment, requires Authorization: Bearer <METRICS_TOKEN>.
 */
export async function GET(req: Request) {
  const expectedToken = process.env.METRICS_TOKEN?.trim();
  if (expectedToken) {
    const auth = req.headers.get('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/.exec(auth.trim());
    const supplied = match?.[1] ?? '';
    const ok =
      supplied.length === expectedToken.length &&
      timingSafeEqual(Buffer.from(supplied, 'utf8'), Buffer.from(expectedToken, 'utf8'));
    if (!ok) {
      return new Response('Unauthorized\n', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  }

  let dbUp: 0 | 1;
  let dbLatencySeconds = 0;
  const started = Date.now();
  try {
    await appDb().db.execute(sql`SELECT 1`);
    dbUp = 1;
    dbLatencySeconds = (Date.now() - started) / 1000;
  } catch {
    dbUp = 0;
  }

  const mem = process.memoryUsage();
  const runtime = getRuntimeMetrics();

  const lines = [
    '# HELP toron_up Toron web process liveness (1 = up).',
    '# TYPE toron_up gauge',
    'toron_up 1',
    '# HELP toron_db_up PostgreSQL connectivity check (1 = reachable, 0 = unreachable).',
    '# TYPE toron_db_up gauge',
    `toron_db_up ${dbUp}`,
    '# HELP toron_db_ping_duration_seconds Latency of PostgreSQL readiness ping in seconds.',
    '# TYPE toron_db_ping_duration_seconds gauge',
    `toron_db_ping_duration_seconds ${dbLatencySeconds.toFixed(4)}`,
    '# HELP toron_process_uptime_seconds Process uptime in seconds.',
    '# TYPE toron_process_uptime_seconds gauge',
    `toron_process_uptime_seconds ${Math.floor(process.uptime())}`,
    '# HELP toron_process_resident_memory_bytes Resident set size in bytes.',
    '# TYPE toron_process_resident_memory_bytes gauge',
    `toron_process_resident_memory_bytes ${mem.rss}`,
    '# HELP toron_nodejs_heap_used_bytes V8 heap used in bytes.',
    '# TYPE toron_nodejs_heap_used_bytes gauge',
    `toron_nodejs_heap_used_bytes ${mem.heapUsed}`,
    '# HELP toron_api_requests_total Total REST API v1 requests handled by this instance.',
    '# TYPE toron_api_requests_total counter',
    `toron_api_requests_total ${runtime.apiRequestsTotal}`,
    '# HELP toron_api_rate_limited_total Total API/SCIM requests rejected with HTTP 429.',
    '# TYPE toron_api_rate_limited_total counter',
    `toron_api_rate_limited_total ${runtime.apiRateLimitedTotal}`,
    '# HELP toron_scim_requests_total Total SCIM 2.0 provisioning requests handled.',
    '# TYPE toron_scim_requests_total counter',
    `toron_scim_requests_total ${runtime.scimRequestsTotal}`,
    '# HELP toron_trust_requests_total Total public Trust Center NDA requests submitted.',
    '# TYPE toron_trust_requests_total counter',
    `toron_trust_requests_total ${runtime.trustRequestsTotal}`,
    '',
  ];

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
