import 'server-only';

import { isMembershipExpired, tenantAccessVerdict, type Access } from '@toron/core';
import { resolveMemberAccess, schema } from '@toron/db';
import { eq } from 'drizzle-orm';

import { authDb } from './db.ts';
import { getSession } from './session.ts';

export type TenantContext =
  | { verdict: 'non_connecte' }
  | { verdict: 'refuse' }
  /** `viaSso` : session limitée à l'organisation, qui ne peut pas activer la double authentification. */
  | { verdict: 'totp_requis'; tenantId: string; tenantName: string; viaSso: boolean }
  | {
      verdict: 'autorise';
      tenantId: string;
      tenantName: string;
      userId: string;
      userName: string;
      access: Access;
      viaSso: boolean;
    };

/**
 * Résolution du contexte tenant (RM §5.1) : session → tenant (slug) →
 * membership, vérifiée CÔTÉ SERVEUR à chaque requête. C'est le préalable
 * obligatoire à tout withTenant() — la « vérification de l'appartenance »
 * exigée par l'ADR-3. Exécutée via le rôle toron_auth.
 */
export async function resolveTenantContext(slug: string): Promise<TenantContext> {
  const session = await getSession();
  if (!session) return { verdict: 'non_connecte' };

  const db = authDb().db;
  const [tenant] = await db
    .select({ id: schema.tenants.id, name: schema.tenants.name })
    .from(schema.tenants)
    .where(eq(schema.tenants.slug, slug));
  // Tenant inconnu et non-membre produisent le même verdict : ne pas
  // révéler l'existence d'un tenant à un tiers (S1).
  if (!tenant) return { verdict: 'refuse' };

  // Une session SSO n'ouvre que l'organisation qui l'a émise.
  const viaSso = Boolean(session.session.ssoTenantId);
  if (viaSso && session.session.ssoTenantId !== tenant.id) return { verdict: 'refuse' };

  const membership = await resolveMemberAccess(db, tenant.id, session.user.id);
  // Révocation automatique des accès temporaires expirés (ex. auditeur externe / SCIM offboarding)
  if (!membership || isMembershipExpired(membership.expiresAt)) return { verdict: 'refuse' };

  const verdict = tenantAccessVerdict({
    access: membership.access,
    twoFactorEnabled: Boolean(session.user.twoFactorEnabled),
  });
  if (verdict === 'refuse') return { verdict: 'refuse' };
  if (verdict === 'totp_requis') {
    return { verdict: 'totp_requis', tenantId: tenant.id, tenantName: tenant.name, viaSso };
  }
  return {
    verdict: 'autorise',
    tenantId: tenant.id,
    tenantName: tenant.name,
    userId: session.user.id,
    userName: session.user.name || session.user.email,
    access: membership.access,
    viaSso,
  };
}
