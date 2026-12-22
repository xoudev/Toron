import { canEditModule } from '@toron/core';
import { listIncidents, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ExportCsvLink } from '@/components/export-csv-link';
import { appDb } from '@/lib/db';
import { ModuleDisabled } from '@/components/module-disabled';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { IncidentsBoard } from './incidents-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Incidents · Toron' };

export default async function IncidentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  if (!(await getOrganisationOverview(ctx.tenantId)).enabled('incidents')) return <ModuleDisabled slug={slug} module="incidents" access={ctx.access} />;
  const canManage = canEditModule(ctx.access, 'incidents');

  const incidents = await withTenant(appDb().db, ctx.tenantId, (tx) => listIncidents(tx));
  const open = incidents.filter((i) => i.status !== 'clos').length;

  return (
    <>
      <Topbar
        crumbRoot="Risques"
        crumbCurrent="Incidents"
        actions={
          <>
            <span className="topbar-crumb" style={{ marginRight: 4 }}>{open} ouvert{open > 1 ? 's' : ''}</span>
            <ExportCsvLink slug={slug} registre="incidents" />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Incidents</h1>
            <p className="sub">
              Déclarez un incident, Toron suit les délais pour vous : alerte sous 24 h, notification sous 72 h, rapport
              final sous un mois. Chaque étape est horodatée et ne peut plus être modifiée.
            </p>
          </div>
        </div>
        <IncidentsBoard slug={slug} canManage={canManage} incidents={incidents} />
      </main>
    </>
  );
}
