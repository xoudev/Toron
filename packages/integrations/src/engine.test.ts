import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { WorkflowStep } from '@toron/core';
import {
  createAutomationRule,
  createConnector,
  createDb,
  createVulnerability,
  listActions,
  listAutomationRules,
  listAutomationRuns,
  listConnectorRuns,
  listConnectors,
  listEvidences,
  upsertTicketIntegration,
  withTenant,
  type DbHandle,
  type TenantTx,
} from '@toron/db';
import { startTestDatabase, type TestDatabase } from '@toron/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { executeAutomationRule } from './automation-engine.ts';
import { executeConnector } from './connector-job.ts';
import type { ConnectorExecutionResult } from './connector-runner.ts';
import type { IntegrationRuntime } from './runtime.ts';
import { encryptIntegrationSecret } from './secrets.ts';

const APP_SECRET = 'secret-applicatif-de-test-32-caracteres';
let rt: IntegrationRuntime;
let pg: TestDatabase<'app'>;
let app: DbHandle;
let server: Server;
let tenant = '';
let owner = '';
let received: { path: string; body: Record<string, unknown> }[] = [];
let ticketStatus = 201;
let webhookStatus = 200;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const path = req.url ?? '';
    received.push({ path, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown> });
    if (path.startsWith('/rest/api')) {
      return void res.writeHead(ticketStatus, { 'Content-Type': 'application/json' }).end(JSON.stringify({ key: `SEC-${received.length}`, id: '1' }));
    }
    res.writeHead(webhookStatus).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  rt = { appSecret: APP_SECRET, policy: { allowLocal: true, privateHosts: [] }, publicBaseUrl: 'https://toron.exemple.fr' };

  pg = await startTestDatabase({ logins: ['app'] });
  app = createDb(pg.uris.app);
  const { admin } = pg;
  const [t] = await admin<{ id: string }[]>`INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane') RETURNING id`;
  const [u] = await admin<{ id: string }[]>`INSERT INTO users (email, name) VALUES ('claire@meridiane.example', 'Claire Roussel') RETURNING id`;
  tenant = t!.id;
  owner = u!.id;
  await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${tenant}, ${owner}, 'owner')`;

  await inTenant((tx) => upsertTicketIntegration(tx, tenant, {
    provider: 'jira', name: 'Jira', baseUrl: base, accountEmail: 'bot@meridiane.example', secretEnc: encryptIntegrationSecret('jeton', APP_SECRET),
    projectKey: 'SEC', issueType: 'Task', defaultLabels: 'toron', enabled: true, createdBy: owner,
  }));
  webhookUrl = `${base}/hook`;
});

afterAll(async () => {
  await app?.close();
  await pg?.stop();
  await new Promise<void>((r) => server.close(() => r()));
});

let webhookUrl = '';
const inTenant = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, tenant, fn);
const addVuln = (title: string) => inTenant((tx) => createVulnerability(tx, { tenantId: tenant, title, source: 'scan', severity: 'critique', detectedAt: '2026-12-01', cvssScore: 9.8 }));
const ticketsReceived = () => received.filter((r) => r.path.startsWith('/rest/api')).length;
const hooksReceived = () => received.filter((r) => r.path === '/hook').length;

async function addRule(name: string, steps: WorkflowStep[]) {
  await inTenant((tx) => createAutomationRule(tx, {
    tenantId: tenant, name, triggerKind: 'vuln_critical_open', createdBy: owner,
    workflowDefinition: { version: 1, trigger: 'vuln_critical_open', matchMode: 'all', conditions: [], steps },
  }));
  const rule = (await inTenant((tx) => listAutomationRules(tx))).find((r) => r.name === name)!;
  return (actor: { userId: string } | null) => executeAutomationRule(app.db, rt, tenant, rule, actor);
}
const runsOf = async (name: string) => (await inTenant((tx) => listAutomationRuns(tx))).filter((r) => r.ruleName === name);

describe('moteur d’automatisation', () => {
  it('passage planifié : action, ticket et alerte une seule fois par élément', async () => {
    await addVuln('Faille A');
    received = [];
    const run = await addRule('Chaîne', [
      { id: 'step-1', kind: 'create_action', priority: 'p1' },
      { id: 'step-2', kind: 'create_jira_ticket' },
      { id: 'step-3', kind: 'send_webhook', webhookUrl },
    ]);

    await expect(run(null)).resolves.toMatchObject({ status: 'ok', matchedCount: 1, actionsTaken: 3, recorded: true });
    const [action] = await inTenant((tx) => listActions(tx));
    expect(action).toMatchObject({ priority: 'p1', externalTicketProvider: 'jira' });
    expect(action!.externalTicketKey).toMatch(/^SEC-/);

    await expect(run(null)).resolves.toMatchObject({ actionsTaken: 0, recorded: false });
    expect([ticketsReceived(), hooksReceived()]).toEqual([1, 1]);
    expect(await inTenant((tx) => listActions(tx))).toHaveLength(1);
    expect(await runsOf('Chaîne')).toHaveLength(1);

    // Une nouvelle faille ne re-signale pas l'ancienne.
    await addVuln('Faille B');
    await expect(run(null)).resolves.toMatchObject({ matchedCount: 1, actionsTaken: 3 });
    expect(JSON.stringify(received.at(-1)!.body)).toContain('Faille B');
    expect(JSON.stringify(received.at(-1)!.body)).not.toContain('Faille A');
  });

  it('ticket en échec : retenté au passage suivant et rattaché à l’action déjà créée', async () => {
    await addVuln('Faille C');
    const run = await addRule('Reprise', [{ id: 'step-1', kind: 'create_action' }, { id: 'step-2', kind: 'create_jira_ticket' }]);
    ticketStatus = 500;
    await expect(run(null)).resolves.toMatchObject({ status: 'erreur', actionsTaken: 1 });
    // La panne continue : pas de nouvelle ligne d'historique à chaque heure.
    await run(null);
    const before = (await runsOf('Reprise')).length;
    await expect(run(null)).resolves.toMatchObject({ status: 'erreur', recorded: false });
    expect(await runsOf('Reprise')).toHaveLength(before);

    ticketStatus = 201;
    await expect(run(null)).resolves.toMatchObject({ status: 'ok', actionsTaken: 1 });
    const actions = (await inTenant((tx) => listActions(tx))).filter((a) => a.title.includes('Faille C'));
    expect(actions).toHaveLength(1);
    expect(actions[0]!.externalTicketKey).toMatch(/^SEC-/);
  });

  it('exécution manuelle : re-signale tout, sans recréer ; webhook en échec non perdu', async () => {
    await addVuln('Faille D');
    const run = await addRule('Alerte', [{ id: 'step-1', kind: 'send_webhook', webhookUrl }, { id: 'step-2', kind: 'notify_managers' }]);
    webhookStatus = 503;
    await expect(run(null)).resolves.toMatchObject({ status: 'erreur' });
    webhookStatus = 200;
    received = [];
    await expect(run(null)).resolves.toMatchObject({ status: 'ok', actionsTaken: 1 });
    expect(hooksReceived()).toBe(1);
    await expect(run({ userId: owner })).resolves.toMatchObject({ status: 'ok', actionsTaken: 2, recorded: true });
    expect(hooksReceived()).toBe(2);
  });
});

describe('exécution d’un connecteur', () => {
  const result = (status: ConnectorExecutionResult['status']) => async (): Promise<ConnectorExecutionResult> =>
    ({ status, summary: status, checks: [], driftCount: status === 'derive' ? 1 : 0 });

  it('une preuve seulement si conforme, renouvelée au bout d’une semaine en planifié', async () => {
    const connectorId = await inTenant((tx) => createConnector(tx, {
      tenantId: tenant, kind: 'http_tls', name: 'Site public', target: 'https://exemple.fr', schedule: 'daily', autoEvidence: true,
    }));
    const run = (status: ConnectorExecutionResult['status'], actor: { userId: string } | null = null) =>
      executeConnector(app.db, rt, { tenantId: tenant, connectorId, actor }, result(status));

    await expect(run('derive')).resolves.toMatchObject({ evidenceId: null });
    const first = await run('conforme');
    expect(first).toMatchObject({ ok: true, evidenceId: expect.any(String) as string });
    await expect(run('conforme')).resolves.toMatchObject({ evidenceId: null });
    // À la main, la preuve précédente est remplacée, pas dupliquée.
    await expect(run('conforme', { userId: owner })).resolves.toMatchObject({ evidenceId: expect.any(String) as string });

    const evidences = (await inTenant((tx) => listEvidences(tx))).filter((e) => e.title.includes('Site public'));
    expect(evidences).toHaveLength(2);
    expect(evidences.filter((e) => e.supersededById === null)).toHaveLength(1);
    await expect(inTenant((tx) => listConnectorRuns(tx, connectorId))).resolves.toHaveLength(4);
  });

  it('jeton illisible : erreur expliquée, sans appel réseau', async () => {
    const connectorId = await inTenant((tx) => createConnector(tx, {
      tenantId: tenant, kind: 'github', name: 'Dépôt', target: 'org/depot', secretEnc: encryptIntegrationSecret('jeton', 'autre-secret'), schedule: 'daily', autoEvidence: true,
    }));
    let called = false;
    const res = await executeConnector(app.db, rt, { tenantId: tenant, connectorId, actor: null }, async () => { called = true; return result('conforme')(); });
    expect(called).toBe(false);
    expect(res).toMatchObject({ ok: true, result: { status: 'erreur' } });
    const row = (await inTenant((tx) => listConnectors(tx))).find((c) => c.id === connectorId)!;
    expect(row.lastSummary).toMatch(/recréez le connecteur/);
  });
});
