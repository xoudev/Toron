import type { ApprovalStep } from '@toron/core';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../client.ts';
import { applyMigrations } from '../migrate.ts';
import { withTenant, type TenantTx } from '../tenant.ts';
import { PG_IMAGE } from '../test-image.ts';
import {
  decideApproval, deleteApprovalCircuit, findOpenRequest, listApprovalCircuits, listApprovalRequests, listApproverCandidates, listMyPendingApprovals,
  processNeedsCircuit, requestApproval, saveApprovalCircuit, versionNeedsCircuit, withdrawApproval, type ApprovalObject,
} from './approvals.ts';
import { addVersion, createDocument, listVersions, publishVersion } from './documents.ts';
import { countUnreadNotifications, listMyNotifications } from './notifications.ts';
import { createProcess, getProcess, setProcessWorkflow, updateProcess } from './processes.ts';
import { exportTenantData } from './tenant-export.ts';
import { listMyWork } from './work.ts';

const T = 'a1000000-0000-4000-8000-000000000001';
const OTHER = 'a1000000-0000-4000-8000-000000000002';
const u = (n: number) => `a2000000-0000-4000-8000-00000000000${n}`;
const DIRECTION = u(1), RSSI = u(2), PILOT = u(3), AUTHOR = u(4), READER = u(5), STRANGER = u(6);
const SLUG = 'circuits';

let container: StartedPostgreSqlContainer;
let admin: postgres.Sql;
let app: DbHandle;
let processId: string;

const run = <R>(fn: (tx: TenantTx) => Promise<R>, tenant = T) => withTenant(app.db, tenant, fn);
const step = (label: string, approvers: ApprovalStep['approvers'], rule: ApprovalStep['rule'] = 'un'): ApprovalStep => ({ label, rule, approvers });
const PILOT_THEN_DIRECTION = [step('Relecture', [{ kind: 'pilote' }]), step('Approbation', [{ kind: 'role', role: 'direction' }])];

const saveCircuit = (steps: ApprovalStep[], target: { processId?: string; documentType?: 'procedure' } = {}, authorMayApprove = false) =>
  run((tx) => saveApprovalCircuit(tx, { tenantId: T, processId: target.processId ?? null, documentType: target.documentType ?? null, steps, authorMayApprove, updatedBy: RSSI }));

async function draft(over: { processId?: string | null; classification?: 'restreint' } = {}): Promise<{ documentId: string; object: ApprovalObject & { kind: 'document' } }> {
  return run(async (tx) => {
    const documentId = await createDocument(tx, { tenantId: T, type: 'procedure', title: 'Gestion des accès', scopeId: null, processId: over.processId === undefined ? processId : over.processId, ownerUserId: AUTHOR, reviewDue: null });
    if (over.classification) await tx.execute(sql`UPDATE documents SET classification = ${over.classification} WHERE id = ${documentId}`);
    const versionId = await addVersion(tx, { tenantId: T, documentId, semver: '1.0', createdBy: AUTHOR, body: '<p>Texte</p>' });
    return { documentId, object: { kind: 'document' as const, versionId } };
  });
}
const submit = (object: ApprovalObject, actorUserId = AUTHOR) => run((tx) => requestApproval(tx, { tenantId: T, slug: SLUG, object, actorUserId }));
const decide = (requestId: string, userId: string, decision: 'approuve' | 'refuse' = 'approuve', comment: string | null = null) =>
  run((tx) => decideApproval(tx, { tenantId: T, slug: SLUG, requestId, userId, decision, comment }));
async function submitted(object: ApprovalObject): Promise<string> {
  const r = await submit(object);
  if (r.outcome !== 'demandee') throw new Error(JSON.stringify(r));
  return r.requestId;
}
const status = async (documentId: string) => (await run((tx) => listVersions(tx, documentId)))[0]!;

beforeAll(async () => {
  container = await new PostgreSqlContainer(PG_IMAGE).start();
  const uri = container.getConnectionUri();
  await applyMigrations(uri);
  admin = postgres(uri, { max: 1, onnotice: () => {} });
  await admin`CREATE ROLE circuits_app LOGIN PASSWORD 'circuits_app_test'`;
  await admin`GRANT toron_app TO circuits_app`;
  app = createDb(`postgres://circuits_app:circuits_app_test@${container.getHost()}:${container.getMappedPort(5432)}/${container.getDatabase()}`);
  await admin`INSERT INTO tenants (id, name, slug) VALUES (${T}, 'Circuits', ${SLUG}), (${OTHER}, 'Autre', 'autre-circuits')`;
  for (const [id, name, role] of [
    [DIRECTION, 'Ada', 'direction'], [RSSI, 'Bao', 'rssi'], [PILOT, 'Cléo', 'pilote'], [AUTHOR, 'Dan', 'contributeur'], [READER, 'Eve', 'lecteur'],
  ] as const) {
    await admin`INSERT INTO users (id, name, email) VALUES (${id}, ${name}, ${`${name.toLowerCase().replace('é', 'e')}@circuits.example`})`;
    await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${T}, ${id}, ${role})`;
  }
  await admin`INSERT INTO users (id, name, email) VALUES (${STRANGER}, 'Fay', 'fay@autre.example')`;
  await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${OTHER}, ${STRANGER}, 'direction')`;
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
  await container?.stop();
});

beforeEach(async () => {
  await admin`DELETE FROM approval_circuits`;
  await admin`UPDATE approval_requests SET status = 'retiree', closed_at = now() WHERE status = 'en_cours'`;
  await admin`DELETE FROM notifications`;
  processId = await run((tx) => createProcess(tx, { tenantId: T, family: 'support', name: 'Gérer les accès', pilotUserId: PILOT }));
});

describe('choix et enregistrement du circuit', () => {
  it('sans circuit, la soumission revient à la règle par rôle', async () => {
    const d = await draft();
    expect(await submit(d.object)).toEqual({ outcome: 'sans_circuit' });
    expect(await run((tx) => versionNeedsCircuit(tx, d.object.versionId))).toBe(false);
  });

  it('un seul circuit par cible : enregistrer remplace, et garde l’ancien pour le journal', async () => {
    const first = await saveCircuit(PILOT_THEN_DIRECTION);
    const again = await saveCircuit([PILOT_THEN_DIRECTION[1]!]);
    expect(first.previous).toBeNull();
    expect(again).toMatchObject({ id: first.id, previous: [{ label: 'Relecture' }, { label: 'Approbation' }] });
    expect(await run(listApprovalCircuits)).toHaveLength(1);
  });

  it('le circuit du processus passe avant celui du type et le défaut', async () => {
    await saveCircuit([step('Défaut', [{ kind: 'membre', userId: RSSI }])]);
    await saveCircuit([step('Type', [{ kind: 'membre', userId: RSSI }])], { documentType: 'procedure' });
    await saveCircuit([step('Processus', [{ kind: 'membre', userId: DIRECTION }])], { processId });
    const inProcess = await draft();
    const outside = await draft({ processId: null });
    await submitted(inProcess.object);
    await submitted(outside.object);
    const labels = async (documentId: string) => (await run((tx) => listApprovalRequests(tx, { documentId }, RSSI)))[0]!.steps.map((s) => s.label);
    expect(await labels(inProcess.documentId)).toEqual(['Processus']);
    expect(await labels(outside.documentId)).toEqual(['Type']);
    await run((tx) => deleteApprovalCircuit(tx, { processId, documentType: null }));
    expect(await run((tx) => processNeedsCircuit(tx, processId))).toBe(true);
  });

  it('ne propose comme valideurs que des membres qui écrivent', async () => {
    const names = (await run(listApproverCandidates)).map((m) => m.name);
    expect(names).toEqual(['Ada', 'Bao', 'Cléo', 'Dan']);
  });
});

describe('parcours d’un document', () => {
  it('pilote, puis direction : la dernière validation publie', async () => {
    await saveCircuit(PILOT_THEN_DIRECTION, { processId });
    const d = await draft();
    const r = await submit(d.object);
    expect(r).toMatchObject({ outcome: 'demandee', waitingFor: ['Cléo'] });
    if (r.outcome !== 'demandee') return;
    expect((await status(d.documentId)).status).toBe('en_revue');

    // Seule la personne dont c'est le tour voit la demande.
    expect(await run((tx) => listMyPendingApprovals(tx, PILOT))).toMatchObject([{ kind: 'document', openId: d.documentId, title: 'Gestion des accès v1.0', stepLabel: 'Relecture' }]);
    expect(await run((tx) => listMyPendingApprovals(tx, DIRECTION))).toEqual([]);
    expect((await run((tx) => listMyWork(tx, PILOT))).find((i) => i.kind === 'validation')).toMatchObject({ id: d.documentId, detail: 'Votre validation est attendue : Relecture' });
    expect((await run((tx) => listMyNotifications(tx, PILOT)))[0]).toMatchObject({ subject: 'document', title: 'À valider : Gestion des accès v1.0', href: `/t/${SLUG}/documents?ouvrir=${d.documentId}` });

    expect(await decide(r.requestId, DIRECTION)).toMatchObject({ ok: false, reason: expect.stringContaining('Votre tour viendra') });
    expect(await decide(r.requestId, PILOT)).toMatchObject({ ok: true, result: 'etape_suivante', waitingFor: ['Ada'] });
    expect(await run((tx) => countUnreadNotifications(tx, DIRECTION))).toBe(1);
    expect(await decide(r.requestId, DIRECTION, 'approuve', 'Conforme.')).toMatchObject({ ok: true, result: 'approuvee' });

    expect(await status(d.documentId)).toMatchObject({ status: 'publie', approvedByName: 'Ada', approvalComment: 'Conforme.' });
    expect((await run((tx) => listMyNotifications(tx, AUTHOR)))[0]?.title).toBe('Validé : Gestion des accès v1.0');
    const [view] = await run((tx) => listApprovalRequests(tx, { documentId: d.documentId }, AUTHOR));
    expect(view).toMatchObject({ status: 'approuvee', myTurn: false, requestedByName: 'Dan', steps: [{ state: 'faite', approvers: [{ name: 'Cléo', decision: 'approuve' }] }, { state: 'faite' }] });
  });

  it('un refus motivé rend le document à son auteur, qui peut soumettre à nouveau', async () => {
    await saveCircuit(PILOT_THEN_DIRECTION, { processId });
    const d = await draft();
    const first = await submitted(d.object);
    expect(await decide(first, PILOT, 'refuse', 'Le délai de retrait manque.')).toMatchObject({ ok: true, result: 'refusee' });
    expect(await status(d.documentId)).toMatchObject({ status: 'brouillon', approvalComment: 'Le délai de retrait manque.' });
    expect((await run((tx) => listMyNotifications(tx, AUTHOR)))[0]?.title).toBe('Refusé, à reprendre : Gestion des accès v1.0');
    expect(await decide(first, PILOT)).toMatchObject({ ok: false, reason: expect.stringContaining('déjà tranchée') });
    await submitted(d.object);
    expect((await run((tx) => listApprovalRequests(tx, { documentId: d.documentId }, PILOT))).map((r) => r.status)).toEqual(['en_cours', 'refusee']);
  });

  it('« tous » attend chaque valideur', async () => {
    await saveCircuit([step('Comité', [{ kind: 'membre', userId: RSSI }, { kind: 'membre', userId: DIRECTION }], 'tous')]);
    const d = await draft();
    const id = await submitted(d.object);
    expect(await decide(id, RSSI)).toMatchObject({ ok: true, result: 'etape_en_cours', waitingFor: ['Ada'] });
    expect(await decide(id, RSSI)).toMatchObject({ ok: false, reason: expect.stringContaining('déjà validé') });
    expect((await status(d.documentId)).status).toBe('en_revue');
    expect(await decide(id, DIRECTION)).toMatchObject({ ok: true, result: 'approuvee' });
  });

  it('deux validations simultanées de « un » : une seule publie', async () => {
    await saveCircuit([step('Visa', [{ kind: 'membre', userId: RSSI }, { kind: 'membre', userId: DIRECTION }])]);
    const d = await draft();
    const id = await submitted(d.object);
    const results = await Promise.all([decide(id, RSSI), decide(id, DIRECTION)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await status(d.documentId)).status).toBe('publie');
  });

  it('retirer la demande rend le brouillon modifiable', async () => {
    await saveCircuit(PILOT_THEN_DIRECTION);
    const d = await draft();
    const id = await submitted(d.object);
    expect(await run((tx) => findOpenRequest(tx, d.object))).toEqual({ id, requestedBy: AUTHOR });
    expect(await run((tx) => withdrawApproval(tx, id, null))).toEqual(d.object);
    expect((await status(d.documentId)).status).toBe('brouillon');
    expect(await run((tx) => withdrawApproval(tx, id, null))).toBeNull();
  });

  it('refuse la soumission quand un valideur nommé ne peut pas lire le document', async () => {
    await saveCircuit([step('Comité', [{ kind: 'membre', userId: PILOT }, { kind: 'membre', userId: DIRECTION }], 'tous')]);
    const d = await draft({ classification: 'restreint' });
    expect(await submit(d.object)).toMatchObject({ outcome: 'impossible', reason: expect.stringMatching(/Cléo .* document classifié/) });
    expect((await status(d.documentId)).status).toBe('brouillon');
  });

  it('relit les droits au moment de trancher', async () => {
    await saveCircuit([step('Visa', [{ kind: 'membre', userId: RSSI }])]);
    const d = await draft();
    const id = await submitted(d.object);
    await admin`UPDATE memberships SET role = 'lecteur' WHERE user_id = ${RSSI}`;
    try {
      expect(await decide(id, RSSI)).toMatchObject({ ok: false, reason: expect.stringContaining('Vos droits') });
    } finally {
      await admin`UPDATE memberships SET role = 'rssi' WHERE user_id = ${RSSI}`;
    }
  });
});

describe('fiche processus', () => {
  it('suit le même circuit et devient approuvée', async () => {
    await saveCircuit([step('Approbation', [{ kind: 'role', role: 'direction' }])], { processId });
    const object: ApprovalObject = { kind: 'processus', processId };
    const r = await submit(object, PILOT);
    if (r.outcome !== 'demandee') throw new Error(JSON.stringify(r));
    expect((await run((tx) => getProcess(tx, processId)))?.workflow).toBe('relecture');
    expect((await run((tx) => listMyWork(tx, DIRECTION))).find((i) => i.kind === 'validation')).toMatchObject({ id: processId, path: '/processus' });
    // Définition figée pendant la validation, indicateurs libres.
    await expect(run((tx) => updateProcess(tx, processId, { name: 'Autre nom' }))).rejects.toMatchObject({ cause: { message: 'validation_en_cours' } });
    await expect(run((tx) => setProcessWorkflow(tx, processId, 'publie'))).rejects.toMatchObject({ cause: { message: 'validation_en_cours' } });
    await run((tx) => updateProcess(tx, processId, { kpis: [{ label: 'Délai', actual: '2 j', target: '1 j', tone: 'warn' }] }));
    expect(await decide(r.requestId, DIRECTION)).toMatchObject({ ok: true, result: 'approuvee' });
    expect((await run((tx) => getProcess(tx, processId)))?.workflow).toBe('approuve');
  });
});

describe('garde-fous en base', () => {
  let open: { id: string; versionId: string };
  beforeEach(async () => {
    await saveCircuit(PILOT_THEN_DIRECTION);
    const d = await draft();
    open = { id: await submitted(d.object), versionId: d.object.versionId };
  });

  it('ni publication ni changement de contenu pendant la validation', async () => {
    await expect(run((tx) => publishVersion(tx, open.versionId))).rejects.toMatchObject({ cause: { message: 'validation_en_cours' } });
    await expect(run((tx) => tx.execute(sql`UPDATE document_versions SET body = '<p>Autre</p>' WHERE id = ${open.versionId}`))).rejects.toMatchObject({ cause: { message: 'validation_en_cours' } });
  });

  it('une décision vient d’un valideur désigné à cette étape, une seule fois, et un refus se motive', async () => {
    const insert = (userId: string, stepIndex: number, decision = 'approuve') =>
      run((tx) => tx.execute(sql`INSERT INTO approval_decisions (tenant_id, request_id, step_index, user_id, decision) VALUES (${T}, ${open.id}, ${stepIndex}, ${userId}, ${decision})`));
    await expect(insert(RSSI, 0)).rejects.toMatchObject({ cause: { message: 'valideur_non_designe' } });
    await expect(insert(DIRECTION, 0)).rejects.toMatchObject({ cause: { message: 'valideur_non_designe' } });
    await expect(insert(PILOT, 0, 'refuse')).rejects.toMatchObject({ cause: { constraint_name: 'approval_decisions_reason' } });
    await insert(PILOT, 0);
    await expect(insert(PILOT, 0)).rejects.toMatchObject({ cause: { constraint_name: 'approval_decisions_once' } });
  });

  it('une décision ne se modifie ni ne s’efface, une demande close ne se rouvre pas', async () => {
    await decide(open.id, PILOT, 'refuse', 'À revoir');
    for (const q of [sql`UPDATE approval_decisions SET decision = 'approuve'`, sql`DELETE FROM approval_decisions`, sql`DELETE FROM approval_requests`, sql`UPDATE approval_requests SET steps = '[{}]'`]) {
      await expect(run((tx) => tx.execute(q))).rejects.toMatchObject({ cause: { code: '42501' } });
    }
    await expect(run((tx) => tx.execute(sql`UPDATE approval_requests SET status = 'en_cours', closed_at = NULL WHERE id = ${open.id}`)))
      .rejects.toMatchObject({ cause: { message: 'demande_validation_close' } });
  });
});

describe('isolation entre organisations', () => {
  it('une autre organisation ne voit ni ne touche circuits, demandes et décisions', async () => {
    await saveCircuit(PILOT_THEN_DIRECTION, { processId });
    const d = await draft();
    const id = await submitted(d.object);
    await decide(id, PILOT);
    for (const table of ['approval_circuits', 'approval_requests', 'approval_decisions']) {
      const [row] = (await run((tx) => tx.execute(sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`), OTHER)) as unknown as { n: number }[];
      expect(row!.n, table).toBe(0);
    }
    expect(await run((tx) => listApprovalRequests(tx, { documentId: d.documentId }, STRANGER), OTHER)).toEqual([]);
    expect(await run((tx) => withdrawApproval(tx, id, null), OTHER)).toBeNull();
    expect(await run((tx) => decideApproval(tx, { tenantId: OTHER, slug: 'x', requestId: id, userId: STRANGER, decision: 'approuve', comment: null }), OTHER)).toMatchObject({ ok: false });
    expect(await run((tx) => deleteApprovalCircuit(tx, { processId, documentType: null }), OTHER)).toBeNull();
    expect((await status(d.documentId)).status).toBe('en_revue');
  });

  it('un circuit ou une demande ne peut pas viser l’objet d’une autre organisation', async () => {
    const steps = PILOT_THEN_DIRECTION;
    await expect(run((tx) => saveApprovalCircuit(tx, { tenantId: OTHER, processId, documentType: null, steps, authorMayApprove: false, updatedBy: STRANGER }), OTHER))
      .rejects.toMatchObject({ cause: { constraint_name: 'approval_circuits_process_fk' } });
    await expect(run((tx) => tx.execute(sql`INSERT INTO approval_requests (tenant_id, process_id, steps, requested_by) VALUES (${OTHER}, ${processId}, '[{}]', ${STRANGER})`), OTHER))
      .rejects.toMatchObject({ cause: { constraint_name: 'approval_requests_process_fk' } });
    await expect(run((tx) => saveApprovalCircuit(tx, { tenantId: T, processId: null, documentType: null, steps, authorMayApprove: false, updatedBy: STRANGER }), OTHER))
      .rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('export des données', () => {
  it('omet les validations d’un document classifié que la personne ne peut pas ouvrir', async () => {
    await saveCircuit([step('Visa', [{ kind: 'membre', userId: DIRECTION }])]);
    const d = await draft({ classification: 'restreint' });
    const id = await submitted(d.object);
    await decide(id, DIRECTION, 'refuse', 'Mentionne le projet confidentiel');
    const seen = async (userId: string, role: 'direction' | 'lecteur') => {
      const out = await run((tx) => exportTenantData(tx, { access: { role, custom: null }, userId }));
      return { request: out.tables['approval_requests']!.some((r) => r['id'] === id), decision: out.tables['approval_decisions']!.some((r) => r['request_id'] === id) };
    };
    expect(await seen(READER, 'lecteur')).toEqual({ request: false, decision: false });
    expect(await seen(DIRECTION, 'direction')).toEqual({ request: true, decision: true });
  });
});
