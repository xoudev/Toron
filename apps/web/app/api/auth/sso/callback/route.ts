import { createHmac, randomBytes, randomUUID } from 'node:crypto';

import { normalizeEmail } from '@toron/core';
import { schema } from '@toron/db';
import { sql } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { authDb } from '@/lib/db';
import { env } from '@/lib/env';
import { discoverOidc, getOidcConfig } from '@/lib/oidc';
import { safeInternalPath } from '@/lib/safe-path';

export const dynamic = 'force-dynamic';

function signBetterAuthCookie(token: string, secret: string): string {
  const sig = createHmac('sha256', secret).update(token).digest('base64');
  return `${token}.${sig}`;
}

export async function GET(req: Request) {
  const baseUrl = env().BETTER_AUTH_URL.replace(/\/$/, '');
  const cfg = getOidcConfig();
  if (!cfg) return NextResponse.redirect(new URL('/connexion?sso_err=disabled', baseUrl));

  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookieStore = await cookies();
  const rawStateCookie = cookieStore.get('toron_oidc_state')?.value;

  if (!code || !state || !rawStateCookie) {
    return NextResponse.redirect(new URL('/connexion?sso_err=state', baseUrl));
  }

  let saved: { state: string; verifier: string; suite?: string };
  try {
    saved = JSON.parse(rawStateCookie) as { state: string; verifier: string; suite?: string };
  } catch {
    return NextResponse.redirect(new URL('/connexion?sso_err=state', baseUrl));
  }
  if (saved.state !== state) {
    return NextResponse.redirect(new URL('/connexion?sso_err=state', baseUrl));
  }

  try {
    const discovery = await discoverOidc(cfg.issuerUrl);
    const redirectUri = `${baseUrl}/api/auth/sso/callback`;

    const tokenRes = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code_verifier: saved.verifier,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!tokenRes.ok) {
      return NextResponse.redirect(new URL('/connexion?sso_err=token', baseUrl));
    }
    const tokens = (await tokenRes.json()) as { access_token?: string };
    if (!tokens.access_token || !discovery.userinfo_endpoint) {
      return NextResponse.redirect(new URL('/connexion?sso_err=userinfo', baseUrl));
    }

    const userInfoRes = await fetch(discovery.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!userInfoRes.ok) {
      return NextResponse.redirect(new URL('/connexion?sso_err=userinfo', baseUrl));
    }
    const profile = (await userInfoRes.json()) as { email?: string; email_verified?: boolean };
    if (!profile.email || profile.email_verified === false) {
      return NextResponse.redirect(new URL('/connexion?sso_err=email', baseUrl));
    }

    const email = normalizeEmail(profile.email);
    const db = authDb().db;
    const found = await db.execute(sql`
      SELECT id FROM users WHERE lower(email) = ${email} AND bootstrap_revoked_at IS NULL LIMIT 1
    `);
    const userRow = (found as unknown as { id: string }[])[0];
    if (!userRow) {
      return NextResponse.redirect(new URL('/connexion?sso_err=unknown_user', baseUrl));
    }

    const sessionToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(schema.sessions).values({
      id: randomUUID(),
      userId: userRow.id,
      token: sessionToken,
      expiresAt,
      ipAddress: null,
      userAgent: 'oidc-sso',
    });

    const suite = safeInternalPath(saved.suite ?? '/organisations');
    const res = NextResponse.redirect(new URL(suite, baseUrl));
    const secure = baseUrl.startsWith('https://');
    const cookieName = secure ? '__Secure-better-auth.session_token' : 'better-auth.session_token';
    res.cookies.set(cookieName, signBetterAuthCookie(sessionToken, env().BETTER_AUTH_SECRET), {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      expires: expiresAt,
      path: '/',
    });
    res.cookies.delete('toron_oidc_state');
    return res;
  } catch {
    return NextResponse.redirect(new URL('/connexion?sso_err=failed', baseUrl));
  }
}
