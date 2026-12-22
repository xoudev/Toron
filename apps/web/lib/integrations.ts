import 'server-only';

import { parsePrivateHosts, type OutboundPolicy } from '@toron/core';
import type { IntegrationRuntime } from '@toron/integrations';

import { env } from './env.ts';

/** Politique des appels sortants : adresses privées réservées au poste local et aux hôtes déclarés par l'exploitant. */
export function outboundPolicy(): OutboundPolicy {
  const e = env();
  return { allowLocal: e.TORON_ENV === 'local', privateHosts: parsePrivateHosts(e.OUTBOUND_PRIVATE_HOSTS) };
}

export function integrationRuntime(): IntegrationRuntime {
  const e = env();
  return { appSecret: e.BETTER_AUTH_SECRET, policy: outboundPolicy(), publicBaseUrl: e.BETTER_AUTH_URL.replace(/\/+$/, '') };
}
