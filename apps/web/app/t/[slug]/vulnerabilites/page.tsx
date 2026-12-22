import { canEditModule, vulnerabilitySummary } from '@toron/core';
import { listAssets, listRisks, listTenantMembers, listVulnerabilities, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ModuleDisabled } from '@/components/module-disabled';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { VulnerabilitiesBoard } from './vulnerabilities-board';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Vulnérabilités & pentests · Toron' };

export default async function VulnerabilitesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  const overview = await getOrganisationOverview(ctx.tenantId);
  if (!overview.enabled('vulnerabilites')) {
    return <ModuleDisabled slug={slug} module="vulnerabilites" access={ctx.access} />;
  }

  const today = todayParis();
  const { rows, assets, risks, members } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    rows: await listVulnerabilities(tx),
    assets: overview.enabled('actifs') ? await listAssets(tx) : [],
    risks: overview.enabled('risques') ? await listRisks(tx) : [],
    members: await listTenantMembers(tx),
  }));

  const summary = vulnerabilitySummary(rows, today);

  return (
    <>
      <Topbar
        crumbRoot="Risques"
        crumbCurrent="Vulnérabilités & pentests"
        actions={<><span className="topbar-crumb" style={{ marginRight: 4 }}>{summary.open} ouverte{summary.open > 1 ? 's' : ''}</span><ThemeToggle /></>}
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Vulnérabilités & tests d’intrusion</h1>
            <p className="sub">
              Les failles trouvées par vos tests d’intrusion, vos scanners et les alertes publiques, avec un délai de
              correction selon leur gravité. Une faille se transforme en action en un clic.
            </p>
          </div>
        </div>

        <div className="bcp-kpis" style={{ marginBottom: 16 }}>
          <div className={`card kpi ${summary.criticalOpen > 0 ? 'kpi--danger' : 'kpi--ok'}`}>
            <span className="kpi-label">Critiques ouvertes</span>
            <span className="kpi-value">{summary.criticalOpen}</span>
            <span className="kpi-sub">SLA cible : 7 jours</span>
          </div>
          <div className={`card kpi ${summary.overdue > 0 ? 'kpi--danger' : ''}`}>
            <span className="kpi-label">SLA dépassé</span>
            <span className="kpi-value">{summary.overdue}</span>
            <span className="kpi-sub">sur {summary.open} ouverte{summary.open > 1 ? 's' : ''}</span>
          </div>
          <div className={`card kpi ${summary.retestPending > 0 ? 'kpi--warn' : ''}`}>
            <span className="kpi-label">En attente de re-test</span>
            <span className="kpi-value">{summary.retestPending}</span>
            <span className="kpi-sub">à valider après correctif</span>
          </div>
          <div className="card kpi kpi--ok">
            <span className="kpi-label">Corrigées</span>
            <span className="kpi-value">{summary.remediated}</span>
            <span className="kpi-sub">sur {summary.total} constat{summary.total > 1 ? 's' : ''}</span>
          </div>
        </div>

        <VulnerabilitiesBoard
          slug={slug}
          today={today}
          canManage={canEditModule(ctx.access, 'vulnerabilites')}
          rows={rows}
          assets={assets.map((a) => ({ id: a.id, label: a.name }))}
          risks={risks.map((r) => ({ id: r.id, label: r.title }))}
          members={members.map((m) => ({ id: m.userId, name: m.name }))}
        />
      </main>
    </>
  );
}
