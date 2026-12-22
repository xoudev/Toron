import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { revokeSsoSessions, updateMemberRole, upsertCustomRole, upsertTenantSsoConfig, withTenant } from '@toron/db';
import { startTestDatabase, type TestDatabase } from '@toron/db/testing';
import { canEditModule, parseCustomPermissions } from '@toron/core';
import { encryptIntegrationSecret } from '@toron/integrations';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Navigateur simulé : les cookies que Next donnerait aux routes et aux pages.
const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') }),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => { jar.set(name, value); },
  }),
}));

const SECRET = 'secret-applicatif-de-test-de-32-caracteres';
const BASE = 'http://localhost:3000';
const PASSWORD = 'un-mot-de-passe-de-test-long';
const SESSION_COOKIE = 'better-auth.session_token';

let pg: TestDatabase<'app' | 'auth'>;
let idp: Server;
let issuer = '';
/** Adresse que le fournisseur d'identité affirme au prochain échange. */
let asserted = '';
const id = { a: '', b: '' };

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  idp = createServer(async (req, res) => {
    const json = (body: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url === '/.well-known/openid-configuration') {
      return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` });
    }
    if (req.url === '/jwks') return json({ keys: [jwk] });
    const token = await new SignJWT({ email: asserted, email_verified: true, name: 'Personne', nonce: 'n1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience('toron').setSubject('s1')
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    json({ access_token: 'at', token_type: 'Bearer', id_token: token });
  });
  await new Promise<void>((resolve) => { idp.listen(0, '127.0.0.1', resolve); });
  issuer = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;

  pg = await startTestDatabase({ logins: ['app', 'auth'] });
  Object.assign(process.env, {
    DATABASE_URL_APP: pg.uris.app, DATABASE_URL_AUTH: pg.uris.auth, BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: BASE, TORON_ENV: 'local',
  });
  const tenants = await pg.admin<{ id: string }[]>`
    INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane'), ('Autre SAS', 'autre') RETURNING id`;
  Object.assign(id, { a: tenants[0]!.id, b: tenants[1]!.id });
  await configureSso(false);
});

afterAll(async () => {
  const { appDb, authDb } = await import('./db.ts');
  await appDb().close();
  await authDb().close();
  await pg?.stop();
  await new Promise<void>((resolve) => { idp.close(() => resolve()); });
});

beforeEach(() => { jar.clear(); });

async function configureSso(jitProvisioning: boolean) {
  const { appDb } = await import('./db.ts');
  await withTenant(appDb().db, id.a, (tx) => upsertTenantSsoConfig(tx, {
    tenantId: id.a, enabled: true, providerPreset: 'oidc', providerName: 'Annuaire', issuerUrl: issuer, clientId: 'toron',
    clientSecretEnc: encryptIntegrationSecret('secret-client', SECRET), scopes: 'openid email profile', emailDomains: [],
    jitProvisioning, defaultRole: 'lecteur', enforceSso: false,
  }));
}

/** Compte réel, créé par l'API d'inscription, membre des organisations données. */
async function account(email: string, tenants: Record<string, 'owner' | 'contributeur' | 'lecteur'>): Promise<string> {
  const { auth } = await import('./auth.ts');
  const { user } = await auth().api.signUpEmail({ body: { email, password: PASSWORD, name: email.split('@')[0]! } });
  for (const [tenant, role] of Object.entries(tenants)) {
    await pg.admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${tenant}, ${user.id}, ${role})`;
  }
  jar.clear();
  return user.id;
}

/** Retour du fournisseur de Meridiane affirmant `email` ; renvoie la destination. */
async function signInBySso(email: string, suite = '/organisations'): Promise<string> {
  const { GET } = await import('../app/api/auth/sso/callback/route.ts');
  asserted = email;
  jar.set('toron_oidc_state', JSON.stringify({ state: 's', verifier: 'v', nonce: 'n1', suite, source: 'tenant', tenantSlug: 'meridiane' }));
  const res = await GET(new Request(`${BASE}/api/auth/sso/callback?code=c&state=s`));
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (cookie) jar.set(SESSION_COOKIE, decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1).split(';')[0]!));
  return new URL(res.headers.get('location')!).pathname + new URL(res.headers.get('location')!).search;
}

async function callAuthApi(path: string, body?: unknown): Promise<number> {
  const { auth } = await import('./auth.ts');
  const headers = new Headers({ origin: BASE, 'content-type': 'application/json', cookie: `${SESSION_COOKIE}=${encodeURIComponent(jar.get(SESSION_COOKIE) ?? '')}` });
  const res = await auth().handler(new Request(`${BASE}/api/auth${path}`, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) }));
  return res.status;
}

describe('session ouverte par le SSO d’une organisation', () => {
  it('n’ouvre que cette organisation, jamais le compte ni les autres', async () => {
    const { resolveTenantContext } = await import('./tenant-context.ts');
    const { getAccountSession, getSession } = await import('./session.ts');
    await account('claire@meridiane.example', { [id.a]: 'contributeur', [id.b]: 'contributeur' });

    await expect(signInBySso('claire@meridiane.example', '/t/autre/risques')).resolves.toBe('/t/meridiane');
    await expect(getSession()).resolves.toMatchObject({ session: { ssoTenantId: id.a } });
    await expect(getAccountSession()).resolves.toBeNull();
    await expect(resolveTenantContext('meridiane')).resolves.toMatchObject({ verdict: 'autorise', viaSso: true });
    await expect(resolveTenantContext('autre')).resolves.toEqual({ verdict: 'refuse' });

    await expect(callAuthApi('/get-session')).resolves.toBe(200);
    for (const [path, body] of [
      ['/change-password', { currentPassword: PASSWORD, newPassword: `${PASSWORD}-2` }],
      ['/two-factor/enable', { password: PASSWORD }],
      ['/two-factor/disable', { password: PASSWORD }],
      ['/update-user', { name: 'Autre nom' }],
      ['/revoke-other-sessions', {}],
      ['/list-sessions', undefined],
    ] as const) {
      await expect(callAuthApi(path, body), path).resolves.toBe(403);
    }
  });

  it('refuse un compte qui n’est pas membre, même si le fournisseur affirme son adresse', async () => {
    const victim = await account('max@autre.example', { [id.b]: 'owner' });
    await pg.admin`DELETE FROM sessions WHERE user_id = ${victim}`;
    await expect(signInBySso('max@autre.example')).resolves.toBe('/connexion?sso_err=unknown_user');
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    await expect(pg.admin`SELECT 1 FROM sessions WHERE user_id = ${victim}`).resolves.toHaveLength(0);
  });

  it('avec création automatique, le rattachement reste limité à l’organisation', async () => {
    const { resolveTenantContext } = await import('./tenant-context.ts');
    await configureSso(true);
    await expect(signInBySso('max@autre.example')).resolves.toBe('/t/meridiane');
    await expect(resolveTenantContext('meridiane')).resolves.toMatchObject({ verdict: 'autorise', access: { role: 'lecteur' } });
    await expect(resolveTenantContext('autre')).resolves.toEqual({ verdict: 'refuse' });

    await signInBySso('nouvelle@meridiane.example');
    const [created] = await pg.admin<{ email_verified: boolean }[]>`SELECT email_verified FROM users WHERE email = 'nouvelle@meridiane.example'`;
    expect(created).toEqual({ email_verified: false });
    await configureSso(false);
  });

  it('se ferme quand l’organisation coupe son SSO ; la session par mot de passe reste entière', async () => {
    const { authDb } = await import('./db.ts');
    const { getAccountSession, getSession } = await import('./session.ts');
    const { resolveTenantContext } = await import('./tenant-context.ts');
    const { auth } = await import('./auth.ts');
    await signInBySso('claire@meridiane.example');
    await expect(getSession()).resolves.not.toBeNull();
    expect(await revokeSsoSessions(authDb().db, id.a)).toBeGreaterThan(0);
    await expect(getSession()).resolves.toBeNull();

    jar.clear();
    const res = await auth().api.signInEmail({ body: { email: 'claire@meridiane.example', password: PASSWORD }, asResponse: true });
    jar.set(SESSION_COOKIE, decodeURIComponent(res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.slice(SESSION_COOKIE.length + 1).split(';')[0]!));
    await expect(getAccountSession()).resolves.not.toBeNull();
    await expect(resolveTenantContext('autre')).resolves.toMatchObject({ verdict: 'autorise', viaSso: false });
    await expect(callAuthApi('/list-sessions')).resolves.toBe(200);
  });
});

describe('rôle personnalisé, de la base à l’autorisation d’une action', () => {
  it('ouvre le module accordé et refuse les autres', async () => {
    const { appDb } = await import('./db.ts');
    const { authorizeModule, isActionError } = await import('./action-guard.ts');
    const user = await account('dpo@meridiane.example', { [id.a]: 'lecteur' });
    const { auth } = await import('./auth.ts');
    const res = await auth().api.signInEmail({ body: { email: 'dpo@meridiane.example', password: PASSWORD }, asResponse: true });
    jar.set(SESSION_COOKIE, decodeURIComponent(res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.slice(SESSION_COOKIE.length + 1).split(';')[0]!));
    expect(isActionError(await authorizeModule('meridiane', 'traitements'))).toBe(true);

    await withTenant(appDb().db, id.a, async (tx) => {
      const roleId = await upsertCustomRole(tx, { tenantId: id.a, name: 'DPO', permissions: parseCustomPermissions({ traitements: 'gestion' }) });
      await updateMemberRole(tx, { tenantId: id.a, userId: user, role: 'lecteur', customRoleId: roleId });
    });
    const granted = await authorizeModule('meridiane', 'traitements');
    expect(isActionError(granted) ? granted : canEditModule(granted.access, 'traitements')).toBe(true);
    const refused = await authorizeModule('meridiane', 'risques');
    expect(refused).toMatchObject({ code: 'ROLE_INSUFFISANT' });
  });
});
