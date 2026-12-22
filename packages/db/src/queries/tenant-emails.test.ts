import { randomBytes, randomUUID } from 'node:crypto';

import { TENANT_EMAIL_QUOTAS } from '@toron/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../client.ts';
import { withTenant } from '../tenant.ts';
import { startTestDatabase, type TestDatabase } from '../testing.ts';
import { claimNextEmail, enqueueDigestEmail, enqueueInvitationEmail, markEmailFailed, markEmailSent } from './email-outbox.ts';
import { createInvitation, listInvitations, revokeInvitation } from './invitations.ts';
import { getOrganisationProfile, setWeeklyDigest } from './organisation.ts';

let pg: TestDatabase<'app' | 'mail'>;
let app: DbHandle;
let mail: DbHandle;
const id = { a: '', b: '', owner: '', leo: '' };
const CLAIM = { leaseSeconds: 120, minMarginSeconds: 300, maxAttempts: 6 };

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app', 'mail'] });
  app = createDb(pg.uris.app);
  mail = createDb(pg.uris.mail);
  const tenants = await pg.admin<{ id: string }[]>`INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane'), ('Autre SAS', 'autre') RETURNING id`;
  const users = await pg.admin<{ id: string }[]>`INSERT INTO users (email, name) VALUES ('Claire@meridiane.example', 'Claire'), ('leo@autre.example', 'Léo') RETURNING id`;
  Object.assign(id, { a: tenants[0]!.id, b: tenants[1]!.id, owner: users[0]!.id, leo: users[1]!.id });
  await pg.admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${id.a}, ${id.owner}, 'owner'), (${id.b}, ${id.leo}, 'owner')`;
});

afterAll(async () => {
  await app?.close();
  await mail?.close();
  await pg?.stop();
});

beforeEach(async () => {
  await pg.admin`DELETE FROM email_outbox`;
  await pg.admin`DELETE FROM invitations`;
});

const code = (p: Promise<unknown>) => p.then(() => null, (e: { cause?: { code?: string }; code?: string }) => e.cause?.code ?? e.code);
const invite = (tenantId: string, email: string) =>
  withTenant(app.db, tenantId, (tx) => createInvitation(tx, { tenantId, email, role: 'lecteur', invitedBy: tenantId === id.a ? id.owner : id.leo }));
const send = (tenantId: string, invitationId: string, over: { secretBox?: Uint8Array } = {}) =>
  withTenant(app.db, tenantId, (tx) => enqueueInvitationEmail(tx, {
    id: randomUUID(), invitationId, params: { organisation: 'Meridiane Logistics' }, secretBox: over.secretBox ?? randomBytes(64), secretKeyId: 'k0a1b2c3d', correlationId: randomUUID(),
  }));
const digest = (tenantId: string, userId: string) =>
  withTenant(app.db, tenantId, (tx) => enqueueDigestEmail(tx, { id: randomUUID(), userId, params: { slug: 'meridiane', enRetard: 1, sousSeptJours: 0 }, correlationId: randomUUID() }));

describe('e-mail d’invitation', () => {
  it('part à l’adresse de l’invitation, et l’écran suit son état sans voir l’adresse ni le secret', async () => {
    const inv = await invite(id.a, 'Nora@Meridiane.example');
    const status = async () => (await withTenant(app.db, id.a, listInvitations))[0]!.emailStatus;
    await expect(status()).resolves.toBeNull();
    await expect(send(id.a, inv.id)).resolves.toBe('mis_en_file');
    await expect(status()).resolves.toBe('a_envoyer');
    const row = (await claimNextEmail(mail.db, CLAIM))!;
    expect(row).toMatchObject({ kind: 'invitation', recipient: 'nora@meridiane.example', params: { organisation: 'Meridiane Logistics' } });
    await markEmailSent(mail.db, row.id, row.leaseToken, null);
    await expect(status()).resolves.toBe('envoye');

    for (const column of ['recipient', 'secret_box', 'params', 'id', '*']) {
      await expect(pg.admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE toron_app`;
        await tx`SELECT set_config('app.tenant_id', ${id.a}, true)`;
        await tx.unsafe(`SELECT ${column} FROM email_outbox`);
      })).rejects.toThrow(/permission denied/);
    }
  });

  it('un échec reste visible', async () => {
    const inv = await invite(id.a, 'nora@meridiane.example');
    await send(id.a, inv.id);
    const row = (await claimNextEmail(mail.db, CLAIM))!;
    await markEmailFailed(mail.db, row.id, row.leaseToken, 'REFUS_FOURNISSEUR', null);
    await expect(withTenant(app.db, id.a, listInvitations)).resolves.toMatchObject([{ emailStatus: 'echec' }]);
  });

  it('refuse l’invitation d’une autre organisation, révoquée, ou sans jeton scellé', async () => {
    const inv = await invite(id.a, 'nora@meridiane.example');
    await expect(code(send(id.b, inv.id))).resolves.toBe('22023');
    await withTenant(app.db, id.a, (tx) => revokeInvitation(tx, inv.id));
    await expect(code(send(id.a, inv.id))).resolves.toBe('22023');
    const [n] = await pg.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM email_outbox`;
    expect(n).toEqual({ n: 0 });
  });

  it('plafonne les envois à une même adresse, dans une organisation puis toutes confondues', async () => {
    const attempt = async (tenantId: string) => send(tenantId, (await invite(tenantId, 'max@exemple.example')).id);
    for (let i = 0; i < TENANT_EMAIL_QUOTAS.invitationParAdresse; i += 1) await expect(attempt(id.a)).resolves.toBe('mis_en_file');
    await expect(attempt(id.a)).resolves.toBe('quota_destinataire');
    for (let i = 0; i < TENANT_EMAIL_QUOTAS.invitationParAdresseToutesOrganisations - TENANT_EMAIL_QUOTAS.invitationParAdresse; i += 1) {
      await expect(attempt(id.b)).resolves.toBe('mis_en_file');
    }
    const [c] = await pg.admin<{ id: string }[]>`INSERT INTO tenants (name, slug) VALUES ('Troisième', ${`t-${randomUUID()}`}) RETURNING id`;
    const [inv] = await pg.admin<{ id: string }[]>`
      INSERT INTO invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
      VALUES (${c!.id}, 'max@exemple.example', 'lecteur', ${randomBytes(32).toString('hex')}, ${id.leo}, now() + interval '1 day') RETURNING id`;
    await expect(send(c!.id, inv!.id)).resolves.toBe('quota_destinataire');
  });

  it('plafonne les envois d’une organisation', async () => {
    const seed = await invite(id.a, 'premiere@exemple.example');
    await pg.admin`
      INSERT INTO email_outbox (id, tenant_id, kind, invitation_id, recipient, expires_at, correlation_id)
      SELECT gen_random_uuid(), ${id.a}, 'invitation', ${seed.id}, 'p' || n || '@exemple.example', now() + interval '1 day', gen_random_uuid()
      FROM generate_series(1, ${TENANT_EMAIL_QUOTAS.invitationParOrganisation}::int) n`;
    await expect(send(id.a, seed.id)).resolves.toBe('quota_organisation');
  });
});

describe('récapitulatif hebdomadaire', () => {
  it('part une fois à l’adresse du compte, jamais deux dans la semaine', async () => {
    await expect(digest(id.a, id.owner)).resolves.toBe('mis_en_file');
    await expect(digest(id.a, id.owner)).resolves.toBe('deja_envoye');
    await expect(claimNextEmail(mail.db, CLAIM)).resolves.toMatchObject({ kind: 'rappel_echeances', recipient: 'claire@meridiane.example' });
    await pg.admin`UPDATE email_outbox SET created_at = now() - interval '7 days'`;
    await expect(digest(id.a, id.owner)).resolves.toBe('mis_en_file');
  });

  it('sans service mail, un récapitulatif jamais parti est remplacé, pas empilé', async () => {
    for (let week = 0; week < 3; week += 1) {
      await expect(digest(id.a, id.owner)).resolves.toBe('mis_en_file');
      await pg.admin`UPDATE email_outbox SET created_at = now() - interval '7 days', expires_at = now() - interval '6 days'`;
    }
    const [n] = await pg.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM email_outbox`;
    expect(n).toEqual({ n: 1 });
  });

  it('ne vise que les membres actifs de l’organisation courante, si elle ne l’a pas coupé', async () => {
    await expect(digest(id.a, id.leo)).resolves.toBe('destinataire_absent');
    await withTenant(app.db, id.a, (tx) => setWeeklyDigest(tx, false));
    await expect(digest(id.a, id.owner)).resolves.toBe('destinataire_absent');
    await expect(withTenant(app.db, id.b, getOrganisationProfile)).resolves.toMatchObject({ weeklyDigestEnabled: true });
    await withTenant(app.db, id.a, (tx) => setWeeklyDigest(tx, true));
    await pg.admin`UPDATE memberships SET expires_at = now() - interval '1 day' WHERE user_id = ${id.leo}`;
    await expect(digest(id.b, id.leo)).resolves.toBe('destinataire_absent');
  });
});
