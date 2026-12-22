import { hashScimToken } from '@toron/core';
import { listTenantMemberDetails, listWebhookTargets, withTenant } from '@toron/db';
import { startTestDatabase, type TestDatabase } from '@toron/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetRateLimiterForTests } from './rate-limit';

// Routes appelées sans session : annuaire SCIM, centre de confiance, sondes.

const TOKEN = `trn_scim_${'a'.repeat(40)}`;
const id = { a: '', b: '', owner: '', shared: '', member: '' };
let pg: TestDatabase<'app' | 'auth'>;
let app: typeof import('./db').appDb;

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app', 'auth'] });
  Object.assign(process.env, {
    DATABASE_URL_APP: pg.uris.app, DATABASE_URL_AUTH: pg.uris.auth, TORON_ENV: 'local',
    BETTER_AUTH_SECRET: 'secret-applicatif-de-test-de-32-caracteres', BETTER_AUTH_URL: 'http://localhost:3000',
  });
  ({ appDb: app } = await import('./db'));
  const { admin } = pg;
  const tenants = await admin<{ id: string }[]>`
    INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane'), ('Autre SAS', 'autre') RETURNING id`;
  Object.assign(id, { a: tenants[0]!.id, b: tenants[1]!.id });
  const person = async (key: 'owner' | 'shared' | 'member', name: string, roles: [string, string][]) => {
    const [u] = await admin<{ id: string }[]>`INSERT INTO users (email, name, email_verified) VALUES (${`${key}@meridiane.fr`}, ${name}, true) RETURNING id`;
    id[key] = u!.id;
    for (const [tenant, role] of roles) await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${tenant}, ${u!.id}, ${role})`;
  };
  await person('owner', 'Propriétaire Initial', [[id.a, 'owner']]);
  await person('shared', 'Consultant Partagé', [[id.a, 'lecteur'], [id.b, 'rssi']]);
  await person('member', 'Membre Simple', [[id.a, 'contributeur']]);
  await admin`INSERT INTO scim_tokens (tenant_id, name, token_prefix, token_hash) VALUES (${id.a}, 'Annuaire', ${TOKEN.slice(0, 16)}, ${hashScimToken(TOKEN)})`;
  await admin`INSERT INTO trust_center_configs (tenant_id, enabled) VALUES (${id.a}, true)`;
});
afterAll(async () => {
  const { appDb, authDb } = await import('./db');
  await appDb().close();
  await authDb().close();
  await pg?.stop();
});
beforeEach(() => { resetRateLimiterForTests(); });

const members = () => withTenant(app().db, id.a, (tx) => listTenantMemberDetails(tx));
const byId = async (userId: string) => (await members()).find((m) => m.userId === userId);

async function scim(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown) {
  const req = new Request(`http://localhost:3000/api/scim/v2/Users${path}`, {
    method, headers: { authorization: `Bearer ${TOKEN}` }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  if (!path || path.startsWith('?')) {
    const route = await import('../app/api/scim/v2/Users/route');
    return method === 'POST' ? route.POST(req) : route.GET(req);
  }
  const route = await import('../app/api/scim/v2/Users/[id]/route');
  return route[method as 'GET' | 'PATCH' | 'PUT' | 'DELETE'](req, { params: Promise.resolve({ id: path.slice(1) }) });
}

async function trail(action: string) {
  const rows = await pg.admin<{ after: Record<string, unknown> }[]>`SELECT after FROM audit_log WHERE tenant_id = ${id.a} AND action = ${action}`;
  return rows.map((r) => r.after);
}

describe('annuaire SCIM', () => {
  it('ne renomme pas une personne qui appartient aussi à une autre organisation', async () => {
    const res = await scim('PATCH', `/${id.shared}`, { Operations: [{ op: 'replace', path: 'displayName', value: 'Nom Usurpé' }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ displayName: 'Consultant Partagé' });
    expect(await trail('scim.user_renamed')).toEqual([]);
  });

  it('renomme un membre propre à l’organisation et le journalise', async () => {
    const res = await scim('PATCH', `/${id.member}`, { Operations: [{ op: 'Replace', value: { displayName: 'Membre Renommé' } }] });
    expect(await res.json()).toMatchObject({ displayName: 'Membre Renommé' });
    expect(await trail('scim.user_renamed')).toEqual([expect.objectContaining({ from: 'Membre Simple', to: 'Membre Renommé' })]);
  });

  it('désactive, réactive et change de rôle en laissant une trace, par PATCH comme par PUT', async () => {
    const off = await scim('PATCH', `/${id.member}`, { Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
    expect(await off.json()).toMatchObject({ active: false });
    const on = await scim('PUT', `/${id.member}`, { active: true, roles: [{ value: 'lecteur' }] });
    expect(await on.json()).toMatchObject({ active: true, roles: [{ value: 'lecteur' }] });
    expect(await trail('scim.user_deactivated')).toHaveLength(1);
    expect(await trail('scim.user_reactivated')).toHaveLength(1);
    expect(await trail('scim.role_changed')).toEqual([expect.objectContaining({ from: 'contributeur', to: 'lecteur' })]);
  });

  it('ne touche jamais au propriétaire et n’attribue jamais ce rôle', async () => {
    await scim('PATCH', `/${id.owner}`, { Operations: [{ op: 'replace', value: { active: false, roles: [{ value: 'lecteur' }] } }] });
    expect(await byId(id.owner)).toMatchObject({ role: 'owner', expiresAt: null });
    expect((await scim('DELETE', `/${id.owner}`)).status).toBe(403);
    await scim('PATCH', `/${id.member}`, { Operations: [{ op: 'replace', path: 'roles', value: [{ value: 'owner' }] }] });
    expect((await byId(id.member))?.role).toBe('lecteur');
  });

  it('crée un compte à l’adresse non vérifiée, puis rend le membre existant sans le modifier', async () => {
    const created = await scim('POST', '', { userName: 'Nouveau@Meridiane.fr', displayName: 'Nouvelle Personne', roles: [{ value: 'owner' }] });
    expect(created.status).toBe(201);
    const user = await created.json() as { id: string };
    expect(user).toMatchObject({ userName: 'nouveau@meridiane.fr', roles: [{ value: 'lecteur' }] });
    const [row] = await pg.admin<{ email_verified: boolean }[]>`SELECT email_verified FROM users WHERE id = ${user.id}`;
    expect(row!.email_verified).toBe(false);

    const again = await scim('POST', '', { userName: 'shared@meridiane.fr', displayName: 'Nom Usurpé', roles: [{ value: 'rssi' }] });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ id: id.shared, displayName: 'Consultant Partagé', roles: [{ value: 'lecteur' }] });
  });

  it('refuse un corps mal formé, démesuré, ou un identifiant étranger à l’organisation', async () => {
    expect((await scim('POST', '', '{')).status).toBe(400);
    expect((await scim('POST', '', { userName: 'pas-une-adresse' })).status).toBe(400);
    expect((await scim('POST', '', { userName: 'x@y.fr', displayName: { $ne: 1 } })).status).toBe(400);
    expect((await scim('POST', '', { userName: 'x@y.fr', note: 'x'.repeat(300_000) })).status).toBe(413);
    expect((await scim('PATCH', `/${id.member}`, { Operations: Array.from({ length: 51 }, () => ({ op: 'replace', value: {} })) })).status).toBe(400);
    expect((await scim('GET', '/pas-un-uuid')).status).toBe(404);
    expect((await scim('GET', `/${id.a}`)).status).toBe(404);
  });

  it('retire de l’organisation sans toucher à l’autre appartenance', async () => {
    expect((await scim('DELETE', `/${id.shared}`)).status).toBe(204);
    expect(await byId(id.shared)).toBeUndefined();
    const kept = await pg.admin<{ tenant_id: string }[]>`SELECT tenant_id FROM memberships WHERE user_id = ${id.shared}`;
    expect(kept.map((m) => m.tenant_id)).toEqual([id.b]);
  });
});

describe('demande au centre de confiance', () => {
  const ask = async (body: unknown) => {
    const { POST } = await import('../app/api/trust/[slug]/request/route');
    return POST(new Request('http://localhost:3000/api/trust/meridiane/request', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ slug: 'meridiane' }) });
  };
  const valid = { name: 'Camille Prospect', email: 'Camille@Client.fr', company: 'Client SA', ndaAccepted: true };

  it('enregistre une demande complète', async () => {
    expect((await ask(valid)).status).toBe(201);
    const [row] = await pg.admin<{ email: string }[]>`SELECT requester_email AS email FROM trust_access_requests WHERE tenant_id = ${id.a}`;
    expect(row!.email).toBe('camille@client.fr');
  });

  it('refuse vite et clairement ce qui n’est pas conforme', async () => {
    const start = performance.now();
    for (const bad of [{ email: `${'!@'.repeat(6_000)}` }, { email: 'a@b' }, { name: 'x' }, { company: 'x'.repeat(141) }, { reason: 'x'.repeat(501) }, { ndaAccepted: 'true' }, { name: { a: 1 } }]) {
      const res = await ask({ ...valid, ...bad });
      expect(res.status).toBe(400);
      expect((await res.json() as { error: string }).error).toMatch(/^[A-ZN]/);
    }
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe('sondes publiques', () => {
  it('ne disent rien de la version, de la durée de marche ni de la cause d’une panne', async () => {
    const health = await (await import('../app/api/health/route')).GET();
    expect(Object.keys(await health.json() as object).sort()).toEqual(['service', 'status', 'timestamp']);

    const { appDb } = await import('./db');
    const spy = vi.spyOn(appDb().db, 'execute').mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    const ready = await (await import('../app/api/ready/route')).GET();
    spy.mockRestore();
    expect(ready.status).toBe(503);
    expect(await ready.text()).not.toMatch(/10\.0\.0\.5|ECONNREFUSED/);
  });
});

describe('webhooks', () => {
  it('signe avec le secret déchiffré, ou avec un ancien secret resté en clair', async () => {
    const { encryptIntegrationSecret } = await import('@toron/integrations');
    const { signWebhookPayload } = await import('@toron/core');
    const { createServer } = await import('node:http');
    const { sendTestWebhook } = await import('./webhooks');
    const received: { signature: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => { body += c.toString(); });
      req.on('end', () => { received.push({ signature: String(req.headers['x-toron-signature-256']), body }); res.end('ok'); });
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/toron`;
    const secret = `whsec_${'c'.repeat(48)}`;
    for (const stored of [encryptIntegrationSecret(secret, process.env.BETTER_AUTH_SECRET!), secret]) {
      await pg.admin`INSERT INTO webhooks (tenant_id, name, url, secret, events) VALUES (${id.a}, 'SIEM', ${url}, ${stored}, ARRAY['*'])`;
    }
    const targets = await withTenant(app().db, id.a, (tx) => listWebhookTargets(tx));
    for (const target of targets) expect(await sendTestWebhook(id.a, target)).toMatchObject({ ok: true, statusCode: 200 });
    server.close();
    expect(received).toHaveLength(2);
    for (const r of received) {
      const timestamp = /t=(\d+)/.exec(r.signature)![1]!;
      expect(r.signature).toBe(signWebhookPayload(secret, timestamp, r.body));
    }
  });
});
