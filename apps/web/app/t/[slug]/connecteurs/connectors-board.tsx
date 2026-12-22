'use client';

import { CONNECTOR_KINDS, CONNECTOR_META, type ConnectorCheckItem, type ConnectorKind } from '@toron/core';
import type { ConnectorRow, ConnectorRunRow } from '@toron/db';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { RowMenu } from '@/components/row-menu';

import {
  createConnectorAction,
  deleteConnectorAction,
  loadConnectorRunsAction,
  runConnectorNowAction,
} from './connector-actions';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  conforme: { label: 'Conforme', cls: 'pill--ok' },
  derive: { label: 'Dérive détectée', cls: 'pill--warn' },
  erreur: { label: 'Erreur', cls: 'pill--danger' },
};

export function ConnectorsBoard({
  slug,
  canEdit,
  connectors,
  controls,
}: {
  slug: string;
  canEdit: boolean;
  connectors: ConnectorRow[];
  controls: { id: string; title: string }[];
}) {
  const router = useRouter();
  const [showNew, setShowNew] = useState(false);
  const [kind, setKind] = useState<ConnectorKind>('http_tls');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [runs, setRuns] = useState<ConnectorRunRow[]>([]);
  const [lastRunChecks, setLastRunChecks] = useState<{ connectorId: string; checks: ConnectorCheckItem[]; summary: string; evidenceId: string | null } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const meta = CONNECTOR_META[kind];

  function openHistory(id: string) {
    setSelectedId(id);
    startTransition(async () => {
      const list = await loadConnectorRunsAction(slug, id);
      setRuns(list);
    });
  }

  function runNow(c: ConnectorRow) {
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await runConnectorNowAction(slug, c.id);
      if (!res.ok) setError(res.message);
      else {
        setLastRunChecks({ connectorId: c.id, checks: res.checks, summary: res.summary, evidenceId: res.evidenceId });
        setFeedback(
          res.evidenceId
            ? `${res.summary} Preuve SHA-256 archivée dans le coffre.`
            : res.summary,
        );
        const list = await loadConnectorRunsAction(slug, c.id);
        setSelectedId(c.id);
        setRuns(list);
        router.refresh();
      }
    });
  }

  const okCount = connectors.filter((c) => c.lastStatus === 'conforme').length;
  const driftCount = connectors.filter((c) => c.lastStatus === 'derive' || c.lastStatus === 'erreur').length;

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band ent-alert--ok" role="status"><p>{feedback}</p></div> : null}

      {/* Summary strip + add button */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <span className="pill pill--muted">{connectors.length} connecteur{connectors.length > 1 ? 's' : ''}</span>
          <span className="pill pill--ok">{okCount} conforme{okCount > 1 ? 's' : ''}</span>
          <span className={`pill ${driftCount > 0 ? 'pill--warn' : 'pill--muted'}`}>{driftCount} dérive / erreur</span>
        </div>
        {canEdit ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNew((v) => !v)}>
            {showNew ? 'Fermer' : '+ Ajouter un connecteur'}
          </button>
        ) : null}
      </div>

      {/* Create form */}
      {showNew && canEdit ? (
        <form
          className="card settings-card"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            setError(null);
            setFeedback(null);
            startTransition(async () => {
              const res = await createConnectorAction(slug, fd);
              if (!res.ok) setError(res.message);
              else {
                form.reset();
                setShowNew(false);
                setFeedback(fd.get('schedule') === 'manual'
                  ? 'Connecteur enregistré. Cliquez sur « Exécuter » pour lancer une vérification.'
                  : 'Connecteur enregistré. La première vérification part dans le quart d’heure ; « Exécuter » la lance tout de suite.');
                router.refresh();
              }
            });
          }}
        >
          <h2 style={{ margin: 0, fontSize: 17 }}>Nouveau connecteur de conformité continue</h2>
          <div className="settings-grid">
            <label className="field">
              Type de sonde *
              <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as ConnectorKind)}>
                {CONNECTOR_KINDS.map((k) => (
                  <option key={k} value={k}>{CONNECTOR_META[k].label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Nom du connecteur *
              <input name="name" required placeholder="Ex. Production HTTPS, SPF/DMARC domaine principal..." />
            </label>
            <label className="field">
              {meta.targetLabel} *
              <input name="target" required placeholder={meta.targetPlaceholder} />
            </label>
            <label className="field">
              Fréquence de contrôle
              <select name="schedule" defaultValue="weekly">
                <option value="daily">Quotidien</option>
                <option value="weekly">Hebdomadaire</option>
                <option value="manual">Manuel uniquement</option>
              </select>
            </label>
            {meta.needsSecret ? (
              <label className="field">
                Jeton / Secret API (chiffré AES-256-GCM)
                <input name="secret" type="password" placeholder="ghp_... / glpat-... / Bearer token" />
              </label>
            ) : null}
            <label className="field">
              Contrôle interne associé (liaison auto des preuves)
              <select name="linkedControlId" defaultValue="">
                <option value="">Aucun contrôle lié</option>
                {controls.map((c) => (
                  <option key={c.id} value={c.id}>{c.title}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="hint" style={{ margin: 0 }}>{meta.description}</p>
          <label className="ent-inline-check">
            <input type="checkbox" name="autoEvidence" defaultChecked />
            <span>Archiver le rapport JSON scellé SHA-256 dans le Coffre de preuves quand le résultat est conforme (une fois par semaine au plus)</span>
          </label>
          <div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              {pending ? 'Enregistrement…' : 'Créer le connecteur'}
            </button>
          </div>
        </form>
      ) : null}

      {/* Connectors Table */}
      {connectors.length > 0 ? (
        <div className="ds-table-card">
          <div className="ds-scroll">
            <table className="ds-table" style={{ minWidth: 0 }}>
              <thead>
                <tr>
                  <th>Connecteur & cible</th>
                  <th style={{ width: 175 }}>Type</th>
                  <th style={{ width: 120 }}>Statut</th>
                  <th>Dernier résumé</th>
                  <th style={{ width: 225, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {connectors.map((c) => {
                  const badge = c.lastStatus ? STATUS_BADGE[c.lastStatus] : null;
                  return (
                    <tr key={c.id} onClick={() => openHistory(c.id)}>
                      <td>
                        <div className="ds-primary">
                          {c.name}
                          <small className="ds-mono">{c.target}</small>
                        </div>
                        {c.linkedControlTitle ? (
                          <span className="ds-chip" style={{ marginTop: 4 }}>Contrôle : {c.linkedControlTitle}</span>
                        ) : null}
                      </td>
                      <td>
                        <span className="ds-chip">{CONNECTOR_META[c.kind].label}</span>
                        <div className="ds-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                          {c.schedule === 'daily' ? 'Quotidien' : c.schedule === 'weekly' ? 'Hebdomadaire' : 'Manuel'}
                          {c.autoEvidence ? ' · Auto-preuve' : ''}
                        </div>
                      </td>
                      <td>
                        {badge ? (
                          <span className={`pill ${badge.cls}`}>{badge.label}</span>
                        ) : (
                          <span className="pill pill--muted">Jamais exécuté</span>
                        )}
                      </td>
                      <td className="ds-muted" style={{ fontSize: 12.5 }}>
                        {c.lastSummary ?? 'Lancez une vérification pour analyser la cible.'}
                      </td>
                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div className="tbl-actions">
                          {canEdit ? (
                            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => runNow(c)}>
                              Exécuter
                            </button>
                          ) : null}
                          <RowMenu
                            ariaLabel={`Actions pour ${c.name}`}
                            items={[
                              { label: 'Historique des runs', onClick: () => openHistory(c.id) },
                              ...(canEdit
                                ? [
                                    {
                                      label: 'Supprimer',
                                      danger: true,
                                      disabled: pending,
                                      onClick: () =>
                                        startTransition(async () => {
                                          await deleteConnectorAction(slug, c.id);
                                          if (selectedId === c.id) { setSelectedId(null); setRuns([]); }
                                          router.refresh();
                                        }),
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="card" style={{ padding: 28, textAlign: 'center' }}>
          <p className="ds-muted" style={{ margin: 0 }}>
            Aucun connecteur configuré. Ajoutez par exemple une sonde HTTPS/TLS ou DNS SPF/DMARC pour collecter vos premières preuves techniques en 1 clic.
          </p>
        </div>
      )}

      {/* Live checks & Run History */}
      {selectedId ? (
        <section className="card settings-card">
          <div className="settings-card-head">
            <div>
              <h2>Résultats détaillés & historique d’exécution</h2>
              <p className="hint">Chaque exécution conserve l’état point par point et l’empreinte de la preuve générée.</p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedId(null)}>Fermer</button>
          </div>

          {lastRunChecks && lastRunChecks.connectorId === selectedId ? (
            <div style={{ display: 'grid', gap: 8 }}>
              <span className="drawer-section-label">Dernière vérification en direct</span>
              {lastRunChecks.checks.map((ch) => (
                <div
                  key={ch.key}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-m)',
                    border: '1px solid var(--border)',
                    background: 'var(--surface-2)',
                  }}
                >
                  <div>
                    <strong style={{ fontSize: 13 }}>{ch.label}</strong>
                    <div className="ds-muted ds-mono" style={{ fontSize: 12 }}>{ch.detail}</div>
                  </div>
                  <span className={`pill ${ch.passed ? 'pill--ok' : 'pill--danger'}`}>
                    {ch.passed ? 'OK' : 'Dérive'}
                  </span>
                </div>
              ))}
              {lastRunChecks.evidenceId ? (
                <div>
                  <a className="btn btn-ghost btn-sm" href={`/t/${slug}/preuves`}>
                    Voir la preuve scellée dans le Coffre de preuves
                  </a>
                </div>
              ) : null}
            </div>
          ) : null}

          {runs.length > 0 ? (
            <div style={{ display: 'grid', gap: 8 }}>
              <span className="drawer-section-label">Historique ({runs.length} dernières exécutions)</span>
              {runs.map((r) => (
                <div
                  key={r.id}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-m)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div>
                    <strong style={{ fontSize: 13 }}>{r.summary}</strong>
                    <div className="ds-muted ds-mono" style={{ fontSize: 11.5 }}>
                      {new Date(r.executedAt).toLocaleString('fr-FR')} · {r.checks.length} contrôle{r.checks.length > 1 ? 's' : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {r.evidenceId ? <span className="ds-chip">Preuve SHA-256</span> : null}
                    <span className={`pill ${STATUS_BADGE[r.status]?.cls ?? 'pill--muted'}`}>
                      {STATUS_BADGE[r.status]?.label ?? r.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="ds-muted" style={{ margin: 0 }}>Aucune exécution enregistrée pour ce connecteur.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
