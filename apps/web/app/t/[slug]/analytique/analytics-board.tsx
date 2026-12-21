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

function buildTopRoundedBarPath(
  cx: number,
  bottomY: number,
  width: number,
  height: number,
  radius: number,
): string {
  if (height <= 0 || width <= 0) return '';
  const r = Math.min(radius, width / 2, height);
  const left = cx - width / 2;
  const right = cx + width / 2;
  const top = bottomY - height;
  return [
    `M ${left.toFixed(1)} ${bottomY.toFixed(1)}`,
    `V ${(top + r).toFixed(1)}`,
    `A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${(left + r).toFixed(1)} ${top.toFixed(1)}`,
    `H ${(right - r).toFixed(1)}`,
    `A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${right.toFixed(1)} ${(top + r).toFixed(1)}`,
    `V ${bottomY.toFixed(1)}`,
    'Z',
  ].join(' ');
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

  // Shared horizontal scale for both charts (band-centered slots with inner horizontal padding)
  const W = 720;
  const padL = 48;
  const padR = 20;
  const plotW = W - padL - padR;
  const innerPadX = 12;
  const innerW = plotW - innerPadX * 2;
  const slotW = innerW / Math.max(1, series.length);
  const xFor = (idx: number) => padL + innerPadX + slotW * (idx + 0.5);

  // Line chart vertical scale
  const lineH = 220;
  const linePadT = 18;
  const linePadB = 34;
  const linePlotH = lineH - linePadT - linePadB;
  const lineBaselineY = linePadT + linePlotH;
  const yPct = (pct: number) =>
    lineBaselineY - (Math.max(0, Math.min(100, pct)) / 100) * linePlotH;

  const compPts = series.map((s, i) => ({ x: xFor(i), y: yPct(s.compliancePct), val: s.compliancePct, label: s.capturedOn }));
  const freshPts = series.map((s, i) => ({ x: xFor(i), y: yPct(s.evidencesFreshPct), val: s.evidencesFreshPct, label: s.capturedOn }));

  // Bar chart vertical scale (even ceiling >= 4 so midpoint tick is always an integer)
  const barSvgH = 164;
  const barPadT = 26;
  const barPadB = 34;
  const barPlotH = barSvgH - barPadT - barPadB;
  const barBaselineY = barPadT + barPlotH;
  const barW = Math.min(28, Math.max(10, Math.floor(slotW * 0.56)));
  const rawMaxRisk = Math.max(0, ...series.map((s) => s.risksCritical + s.risksHigh + s.vulnsOpen));
  const maxRisk = rawMaxRisk <= 4 ? 4 : Math.ceil(rawMaxRisk / 2) * 2;
  const barTicks = [0, maxRisk / 2, maxRisk];
  const yRisk = (val: number) => barBaselineY - (Math.max(0, val) / maxRisk) * barPlotH;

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
      <section className="card settings-card" style={{ minWidth: 0 }}>
        <div className="settings-card-head">
          <div>
            <h2>Évolution 12 mois : Conformité & Fraîcheur des preuves</h2>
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
            <span style={{ width: 10, height: 10, borderRadius: 99, background: 'var(--info)', display: 'inline-block' }} />
            Fraîcheur des preuves (%)
          </span>
          <span className="ds-muted">{snapshots.length} instantané{snapshots.length > 1 ? 's' : ''} archivé{snapshots.length > 1 ? 's' : ''}</span>
        </div>

        <div className="an-chart-wrap">
          <svg
            viewBox={`0 0 ${W} ${lineH}`}
            className="an-chart-svg"
            role="img"
            aria-label="Courbe d'évolution conformité et fraîcheur sur 12 mois"
          >
            {/* Gridlines and baseline behind series */}
            <g aria-hidden="true">
              {[0, 25, 50, 75, 100].map((v) => {
                const y = yPct(v);
                return (
                  <line
                    key={v}
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    className={v === 0 ? 'an-chart-baseline' : 'an-chart-grid'}
                  />
                );
              })}
            </g>

            {/* Y axis ticks */}
            <g>
              {[0, 25, 50, 75, 100].map((v) => {
                const y = yPct(v);
                return (
                  <text key={v} x={padL - 10} y={y + 3.5} textAnchor="end" className="an-chart-tick">
                    {v}%
                  </text>
                );
              })}
            </g>

            {series.length > 1 ? (
              <>
                <polyline fill="none" stroke="var(--info)" strokeWidth="2.2" points={buildPolyline(freshPts)} />
                <polyline fill="none" stroke="var(--accent)" strokeWidth="2.6" points={buildPolyline(compPts)} />
              </>
            ) : null}

            {compPts.map((p, idx) => (
              <g key={`c-${idx}`}>
                <circle cx={p.x} cy={p.y} r="4.5" fill="var(--accent)" stroke="var(--surface)" strokeWidth="1.5" />
                <title>{`${p.label} : Conformité : ${p.val}%`}</title>
                <text x={p.x} y={lineBaselineY + 20} textAnchor="middle" className="an-chart-tick">
                  {p.label.slice(5)}
                </text>
              </g>
            ))}
            {freshPts.map((p, idx) => (
              <g key={`f-${idx}`}>
                <circle cx={p.x} cy={p.y} r="3.8" fill="var(--info)" stroke="var(--surface)" strokeWidth="1.5" />
                <title>{`${p.label} : Fraîcheur preuves : ${p.val}%`}</title>
              </g>
            ))}
          </svg>
        </div>

        {/* Risk & Vulnerability trend bars */}
        <div className="an-chart-section">
          <span className="drawer-section-label">Exposition risques élevés/critiques & vulnérabilités ouvertes</span>
          <div className="an-chart-wrap">
            <svg
              viewBox={`0 0 ${W} ${barSvgH}`}
              className="an-chart-svg"
              role="img"
              aria-label="Exposition aux risques et vulnérabilités"
            >
              {/* Gridlines and 0 baseline drawn behind bars */}
              <g aria-hidden="true">
                {barTicks.map((v) => {
                  const y = yRisk(v);
                  return (
                    <line
                      key={v}
                      x1={padL}
                      y1={y}
                      x2={W - padR}
                      y2={y}
                      className={v === 0 ? 'an-chart-baseline' : 'an-chart-grid'}
                    />
                  );
                })}
              </g>

              {/* Y axis ticks positioned left of plot area */}
              <g>
                {barTicks.map((v) => {
                  const y = yRisk(v);
                  return (
                    <text key={v} x={padL - 10} y={y + 3.5} textAnchor="end" className="an-chart-tick">
                      {v}
                    </text>
                  );
                })}
              </g>

              {/* Bars anchored on 0 baseline with top rounded corners only */}
              {series.map((s, idx) => {
                const x = xFor(idx);
                const total = s.risksCritical + s.risksHigh + s.vulnsOpen;
                const barH = total > 0 ? Math.max(4, (total / maxRisk) * barPlotH) : 0;
                const barTopY = barBaselineY - barH;
                const pathD = buildTopRoundedBarPath(x, barBaselineY, barW, barH, 5);
                return (
                  <g key={s.id} className="an-chart-bar-group">
                    {pathD ? <path d={pathD} className="an-chart-bar" /> : null}
                    <text x={x} y={barTopY - 7} textAnchor="middle" className="an-chart-val">
                      {total}
                    </text>
                    <text x={x} y={barBaselineY + 20} textAnchor="middle" className="an-chart-tick">
                      {s.capturedOn.slice(5)}
                    </text>
                    <title>{`${s.capturedOn} : ${s.risksCritical} critiques, ${s.risksHigh} élevés, ${s.vulnsOpen} vulnérabilités`}</title>
                  </g>
                );
              })}
            </svg>
          </div>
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
