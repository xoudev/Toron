import type { OutboundPolicy } from '@toron/core';

/** Ce dont les intégrations ont besoin, fourni par le web ou le worker (ce paquet ne lit jamais l'environnement). */
export interface IntegrationRuntime {
  /** BETTER_AUTH_SECRET : déchiffre les secrets d'intégration. Null : non fourni à ce processus. */
  appSecret: string | null;
  policy: OutboundPolicy;
  /** Origine publique de l'application, sans barre oblique finale. */
  publicBaseUrl: string;
}
