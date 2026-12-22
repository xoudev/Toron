import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { STRICT_OUTBOUND_POLICY, type OutboundPolicy } from '@toron/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MAX_RESPONSE_BYTES, OutboundError, safeFetch, type Resolver } from './safe-fetch.ts';

const LOCAL: OutboundPolicy = { allowLocal: true, privateHosts: [] };

let server: Server;
let base = '';
let received: { method?: string; headers: Record<string, unknown>; body: string }[] = [];

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    received.push({ method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    const path = req.url ?? '/';
    if (path === '/json') return void res.writeHead(200, { 'Content-Type': 'application/json', 'X-Test': 'oui' }).end('{"ok":true}');
    if (path === '/redirige') return void res.writeHead(302, { Location: '/json' }).end();
    if (path === '/metadonnees') return void res.writeHead(302, { Location: 'http://169.254.169.254/latest' }).end();
    if (path === '/boucle') return void res.writeHead(302, { Location: '/boucle' }).end();
    if (path === '/lent') return void setTimeout(() => res.end('trop tard'), 2_000);
    if (path === '/enorme') return void res.end(Buffer.alloc(MAX_RESPONSE_BYTES + 1));
    res.writeHead(500).end('panne');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const resolveTo = (...addresses: string[]): Resolver => (_host, cb) =>
  cb(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

describe('safeFetch', () => {
  it('envoie méthode, en-têtes et corps, et lit la réponse', async () => {
    received = [];
    const res = await safeFetch(`${base}/json`, { method: 'POST', headers: { 'X-Jeton': 'abc' }, body: 'été' }, LOCAL);
    expect(res).toMatchObject({ ok: true, status: 200, url: `${base}/json`, json: { ok: true } });
    expect(res.headers.get('x-test')).toBe('oui');
    expect(received[0]).toMatchObject({ method: 'POST', body: 'été' });
    expect(received[0]!.headers['x-jeton']).toBe('abc');
  });

  it('un statut d’erreur est une réponse, un corps non JSON donne json null', async () => {
    await expect(safeFetch(`${base}/inconnu`, {}, LOCAL)).resolves.toMatchObject({ ok: false, status: 500, text: 'panne', json: null });
  });

  it('refuse un nom public qui résout vers une adresse interne, sans contacter le serveur', async () => {
    received = [];
    for (const ip of ['127.0.0.1', '10.0.0.8', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
      await expect(safeFetch('https://attaque.exemple.fr/', {}, STRICT_OUTBOUND_POLICY, resolveTo(ip))).rejects.toThrow(/réseau interne/);
    }
    expect(received).toHaveLength(0);
  });

  it('refuse dès qu’une seule des adresses résolues est interne', async () => {
    await expect(safeFetch('https://mixte.exemple.fr/', {}, STRICT_OUTBOUND_POLICY, resolveTo('93.184.215.14', '10.0.0.8'))).rejects.toThrow(/réseau interne/);
  });

  it('laisse passer un hôte interne déclaré par l’exploitant, mais jamais les métadonnées', async () => {
    const policy: OutboundPolicy = { allowLocal: false, privateHosts: ['jira.interne.fr'] };
    // Port fermé : l'erreur est celle de la connexion, le filtre a donc accepté l'adresse.
    await expect(safeFetch('https://jira.interne.fr:1/', {}, policy, resolveTo('127.0.0.1'))).rejects.toThrow(/Connexion refusée/);
    await expect(safeFetch('https://jira.interne.fr/', {}, policy, resolveTo('169.254.169.254'))).rejects.toThrow(/réseau interne/);
  });

  it('ne suit pas de redirection par défaut, et contrôle chaque étape sinon', async () => {
    await expect(safeFetch(`${base}/redirige`, {}, LOCAL)).rejects.toThrow(/redirige/);
    await expect(safeFetch(`${base}/redirige`, { redirect: 'follow' }, LOCAL)).resolves.toMatchObject({ status: 200, url: `${base}/json` });
    await expect(safeFetch(`${base}/metadonnees`, { redirect: 'follow' }, LOCAL)).rejects.toThrow(/métadonnées/);
    await expect(safeFetch(`${base}/boucle`, { redirect: 'follow' }, LOCAL)).rejects.toThrow(/redirections/);
  });

  it('borne la durée et la taille', async () => {
    await expect(safeFetch(`${base}/lent`, { timeoutMs: 100 }, LOCAL)).rejects.toThrow(/délai/);
    await expect(safeFetch(`${base}/enorme`, {}, LOCAL)).rejects.toThrow(/volumineuse/);
  });

  it('rend toujours une erreur lisible, sans détail technique', async () => {
    const failing: Resolver = (_h, cb) => cb(Object.assign(new Error('getaddrinfo ENOTFOUND secret.interne'), { code: 'ENOTFOUND' }), []);
    const err = await safeFetch('https://inconnu.exemple.fr/', {}, STRICT_OUTBOUND_POLICY, failing).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OutboundError);
    expect((err as Error).message).toBe('Nom de domaine introuvable. Vérifiez l’adresse.');
  });
});
