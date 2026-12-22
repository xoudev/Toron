import { inflateRawSync } from 'node:zlib';

import { startTestDatabase, type TestDatabase } from '@toron/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Fichiers téléchargés depuis l'application : aucun ne doit révéler un document
// classifié, ni porter de script.

const session: { current: Record<string, unknown> } = { current: {} };
vi.mock('./tenant-context-cache', () => ({ getTenantContext: async () => session.current }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '1.1.1.1, 198.51.100.7' }) }));

const SECRET_TITLE = 'Plan de crise rançongiciel';
const OPEN_TITLE = '../Charte </title><script>alert(1)</script>';
const id = { tenant: '', rssi: '', reader: '', openDoc: '' };
let pg: TestDatabase<'app' | 'auth'>;

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app', 'auth'] });
  Object.assign(process.env, {
    DATABASE_URL_APP: pg.uris.app, DATABASE_URL_AUTH: pg.uris.auth, TORON_ENV: 'local',
    BETTER_AUTH_SECRET: 'secret-applicatif-de-test-de-32-caracteres', BETTER_AUTH_URL: 'http://localhost:3000',
  });
  const { admin } = pg;
  const [tenant] = await admin<{ id: string }[]>`INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane') RETURNING id`;
  id.tenant = tenant!.id;
  for (const [key, role] of [['rssi', 'rssi'], ['reader', 'lecteur']] as const) {
    const [user] = await admin<{ id: string }[]>`INSERT INTO users (email, name) VALUES (${`${key}@meridiane.fr`}, ${key}) RETURNING id`;
    id[key] = user!.id;
    await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES (${id.tenant}, ${user!.id}, ${role})`;
  }
  const docs = await admin<{ id: string }[]>`
    INSERT INTO documents (tenant_id, type, title, classification, review_due) VALUES
      (${id.tenant}, 'pca_pra', ${SECRET_TITLE}, 'restreint', '2027-03-01'), (${id.tenant}, 'charte', ${OPEN_TITLE}, 'interne', '2027-03-01') RETURNING id`;
  id.openDoc = docs[1]!.id;
  for (const doc of docs) {
    await admin`INSERT INTO document_versions (tenant_id, document_id, semver, status, body, published_at)
      VALUES (${id.tenant}, ${doc.id}, '1.0', 'publie', '<p onclick="alert(2)">Règles</p><script>alert(3)</script>', now())`;
  }
});
afterAll(async () => {
  await (await import('./db')).appDb().close();
  await pg?.stop();
});

function as(role: 'rssi' | 'lecteur') {
  session.current = {
    verdict: 'autorise', tenantId: id.tenant, tenantName: 'Meridiane Logistics', userId: role === 'rssi' ? id.rssi : id.reader,
    userName: role, access: { role, custom: null }, viaSso: false,
  };
}

/** Lit l'archive produite par buildZipArchive (en-têtes locaux complets). */
function unzip(buf: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  for (let at = 0; buf.readUInt32LE(at) === 0x04034b50;) {
    const size = buf.readUInt32LE(at + 18);
    const nameLength = buf.readUInt16LE(at + 26);
    const start = at + 30 + nameLength + buf.readUInt16LE(at + 28);
    const raw = buf.subarray(start, start + size);
    files.set(buf.toString('utf8', at + 30, at + 30 + nameLength), (buf.readUInt16LE(at + 8) === 8 ? inflateRawSync(raw) : raw).toString('utf8'));
    at = start + size;
  }
  return files;
}

const params = <T extends object>(extra: T) => ({ params: Promise.resolve({ slug: 'meridiane', ...extra }) });

async function download(kind: 'registre' | 'ics' | 'pack'): Promise<Response> {
  if (kind === 'registre') return (await import('../app/t/[slug]/registres/[registre]/csv/route')).GET(new Request('http://localhost/'), params({ registre: 'documents' }));
  if (kind === 'ics') return (await import('../app/t/[slug]/calendrier/ics/route')).GET(new Request('http://localhost/'), params({}));
  return (await import('../app/t/[slug]/audits/pack/route')).GET(new Request('http://localhost/', { headers: { 'x-forwarded-for': '1.1.1.1, 198.51.100.7' } }), params({}));
}

describe('fichiers téléchargés', () => {
  it.each(['registre', 'ics'] as const)('%s : le titre d’un document classifié n’apparaît qu’à ses lecteurs', async (kind) => {
    as('lecteur');
    expect(await (await download(kind)).text()).not.toContain('rançongiciel');
    as('rssi');
    expect(await (await download(kind)).text()).toContain('rançongiciel');
  });

  it('le pack d’audit écarte le document classifié, neutralise titres et corps, et trace l’export', async () => {
    as('lecteur');
    const res = await download('pack');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const files = unzip(Buffer.from(await res.arrayBuffer()));
    expect([...files.values()].join('\n')).not.toContain('rançongiciel');
    const pages = [...files].filter(([name]) => name.endsWith('.html'));
    expect(pages).toHaveLength(1);
    expect(pages[0]![0]).not.toContain('..');
    expect(pages[0]![1]).toContain('Règles');
    expect(pages[0]![1]).not.toMatch(/<script|onclick/i);

    const [entry] = await pg.admin<{ ip: string }[]>`SELECT host(ip) AS ip FROM audit_log WHERE action = 'audit.pack_exported'`;
    expect(entry!.ip).toBe('198.51.100.7');
  });

  it('l’aperçu HTML d’un document s’ouvre sans script ni accès à la session', async () => {
    as('rssi');
    const { POST } = await import('../app/t/[slug]/documents/export-preview/route');
    const res = await POST(new Request('http://localhost/', {
      method: 'POST',
      body: JSON.stringify({
        documentId: id.openDoc, title: OPEN_TITLE, docCode: 'DOC-001', docTypeLabel: 'Charte', classification: 'interne', semver: '1.0',
        html: '<p>Règles</p><img src=x onerror="alert(1)"><script>alert(2)</script>', format: 'html',
      }),
    }), params({}));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toMatch(/^sandbox; default-src 'none'/);
    const html = await res.text();
    expect(html).toContain('Règles');
    expect(html).not.toMatch(/<script|onerror/i);
  });
});

describe('assistant IA', () => {
  it('limite les questions par compte, sans pénaliser les collègues', async () => {
    const { POST } = await import('../app/api/t/[slug]/assistant/route');
    const ask = () => POST(new Request('http://localhost/', { method: 'POST', body: '{}' }), params({}));
    as('lecteur');
    for (let i = 0; i < 20; i += 1) expect((await ask()).status).toBe(400);
    const refused = await ask();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    as('rssi');
    expect((await ask()).status).toBe(400);
  });
});
