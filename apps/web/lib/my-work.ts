import 'server-only';

import { workKindEnabled, type WorkItem } from '@toron/core';
import { listMyWork, withTenant } from '@toron/db';
import { cache } from 'react';

import { appDb } from './db';
import { getOrganisationOverview } from './organisation-overview';

/** Travail de la personne connectée, lu une seule fois par requête (menu et page). */
export const getMyWork = cache(async (tenantId: string, userId: string): Promise<WorkItem[]> => {
  const [{ disabledModules }, items] = await Promise.all([
    getOrganisationOverview(tenantId),
    withTenant(appDb().db, tenantId, (tx) => listMyWork(tx, userId)),
  ]);
  return items.filter((i) => workKindEnabled(i.kind, disabledModules));
});
