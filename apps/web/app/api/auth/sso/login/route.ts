import { resolveSsoConfig } from '@toron/db';
import { NextResponse } from 'next/server';

import { authDb } from '@/lib/db';
import { env } from '@/lib/env';
import { outboundPolicy } from '@/lib/integrations';
import { createPkcePair, discoverOidc, getOidcConfig, trustOidcIssuer } from '@/lib/oidc';
import { safeInternalPath } from '@/lib/safe-path';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const suite = safeInternalPath(url.searchParams.get('suite'));
  const tenantParam = url.searchParams.get('tenant')?.trim() || null;
  const emailParam = url.searchParams.get('email')?.trim().toLowerCase() || null;
  const emailDomain = emailParam && emailParam.includes('@') ? emailParam.split('@').pop() ?? null : null;
  const baseUrl = env().BETTER_AUTH_URL.replace(/\/$/, '');
  const redirectUri = `${baseUrl}/api/auth/sso/callback`;

  let source: 'tenant' | 'env' = 'env';
  let tenantSlug: string | null = null;
  let issuerUrl: string;
  let clientId: string;
  let scopes: string;
  let policy = outboundPolicy();

  const dbCfg = tenantParam || emailDomain
    ? await resolveSsoConfig(authDb().db, { tenantSlug: tenantParam, emailDomain })
    : null;

  if (dbCfg) {
    source = 'tenant';
    tenantSlug = dbCfg.tenantSlug;
    issuerUrl = dbCfg.issuerUrl;
    clientId = dbCfg.clientId;
    scopes = dbCfg.scopes;
  } else {
    const envCfg = getOidcConfig();
    if (!envCfg) {
      return NextResponse.redirect(new URL('/connexion?sso_err=disabled', baseUrl));
    }
    issuerUrl = envCfg.issuerUrl;
    clientId = envCfg.clientId;
    scopes = envCfg.scopes;
    policy = trustOidcIssuer(policy, issuerUrl);
  }

  try {
    const discovery = await discoverOidc(issuerUrl, policy);
    const { verifier, challenge, state, nonce } = createPkcePair();

    const authUrl = new URL(discovery.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', scopes);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('nonce', nonce);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    if (emailParam) authUrl.searchParams.set('login_hint', emailParam);

    const res = NextResponse.redirect(authUrl);
    const secure = baseUrl.startsWith('https://');
    res.cookies.set(
      'toron_oidc_state',
      JSON.stringify({ state, verifier, nonce, suite, source, tenantSlug }),
      {
        httpOnly: true,
        sameSite: 'lax',
        secure,
        maxAge: 600,
        path: '/api/auth/sso',
      },
    );
    return res;
  } catch {
    return NextResponse.redirect(new URL('/connexion?sso_err=discovery', baseUrl));
  }
}
