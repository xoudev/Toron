import { parsePrivateHosts, trimTrailingSlashes } from '@toron/core';
import type { IntegrationRuntime } from '@toron/integrations';
import { z } from 'zod';

const optional = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

const WorkerEnvSchema = z.object({
  DATABASE_URL_APP: z.string({ error: 'DATABASE_URL_APP manquante — chaîne de connexion du rôle applicatif (toron_app).' }).min(1, 'DATABASE_URL_APP vide — chaîne de connexion du rôle applicatif (toron_app).'),
  PUBLIC_BASE_URL: z.url('PUBLIC_BASE_URL invalide — adresse publique de l’application attendue.').default('http://localhost:3000'),
  TORON_ENV: z.enum(['local', 'staging', 'production'], 'TORON_ENV invalide — attendu local, staging ou production.').default('production'),
  // Même valeur que l'application : elle déchiffre les jetons des connecteurs et du ticketing.
  BETTER_AUTH_SECRET: optional,
  OUTBOUND_PRIVATE_HOSTS: optional,
  WORKER_POLL_MS: z.coerce.number().int().min(100).default(2_000),
  SCHEDULER_INTERVAL_MS: z.coerce.number().int().min(1_000).default(60_000),
});

export interface WorkerConfig {
  databaseUrl: string;
  pollMs: number;
  schedulerMs: number;
  runtime: IntegrationRuntime;
}

/** Valide l'environnement ; lève une erreur qui liste chaque cause. */
export function parseWorkerEnv(source: Record<string, string | undefined>): WorkerConfig {
  const parsed = WorkerEnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Configuration du worker invalide : ${parsed.error.issues.map((i) => i.message).join(' · ')}`);
  }
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL_APP,
    pollMs: e.WORKER_POLL_MS,
    schedulerMs: e.SCHEDULER_INTERVAL_MS,
    runtime: {
      appSecret: e.BETTER_AUTH_SECRET ?? null,
      policy: { allowLocal: e.TORON_ENV === 'local', privateHosts: parsePrivateHosts(e.OUTBOUND_PRIVATE_HOSTS) },
      publicBaseUrl: trimTrailingSlashes(e.PUBLIC_BASE_URL),
    },
  };
}
