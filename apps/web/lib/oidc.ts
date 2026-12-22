import 'server-only';

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface OidcConfig {
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  providerName: string;
  scopes: string;
}

export function getOidcConfig(): OidcConfig | null {
  const issuerUrl = process.env.OIDC_ISSUER_URL?.trim().replace(/\/$/, '');
  const clientId = process.env.OIDC_CLIENT_ID?.trim();
  const clientSecret = process.env.OIDC_CLIENT_SECRET?.trim();
  if (!issuerUrl || !clientId || !clientSecret) return null;
  return {
    issuerUrl,
    clientId,
    clientSecret,
    providerName: process.env.OIDC_PROVIDER_NAME?.trim() || 'SSO d’entreprise (OIDC)',
    scopes: process.env.OIDC_SCOPES?.trim() || 'openid email profile',
  };
}

// ── Chiffrement AES-256-GCM des secrets client OIDC en base ─────────────

function deriveSsoKey(appSecret: string): Buffer {
  return createHash('sha256').update(`toron-sso-v1:${appSecret}`).digest();
}

export function encryptSsoSecret(plaintext: string, appSecret: string): string {
  const key = deriveSsoKey(appSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

export function decryptSsoSecret(ciphertext: string, appSecret: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Secret SSO chiffré invalide.');
  }
  const key = deriveSsoKey(appSecret);
  const iv = Buffer.from(parts[1]!, 'base64url');
  const tag = Buffer.from(parts[2]!, 'base64url');
  const enc = Buffer.from(parts[3]!, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

// ── Validation SSRF des URLs OIDC ───────────────────────────────────────

const METADATA_HOST_RE = /^(169\.254\.|100\.64\.|metadata\.google\.internal|0\.0\.0\.0)/i;
const LOCAL_HOST_RE = /^(localhost|127\.|::1$|\[::1\])/i;

export function validateOidcIssuerUrl(
  raw: string,
  allowLocalHttp = process.env.TORON_ENV !== 'production',
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim().replace(/\/$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL d’émetteur OIDC invalide.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'L’URL d’émetteur ne doit pas contenir d’identifiants.' };
  }
  if (METADATA_HOST_RE.test(parsed.hostname)) {
    return { ok: false, reason: 'Hôte métadonnées cloud interdit (protection anti-SSRF).' };
  }
  const isLocal = LOCAL_HOST_RE.test(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(allowLocalHttp && isLocal && parsed.protocol === 'http:')) {
    return { ok: false, reason: 'L’URL d’émetteur OIDC doit utiliser HTTPS.' };
  }
  if (!allowLocalHttp && isLocal) {
    return { ok: false, reason: 'Adresse locale interdite en production.' };
  }
  return { ok: true, url: trimmed };
}

export interface OidcDiscovery {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri?: string;
}

export async function discoverOidc(issuerUrl: string): Promise<OidcDiscovery> {
  const check = validateOidcIssuerUrl(issuerUrl);
  if (!check.ok) throw new Error(check.reason);
  const wellKnown = `${check.url}/.well-known/openid-configuration`;
  const res = await fetch(wellKnown, { signal: AbortSignal.timeout(7000) });
  if (!res.ok) throw new Error(`OIDC discovery HTTP ${res.status}`);
  const data = (await res.json()) as Partial<OidcDiscovery>;
  if (!data.authorization_endpoint || !data.token_endpoint) {
    throw new Error('Document OIDC incomplet (authorization_endpoint/token_endpoint requis).');
  }
  return {
    issuer: data.issuer,
    authorization_endpoint: data.authorization_endpoint,
    token_endpoint: data.token_endpoint,
    userinfo_endpoint: data.userinfo_endpoint,
    jwks_uri: data.jwks_uri,
  };
}

export async function testOidcConnection(issuerUrl: string): Promise<{
  ok: boolean;
  message: string;
  discovery?: OidcDiscovery;
}> {
  try {
    const disc = await discoverOidc(issuerUrl);
    if (disc.jwks_uri) {
      const jwksRes = await fetch(disc.jwks_uri, { signal: AbortSignal.timeout(5000) });
      if (!jwksRes.ok) {
        return { ok: false, message: `Découverte OK mais JWKS inaccessible (HTTP ${jwksRes.status}).` };
      }
    }
    return {
      ok: true,
      message: `Fournisseur OIDC joignable (${disc.issuer ?? issuerUrl}) : endpoints d’autorisation, jeton et clés JWKS vérifiés.`,
      discovery: disc,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Impossible de joindre le serveur OIDC.',
    };
  }
}

export interface VerifiedIdTokenProfile {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

export async function verifyOidcIdToken(
  idToken: string,
  opts: { issuer: string; clientId: string; jwksUri: string; nonce: string },
): Promise<VerifiedIdTokenProfile> {
  const jwks = createRemoteJWKSet(new URL(opts.jwksUri));
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: opts.issuer,
    audience: opts.clientId,
  });
  if (payload.nonce !== opts.nonce) {
    throw new Error('Nonce OIDC invalide.');
  }
  return {
    sub: String(payload.sub ?? ''),
    email: typeof payload.email === 'string' ? payload.email : undefined,
    email_verified: typeof payload.email_verified === 'boolean' ? payload.email_verified : undefined,
    name: typeof payload.name === 'string' ? payload.name : typeof payload.preferred_username === 'string' ? payload.preferred_username : undefined,
  };
}

export function createPkcePair(): { verifier: string; challenge: string; state: string; nonce: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('base64url');
  const nonce = randomBytes(24).toString('base64url');
  return { verifier, challenge, state, nonce };
}
