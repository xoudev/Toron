import { randomUUID } from 'node:crypto';

import { connectorDue, digestCounts, digestWindowOpen, todayParis } from '@toron/core';
import {
  captureComplianceSnapshot,
  claimDueTenant,
  enqueueDigestEmail,
  getCurrentTenant,
  getDashboardMetrics,
  listAutomationRules,
  listConnectors,
  listMyWork,
  listScopeDetails,
  listTenantMemberDetails,
  listVulnerabilities,
  withTenant,
  type Db,
  type SchedulerJob,
} from '@toron/db';
import { executeAutomationRule, executeConnector, type IntegrationRuntime } from '@toron/integrations';
import { displayName } from '@toron/mail';

import { errorCode } from './mail/log.ts';

// Travaux périodiques : chaque passage réclame les organisations en retard
// une à une (claim_due_tenant fixe les périodes), puis travaille dans leur
// contexte RLS. L'échec d'une organisation n'arrête pas les autres.

type JobHandler = (db: Db, rt: IntegrationRuntime, tenantId: string, now: Date) => Promise<void>;

/** Au-delà, les connecteurs restants passent au tour suivant (15 min) : une organisation ne bloque pas les autres. */
const MAX_CONNECTORS_PER_PASS = 20;

async function captureSnapshot(db: Db, _rt: IntegrationRuntime, tenantId: string): Promise<void> {
  await withTenant(db, tenantId, async (tx) => {
    const metrics = await getDashboardMetrics(tx);
    const vulns = await listVulnerabilities(tx);
    const scopes = await listScopeDetails(tx);
    const fresh = metrics.evidencesTotal - metrics.evidencesStale;
    await captureComplianceSnapshot(tx, tenantId, {
      capturedOn: todayParis(),
      compliancePct: metrics.coveragePct ?? 0,
      controlsActive: metrics.controlsTotal,
      risksCritical: metrics.risksByBand.critique,
      risksHigh: metrics.risksByBand.eleve,
      vulnsOpen: vulns.filter((v) => v.status !== 'corrigee' && v.status !== 'faux_positif').length,
      actionsOverdue: metrics.actionsOverdue,
      evidencesFreshPct: metrics.evidencesTotal > 0 ? Math.round((fresh / metrics.evidencesTotal) * 100) : 100,
      entityBreakdown: scopes.map((s) => ({ scopeName: s.name, kind: s.kind, risks: s.riskCount, frameworks: s.frameworkCount })),
    });
  });
}

async function runDueConnectors(db: Db, rt: IntegrationRuntime, tenantId: string, now: Date): Promise<void> {
  const due = (await withTenant(db, tenantId, (tx) => listConnectors(tx)))
    .filter((c) => connectorDue(c, now))
    .sort((a, b) => (a.lastRunAt?.getTime() ?? 0) - (b.lastRunAt?.getTime() ?? 0))
    .slice(0, MAX_CONNECTORS_PER_PASS);
  for (const connector of due) {
    await isolate('connecteurs', tenantId, connector.id, () => executeConnector(db, rt, { tenantId, connectorId: connector.id, actor: null }));
  }
}

async function runAutomations(db: Db, rt: IntegrationRuntime, tenantId: string): Promise<void> {
  const rules = await withTenant(db, tenantId, (tx) => listAutomationRules(tx));
  for (const rule of rules.filter((r) => r.enabled)) {
    await isolate('automatisations', tenantId, rule.id, () => executeAutomationRule(db, rt, tenantId, rule, null));
  }
}

/** Récapitulatif du lundi : une ligne par membre qui a quelque chose à traiter. */
async function sendDigests(db: Db, _rt: IntegrationRuntime, tenantId: string, now: Date): Promise<void> {
  if (!digestWindowOpen(now)) return;
  const { tenant, members } = await withTenant(db, tenantId, async (tx) => ({
    tenant: await getCurrentTenant(tx), members: await listTenantMemberDetails(tx),
  }));
  if (!tenant?.weeklyDigestEnabled) return;
  for (const member of members) {
    await isolate('rappels', tenantId, member.userId, () => withTenant(db, tenantId, async (tx) => {
      const counts = digestCounts(await listMyWork(tx, member.userId), todayParis(now));
      if (!counts) return;
      await enqueueDigestEmail(tx, {
        id: randomUUID(), userId: member.userId, correlationId: randomUUID(),
        params: { organisation: displayName(tenant.name), slug: tenant.slug, ...counts },
      });
    }));
  }
}

async function isolate(job: SchedulerJob, tenantId: string, objectId: string | null, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (err) {
    console.error('[planificateur] échec', { job, tenantId, objectId, code: errorCode(err) });
  }
}

// Les connecteurs passent avant les automatisations : une dérive détectée est
// signalée dans le même passage.
const JOBS: readonly (readonly [SchedulerJob, JobHandler])[] = [
  ['connecteurs', runDueConnectors],
  ['automatisations', runAutomations],
  ['instantane', captureSnapshot],
  ['rappels', sendDigests],
];

/** Traite tout ce qui est en retard, travail par travail. `isRunning` permet d'arrêter entre deux organisations. */
export async function runSchedulerPass(
  db: Db, rt: IntegrationRuntime, isRunning: () => boolean = () => true, clock: () => Date = () => new Date(),
): Promise<void> {
  for (const [job, handler] of JOBS) {
    while (isRunning()) {
      const tenantId = await claimDueTenant(db, job);
      if (!tenantId) break;
      await isolate(job, tenantId, null, () => handler(db, rt, tenantId, clock()));
    }
  }
}
