// Exécution complète d'un connecteur : contrôle, preuve, historique, journal.
// Partagée par le bouton « Exécuter » (web) et le planificateur (worker).

import { connectorEvidenceDue, sha256Hex, todayParis, type ConnectorKind } from '@toron/core';
import {
  createEvidence,
  getConnectorRaw,
  lastConnectorEvidence,
  recordConnectorRun,
  renewEvidence,
  withTenant,
  writeAuditEntry,
  type Db,
} from '@toron/db';

import { runComplianceConnector, type ConnectorExecutionResult } from './connector-runner.ts';
import type { IntegrationRuntime } from './runtime.ts';
import { decryptIntegrationSecret } from './secrets.ts';

export interface ConnectorJobInput {
  tenantId: string;
  connectorId: string;
  /** Null : exécution planifiée. */
  actor: { userId: string; ip?: string; userAgent?: string } | null;
}

export type ConnectorJobOutcome =
  | { ok: true; result: ConnectorExecutionResult; evidenceId: string | null }
  | { ok: false; reason: string };

const SECRET_UNREADABLE: ConnectorExecutionResult = (() => {
  const reason = 'Jeton enregistré illisible (secret applicatif absent ou modifié). Supprimez puis recréez le connecteur avec son jeton.';
  return { status: 'erreur', summary: reason, checks: [{ key: 'jeton', label: 'Lecture du jeton', passed: false, detail: reason }], driftCount: 0 };
})();

function readSecret(secretEnc: string | null, appSecret: string | null): { ok: true; secret: string | null } | { ok: false } {
  if (!secretEnc) return { ok: true, secret: null };
  try {
    return { ok: true, secret: decryptIntegrationSecret(secretEnc, appSecret ?? '') };
  } catch {
    return { ok: false };
  }
}

export async function executeConnector(
  db: Db,
  rt: IntegrationRuntime,
  input: ConnectorJobInput,
  run: typeof runComplianceConnector = runComplianceConnector,
  now: Date = new Date(),
): Promise<ConnectorJobOutcome> {
  const raw = await withTenant(db, input.tenantId, (tx) => getConnectorRaw(tx, input.connectorId));
  if (!raw) return { ok: false, reason: 'Connecteur introuvable.' };

  // Appel réseau hors transaction : il ne doit jamais retenir une connexion Postgres.
  const token = readSecret(raw.secretEnc, rt.appSecret);
  const result = token.ok
    ? await run(rt, { kind: raw.kind as ConnectorKind, target: raw.target, secret: token.secret })
    : SECRET_UNREADABLE;

  const evidenceId = await withTenant(db, input.tenantId, async (tx) => {
    const previous = await lastConnectorEvidence(tx, raw.id);
    let created: string | null = null;
    if (connectorEvidenceDue({ status: result.status, autoEvidence: raw.autoEvidence, scheduled: input.actor === null, lastEvidenceAt: previous?.collectedAt ?? null }, now)) {
      const today = todayParis(now);
      const content = Buffer.from(JSON.stringify({
        connecteur: raw.name, type: raw.kind, cible: raw.target, executeLe: now.toISOString(),
        statut: result.status, resume: result.summary, controles: result.checks,
      }, null, 2), 'utf8');
      const file = { tenantId: input.tenantId, fileName: `connecteur-${raw.kind}-${today}.json`, content, sha256: sha256Hex(content), collectedAt: today };
      const collectorUserId = input.actor?.userId ?? null;
      // La preuve précédente du même connecteur est renouvelée : une seule reste en cours.
      const renewed = previous ? await renewEvidence(tx, { ...file, previousId: previous.id, validUntil: null, collectorUserId }) : null;
      created = renewed?.outcome === 'renouvelee'
        ? renewed.evidenceId
        : await createEvidence(tx, {
            ...file,
            title: `Contrôle automatique : ${raw.name}`,
            type: 'export',
            validUntil: new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10),
            recurrence: 'trimestrielle',
            collectorUserId,
            links: raw.linkedControlId ? [{ targetType: 'control', targetId: raw.linkedControlId }] : [],
          });
    }
    await recordConnectorRun(tx, {
      tenantId: input.tenantId, connectorId: raw.id, status: result.status, summary: result.summary,
      checks: result.checks, driftCount: result.driftCount, evidenceId: created,
    });
    await writeAuditEntry(tx, {
      tenantId: input.tenantId,
      actorUserId: input.actor?.userId,
      action: 'connector.executed',
      objectType: 'compliance_connector',
      objectId: raw.id,
      after: { status: result.status, driftCount: result.driftCount, evidenceId: created, planifie: input.actor === null },
      ip: input.actor?.ip,
      userAgent: input.actor?.userAgent,
    });
    return created;
  });
  return { ok: true, result, evidenceId };
}
