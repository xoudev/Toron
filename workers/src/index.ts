// @toron/workers — worker de compilation des livrables scellés (ADR-5/6/7).
// MVP : polling de la table exports via claim_next_export() ; compilation
// Typst + scellage. pg-boss sera introduit avec d'autres types de jobs.

import { claimNextExport, createDb } from '@toron/db';

import { processSoaExport } from './soa-export.ts';
import { processPvExport } from './pv-export.ts';
import { processEbiosExport } from './ebios-export.ts';
import { processBoardExport } from './board-export.ts';
import { parseWorkerEnv, type WorkerConfig } from './env.ts';
import { errorCode } from './mail/log.ts';
import { runSchedulerPass } from './scheduler.ts';

let config: WorkerConfig;
try {
  config = parseWorkerEnv(process.env);
} catch (err) {
  console.error(err instanceof Error ? err.message : 'Configuration du worker invalide.');
  process.exit(1);
}
const PUBLIC_BASE_URL = config.runtime.publicBaseUrl;
if (!config.runtime.appSecret) {
  console.warn('[worker] BETTER_AUTH_SECRET absent : les connecteurs et tickets protégés par un jeton seront en erreur. Fournissez la même valeur que l’application.');
}

const { db, close } = createDb(config.databaseUrl);
let running = true;

async function exportLoop(): Promise<void> {
  console.warn(`[worker] démarré · base de vérification ${PUBLIC_BASE_URL}`);
  while (running) {
    let processedSomething = false;
    try {
      const job = await claimNextExport(db);
      if (job) {
        processedSomething = true;
        console.warn(`[worker] export ${job.type} ${job.id} — compilation`);
        try {
          if (job.type === 'pv') await processPvExport(db, job, PUBLIC_BASE_URL);
          else if (job.type === 'ebios') await processEbiosExport(db, job, PUBLIC_BASE_URL);
          else if (job.type === 'rapport') await processBoardExport(db, job, PUBLIC_BASE_URL);
          else await processSoaExport(db, job, PUBLIC_BASE_URL);
          console.warn(`[worker] export ${job.id} scellé`);
        } catch (err) {
          console.error('[worker] export en échec', {
            id: job.id,
            // Jamais le détail du compilateur : il cite la source, donc des titres et des noms.
            cause: err instanceof Error ? err.message.split(' : ')[0] : 'erreur inconnue',
          });
        }
      }
    } catch (err) {
      console.error('[worker] boucle', { cause: err instanceof Error ? err.message : String(err) });
    }
    // Enchaîne s'il y avait du travail, sinon attend avant de re-sonder.
    if (!processedSomething) await sleep(config.pollMs);
  }
}

/** Boucle distincte : un connecteur lent ne retarde pas la génération des PDF. */
async function schedulerLoop(): Promise<void> {
  while (running) {
    try {
      await runSchedulerPass(db, config.runtime, () => running);
    } catch (err) {
      console.error('[planificateur] passage interrompu', { code: errorCode(err) });
    }
    await sleep(config.schedulerMs);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function shutdown(signal: string): Promise<void> {
  console.warn(`[worker] arrêt (${signal})`);
  running = false;
  await close().catch(() => {});
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await Promise.all([exportLoop(), schedulerLoop()]);
