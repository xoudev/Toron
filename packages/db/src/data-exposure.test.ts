import type { Access } from '@toron/core';
import { eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from './client.ts';
import { listCalendarEvents } from './queries/calendar.ts';
import { listContinuityActivities } from './queries/continuity.ts';
import { CLASSIFIED_DOCUMENT_TITLE, listUnreadableDocumentIds } from './queries/documents.ts';
import { listPbcRequests } from './queries/enterprise-suite.ts';
import { createWebhookRecord, listWebhookTargets, listWebhooks } from './queries/integrations.ts';
import { renameManagedUser } from './queries/sso.ts';
import { exportTenantData, isSecretColumn } from './queries/tenant-export.ts';
import { listMyWork } from './queries/work.ts';
import * as schema from './schema/index.ts';
import { withTenant } from './tenant.ts';
import { startTestDatabase, type TestDatabase } from './testing.ts';

let pg: TestDatabase<'app' | 'auth'>;
let app: DbHandle;
let auth: DbHandle;
let admin: postgres.Sql;
const id = { a: '', b: '', rssi: '', lecteur: '', partage: '', secretDoc: '', openDoc: '' };

const SEALED = `v1:${'chiffre'.repeat(4)}`;
const KEY_HASH = 'ab'.repeat(32);

const access = (role: Access['role']): Access => ({ role, custom: null });
const rssi = () => ({ access: access('rssi'), userId: id.rssi });
const lecteur = () => ({ access: access('lecteur'), userId: id.lecteur });

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app', 'auth'] });
  app = createDb(pg.uris.app);
  auth = createDb(pg.uris.auth);
  admin = postgres(pg.adminUri, { max: 1, onnotice: () => {} });
  const tenants = await admin<{ id: string }[]>`
    INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane'), ('Autre SAS', 'autre') RETURNING id`;
  const users = await admin<{ id: string }[]>`
    INSERT INTO users (email, name) VALUES ('antoine@meridiane.example', 'Antoine'), ('lea@meridiane.example', 'Léa'), ('sam@conseil.example', 'Sam')
    RETURNING id`;
  Object.assign(id, { a: tenants[0]!.id, b: tenants[1]!.id, rssi: users[0]!.id, lecteur: users[1]!.id, partage: users[2]!.id });
  await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES
    (${id.a}, ${id.rssi}, 'rssi'), (${id.a}, ${id.lecteur}, 'lecteur'), (${id.a}, ${id.partage}, 'lecteur'), (${id.b}, ${id.partage}, 'owner')`;
  const docs = await admin<{ id: string }[]>`
    INSERT INTO documents (tenant_id, type, title, classification, review_due, acknowledgement_required) VALUES
      (${id.a}, 'pca_pra', 'Plan de crise rançongiciel', 'restreint', '2027-03-01', true),
      (${id.a}, 'charte', 'Charte informatique', 'interne', '2027-03-01', true)
    RETURNING id`;
  Object.assign(id, { secretDoc: docs[0]!.id, openDoc: docs[1]!.id });
  for (const doc of [id.secretDoc, id.openDoc]) {
    await admin`INSERT INTO document_versions (tenant_id, document_id, semver, status, body, published_at)
      VALUES (${id.a}, ${doc}, '1.0', 'publie', '<p>Contenu réservé</p>', now())`;
  }
  await admin`INSERT INTO continuity_activities (tenant_id, name, criticality, rto_hours, rpo_hours, plan_document_id, assessed_on)
    VALUES (${id.a}, 'Préparation de commandes', 4, 4, 1, ${id.secretDoc}, '2026-11-01')`;
  await admin`INSERT INTO pbc_requests (tenant_id, code, title, document_id) VALUES (${id.a}, 'PBC-01', 'Plan de continuité', ${id.secretDoc})`;
});

afterAll(async () => {
  await app?.close();
  await auth?.close();
  await admin?.end();
  await pg?.stop();
});

describe('erreurs de requête', () => {
  const failure = (p: Promise<unknown>) => p.then(() => { throw new Error('une erreur était attendue'); }, (e: Error & { cause?: Error & { code?: string } }) => e);
  /** Tout ce qu'un journal pourrait écrire de l'erreur. */
  const printed = (e: Error & { cause?: Error }) =>
    [e.message, e.stack, JSON.stringify(e), JSON.stringify(e, Object.getOwnPropertyNames(e)), String(e.cause?.message), e.cause?.stack, JSON.stringify(e.cause, Object.getOwnPropertyNames(e.cause ?? {}))].join('\n');

  it('taisent les paramètres et la ligne en conflit, et gardent le code', async () => {
    const err = await failure(auth.db.insert(schema.users).values({ email: 'lea@meridiane.example', name: 'Nom confidentiel' }));
    expect(printed(err)).not.toMatch(/lea@meridiane|Nom confidentiel/);
    expect(err.message).toMatch(/^Failed query: insert into "users"/);
    expect(err.cause?.code).toBe('23505');
  });

  it('taisent la valeur refusée par un type', async () => {
    const err = await failure(auth.db.execute(sql`SELECT ${'jean.dupont@exemple.fr'}::inet`));
    expect(printed(err)).not.toContain('jean.dupont');
    expect(err.cause?.code).toBe('22P02');
    expect(err.cause?.message).toBe('invalid input syntax for type inet');
  });

  it('valent aussi dans une transaction d’organisation', async () => {
    const err = await failure(withTenant(app.db, id.a, (tx) => tx.update(schema.documents).set({ classification: 'Valeur secrète' }).where(eq(schema.documents.id, id.openDoc))));
    expect(printed(err)).not.toContain('Valeur secrète');
  });
});

describe('documents classifiés', () => {
  it('identifie ceux que la personne ne peut pas ouvrir', async () => {
    expect([...(await withTenant(app.db, id.a, (tx) => listUnreadableDocumentIds(tx, lecteur())))]).toEqual([id.secretDoc]);
    expect((await withTenant(app.db, id.a, (tx) => listUnreadableDocumentIds(tx, rssi()))).size).toBe(0);
    expect((await withTenant(app.db, id.b, (tx) => listUnreadableDocumentIds(tx, lecteur()))).size).toBe(0);
  });

  it('tait leur titre dans le calendrier, la continuité, les demandes d’audit et « Mon travail »', async () => {
    const titles = (reader: ReturnType<typeof rssi>) => withTenant(app.db, id.a, async (tx) => ({
      calendrier: (await listCalendarEvents(tx, { slug: 'meridiane', today: '2026-12-01', reader })).filter((e) => e.category === 'document').map((e) => e.title),
      continuite: (await listContinuityActivities(tx, '2026-12-01', reader)).map((a) => a.planDocumentTitle),
      audits: (await listPbcRequests(tx, reader)).map((r) => r.documentTitle),
      travail: (await listMyWork(tx, reader.userId)).filter((i) => i.kind === 'lecture').map((i) => i.title).sort(),
    }));
    await expect(titles(lecteur())).resolves.toEqual({
      calendrier: ['Charte informatique'], continuite: [CLASSIFIED_DOCUMENT_TITLE], audits: [CLASSIFIED_DOCUMENT_TITLE], travail: ['Charte informatique'],
    });
    const seen = await titles(rssi());
    expect(seen.calendrier.sort()).toEqual(['Charte informatique', 'Plan de crise rançongiciel']);
    expect(seen).toMatchObject({ continuite: ['Plan de crise rançongiciel'], audits: ['Plan de crise rançongiciel'], travail: ['Charte informatique', 'Plan de crise rançongiciel'] });
  });

  it('les écarte de l’export complet, en le signalant', async () => {
    const qualite = { access: access('resp_qualite'), userId: id.lecteur };
    const partial = await withTenant(app.db, id.a, (tx) => exportTenantData(tx, qualite));
    expect(partial.documentsOmis).toBe(1);
    expect(partial.tables['documents']!.map((d) => d['title'])).toEqual(['Charte informatique']);
    expect(partial.tables['document_versions']!.map((v) => v['document_id'])).toEqual([id.openDoc]);
    expect(partial.counts['documents']).toBe(1);

    const full = await withTenant(app.db, id.a, (tx) => exportTenantData(tx, rssi()));
    expect(full.documentsOmis).toBe(0);
    expect(full.counts['document_versions']).toBe(2);
  });
});

describe('secrets', () => {
  it('le secret d’un webhook ne sort que pour l’envoi, et dans sa seule organisation', async () => {
    await withTenant(app.db, id.a, (tx) => createWebhookRecord(tx, {
      tenantId: id.a, name: 'SIEM', url: 'https://siem.exemple.fr/toron', secret: SEALED, events: ['*'], createdBy: id.rssi,
    }));
    expect(JSON.stringify(await withTenant(app.db, id.a, listWebhooks))).not.toContain(SEALED);
    await expect(withTenant(app.db, id.a, listWebhookTargets)).resolves.toMatchObject([{ name: 'SIEM', signingSecret: SEALED }]);
    await expect(withTenant(app.db, id.b, listWebhookTargets)).resolves.toEqual([]);
  });

  it('l’export complet ne contient aucune colonne de secret', async () => {
    await admin`INSERT INTO api_keys (tenant_id, name, key_prefix, key_hash, scopes) VALUES (${id.a}, 'ERP', 'trn_live_ab', ${KEY_HASH}, ARRAY['read:risks'])`;
    const data = await withTenant(app.db, id.a, (tx) => exportTenantData(tx, rssi()));
    expect(JSON.stringify(data)).not.toMatch(new RegExp(`${SEALED}|${KEY_HASH}`));
    expect(data.tables['webhooks']![0]).toMatchObject({ name: 'SIEM' });

    // Toute colonne future au nom évocateur doit être tranchée : exclue de l'export, ou déclarée sans danger.
    const harmless = new Set(['key_prefix', 'token_prefix', 'step_key', 'template_key', 'catalog_key', 'project_key', 'external_ticket_key']);
    const columns = await admin<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name ~ '(secret|token|password|key|credential)'`;
    const named = columns.filter((c) => data.tables[c.table_name] && !harmless.has(c.column_name));
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter((c) => !isSecretColumn(c.column_name))).toEqual([]);
  });
});

describe('renommage par l’annuaire d’une organisation', () => {
  const nameOf = async (userId: string) => (await admin<{ name: string }[]>`SELECT name FROM users WHERE id = ${userId}`)[0]!.name;

  it('ne touche ni un compte partagé avec une autre organisation, ni un non-membre', async () => {
    await expect(renameManagedUser(auth.db, { tenantId: id.a, userId: id.partage, name: 'Usurpé' })).resolves.toBe(false);
    await expect(renameManagedUser(auth.db, { tenantId: id.b, userId: id.lecteur, name: 'Usurpé' })).resolves.toBe(false);
    expect(await nameOf(id.partage)).toBe('Sam');
    expect(await nameOf(id.lecteur)).toBe('Léa');
  });

  it('renomme une personne qui n’appartient qu’à cette organisation', async () => {
    await expect(renameManagedUser(auth.db, { tenantId: id.a, userId: id.lecteur, name: 'Léa Martin' })).resolves.toBe(true);
    await expect(renameManagedUser(auth.db, { tenantId: id.a, userId: id.lecteur, name: 'Léa Martin' })).resolves.toBe(false);
    expect(await nameOf(id.lecteur)).toBe('Léa Martin');
  });
});
