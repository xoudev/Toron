import { failExport, withTenant, type ClaimedExport, type Db } from '@toron/db';

const TYPST_FAILURE = /^(Typst a échoué \(code \d+\)|Compilation Typst : délai dépassé)/;

/**
 * Cause enregistrée avec l'export. Le compilateur cite sa source et le pilote
 * SQL sa requête : seul le début, écrit par Toron, sort du processus.
 */
export function exportFailureReason(err: unknown): string {
  const known = err instanceof Error ? TYPST_FAILURE.exec(err.message)?.[1] : undefined;
  return known ?? 'Erreur interne pendant la génération du document';
}

export async function recordExportFailure(db: Db, job: ClaimedExport, err: unknown): Promise<void> {
  await withTenant(db, job.tenantId, (tx) => failExport(tx, job.id, `${exportFailureReason(err)}. Relancez l’export.`)).catch(() => {});
}
