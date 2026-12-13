import { NextResponse } from 'next/server';

import { env } from '@/lib/env';
import { createPkcePair, discoverOidc, getOidcConfig } from '@/lib/oidc';
import { safeInternalPath } from '@/lib/safe-path';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const cfg = getOidcConfig();
  if (!cfg) {
    return NextResponse.json({ error: 'SSO OIDC non configuré sur cette instance.' }, { status: 404 });
  }

  const url = new URL(req.url);
  const suite = safeInternalPath(url.searchParams.get('suite'));
  const baseUrl = env().BETTER_AUTH_URL.replace(/\/$/, '');
  const redirectUri = `${baseUrl}/api/auth/sso/callback`;

  try {
    const discovery = await discoverOidc(cfg.issuerUrl);
    const { verifier, challenge, state } = createPkcePair();

    const authUrl = new URL(discovery.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', cfg.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', cfg.scopes);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    const res = NextResponse.redirect(authUrl);
    const secure = baseUrl.startsWith('https://');
    res.cookies.set('toron_oidc_state', JSON.stringify({ state, verifier, suite }), {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: 600,
      path: '/api/auth/sso',
    });
    return res;
  } catch {
    return NextResponse.redirect(new URL('/connexion?sso_err=discovery', baseUrl));
  }
}
