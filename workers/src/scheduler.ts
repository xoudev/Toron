import {
  captureComplianceSnapshot,
  getDashboardMetrics,
  listSchedulerTenants,
  listScopeDetails,
  listVulnerabilities,
  withTenant,
  type Db,
} from '@toron/db';

/**
 * Periodic enterprise background scheduler:
 *  1. Captures daily compliance snapshots (`compliance_snapshots`) so the 12-month
 *     Analytics curve populates automatically without manual intervention.
 *  2. Keeps each tenant's compliance telemetry up-to-date in strict RLS isolation.
 */
export async function runScheduledHousekeeping(db: Db): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const tenants = await listSchedulerTenants(db);

  for (const t of tenants) {
    try {
      await withTenant(db, t.id, async (tx) => {
        const [metrics, vulns, scopes] = await Promise.all([
          getDashboardMetrics(tx),
          listVulnerabilities(tx),
          listScopeDetails(tx),
        ]);
        const freshPct =
          metrics.evidencesTotal > 0
            ? Math.max(0, Math.min(100, Math.round(((metrics.evidencesTotal - metrics.evidencesStale) / metrics.evidencesTotal) * 100)))
            : 100;
        const vulnsOpen = vulns.filter((v) => v.status !== 'corrigee' && v.status !== 'faux_positif').length;

        await captureComplianceSnapshot(tx, t.id, {
          capturedOn: today,
          compliancePct: metrics.coveragePct ?? 0,
          controlsActive: metrics.controlsTotal,
          risksCritical: metrics.risksByBand.critique,
          risksHigh: metrics.risksByBand.eleve,
          vulnsOpen,
          actionsOverdue: metrics.actionsOverdue,
          evidencesFreshPct: freshPct,
          entityBreakdown: scopes.map((s) => ({
            scopeName: s.name,
            kind: s.kind,
            risks: s.riskCount,
            frameworks: s.frameworkCount,
          })),
        });
      });
    } catch (err) {
      console.error('[scheduler] snapshot failed', {
        tenantSlug: t.slug,
        cause: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
