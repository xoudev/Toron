import { addDaysIso } from '@toron/core';
import { listCalendarEvents, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { CalendarView } from './calendar-view';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calendrier annuel SMSI · Toron' };

export default async function CalendrierPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const today = todayParis();
  const events = await withTenant(appDb().db, ctx.tenantId, (tx) => listCalendarEvents(tx, { slug, today, reader: { access: ctx.access, userId: ctx.userId } }));
  const overdue = events.filter((e) => e.date < today).length;
  const next30 = events.filter((e) => e.date >= today && e.date <= addDaysIso(today, 30)).length;

  return (
    <>
      <Topbar
        crumbRoot="Pilotage"
        crumbCurrent="Calendrier SMSI"
        actions={<><span className="topbar-crumb" style={{ marginRight: 4 }}>{events.length} ÉCHÉANCE{events.length > 1 ? 'S' : ''}</span><ThemeToggle /></>}
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Calendrier annuel SMSI & GRC</h1>
            <p className="sub">
              Toutes vos échéances de conformité agrégées automatiquement : revues documentaires, renouvellements de preuves,
              audits, exercices PCA/PRA, revues de direction, SLA vulnérabilités et délais RGPD (DSAR).
            </p>
          </div>
        </div>

        <div className="bcp-kpis" style={{ marginBottom: 16 }}>
          <div className={`card kpi ${overdue > 0 ? 'kpi--danger' : 'kpi--ok'}`}>
            <span className="kpi-label">En retard</span>
            <span className="kpi-value">{overdue}</span>
            <span className="kpi-sub">échéances dépassées</span>
          </div>
          <div className="card kpi">
            <span className="kpi-label">30 prochains jours</span>
            <span className="kpi-value">{next30}</span>
            <span className="kpi-sub">à préparer ce mois-ci</span>
          </div>
          <div className="card kpi">
            <span className="kpi-label">Total planifié</span>
            <span className="kpi-value">{events.length}</span>
            <span className="kpi-sub">synchronisable en .ics</span>
          </div>
        </div>

        <CalendarView slug={slug} today={today} events={events} />
      </main>
    </>
  );
}
