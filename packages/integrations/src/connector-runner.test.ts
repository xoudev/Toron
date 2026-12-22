import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { STRICT_OUTBOUND_POLICY } from '@toron/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runComplianceConnector, type MailDnsResolver } from './connector-runner.ts';

const rt = { policy: { allowLocal: true, privateHosts: [] } };
let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    const json = (body: unknown, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    switch (req.url) {
      case '/projet': return void json(req.headers['private-token'] === 'jeton' ? { default_branch: 'main', archived: false } : {}, req.headers['private-token'] === 'jeton' ? 200 : 401);
      case '/projet/protected_branches/main': return void json({ name: 'main', allow_force_push: false });
      case '/rapport': return void json({ checks: [{ label: 'MFA', passed: true }, { label: 'Chiffrement', passed: false }] });
      case '/sante': return void json({ status: 'up' });
      case '/idp/.well-known/openid-configuration':
        return void json({ issuer: `${base}/idp`, jwks_uri: `${base}/jwks`, id_token_signing_alg_values_supported: ['RS256'] });
      case '/jwks': return void json({ keys: [{ kid: '1' }] });
      default: return void res.writeHead(200, { 'Strict-Transport-Security': 'max-age=63072000', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const dns = (records: Record<string, string[]>, code = 'ENODATA'): MailDnsResolver => ({
  resolveMx: async () => [{ exchange: 'mx.exemple.fr' }],
  resolveTxt: async (name) => {
    if (records[name]) return records[name].map((r) => [r]);
    throw Object.assign(new Error('dns'), { code });
  },
});

describe('runComplianceConnector', () => {
  it('compte les écarts d’un site en http', async () => {
    const res = await runComplianceConnector(rt, { kind: 'http_tls', target: base });
    expect(res).toMatchObject({ status: 'derive', driftCount: 1 });
    expect(res.checks.filter((c) => !c.passed).map((c) => c.key)).toEqual(['https']);
  });

  it('lit la protection de branche GitLab avec le jeton, et explique un refus', async () => {
    await expect(runComplianceConnector(rt, { kind: 'gitlab', target: `${base}/projet/`, secret: 'jeton' })).resolves.toMatchObject({ status: 'conforme' });
    const refused = await runComplianceConnector(rt, { kind: 'gitlab', target: `${base}/projet`, secret: 'autre' });
    expect(refused.status).toBe('erreur');
    expect(refused.summary).toMatch(/401.*jeton/);
  });

  it('lit un rapport JSON, et refuse de conclure sur une simple réponse 200', async () => {
    await expect(runComplianceConnector(rt, { kind: 'aws_iam', target: `${base}/rapport` })).resolves.toMatchObject({ status: 'derive', driftCount: 1 });
    for (const kind of ['aws_iam', 'trivy_api'] as const) {
      await expect(runComplianceConnector(rt, { kind, target: `${base}/sante` })).resolves.toMatchObject({ status: 'erreur' });
    }
  });

  it('contrôle un fournisseur d’identité quelconque à partir de son émetteur', async () => {
    await expect(runComplianceConnector(rt, { kind: 'entra_id', target: `${base}/idp` })).resolves.toMatchObject({ status: 'conforme' });
  });

  it('DNS : absence d’enregistrement = écart, panne DNS = erreur', async () => {
    const ok = dns({ 'exemple.fr': ['v=spf1 mx -all'], '_dmarc.exemple.fr': ['v=DMARC1; p=reject'] });
    await expect(runComplianceConnector(rt, { kind: 'dns_mail', target: 'exemple.fr' }, ok)).resolves.toMatchObject({ status: 'conforme' });
    await expect(runComplianceConnector(rt, { kind: 'dns_mail', target: 'exemple.fr' }, dns({}))).resolves.toMatchObject({ status: 'derive', driftCount: 2 });
    await expect(runComplianceConnector(rt, { kind: 'dns_mail', target: 'exemple.fr' }, dns({}, 'ESERVFAIL'))).resolves.toMatchObject({ status: 'erreur' });
  });

  it('applique le filtre des adresses internes', async () => {
    const res = await runComplianceConnector({ policy: STRICT_OUTBOUND_POLICY }, { kind: 'http_tls', target: 'https://127.0.0.1/' });
    expect(res).toMatchObject({ status: 'erreur', driftCount: 0 });
    expect(res.summary).toMatch(/réseau interne/);
  });
});
