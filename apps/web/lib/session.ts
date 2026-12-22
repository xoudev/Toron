import 'server-only';

import { headers } from 'next/headers';
import { cache } from 'react';

import { auth } from './auth.ts';

/**
 * Session courante, quelle que soit sa portée. `ssoTenantId` non nul : elle a
 * été ouverte par le SSO d'une organisation et ne vaut que pour elle, parce
 * que cette organisation choisit seule son fournisseur d'identité.
 */
export const getSession = cache(async () => auth().api.getSession({ headers: await headers() }));

export type AccountSession = NonNullable<Awaited<ReturnType<typeof getSession>>>;

/**
 * Session valable pour le compte entier (organisations, invitations, sécurité,
 * création d'espace), ou null si elle est absente ou limitée à une organisation.
 */
export async function getAccountSession(): Promise<AccountSession | null> {
  const session = await getSession();
  return session && !session.session.ssoTenantId ? session : null;
}
