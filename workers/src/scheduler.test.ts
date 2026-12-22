import { randomUUID } from 'node:crypto';

import {
  createAction,
  createAutomationRule,
  createConnector,
  createDb,
  listAutomationRules,
  listConnectors,
  setWeeklyDigest,
  withTenant,
  type DbHandle,
} from '@toron/db';
import { startTestDatabase, type TestDatabase } from '@toron/db/testing';
import type { IntegrationRuntime } from '@toron/integrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSchedulerPass } from './scheduler.ts';

let pg: TestDatabase<'app'>;
let app: DbHandle;
let admin: TestDatabase<'app'>['admin'];
const tenants: string[] = [];
const rt: IntegrationRuntime = { appSecret: null, policy: { allowLocal: false, privateHosts: [] }, publicBaseUrl: 'https://toron.exemple.fr' };

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app'] });
  app = createDb(pg.uris.app);
  admin = pg.admin;
  for (const slug of ['meridiane', 'autre']) {
    const [t] = await admin<{ id: string }[]>`INSERT INTO tenants (id, name, slug) VALUES (${randomUUID()}, ${slug}, ${slug}) RETURNING id`;
    tenants.push(t!.id);
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await pg?.stop();
});

describe('passage du planificateur', () => {
  it('capture l’instantané de chaque organisation et exécute connecteurs et règles dus, une fois par période', async () => {
    // Cible refusée par le filtre : l'exécution est réelle, sans sortir du poste.
    const connector = (name: string, schedule: 'daily' | 'manual') => withTenant(app.db, tenants[0]!, (tx) =>
      createConnector(tx, { tenantId: tenants[0]!, kind: 'http_tls', name, target: 'https://127.0.0.1/', schedule, autoEvidence: true }));
    await connector('Quotidien', 'daily');
    await connector('À la demande', 'manual');
    await withTenant(app.db, tenants[1]!, (tx) =>
      createAutomationRule(tx, { tenantId: tenants[1]!, name: 'Règle', triggerKind: 'vuln_critical_open', actionKind: 'notify_managers' }));

    await runSchedulerPass(app.db, rt);

    const [snapshots] = await admin<{ n: number }[]>`SELECT count(DISTINCT tenant_id)::int AS n FROM compliance_snapshots`;
    expect(snapshots!.n).toBe(2);
    const connectors = await withTenant(app.db, tenants[0]!, (tx) => listConnectors(tx));
    expect(connectors.find((c) => c.name === 'Quotidien')).toMatchObject({ lastStatus: 'erreur', lastRunAt: expect.any(Date) as Date });
    expect(connectors.find((c) => c.name === 'À la demande')!.lastRunAt).toBeNull();
    const [rule] = await withTenant(app.db, tenants[1]!, (tx) => listAutomationRules(tx));
    expect(rule!.lastRunAt).toBeInstanceOf(Date);

    const runs = async () => (await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM connector_runs`)[0]!.n;
    const before = await runs();
    await runSchedulerPass(app.db, rt);
    expect(await runs()).toBe(before);
  });
});

describe('récapitulatif du lundi', () => {
  const LUNDI = new Date('2026-12-21T09:00:00Z');
  const queued = () => admin<{ recipient: string; params: Record<string, unknown> }[]>`
    SELECT recipient, params FROM email_outbox WHERE kind = 'rappel_echeances' ORDER BY recipient`;
  /** Rejoue la tâche comme si sa période était écoulée. */
  const pass = async (at: Date) => {
    await admin`DELETE FROM scheduler_claims`;
    await runSchedulerPass(app.db, rt, () => true, () => at);
  };

  it('écrit le lundi, une fois, aux seuls membres qui ont des échéances proches', async () => {
    const member = async (email: string) => {
      const [u] = await admin<{ id: string }[]>`INSERT INTO users (email, name) VALUES (${email}, ${email}) RETURNING id`;
      await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${tenants[0]!}, ${u!.id}, 'contributeur')`;
      return u!.id;
    };
    const claire = await member('claire@meridiane.example');
    await member('leo@meridiane.example');
    for (const [title, due] of [['En retard', '2026-12-01'], ['Sous 7 jours', '2026-12-24'], ['Plus tard', '2027-06-01']] as const) {
      await withTenant(app.db, tenants[0]!, (tx) => createAction(tx, { tenantId: tenants[0]!, title, originType: 'manual', ownerUserId: claire, dueDate: due }));
    }

    await pass(new Date('2026-12-22T09:00:00Z'));
    await expect(queued()).resolves.toHaveLength(0);
    await pass(LUNDI);
    await pass(LUNDI);
    await expect(queued()).resolves.toEqual([
      { recipient: 'claire@meridiane.example', params: { organisation: 'meridiane', slug: 'meridiane', enRetard: 1, sousSeptJours: 1 } },
    ]);
  });

  it('se tait quand l’organisation l’a coupé', async () => {
    await admin`DELETE FROM email_outbox`;
    await withTenant(app.db, tenants[0]!, (tx) => setWeeklyDigest(tx, false));
    await pass(LUNDI);
    await expect(queued()).resolves.toHaveLength(0);
  });
});
