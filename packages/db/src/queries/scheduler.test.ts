import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../client.ts';
import { withTenant } from '../tenant.ts';
import { startTestDatabase, type TestDatabase } from '../testing.ts';
import {
  createAutomationRule,
  listAutomationDeliveries,
  pruneAutomationDeliveries,
  recordAutomationDeliveries,
} from './competitive-suite.ts';
import { SCHEDULER_JOBS, claimDueTenant, getCurrentTenant } from './scheduler.ts';

let pg: TestDatabase<'app' | 'auth'>;
let app: DbHandle;
let auth: DbHandle;
let admin: postgres.Sql;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app', 'auth'] });
  app = createDb(pg.uris.app);
  auth = createDb(pg.uris.auth);
  admin = postgres(pg.adminUri, { max: 1, onnotice: () => {} });
  const rows = await admin<{ id: string }[]>`
    INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane'), ('Autre SAS', 'autre') RETURNING id`;
  tenantA = rows[0]!.id;
  tenantB = rows[1]!.id;
});

afterAll(async () => {
  await app?.close();
  await auth?.close();
  await admin?.end();
  await pg?.stop();
});

const code = (p: Promise<unknown>) => p.then(() => null, (e: { cause?: { code?: string }; code?: string }) => e.cause?.code ?? e.code);

describe('claim_due_tenant', () => {
  it('réclame chaque organisation une seule fois par période', async () => {
    const first = [await claimDueTenant(app.db, 'automatisations'), await claimDueTenant(app.db, 'automatisations')];
    expect(first.sort()).toEqual([tenantA, tenantB].sort());
    await expect(claimDueTenant(app.db, 'automatisations')).resolves.toBeNull();
    // Chaque travail a son propre calendrier.
    await expect(claimDueTenant(app.db, 'connecteurs')).resolves.not.toBeNull();
  });

  it('réclame de nouveau une fois la période écoulée, la plus en retard d’abord', async () => {
    await admin`UPDATE scheduler_claims SET claimed_at = now() - interval '2 hours' WHERE job = 'automatisations' AND tenant_id = ${tenantA}`;
    await admin`UPDATE scheduler_claims SET claimed_at = now() - interval '3 hours' WHERE job = 'automatisations' AND tenant_id = ${tenantB}`;
    await expect(claimDueTenant(app.db, 'automatisations')).resolves.toBe(tenantB);
    await expect(claimDueTenant(app.db, 'automatisations')).resolves.toBe(tenantA);
    await expect(claimDueTenant(app.db, 'automatisations')).resolves.toBeNull();
  });

  it('deux workers simultanés ne réclament pas la même organisation', async () => {
    await admin`DELETE FROM scheduler_claims`;
    const claimed = await Promise.all(Array.from({ length: 6 }, () => claimDueTenant(app.db, 'instantane')));
    expect(claimed.filter((id) => id !== null).sort()).toEqual([tenantA, tenantB].sort());
  });

  it('accepte tous les travaux déclarés et refuse les autres', async () => {
    for (const job of SCHEDULER_JOBS) await expect(claimDueTenant(app.db, job)).resolves.toSatisfy((v) => v === null || typeof v === 'string');
    await expect(code(claimDueTenant(app.db, 'autre' as never))).resolves.toBe('22023');
  });

  it('est réservée au rôle applicatif, qui ne lit ni la table ni la liste des organisations', async () => {
    await expect(code(claimDueTenant(auth.db, 'rappels'))).resolves.toBe('42501');
    await expect(code(withTenant(app.db, tenantA, (tx) => tx.execute(sql`SELECT * FROM scheduler_claims`)))).resolves.toBe('42501');
    await expect(code(app.db.execute(sql`SELECT id FROM tenants`))).resolves.not.toBeNull();
  });
});

describe('contexte et éléments traités (isolation)', () => {
  it('getCurrentTenant ne rend que l’organisation courante', async () => {
    await expect(withTenant(app.db, tenantA, getCurrentTenant)).resolves.toMatchObject({ id: tenantA, slug: 'meridiane', weeklyDigestEnabled: true });
  });

  it('les éléments traités d’une organisation sont invisibles et intouchables pour une autre', async () => {
    const itemId = randomUUID();
    const ruleId = await withTenant(app.db, tenantA, async (tx) => {
      const id = await createAutomationRule(tx, { tenantId: tenantA, name: 'Règle A', triggerKind: 'vuln_critical_open', actionKind: 'notify_managers' });
      await recordAutomationDeliveries(tx, { tenantId: tenantA, ruleId: id, stepKey: 'notify_managers:step-1', items: [{ itemId }, { itemId: randomUUID() }] });
      // Rejouer la même étape ne lève pas d'erreur.
      await recordAutomationDeliveries(tx, { tenantId: tenantA, ruleId: id, stepKey: 'notify_managers:step-1', items: [{ itemId }] });
      return id;
    });
    await withTenant(app.db, tenantB, async (tx) => {
      await expect(listAutomationDeliveries(tx, ruleId)).resolves.toEqual([]);
      await pruneAutomationDeliveries(tx, ruleId, []);
    });
    await expect(code(withTenant(app.db, tenantB, (tx) =>
      recordAutomationDeliveries(tx, { tenantId: tenantA, ruleId, stepKey: 'x', items: [{ itemId: randomUUID() }] })))).resolves.toBe('42501');

    await withTenant(app.db, tenantA, async (tx) => {
      await expect(listAutomationDeliveries(tx, ruleId)).resolves.toHaveLength(2);
      await pruneAutomationDeliveries(tx, ruleId, [itemId]);
      await expect(listAutomationDeliveries(tx, ruleId)).resolves.toEqual([{ stepKey: 'notify_managers:step-1', itemId, actionId: null }]);
    });
  });
});
