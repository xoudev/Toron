import { buildIcsCalendar } from '@toron/core';
import { listCalendarEvents, withTenant } from '@toron/db';
import { NextResponse } from 'next/server';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  const today = todayParis();
  const events = await withTenant(appDb().db, ctx.tenantId, (tx) => listCalendarEvents(tx, { slug, today, reader: { access: ctx.access, userId: ctx.userId } }));
  const ics = buildIcsCalendar({
    calendarName: `Toron SMSI · ${ctx.tenantName}`,
    events,
    baseUrl: env().BETTER_AUTH_URL,
  });

  return new NextResponse(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="toron-calendrier-${slug}.ics"`,
      'Cache-Control': 'no-store',
    },
  });
}
