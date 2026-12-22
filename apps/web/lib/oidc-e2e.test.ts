import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { STRICT_OUTBOUND_POLICY, type OutboundPolicy } from '@toron/core';
import { decryptIntegrationSecret, encryptIntegrationSecret } from '@toron/integrations';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createPkcePair,
  discoverOidc,
  testOidcConnection,
  validateOidcIssuerUrl,
  verifyOidcIdToken,
} from './oidc';

const LOCAL: OutboundPolicy = { allowLocal: true, privateHosts: [] };

/**
 * Test bout-en-bout complet du flux SSO OIDC (Découverte -> PKCE S256 -> Échange de code
 * -> Vérification cryptographique RS256 via JWKS -> Contrôle du nonce -> Défense SSRF).
 * Démarre un vrai serveur IdP OIDC local sur port éphémère (zéro mock réseau).
 */
describe('OIDC SSO end-to-end (IdP RS256 + PKCE S256 + JWKS)', () => {
  let server: Server;
  let issuerUrl = '';
  let expectedChallenge = '';
  let issuedNonce = '';
  let privateKey: CryptoKey;
  let publicJwk: Record<string, unknown>;

  const CLIENT_ID = 'toron-e2e-client';
  const CLIENT_SECRET = 'super-secret-e2e-oidc-9942';
  const AUTH_CODE = 'auth_code_e2e_ok';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    publicJwk = { ...jwk, kid: 'toron-e2e-key-1', alg: 'RS256', use: 'sig' };

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', issuerUrl || 'http://127.0.0.1');

      if (url.pathname === '/.well-known/openid-configuration') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            issuer: issuerUrl,
            authorization_endpoint: `${issuerUrl}/authorize`,
            token_endpoint: `${issuerUrl}/token`,
            userinfo_endpoint: `${issuerUrl}/userinfo`,
            jwks_uri: `${issuerUrl}/jwks`,
          }),
        );
        return;
      }

      if (url.pathname === '/jwks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [publicJwk] }));
        return;
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(Buffer.from(ch));
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const code = params.get('code');
        const cid = params.get('client_id');
        const csec = params.get('client_secret');
        const verifier = params.get('code_verifier') ?? '';
        const computedChallenge = createHash('sha256').update(verifier).digest('base64url');

        if (code !== AUTH_CODE || cid !== CLIENT_ID || csec !== CLIENT_SECRET || computedChallenge !== expectedChallenge) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }

        const idToken = await new SignJWT({
          email: 'alice.rssi@meridiane.example',
          email_verified: true,
          name: 'Alice RSSI',
          nonce: issuedNonce,
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'toron-e2e-key-1' })
          .setIssuer(issuerUrl)
          .setAudience(CLIENT_ID)
          .setSubject('idp-user-001')
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'mock-at', token_type: 'Bearer', id_token: idToken }));
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        issuerUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('chiffre et déchiffre le secret OIDC en AES-256-GCM', () => {
    const appSecret = 'app-secret-for-oidc-test-32-chars-min';
    const enc = encryptIntegrationSecret(CLIENT_SECRET, appSecret);
    expect(enc.startsWith('v1:')).toBe(true);
    expect(enc).not.toContain(CLIENT_SECRET);
    expect(decryptIntegrationSecret(enc, appSecret)).toBe(CLIENT_SECRET);
    expect(() => decryptIntegrationSecret(enc, 'wrong-secret')).toThrow();
  });

  it('bloque les URLs SSRF (métadonnées cloud, HTTP non-local, identifiants intégrés)', () => {
    expect(validateOidcIssuerUrl('http://169.254.169.254/latest/meta-data', LOCAL).ok).toBe(false);
    expect(validateOidcIssuerUrl('https://user:pass@idp.example.com', LOCAL).ok).toBe(false);
    expect(validateOidcIssuerUrl('http://idp.example.com', LOCAL).ok).toBe(false);
    expect(validateOidcIssuerUrl('http://127.0.0.1:8080', STRICT_OUTBOUND_POLICY).ok).toBe(false);
    expect(validateOidcIssuerUrl('https://login.microsoftonline.com/tenant/v2.0', STRICT_OUTBOUND_POLICY).ok).toBe(true);
  });

  it('exécute la découverte OIDC, l’échange PKCE S256 et la vérification RS256 JWKS bout-en-bout', async () => {
    const probe = await testOidcConnection(issuerUrl, LOCAL);
    expect(probe.ok).toBe(true);
    expect(probe.discovery?.jwks_uri).toBe(`${issuerUrl}/jwks`);

    const discovery = await discoverOidc(issuerUrl, LOCAL);
    const pkce = createPkcePair();
    expectedChallenge = pkce.challenge;
    issuedNonce = pkce.nonce;

    const tokenRes = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: AUTH_CODE,
        redirect_uri: 'http://localhost:3002/api/auth/sso/callback',
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        code_verifier: pkce.verifier,
      }),
    });
    expect(tokenRes.ok).toBe(true);
    const tokens = (await tokenRes.json()) as { id_token: string };
    expect(tokens.id_token).toBeTruthy();

    const verified = await verifyOidcIdToken(tokens.id_token, {
      issuer: discovery.issuer!,
      clientId: CLIENT_ID,
      jwksUri: discovery.jwks_uri!,
      nonce: pkce.nonce,
      policy: LOCAL,
    });
    expect(verified).toEqual({
      sub: 'idp-user-001',
      email: 'alice.rssi@meridiane.example',
      email_verified: true,
      name: 'Alice RSSI',
    });

    // Rejette un nonce différent (protection anti-replay)
    await expect(
      verifyOidcIdToken(tokens.id_token, {
        issuer: discovery.issuer!,
        clientId: CLIENT_ID,
        jwksUri: discovery.jwks_uri!,
        nonce: 'wrong-nonce',
        policy: LOCAL,
      }),
    ).rejects.toThrow(/Nonce/i);

    // Rejette un JWT altéré
    const tampered = `${tokens.id_token.slice(0, -4)}AAAA`;
    await expect(
      verifyOidcIdToken(tampered, {
        issuer: discovery.issuer!,
        clientId: CLIENT_ID,
        jwksUri: discovery.jwks_uri!,
        nonce: pkce.nonce,
        policy: LOCAL,
      }),
    ).rejects.toThrow();
  });
});
