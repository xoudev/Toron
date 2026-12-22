import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

import { trimTrailingSlashes, validateOutboundUrl, type OutboundPolicy } from '@toron/core';
import { OutboundError, safeFetch } from '@toron/integrations';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';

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

/** Le fournisseur déclaré par l'exploitant (OIDC_ISSUER_URL) est joignable même sur le réseau interne. */
export function trustOidcIssuer(policy: OutboundPolicy, issuerUrl: string): OutboundPolicy {
  if (!URL.canParse(issuerUrl)) return policy;
  return { ...policy, privateHosts: [...policy.privateHosts, new URL(issuerUrl).hostname.toLowerCase()] };
}

export function validateOidcIssuerUrl(raw: string, policy: OutboundPolicy): { ok: true; url: string } | { ok: false; reason: string } {
  const check = validateOutboundUrl(raw, policy);
  return check.ok ? { ok: true, url: trimTrailingSlashes(raw.trim()) } : check;
}

export interface OidcDiscovery {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri?: string;
}

export async function discoverOidc(issuerUrl: string, policy: OutboundPolicy): Promise<OidcDiscovery> {
  const check = validateOidcIssuerUrl(issuerUrl, policy);
  if (!check.ok) throw new OutboundError(check.reason);
  const res = await safeFetch(`${check.url}/.well-known/openid-configuration`, { timeoutMs: 7000 }, policy);
  if (!res.ok) throw new OutboundError(`Découverte OIDC impossible (HTTP ${res.status}) : vérifiez l’URL de l’émetteur.`);
  const data = (res.json ?? {}) as Partial<OidcDiscovery>;
  if (!data.authorization_endpoint || !data.token_endpoint) {
    throw new OutboundError('Document OIDC incomplet : adresses d’autorisation et de jeton attendues.');
  }
  // Ces adresses viennent du fournisseur : même contrôle que l'émetteur saisi.
  for (const endpoint of [data.authorization_endpoint, data.token_endpoint, data.userinfo_endpoint, data.jwks_uri]) {
    if (endpoint === undefined) continue;
    const verdict = validateOutboundUrl(endpoint, policy);
    if (!verdict.ok) throw new OutboundError(`Adresse publiée par le fournisseur refusée. ${verdict.reason}`);
  }
  return {
    issuer: data.issuer,
    authorization_endpoint: data.authorization_endpoint,
    token_endpoint: data.token_endpoint,
    userinfo_endpoint: data.userinfo_endpoint,
    jwks_uri: data.jwks_uri,
  };
}

export async function testOidcConnection(issuerUrl: string, policy: OutboundPolicy): Promise<{
  ok: boolean;
  message: string;
  discovery?: OidcDiscovery;
}> {
  try {
    const disc = await discoverOidc(issuerUrl, policy);
    if (disc.jwks_uri) {
      const jwksRes = await safeFetch(disc.jwks_uri, { timeoutMs: 5000 }, policy);
      if (!jwksRes.ok) {
        return { ok: false, message: `Fournisseur joignable, mais ses clés de signature sont inaccessibles (HTTP ${jwksRes.status}).` };
      }
    }
    return {
      ok: true,
      message: `Fournisseur OIDC joignable (${disc.issuer ?? issuerUrl}) : adresses d’autorisation, de jeton et clés de signature vérifiées.`,
      discovery: disc,
    };
  } catch (err) {
    return { ok: false, message: err instanceof OutboundError ? err.message : 'Impossible de joindre le serveur OIDC.' };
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
  opts: { issuer: string; clientId: string; jwksUri: string; nonce: string; policy: OutboundPolicy },
): Promise<VerifiedIdTokenProfile> {
  const jwks = createRemoteJWKSet(new URL(opts.jwksUri), {
    [customFetch]: async (url) => {
      const res = await safeFetch(url, { timeoutMs: 5000 }, opts.policy);
      if (!res.ok) throw new OutboundError(`Clés de signature inaccessibles (HTTP ${res.status}).`);
      return Response.json(res.json);
    },
  });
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
