import 'server-only';

import { appError, canEditModule, normalizeIp, type Access, type AppError, type PermissionModule } from '@toron/core';
import { headers } from 'next/headers';

import { getTenantContext } from './tenant-context-cache.ts';

// Garde commune des server actions du produit (S4/S5) : contexte tenant
// re-résolu côté serveur (le layout ne protège pas les actions), RBAC,
// normalisation de l'IP source, journalisation corrélée des échecs.

// normalizeIp vit dans @toron/core (l'authentification s'en sert aussi) ;
// réexportée pour les appelants existants.
export { normalizeIp };

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: AppError };

export interface Authorized {
  tenantId: string;
  userId: string;
  access: Access;
  ip?: string;
  userAgent?: string;
}

export function isActionError(v: Authorized | AppError): v is AppError {
  return 'code' in v;
}

/**
 * Autorise une mutation pour tout membre dont les droits satisfont `allowed`. Le tenantId
 * renvoyé provient TOUJOURS d'ici, jamais du formulaire.
 */
export async function authorizeRole(
  slug: string,
  allowed: (access: Access) => boolean,
  refusal: string,
): Promise<Authorized | AppError> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') {
    return appError(
      'ACCES_REFUSE',
      'Accès refusé : reconnectez-vous, puis réessayez depuis votre organisation.',
    );
  }
  if (!allowed(ctx.access)) return appError('ROLE_INSUFFISANT', refusal);
  const h = await headers();
  return {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    access: ctx.access,
    ip: normalizeIp(h.get('x-forwarded-for')),
    userAgent: h.get('user-agent') || undefined,
  };
}

/** Autorise une mutation sur un module : droit « gestion » du rôle système ou personnalisé. */
export function authorizeModule(slug: string, module: PermissionModule): Promise<Authorized | AppError> {
  return authorizeRole(
    slug,
    (access) => canEditModule(access, module),
    'Votre rôle est en lecture seule sur ce module : demandez à un responsable d’effectuer cette action ou d’élargir vos droits.',
  );
}

/**
 * Journalise l'échec d'une action côté serveur, corrélé par correlationId
 * (chaîne de format littérale — pas d'interpolation dans le format, S4/§13).
 */
export function logFailure(err: unknown, error: AppError): AppError {
  console.error('[toron] échec d’action', {
    correlationId: error.correlationId,
    code: error.code,
    cause: err instanceof Error ? err.message : String(err),
  });
  return error;
}
