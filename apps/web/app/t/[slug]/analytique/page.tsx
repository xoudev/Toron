import { canEditModule } from '@toron/core';
import {
  getDashboardMetrics,
  getFrameworkCoverage,
  listComplianceSnapshots,
  listLegalEntities,
  listScopeDetails,
  listSites,
  listVulnerabilities,
  withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { AnalyticsBoard } from './analytics-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Analytique 12 mois & Consolidation · Toron' };

export default async function AnalyticsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { snapshots, metrics, frameworks, scopes, entities, sites, vulns } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    snapshots: await listComplianceSnapshots(tx),
    metrics: await getDashboardMetrics(tx),
    frameworks: await getFrameworkCoverage(tx),
    scopes: await listScopeDetails(tx),
    entities: await listLegalEntities(tx),
    sites: await listSites(tx),
    vulns: await listVulnerabilities(tx),
  }));

  const entityMap = new Map(entities.map((e) => [e.id, e.name]));
  const siteMap = new Map(sites.map((s) => [s.id, s.name]));
  const freshPct =
    metrics.evidencesTotal > 0
      ? Math.max(0, Math.min(100, Math.round(((metrics.evidencesTotal - metrics.evidencesStale) / metrics.evidencesTotal) * 100)))
      : 100;
  const vulnsOpen = vulns.filter((v) => v.status !== 'corrigee' && v.status !== 'faux_positif').length;

  return (
    <>
      <Topbar crumbRoot="Pilotage" crumbCurrent="Analytique & Consolidation" actions={<ThemeToggle />} />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Analytique 12 mois & Consolidation multi-entités</h1>
            <p className="sub">
              Suivez l’évolution historique de votre conformité, de la fraîcheur de vos preuves et de votre exposition aux risques
              sur l’ensemble des entités légales et périmètres de <b>{ctx.tenantName}</b>.
            </p>
          </div>
        </div>
        <AnalyticsBoard
          slug={slug}
          canEdit={canEditModule(ctx.access, 'referentiels')}
          today={todayParis()}
          live={{
            compliancePct: metrics.coveragePct ?? 0,
            controlsActive: metrics.controlsTotal,
            risksCritical: metrics.risksByBand.critique,
            risksHigh: metrics.risksByBand.eleve,
            vulnsOpen,
            actionsOverdue: metrics.actionsOverdue,
            evidencesFreshPct: freshPct,
          }}
          snapshots={snapshots}
          frameworks={frameworks.map((f) => ({
            code: f.code,
            name: f.name,
            pct: f.campaign ? f.campaign.score.scorePct : null,
            conforme: f.campaign ? f.campaign.score.counts.conforme : 0,
            applicable: f.campaign ? f.campaign.score.applicable : 0,
          }))}
          scopes={scopes.map((s) => ({
            id: s.id,
            name: s.name,
            kind: s.kind,
            entityName: s.entityIds.map((id) => entityMap.get(id)).filter(Boolean).join(', ') || null,
            siteName: s.siteIds.map((id) => siteMap.get(id)).filter(Boolean).join(', ') || null,
            frameworkCount: s.frameworkCount,
            riskCount: s.riskCount,
          }))}
          entitiesCount={entities.length}
        />
      </main>
    </>
  );
}
