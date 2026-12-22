import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let server: Server;
let origin = '';
let hits: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ models: [{ name: 'qwen2.5:3b' }, { model: 'mistral' }] }));
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { hits = []; });

async function moduleWith(vars: Record<string, string>) {
  vi.resetModules();
  vi.unstubAllEnvs();
  const base = {
    DATABASE_URL_APP: 'postgres://app@localhost/toron', DATABASE_URL_AUTH: 'postgres://auth@localhost/toron',
    BETTER_AUTH_SECRET: 's'.repeat(32), BETTER_AUTH_URL: 'https://app.toron.eu', TORON_ENV: 'production', MAIL_OUTBOX_KEY: 'k'.repeat(32),
    OUTBOUND_PRIVATE_HOSTS: '', TORON_OLLAMA_URL: '',
  };
  for (const [name, value] of Object.entries({ ...base, ...vars })) vi.stubEnv(name, value);
  return import('./local-ai.ts');
}

describe('serveur d’IA local', () => {
  it('n’atteint aucune adresse interne que l’exploitant n’a pas désignée', async () => {
    const { probeLocalAiServer } = await moduleWith({});
    for (const url of [origin, 'http://localhost:5432', 'http://10.0.0.5:11434', 'http://169.254.169.254', 'http://postgres:5432']) {
      expect(await probeLocalAiServer(url)).toMatchObject({ reachable: false, models: [] });
    }
    expect(hits).toEqual([]);
  });

  it('accepte l’adresse exacte de TORON_OLLAMA_URL, pas un autre port du même hôte', async () => {
    const { probeLocalAiServer, validateLocalAiEndpoint } = await moduleWith({ TORON_OLLAMA_URL: origin });
    expect(await probeLocalAiServer(`${origin}/`)).toEqual({ reachable: true, models: ['qwen2.5:3b', 'mistral'] });
    expect(hits).toEqual(['GET /api/tags']);
    expect(validateLocalAiEndpoint('http://127.0.0.1:5432').ok).toBe(false);
  });

  it('accepte en HTTP un hôte de OUTBOUND_PRIVATE_HOSTS, jamais les métadonnées cloud', async () => {
    const { validateLocalAiEndpoint } = await moduleWith({ OUTBOUND_PRIVATE_HOSTS: 'gpu.interne.lan,169.254.169.254' });
    expect(validateLocalAiEndpoint('http://gpu.interne.lan:11434/')).toEqual({ ok: true, url: 'http://gpu.interne.lan:11434' });
    expect(validateLocalAiEndpoint('http://169.254.169.254').ok).toBe(false);
    expect(validateLocalAiEndpoint('http://utilisateur:passe@gpu.interne.lan:11434').ok).toBe(false);
    expect(validateLocalAiEndpoint('http://api.exemple.fr').ok).toBe(false);
  });
});
