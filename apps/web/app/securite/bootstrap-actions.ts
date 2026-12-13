'use server';

import { appError } from '@toron/core';
import { getBootstrapAdminStatus, revokeBootstrapAdmins, schema } from '@toron/db';
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

import { logFailure, type ActionResult } from '@/lib/action-guard';
import { auth } from '@/lib/auth';
import { authDb } from '@/lib/db';

export async function revokeBootstrapAdminAction(): Promise<
  ActionResult<{ revokedCount: number; selfRevoked: boolean }>
> {
  const session = await auth().api.getSession({ headers: await headers() });
  if (!session) {
    return { ok: false, error: appError('NON_CONNECTE', 'Connectez-vous pour effectuer cette action.') };
  }

  try {
    const db = authDb().db;
    const status = await getBootstrapAdminStatus(db);
    if (!status.active) {
      return { ok: true, data: { revokedCount: 0, selfRevoked: false } };
    }

    const isSelfBootstrap = status.bootstrapUsers.some((u) => u.id === session.user.id);
    if (!isSelfBootstrap) {
      const ownerRows = await db
        .select({ id: schema.memberships.id })
        .from(schema.memberships)
        .where(and(eq(schema.memberships.userId, session.user.id), eq(schema.memberships.role, 'owner')))
        .limit(1);
      if (ownerRows.length === 0) {
        return {
          ok: false,
          error: appError(
            'ROLE_INSUFFISANT',
            'Seul un Propriétaire ou le compte administrateur temporaire peut révoquer le compte d’installation.',
          ),
        };
      }
    }

    const res = await revokeBootstrapAdmins(db, false);
    if (res.outcome === 'proprietaire_requis') {
      return {
        ok: false,
        error: appError(
          'PROPRIETAIRE_REQUIS',
          'Créez et activez d’abord au moins un vrai compte Propriétaire (via Paramètres > Membres) avant de supprimer l’admin temporaire.',
        ),
      };
    }

    revalidatePath('/organisations');
    revalidatePath('/t', 'layout');
    return {
      ok: true,
      data: { revokedCount: res.revokedCount, selfRevoked: isSelfBootstrap },
    };
  } catch (err) {
    return {
      ok: false,
      error: logFailure(
        err,
        appError('ECHEC_REVOCATION', 'La révocation du compte temporaire a échoué. Réessayez ou utilisez ./install.sh --revoke-bootstrap.'),
      ),
    };
  }
}
