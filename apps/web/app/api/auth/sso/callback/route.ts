import { createHmac, randomBytes, randomUUID } from 'node:crypto';

import { normalizeEmail, type MembershipRole } from '@toron/core';
import { jitProvisionSsoMembership, resolveMemberAccess, resolveSsoConfig, schema } from '@toron/db';
import { decryptIntegrationSecret, safeFetch } from '@toron/integrations';
import { sql } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { authDb } from '@/lib/db';
import { env } from '@/lib/env';
import { outboundPolicy } from '@/lib/integrations';
import { logSecurityEvent } from '@/lib/logger';
import { discoverOidc, getOidcConfig, trustOidcIssuer, verifyOidcIdToken } from '@/lib/oidc';
import { safeInternalPath } from '@/lib/safe-path';

export const dynamic = 'force-dynamic';

function signBetterAuthCookie(token: string, secret: string): string {
  const sig = createHmac('sha256', secret).update(token).digest('base64');
  return `${token}.${sig}`;
}

interface SavedOidcState {
  state: string;
  verifier: string;
  nonce?: string;
  suite?: string;
  source?: 'tenant' | 'env';
  tenantSlug?: string | null;
}

export async function GET(req: Request) {
  const baseUrl = env().BETTER_AUTH_URL.replace(/\/$/, '');
  const appSecret = env().BETTER_AUTH_SECRET;

  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookieStore = await cookies();
  const rawStateCookie = cookieStore.get('toron_oidc_state')?.value;

  if (!code || !state || !rawStateCookie) {
    logSecurityEvent('sso.callback_invalid_state', { route: '/api/auth/sso/callback', status: 302 }, 'warn');
    return NextResponse.redirect(new URL('/connexion?sso_err=state', baseUrl));
  }

  let saved: SavedOidcState;
  try {
    saved = JSON.parse(rawStateCookie) as SavedOidcState;
  } catch {
    return NextResponse.redirect(new URL('/connexion?sso_err=state', baseUrl));
  }
  if (saved.state !== state) {
    return NextResponse.redirect(new URL('/connexion?sso_err=state', baseUrl));
  }

  let issuerUrl: string;
  let clientId: string;
  let clientSecret: string;
  let tenantId: string | null = null;
  let tenantSlug: string | null = null;
  let jitProvisioning = false;
  let defaultRole: MembershipRole = 'lecteur';
  let allowedDomains: string[] = [];
  let policy = outboundPolicy();

  if (saved.source === 'tenant' && saved.tenantSlug) {
    const dbCfg = await resolveSsoConfig(authDb().db, { tenantSlug: saved.tenantSlug });
    if (!dbCfg) return NextResponse.redirect(new URL('/connexion?sso_err=disabled', baseUrl));
    try {
      clientSecret = decryptIntegrationSecret(dbCfg.clientSecretEnc, appSecret);
    } catch {
      return NextResponse.redirect(new URL('/connexion?sso_err=config', baseUrl));
    }
    issuerUrl = dbCfg.issuerUrl;
    clientId = dbCfg.clientId;
    tenantId = dbCfg.tenantId;
    tenantSlug = dbCfg.tenantSlug;
    jitProvisioning = dbCfg.jitProvisioning;
    defaultRole = dbCfg.defaultRole;
    allowedDomains = dbCfg.emailDomains;
  } else {
    const envCfg = getOidcConfig();
    if (!envCfg) return NextResponse.redirect(new URL('/connexion?sso_err=disabled', baseUrl));
    issuerUrl = envCfg.issuerUrl;
    clientId = envCfg.clientId;
    clientSecret = envCfg.clientSecret;
    policy = trustOidcIssuer(policy, issuerUrl);
  }

  try {
    const discovery = await discoverOidc(issuerUrl, policy);
    const redirectUri = `${baseUrl}/api/auth/sso/callback`;

    const tokenRes = await safeFetch(discovery.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
        code_verifier: saved.verifier,
      }).toString(),
    }, policy);
    if (!tokenRes.ok) {
      logSecurityEvent('sso.token_exchange_failed', { route: '/api/auth/sso/callback', tenantSlug: tenantSlug ?? undefined, status: tokenRes.status }, 'warn');
      return NextResponse.redirect(new URL('/connexion?sso_err=token', baseUrl));
    }
    const tokens = (tokenRes.json ?? {}) as { access_token?: string; id_token?: string };

    let profileEmail: string | undefined;
    let profileVerified: boolean | undefined;
    let profileName: string | undefined;

    // 1. Vérification cryptographique de l'ID Token via JWKS (RS256 / ES256)
    if (tokens.id_token && discovery.jwks_uri && saved.nonce) {
      try {
        const verified = await verifyOidcIdToken(tokens.id_token, {
          issuer: discovery.issuer ?? issuerUrl,
          clientId,
          jwksUri: discovery.jwks_uri,
          nonce: saved.nonce,
          policy,
        });
        profileEmail = verified.email;
        profileVerified = verified.email_verified;
        profileName = verified.name;
      } catch {
        return NextResponse.redirect(new URL('/connexion?sso_err=id_token', baseUrl));
      }
    }

    // 2. Complément / repli UserInfo si nécessaire
    if ((!profileEmail || !profileName) && tokens.access_token && discovery.userinfo_endpoint) {
      const userInfoRes = await safeFetch(discovery.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        timeoutMs: 6000,
      }, policy);
      if (userInfoRes.ok) {
        const info = (userInfoRes.json ?? {}) as { email?: string; email_verified?: boolean; name?: string };
        profileEmail ??= info.email;
        profileVerified ??= info.email_verified;
        profileName ??= info.name;
      }
    }

    if (!profileEmail || profileVerified === false) {
      return NextResponse.redirect(new URL('/connexion?sso_err=email', baseUrl));
    }

    const email = normalizeEmail(profileEmail);
    const domain = email.split('@').pop() ?? '';
    if (allowedDomains.length > 0 && !allowedDomains.includes(domain)) {
      return NextResponse.redirect(new URL('/connexion?sso_err=domain', baseUrl));
    }

    const db = authDb().db;
    const found = await db.execute(sql`
      SELECT id FROM users WHERE lower(email) = ${email} AND bootstrap_revoked_at IS NULL LIMIT 1
    `);
    let userId = (found as unknown as { id: string }[])[0]?.id ?? null;

    // Provisionnement JIT si activé pour l'organisation
    if (!userId) {
      if (!jitProvisioning || !tenantId) {
        return NextResponse.redirect(new URL('/connexion?sso_err=unknown_user', baseUrl));
      }
      const displayName = (profileName?.trim() || email.split('@')[0] || 'Utilisateur SSO').slice(0, 120);
      const [inserted] = await db
        .insert(schema.users)
        .values({
          email,
          name: displayName,
          // Seul le fournisseur choisi par l'exploitant fait foi sur une adresse.
          emailVerified: !tenantId,
        })
        .returning({ id: schema.users.id });
      userId = inserted!.id;
    }

    if (jitProvisioning && tenantId) {
      await jitProvisionSsoMembership(db, tenantId, userId, defaultRole);
    }
    // Une organisation n'authentifie que ses membres : son fournisseur
    // d'identité peut affirmer n'importe quelle adresse.
    if (tenantId && !(await resolveMemberAccess(db, tenantId, userId))) {
      logSecurityEvent('sso.not_a_member', { route: '/api/auth/sso/callback', tenantSlug: tenantSlug ?? undefined, status: 302 }, 'warn');
      return NextResponse.redirect(new URL('/connexion?sso_err=unknown_user', baseUrl));
    }

    const sessionToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(schema.sessions).values({
      id: randomUUID(),
      userId,
      token: sessionToken,
      expiresAt,
      ipAddress: null,
      userAgent: 'oidc-sso',
      ssoTenantId: tenantId,
    });

    const tenantHome = tenantSlug ? `/t/${tenantSlug}` : null;
    const wanted = safeInternalPath(saved.suite ?? null);
    const suite = tenantHome && wanted !== tenantHome && !wanted.startsWith(`${tenantHome}/`) ? tenantHome : wanted;
    const res = NextResponse.redirect(new URL(suite, baseUrl));
    const secure = baseUrl.startsWith('https://');
    const cookieName = secure ? '__Secure-better-auth.session_token' : 'better-auth.session_token';
    res.cookies.set(cookieName, signBetterAuthCookie(sessionToken, appSecret), {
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
