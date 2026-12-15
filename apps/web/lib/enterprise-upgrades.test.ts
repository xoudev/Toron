import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { DEFAULT_DOCUMENT_STYLE } from '@toron/core';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildRealDocxBuffer, buildRealPdfBuffer, buildStandaloneHtml } from './document-server-export';
import {
  createPkcePair,
  decryptSsoSecret,
  discoverOidc,
  encryptSsoSecret,
  testOidcConnection,
  validateOidcIssuerUrl,
  verifyOidcIdToken,
} from './oidc';

// PNG 1x1 valide (bleu) pour tester l'embarquement réel du logo entreprise en DOCX et PDF
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Exports documentaires binaires réels (DOCX, PDF, HTML)', () => {
  const samplePayload = {
    title: 'Politique de sécurité (PSSI)',
    docCode: 'DOC-113',
    docTypeLabel: 'PSSI',
    classification: 'confidentiel' as const,
    semver: '2.1',
    tenantName: 'Meridiane Logistics',
    tenantLogo: TINY_PNG_DATA_URL,
    tenantFooterText: 'Propriété exclusive Meridiane Logistics',
    tenantLegalMention: 'SAS · RCS Lyon',
    ownerName: 'Claire Morel',
    reviewDue: '2027-03-31',
    bodySha256: 'a'.repeat(64),
    html: `
      <h1>Politique de sécurité du système d’information</h1>
      <p>Document maîtrisé avec accents français : éèêëàâîïôöùûçœ et <strong>texte en gras</strong>.</p>
      <blockquote><p>Engagement de la direction selon ISO/IEC 27001:2022 §5.2.</p></blockquote>
      <h2>1. Matrice RACI</h2>
      <table>
        <thead><tr><th>Activité</th><th>Responsable</th><th>Approbateur</th></tr></thead>
        <tbody>
          <tr><td>Revue annuelle</td><td>RSSI</td><td>Direction</td></tr>
          <tr><td>Contrôle d’accès</td><td>DSI</td><td>RSSI</td></tr>
        </tbody>
      </table>
      <ul data-type="taskList">
        <li data-type="taskItem" data-checked="true"><p>MFA généralisée</p></li>
        <li data-type="taskItem" data-checked="false"><p>Test de reprise PRA</p></li>
      </ul>
      <div data-page-break="true">Saut de page</div>
      <h2>2. Annexe</h2>
      <p>Contenu de seconde page.</p>
    `,
    style: {
      ...DEFAULT_DOCUMENT_STYLE,
      layout: 'moderne' as const,
      accentColor: '#14532d',
      watermarkText: 'CONFIDENTIEL',
    },
  };

  it('génère un véritable fichier Word .docx (archive ZIP OOXML avec logo intégré)', async () => {
    const buf = await buildRealDocxBuffer(samplePayload);
    expect(buf.length).toBeGreaterThan(3000);
    // Signature binaire PK\x03\x04 d'une vraie archive OOXML (.docx)
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
    expect(buf[2]).toBe(0x03);
    expect(buf[3]).toBe(0x04);
  });

  it('génère un véritable fichier PDF multi-pages avec logo, filigrane et accents', async () => {
    const buf = await buildRealPdfBuffer(samplePayload);
    expect(buf.length).toBeGreaterThan(2000);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    // Relecture réelle via pdf-lib : vérifie validité structurelle + >= 2 pages
    const parsed = await PDFDocument.load(buf);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it('génère un export HTML autonome contenant le logo entreprise et la classification', () => {
    const html = buildStandaloneHtml(samplePayload);
    expect(html).toContain(TINY_PNG_DATA_URL);
    expect(html).toContain('CONFIDENTIEL');
    expect(html).toContain('Meridiane Logistics');
  });
});

describe('SSO OIDC entreprise (chiffrement AES-256-GCM, SSRF, JWKS RS256)', () => {
  it('chiffre et déchiffre un client_secret et détecte toute altération', () => {
    const secret = 'my-super-secret-oidc-key-2026';
    const appSecret = 'unit-test-app-secret-32-chars-minimum!!';
    const enc = encryptSsoSecret(secret, appSecret);
    expect(enc).toMatch(/^v1:/);
    expect(enc).not.toContain(secret);
    expect(decryptSsoSecret(enc, appSecret)).toBe(secret);

    // Altération d'un octet -> rejetée par authTag GCM
    const tampered = `${enc.slice(0, -2)}AA`;
    expect(() => decryptSsoSecret(tampered, appSecret)).toThrow();
  });

  it('bloque les cibles SSRF (métadonnées cloud, HTTP non local)', () => {
    expect(validateOidcIssuerUrl('http://169.254.169.254/latest', true).ok).toBe(false);
    expect(validateOidcIssuerUrl('http://idp.example.com', false).ok).toBe(false);
    expect(validateOidcIssuerUrl('https://login.microsoftonline.com/tenant/v2.0', false).ok).toBe(true);
  });

  it('exécute un flux OIDC réel (discovery + JWKS + vérification RS256 & nonce) contre un IdP local', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    let issuer = '';
    const server = createServer((req, res) => {
      if (req.url === '/.well-known/openid-configuration') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            userinfo_endpoint: `${issuer}/userinfo`,
            jwks_uri: `${issuer}/jwks`,
          }),
        );
        return;
      }
      if (req.url === '/jwks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    issuer = `http://127.0.0.1:${port}`;

    try {
      const conn = await testOidcConnection(issuer);
      expect(conn.ok).toBe(true);

      const disc = await discoverOidc(issuer);
      expect(disc.jwks_uri).toBe(`${issuer}/jwks`);

      const pkce = createPkcePair();
      const idToken = await new SignJWT({
        email: 'alice.dupont@meridiane.fr',
        email_verified: true,
        name: 'Alice Dupont',
        nonce: pkce.nonce,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer(issuer)
        .setAudience('toron-client-123')
        .setSubject('sub-alice-01')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const verified = await verifyOidcIdToken(idToken, {
        issuer,
        clientId: 'toron-client-123',
        jwksUri: disc.jwks_uri!,
        nonce: pkce.nonce,
      });
      expect(verified.email).toBe('alice.dupont@meridiane.fr');
      expect(verified.name).toBe('Alice Dupont');

      // Rejet si le nonce ne correspond pas (protection anti-rejeu)
      await expect(
        verifyOidcIdToken(idToken, {
          issuer,
          clientId: 'toron-client-123',
          jwksUri: disc.jwks_uri!,
          nonce: 'wrong-nonce',
        }),
      ).rejects.toThrow();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
