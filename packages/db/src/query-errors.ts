import { DrizzleQueryError } from 'drizzle-orm/errors';
import { PgPreparedQuery } from 'drizzle-orm/pg-core';

// Drizzle recopie les paramètres de la requête dans le message de ses erreurs,
// et PostgreSQL la valeur fautive dans « detail » : adresses, noms, contenu de
// documents finiraient dans les journaux au premier incident. Les valeurs sont
// retirées ici, à la source, avant que quiconque puisse écrire l'erreur.

/** Ce qui sert au diagnostic sans rien dire du contenu. */
const KEPT_FIELDS = ['name', 'code', 'severity', 'schema_name', 'table_name', 'column_name', 'constraint_name', 'routine'] as const;

/**
 * Copie sans valeurs : le pilote attache les paramètres à son erreur par des
 * propriétés non effaçables, il faut donc une nouvelle erreur.
 */
function safeCause(cause: Error & Partial<Record<(typeof KEPT_FIELDS)[number], unknown>>): Error {
  // Classe 22 (donnée invalide) : le message cite la valeur entre guillemets.
  const quotesValue = typeof cause.code === 'string' && cause.code.startsWith('22');
  const message = quotesValue ? cause.message.split('"')[0]!.trimEnd().replace(/:$/, '') : cause.message;
  const safe = new Error(message);
  for (const field of KEPT_FIELDS) {
    if (cause[field] !== undefined) Object.defineProperty(safe, field, { value: cause[field], enumerable: true, configurable: true, writable: true });
  }
  if (cause.stack) safe.stack = cause.stack.replace(cause.message, () => message);
  return safe;
}

function withoutValues(err: unknown): unknown {
  if (!(err instanceof DrizzleQueryError)) return err;
  const before = err.message;
  const after = `Failed query: ${err.query}`;
  err.message = after;
  if (err.stack) err.stack = err.stack.replace(before, () => after);
  err.params = [];
  if (err.cause instanceof Error) err.cause = safeCause(err.cause);
  return err;
}

type RunQuery = (this: unknown, sql: string, params: unknown[], run: () => Promise<unknown>) => Promise<unknown>;

/** Point de passage de toutes les requêtes Drizzle ; le test échoue si une version le déplace. */
const prepared = PgPreparedQuery.prototype as unknown as { queryWithCache: RunQuery };
const run = prepared.queryWithCache;
prepared.queryWithCache = async function queryWithoutLeak(...args) {
  try {
    return await run.apply(this, args);
  } catch (err) {
    throw withoutValues(err);
  }
};
