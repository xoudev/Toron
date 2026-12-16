'use client';

import type { ComplianceSnapshotRow } from '@toron/db';
import { useState, useTransition } from 'react';

import { captureSnapshotAction } from './analytics-actions';

interface LiveMetrics {
  compliancePct: number;
  controlsActive: number;
  risksCritical: number;
  risksHigh: number;
  vulnsOpen: number;
  actionsOverdue: number;
  evidencesFreshPct: number;
}

interface FrameworkBar {
  code: string;
  name: string;
  pct: number | null;
  conforme: number;
  applicable: number;
}

interface ScopeMatrixRow {
  id: string;
  name: string;
  kind: string;
  entityName: string | null;
  siteName: string | null;
  frameworkCount: number;
  riskCount: number;
}

function buildPolyline(points: { x: number; y: number }[]): string {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

export function AnalyticsBoard({
  slug,
  canEdit,
  today,
  live,
  snapshots,
  frameworks,
  scopes,
  entitiesCount,
}: {
  slug: string;
  canEdit: boolean;
  today: string;
  live: LiveMetrics;
  snapshots: ComplianceSnapshotRow[];
  frameworks: FrameworkBar[];
  scopes: ScopeMatrixRow[];
  entitiesCount: number;
}) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Merge historical snapshots with live point if today isn't captured yet
  const series = [
    ...snapshots.slice(-12),
    ...(snapshots.some((s) => s.capturedOn === today)
      ? []
      : [
          {
            id: 'live',
            capturedOn: today,
            ...live,
            entityBreakdown: [],
          },
        ]),
  ];

  // SVG coordinates (width 720, height 220, padding 36/24)
  const W = 720;
  const H = 220;
  const padL = 42;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xFor = (idx: number) =>
    series.length <= 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const yPct = (pct: number) => padT + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

  const compPts = series.map((s, i) => ({ x: xFor(i), y: yPct(s.compliancePct), val: s.compliancePct, label: s.capturedOn }));
  const freshPts = series.map((s, i) => ({ x: xFor(i), y: yPct(s.evidencesFreshPct), val: s.evidencesFreshPct, label: s.capturedOn }));

  const maxRisk = Math.max(4, ...series.map((s) => s.risksCritical + s.risksHigh + s.vulnsOpen));

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band ent-alert--ok" role="status"><p>{feedback}</p></div> : null}

      {/* Top KPI strip */}
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 14 }}>
        <article className="card" style={{ padding: 18 }}>
          <span className="ds-muted" style={{ fontSize: 12 }}>Conformité consolidée</span>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4 }}>{live.compliancePct}%</div>
          <span className="ds-muted" style={{ fontSize: 11.5 }}>{live.controlsActive} contrôle{live.controlsActive > 1 ? 's' : ''} actif{live.controlsActive > 1 ? 's' : ''}</span>
        </article>
        <article className="card" style={{ padding: 18 }}>
          <span className="ds-muted" style={{ fontSize: 12 }}>Fraîcheur du coffre</span>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4 }}>{live.evidencesFreshPct}%</div>
          <span className="ds-muted" style={{ fontSize: 11.5 }}>Preuves valides / non expirées</span>
        </article>
        <article className="card" style={{ padding: 18 }}>
          <span className="ds-muted" style={{ fontSize: 12 }}>Risques critiques / élevés</span>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4 }}>{live.risksCritical + live.risksHigh}</div>
          <span className="ds-muted" style={{ fontSize: 11.5 }}>{live.risksCritical} critique · {live.risksHigh} élevé</span>
        </article>
        <article className="card" style={{ padding: 18 }}>
          <span className="ds-muted" style={{ fontSize: 12 }}>Vulnérabilités & actions échues</span>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4 }}>{live.vulnsOpen} / {live.actionsOverdue}</div>
          <span className="ds-muted" style={{ fontSize: 11.5 }}>{entitiesCount} entité{entitiesCount > 1 ? 's' : ''} · {scopes.length} périmètre{scopes.length > 1 ? 's' : ''}</span>
        </article>
      </section>

      {/* 12-Month Compliance & Freshness Trend */}
      <section className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Évolution 12 mois — Conformité & Fraîcheur des preuves</h2>
            <p className="hint">
              Courbe historique alimentée par les instantanés périodiques (worker planifié ou capture manuelle ci-contre).
            </p>
          </div>
          {canEdit ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pending}
              onClick={() => {
                setError(null);
                setFeedback(null);
                startTransition(async () => {
                  const res = await captureSnapshotAction(slug);
                  if (!res.ok) setError(res.message);
                  else setFeedback(`Instantané du ${res.date} enregistré dans l’historique.`);
                });
              }}
            >
              {pending ? 'Capture…' : 'Capturer l’instantané du jour'}
            </button>
          ) : null}
        </div>

        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: 'var(--accent)', display: 'inline-block' }} />
            Conformité (%)
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: '#38bdf8', display: 'inline-block' }} />
            Fraîcheur des preuves (%)
          </span>
          <span className="ds-muted">{snapshots.length} instantané{snapshots.length > 1 ? 's' : ''} archivé{snapshots.length > 1 ? 's' : ''}</span>
        </div>

        <div style={{ width: '100%', overflowX: 'auto' }}>
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: 520, height: 'auto', display: 'block' }} role="img" aria-label="Courbe d'évolution conformité et fraîcheur sur 12 mois">
            {[0, 25, 50, 75, 100].map((v) => {
              const y = yPct(v);
              return (
                <g key={v}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border)" strokeDasharray="3 4" />
                  <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill="var(--text-2)">{v}%</text>
                </g>
              );
            })}

            {series.length > 1 ? (
              <>
                <polyline fill="none" stroke="#38bdf8" strokeWidth="2.2" points={buildPolyline(freshPts)} />
                <polyline fill="none" stroke="var(--accent)" strokeWidth="2.6" points={buildPolyline(compPts)} />
              </>
            ) : null}

            {compPts.map((p, idx) => (
              <g key={`c-${idx}`}>
                <circle cx={p.x} cy={p.y} r="4.5" fill="var(--accent)" />
                <title>{`${p.label} — Conformité : ${p.val}%`}</title>
                <text x={p.x} y={H - 10} textAnchor="middle" fontSize="10.5" fill="var(--text-2)">
                  {p.label.slice(5)}
                </text>
              </g>
            ))}
            {freshPts.map((p, idx) => (
              <g key={`f-${idx}`}>
                <circle cx={p.x} cy={p.y} r="3.8" fill="#38bdf8" />
                <title>{`${p.label} — Fraîcheur preuves : ${p.val}%`}</title>
              </g>
            ))}
          </svg>
        </div>

        {/* Risk & Vulnerability trend bars */}
        <div style={{ paddingTop: 14, borderTop: '1px solid var(--border)', display: 'grid', gap: 10 }}>
          <span className="drawer-section-label">Exposition risques élevés/critiques & vulnérabilités ouvertes</span>
          <svg viewBox={`0 0 ${W} 150`} style={{ width: '100%', minWidth: 520, height: 'auto', display: 'block' }} role="img" aria-label="Exposition aux risques et vulnérabilités">
            {[0, Math.ceil(maxRisk / 2), maxRisk].map((v) => {
              const y = 14 + (104 - (v / maxRisk) * 104);
              return (
                <g key={v}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border)" strokeDasharray="3 4" />
                  <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill="var(--text-2)">{v}</text>
                </g>
              );
            })}
            {series.map((s, idx) => {
              const x = xFor(idx);
              const total = s.risksCritical + s.risksHigh + s.vulnsOpen;
              const barH = Math.max(3, (total / maxRisk) * 104);
              const y = 118 - barH;
              return (
                <g key={s.id}>
                  <rect x={x - 14} y={y} width={28} height={barH} rx={4} fill="var(--accent)" opacity={0.85} />
                  <text x={x} y={y - 5} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--text)">{total}</text>
                  <text x={x} y={136} textAnchor="middle" fontSize="10.5" fill="var(--text-2)">{s.capturedOn.slice(5)}</text>
                  <title>{`${s.capturedOn} : ${s.risksCritical} critiques, ${s.risksHigh} élevés, ${s.vulnsOpen} vulnérabilités`}</title>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Two-column: Framework bars + Multi-Entity Consolidation */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20, alignItems: 'start' }}>
        <section className="card settings-card">
          <h2 style={{ margin: 0, fontSize: 17 }}>Couverture par référentiel actif ({frameworks.length})</h2>
          {frameworks.length > 0 ? (
            <div style={{ display: 'grid', gap: 14 }}>
              {frameworks.map((f) => {
                const pct = f.pct ?? 0;
                return (
                  <div key={f.code} style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                      <strong>{f.name}</strong>
                      <span className="ds-mono">
                        {f.pct !== null ? `${pct}% (${f.conforme}/${f.applicable})` : 'Non évalué'}
                      </span>
                    </div>
                    <div style={{ height: 8, borderRadius: 99, background: 'var(--surface-2)', overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)', borderRadius: 99 }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="ds-muted" style={{ margin: 0 }}>Activez un référentiel pour suivre sa couverture.</p>
          )}
        </section>

        <section className="card settings-card">
          <h2 style={{ margin: 0, fontSize: 17 }}>Consolidation multi-entités & périmètres ({scopes.length})</h2>
          {scopes.length > 0 ? (
            <div className="ds-table-card">
              <div className="ds-scroll">
                <table className="ds-table" style={{ minWidth: 0 }}>
                  <thead>
                    <tr>
                      <th>Périmètre & entité</th>
                      <th style={{ width: 105 }}>Nature</th>
                      <th style={{ width: 95 }}>Normes</th>
                      <th style={{ width: 95 }}>Risques</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scopes.map((s) => (
                      <tr key={s.id} style={{ cursor: 'default' }}>
                        <td>
                          <div className="ds-primary">
                            {s.name}
                            <small>{[s.entityName, s.siteName].filter(Boolean).join(' · ') || 'Entité principale'}</small>
                          </div>
                        </td>
                        <td><span className="ds-chip">{s.kind.toUpperCase()}</span></td>
                        <td className="ds-mono">{s.frameworkCount}</td>
                        <td className="ds-mono">{s.riskCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="ds-muted" style={{ margin: 0 }}>Aucun périmètre configuré.</p>
          )}
        </section>
      </div>
    </div>
  );
}
