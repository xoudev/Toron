import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Kubernetes / Docker liveness probe.
 * Returns HTTP 200 as soon as the Node.js HTTP server is responsive.
 */
export async function GET() {
  return NextResponse.json(
    {
      status: 'ok',
      service: 'toron-web',
      version: process.env.npm_package_version ?? '1.0.0',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
