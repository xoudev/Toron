import { canEditModule } from '@toron/core';
import { listActions, listTenantMembers, listTicketIntegrations, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ExportCsvLink } from '@/components/export-csv-link';
import { appDb } from '@/lib/db';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { PlanBoard } from './plan-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Plan d’action · Toron' };

export default async function PlanActionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  const canManage = canEditModule(ctx.access, 'plan_action');
  const risksEnabled = (await getOrganisationOverview(ctx.tenantId)).enabled('risques');

  const { actions, members, ticketIntegrations } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    actions: await listActions(tx),
    members: await listTenantMembers(tx),
    ticketIntegrations: await listTicketIntegrations(tx),
  }));

  const late = actions.filter((a) => a.effectiveStatus === 'en_retard').length;
  const open = actions.filter((a) => a.status !== 'termine').length;

  return (
    <>
      <Topbar
        crumbRoot="Pilotage"
        crumbCurrent="Plan d’action"
        actions={
          <>
            <span className="topbar-crumb" style={{ marginRight: 4 }}>
              {open} OUVERTE{open > 1 ? 'S' : ''}
            </span>
            <ExportCsvLink slug={slug} registre="actions" />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Plan d’action</h1>
            <p className="sub">
              Un seul plan pour toutes les origines : risques, écarts, constats. Le retard se calcule
              sur l’échéance, il ne se déclare pas.
            </p>
          </div>
        </div>

        {late > 0 ? (
          <div className="mut-band" style={{ marginBottom: 16 }}>
            <p>
              <b>{late} action{late > 1 ? 's' : ''} en retard</b> : échéance dépassée, à traiter en priorité.{' '}
              <a href={`/t/${slug}/plan-action?statut=en_retard`}>Afficher uniquement celles-ci</a>
            </p>
          </div>
        ) : null}

        <PlanBoard slug={slug} canManage={canManage} risksEnabled={risksEnabled} actions={actions} members={members} viewerId={ctx.userId} ticketIntegrations={ticketIntegrations} />
      </main>
    </>
  );
}
