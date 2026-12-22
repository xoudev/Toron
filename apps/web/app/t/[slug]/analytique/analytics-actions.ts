'use server';

import { canEditModule } from '@toron/core';
import {
  captureComplianceSnapshot,
  getDashboardMetrics,
  listScopeDetails,
  listVulnerabilities,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { revalidatePath } from 'next/cache';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

export async function captureSnapshotAction(
  slug: string,
): Promise<{ ok: true; date: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'referentiels')) {
    return { ok: false, message: 'Droits insuffisants pour capturer un instantané.' };
  }

  const today = todayParis();
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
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

    await captureComplianceSnapshot(tx, ctx.tenantId, {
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

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'analytics.snapshot_captured',
      objectType: 'compliance_snapshot',
      objectId: ctx.tenantId,
      after: { capturedOn: today, compliancePct: metrics.coveragePct ?? 0 },
    });
  });

  revalidatePath(`/t/${slug}/analytique`);
  return { ok: true, date: today };
}
