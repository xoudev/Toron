import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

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

export interface OidcDiscovery {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
}

export async function discoverOidc(issuerUrl: string): Promise<OidcDiscovery> {
  const wellKnown = `${issuerUrl}/.well-known/openid-configuration`;
  const res = await fetch(wellKnown, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`OIDC discovery HTTP ${res.status}`);
  const data = (await res.json()) as Partial<OidcDiscovery>;
  if (!data.authorization_endpoint || !data.token_endpoint) {
    throw new Error('Document OIDC incomplet (authorization_endpoint/token_endpoint requis).');
  }
  return {
    authorization_endpoint: data.authorization_endpoint,
    token_endpoint: data.token_endpoint,
    userinfo_endpoint: data.userinfo_endpoint,
  };
}

export function createPkcePair(): { verifier: string; challenge: string; state: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('base64url');
  return { verifier, challenge, state };
}
