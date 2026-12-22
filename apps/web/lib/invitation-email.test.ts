import { randomUUID } from 'node:crypto';

import { claimNextEmail, createDb, createInvitation, withTenant, type DbHandle } from '@toron/db';
import { startTestDatabase, type TestDatabase } from '@toron/db/testing';
import { deriveOutboxKey, emailLink, open, parseEmailParams, render } from '@toron/mail';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createOutboxSealer } from './email-outbox.ts';
import { queueInvitationEmail } from './invitation-email.ts';

const SECRET = 'cle-de-test-du-courriel-0123456789abcdef';
const ORIGIN = 'https://toron.exemple.fr';

let pg: TestDatabase<'app' | 'mail'>;
let app: DbHandle;
let mail: DbHandle;

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app', 'mail'] });
  app = createDb(pg.uris.app);
  mail = createDb(pg.uris.mail);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await mail?.close();
  await pg?.stop();
});

async function organisation(name: string): Promise<{ tenantId: string; userId: string }> {
  const [t] = await pg.admin<{ id: string }[]>`INSERT INTO tenants (name, slug) VALUES (${name}, ${`t-${randomUUID()}`}) RETURNING id`;
  const [u] = await pg.admin<{ id: string }[]>`INSERT INTO users (email, name) VALUES (${`${randomUUID()}@exemple.example`}, 'Claire Roussel') RETURNING id`;
  await pg.admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${t!.id}, ${u!.id}, 'owner')`;
  return { tenantId: t!.id, userId: u!.id };
}

/** Le chemin réel du service mail, de la file au message rendu. */
async function deliver() {
  const row = (await claimNextEmail(mail.db, { leaseSeconds: 120, minMarginSeconds: 300, maxAttempts: 6 }))!;
  const key = deriveOutboxKey(SECRET);
  const token = open([key], { id: row.id, kind: 'invitation', keyId: row.secretKeyId! }, row.secretBox!);
  const params = parseEmailParams('invitation', row.params)!;
  const link = emailLink('invitation', ORIGIN, token, { ...params });
  return { row, link, email: render('invitation', { params, link, origin: ORIGIN, now: new Date() }) };
}

const invite = (org: { tenantId: string; userId: string }) => withTenant(app.db, org.tenantId, async (tx) => {
  const inv = await createInvitation(tx, { tenantId: org.tenantId, email: 'nora@exemple.example', role: 'lecteur', invitedBy: org.userId });
  return { inv, delivery: await queueInvitationEmail(tx, inv, org.userId, createOutboxSealer(SECRET)) };
});

describe('e-mail d’invitation, de l’application au message', () => {
  it('porte le lien de l’invitation, scellé en base', async () => {
    const { inv, delivery } = await invite(await organisation('Meridiane Logistics'));
    expect(delivery).toBe('mis_en_file');
    const { row, link, email } = await deliver();
    expect(row.recipient).toBe('nora@exemple.example');
    expect(Buffer.from(row.secretBox!).includes(inv.token)).toBe(false);
    expect(link).toBe(`${ORIGIN}/invitations/${inv.token}`);
    expect(email.subject).toBe('Meridiane Logistics vous invite sur Toron');
    expect(email.text).toContain('Claire Roussel');
  });

  it('tait le nom d’une organisation qui ressemble à un lien', async () => {
    await invite(await organisation('Gagnez sur piege.example'));
    const { email } = await deliver();
    expect(`${email.subject}${email.text}${email.html}`).not.toContain('piege');
  });

  it('sans clé de scellement, ne dépose rien et le dit', async () => {
    const org = await organisation('Sans clé');
    await expect(withTenant(app.db, org.tenantId, async (tx) => {
      const inv = await createInvitation(tx, { tenantId: org.tenantId, email: 'x@exemple.example', role: 'lecteur', invitedBy: org.userId });
      return queueInvitationEmail(tx, inv, org.userId, null);
    })).resolves.toBe('desactive');
  });
});
