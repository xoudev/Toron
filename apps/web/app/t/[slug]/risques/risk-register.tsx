'use client';

import { treatmentActionPriority, treatmentPlanNeedsAttention, type ActionEffectiveStatus, type RiskBand, type TreatmentPlanState } from '@toron/core';
import type { ActionSummary, RiskSummary, ScopeSummary, TenantMember } from '@toron/db';
import { Dialog, Drawer } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition, type KeyboardEvent } from 'react';

import { CommentsThread } from '@/components/comments-thread';
import { initials, refCode, todayParis } from '@/lib/format';
import { keepValues } from '@/lib/forms';
import { useOpenItem } from '@/lib/use-open-item';

import {
  acceptRiskAction,
  createRiskAction,
  getRiskActionsAction,
  getRiskControlsAction,
  planRiskActionAction,
  rateRiskAction,
  saveRiskDetailsAction,
  saveRiskScaleAction,
  toggleRiskControlAction,
} from './risk-actions';

interface ScaleView {
  size: number;
  gLabels: string[];
  vLabels: string[];
  bands: RiskBand[][];
}
type ControlLite = { id: string; title: string };

const BAND_LABEL: Record<RiskBand, string> = {
  faible: 'Faible',
  moyen: 'Moyen',
  eleve: 'Élevé',
  critique: 'Critique',
};
const TREATMENT_LABEL: Record<string, string> = {
  reduire: 'Réduire',
  transferer: 'Transférer',
  accepter: 'Accepter',
  eviter: 'Éviter',
};
const PLAN_LABEL: Record<TreatmentPlanState, string> = {
  sans_objet: 'Suivi par l’acceptation',
  cible_atteinte: 'Cible atteinte',
  non_planifie: 'Traitement non planifié',
  a_recoter: 'À recoter',
  en_retard: 'Plan en retard',
  en_cours: 'Plan en cours',
};
const ACTION_STATUS_LABEL: Record<ActionEffectiveStatus, string> = {
  planifie: 'Planifiée',
  en_cours: 'En cours',
  en_retard: 'En retard',
  verification: 'Vérification',
  termine: 'Terminée',
};
const PLAN_FACET_LABEL = { non_planifie: 'Sans action planifiée', a_recoter: 'Actions soldées, à recoter', en_retard: 'Actions en retard' } as const;
type Facet =
  | { kind: 'band'; value: RiskBand }
  | { kind: 'treatment'; value: string }
  | { kind: 'plan'; value: TreatmentPlanState };

function fmtDate(d: string | null): string {
  if (!d) return '-';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

function onEnter(e: KeyboardEvent<HTMLElement>, open: () => void) {
  if (e.target !== e.currentTarget) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    open();
  }
}

// Déclaré au niveau du module : défini dans un formulaire, il serait recréé à
// chaque rendu et le <select> perdrait le focus clavier à chaque changement.
function LevelSelect({ name, value, onChange, labels, size, disabled = false }: {
  name: string; value: number; onChange: (n: number) => void; labels: string[]; size: number; disabled?: boolean;
}) {
  return (
    <label className="field" style={{ minWidth: 88 }}>{name}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} disabled={disabled}>
        {Array.from({ length: size }, (_, i) => i + 1).map((l) => (
          <option key={l} value={l}>{labels[l - 1] ? `${l} : ${labels[l - 1]}` : l}</option>
        ))}
      </select>
    </label>
  );
}

function Level({ band, gv, target = false }: { band: RiskBand | null; gv?: string; target?: boolean }) {
  if (!band) return <span className="ds-mono">-</span>;
  return (
    <span className={`ds-level${target ? ' dim' : ''}`}>
      <span className={`ds-level-swatch sw--${band}${target ? ' target' : ''}`} />
      <b>{gv ?? BAND_LABEL[band]}</b>
    </span>
  );
}

export function RiskRegister({
  slug,
  canManage,
  scale,
  risks,
  scopes,
  controls,
  members,
}: {
  slug: string;
  canManage: boolean;
  scale: ScaleView;
  risks: RiskSummary[];
  scopes: ScopeSummary[];
  controls: ControlLite[];
  members: TenantMember[];
}) {
  const [filter, setFilter] = useState<{ g: number; v: number } | null>(null);
  const [facet, setFacet] = useState<Facet | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [configuringScale, setConfiguringScale] = useState(false);
  const [openId, setOpenId] = useOpenItem(risks.map((x) => x.id));

  function toggleRiskSel(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exportSelectedRisksCsv() {
    const picked = risks.filter((r) => selected.has(r.id));
    if (picked.length === 0) return;
    const esc = (v: string | null | undefined) => {
      const s = (v ?? '').replace(/\r?\n/g, ' ');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const head = ['Ref', 'Risque', 'Valeur métier', 'Brut', 'Traitement', 'Net', 'Propriétaire', 'Prochaine revue'].map(esc).join(';');
    const lines = picked.map((r) =>
      [refCode('RSK', r.id), r.title, r.businessValue, `${r.grossG}x${r.grossV}`, TREATMENT_LABEL[r.treatment] ?? r.treatment, `${r.netG}x${r.netV}`, r.ownerName, r.nextReview]
        .map(esc)
        .join(';'),
    );
    const blob = new Blob(['\ufeff' + [head, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `risques-selection-${todayParis()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const bandOf = (g: number, v: number): RiskBand | null =>
    g >= 1 && v >= 1 && g <= scale.size && v <= scale.size ? scale.bands[g - 1]?.[v - 1] ?? null : null;
  const cellCount = (g: number, v: number): number =>
    risks.filter((r) => r.netG === g && r.netV === v).length;

  const shown = useMemo(() => {
    let list = risks;
    if (filter) list = list.filter((r) => r.netG === filter.g && r.netV === filter.v);
    if (facet?.kind === 'band') list = list.filter((r) => r.netBand === facet.value);
    if (facet?.kind === 'treatment') list = list.filter((r) => r.treatment === facet.value);
    if (facet?.kind === 'plan') list = list.filter((r) => r.treatmentPlan === facet.value);
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          refCode('RSK', r.id).toLowerCase().includes(q) ||
          (r.businessValue ?? '').toLowerCase().includes(q) ||
          (r.scenario ?? '').toLowerCase().includes(q),
      );
    }
    return list;
  }, [risks, filter, facet, query]);

  const levels = Array.from({ length: scale.size }, (_, i) => i + 1);
  const BANDS: RiskBand[] = ['critique', 'eleve', 'moyen', 'faible'];
  const bandCounts = BANDS.map((b) => ({ band: b, n: risks.filter((r) => r.netBand === b).length }));
  const treatments = Object.keys(TREATMENT_LABEL).map((t) => ({ t, n: risks.filter((r) => r.treatment === t).length })).filter((x) => x.n > 0);
  const planAlerts = (['non_planifie', 'a_recoter', 'en_retard'] as const).map((p) => ({ p, n: risks.filter((r) => r.treatmentPlan === p).length }));
  const toggleFacet = (f: Facet) =>
    setFacet((cur) => (cur && cur.kind === f.kind && cur.value === f.value ? null : f));
  const facetLabel = facet?.kind === 'band' ? BAND_LABEL[facet.value] : facet?.kind === 'treatment' ? TREATMENT_LABEL[facet.value] : facet?.kind === 'plan' ? PLAN_LABEL[facet.value] : '';
  const open = openId ? risks.find((r) => r.id === openId) ?? null : null;

  return (
    <>
      <div className="ds-toolbar">
        <div className="ds-search">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="M16.5 16.5 20.5 20.5" />
          </svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher par code, actif ou scénario..." />
        </div>
        <div className="ds-legend" role="group" aria-label="Filtrer par niveau de risque net">
          {(['faible', 'moyen', 'eleve', 'critique'] as RiskBand[]).map((b) => (
            <button
              type="button"
              className="ds-legend-item"
              key={b}
              aria-pressed={facet?.kind === 'band' && facet.value === b}
              onClick={() => toggleFacet({ kind: 'band', value: b })}
            >
              <span className={`ds-legend-swatch sw--${b}`} />
              {BAND_LABEL[b]}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {filter || facet || query.trim() ? (
          <button
            type="button"
            className="ds-reset-btn"
            onClick={() => { setFilter(null); setFacet(null); setQuery(''); }}
          >
            Réinitialiser · {shown.length}/{risks.length}
          </button>
        ) : null}
        {canManage ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfiguringScale(true)}>
            Configurer la matrice
          </button>
        ) : null}
        {canManage ? (
          <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>+ Ajouter un risque</button>
        ) : null}
      </div>

      {/* Matrice filtrante */}
      <div className="card" style={{ padding: 15, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
          <span className="drawer-section-label" style={{ margin: 0 }}>Matrice {scale.size}×{scale.size} · cotation nette (G × V)</span>
          {filter || facet ? (
            <button type="button" className="ds-chip accent" onClick={() => { setFilter(null); setFacet(null); }}>
              Filtre : {filter ? `G${filter.g}×V${filter.v}` : ''}{filter && facet ? ' · ' : ''}{facetLabel} (effacer)
            </button>
          ) : (
            <span className="ds-mono" style={{ marginLeft: 'auto' }}>Cliquez une case ou un niveau pour filtrer</span>
          )}
        </div>
        <div className="risk-overview">
        <div className="risk-overview-matrix">
          <div className="matrix-axis-y">GRAVITÉ</div>
          <div style={{ flex: 1, minWidth: 0, overflowX: 'auto' }}>
            <div className="risk-matrix" style={{ gridTemplateColumns: `20px repeat(${scale.size}, minmax(52px,1fr))`, minWidth: 300 }}>
              {levels.slice().reverse().map((g) => (
                <RowFragment key={g} g={g} levels={levels} bandOf={bandOf} cellCount={cellCount} gLabel={scale.gLabels[g - 1] ?? String(g)} vLabels={scale.vLabels} filter={filter} onPick={(gg, vv) => setFilter((f) => (f && f.g === gg && f.v === vv ? null : { g: gg, v: vv }))} />
              ))}
              <span className="matrix-corner">G/V</span>
              {levels.map((v) => (
                <span className="matrix-corner" key={v} style={{ textAlign: 'center' }} title={scale.vLabels[v - 1]}>{v}</span>
              ))}
            </div>
            <div style={{ textAlign: 'center', marginTop: 8, paddingLeft: 22 }} className="ds-mono">VRAISEMBLANCE</div>
            {scale.gLabels.length > 0 ? (
              <p className="risk-mut-hint" style={{ marginTop: 8 }}>
                Gravité : {scale.gLabels.map((l, i) => `${i + 1} ${l}`).join(' · ')}
                <br />
                Vraisemblance : {scale.vLabels.map((l, i) => `${i + 1} ${l}`).join(' · ')}
              </p>
            ) : null}
          </div>
        </div>
        <div className="risk-overview-side">
          <div className="risk-facet-card risk-facet-card--full">
            <p className="drawer-section-label">Niveau net</p>
            <ul className="risk-facets">
              {bandCounts.map(({ band, n }) => (
                <li key={band}>
                  <button type="button" aria-pressed={facet?.kind === 'band' && facet.value === band} disabled={n === 0} onClick={() => toggleFacet({ kind: 'band', value: band })}>
                    <span className={`ds-legend-swatch sw--${band}`} />
                    <span className="grow">{BAND_LABEL[band]}</span>
                    <span className="risk-facet-bar" aria-hidden="true"><span className={`sw--${band}`} style={{ width: `${risks.length ? (n / risks.length) * 100 : 0}%` }} /></span>
                    <b className="mono">{n}</b>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {treatments.length > 0 ? (
            <div className="risk-facet-card">
              <p className="drawer-section-label">Traitement</p>
              <ul className="risk-facets">
                {treatments.map(({ t, n }) => (
                  <li key={t}>
                    <button type="button" aria-pressed={facet?.kind === 'treatment' && facet.value === t} onClick={() => toggleFacet({ kind: 'treatment', value: t })}>
                      <span className="grow">{TREATMENT_LABEL[t] ?? t}</span>
                      <b className="mono">{n}</b>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="risk-facet-card">
            <p className="drawer-section-label">Plan de traitement</p>
            <ul className="risk-facets">
              {planAlerts.map(({ p, n }) => (
                <li key={p}>
                  <button type="button" aria-pressed={facet?.kind === 'plan' && facet.value === p} disabled={n === 0} onClick={() => toggleFacet({ kind: 'plan', value: p })}>
                    <span className="grow">{PLAN_FACET_LABEL[p]}</span>
                    <b className="mono">{n}</b>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
        </div>
      </div>

      {/* Table dense */}
      <div className="ds-table-card">
        <div className="ds-scroll">
          <table className="ds-table" style={{ minWidth: 1080 }}>
            <thead>
              <tr>
                <th style={{ width: 38 }} aria-label="Sélection">
                  <input
                    type="checkbox"
                    aria-label="Tout sélectionner"
                    checked={shown.length > 0 && shown.every((r) => selected.has(r.id))}
                    onChange={(e) => setSelected(e.target.checked ? new Set(shown.map((r) => r.id)) : new Set())}
                  />
                </th>
                <th style={{ width: 74 }}>ID</th>
                <th style={{ minWidth: 240 }}>Risque</th>
                <th style={{ width: 160 }}>Valeur métier</th>
                <th style={{ width: 96 }}>Brut</th>
                <th style={{ width: 118 }}>Traitement</th>
                <th style={{ width: 96 }}>Net</th>
                <th style={{ width: 92 }}>Cible</th>
                <th style={{ width: 150 }}>Propriétaire</th>
                <th style={{ width: 92 }}>Revue</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr><td colSpan={10} className="ds-empty">{filter || facet || query ? 'Aucun risque ne correspond.' : 'Aucun risque enregistré.'}</td></tr>
              ) : (
                shown.map((r) => (
                  <tr key={r.id} tabIndex={0} onClick={() => setOpenId(r.id)} onKeyDown={(e) => onEnter(e, () => setOpenId(r.id))}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Sélectionner ${r.title}`}
                        checked={selected.has(r.id)}
                        onChange={() => toggleRiskSel(r.id)}
                      />
                    </td>
                    <td className="ds-id">{refCode('RSK', r.id)}</td>
                    <td>
                      <div className="ds-primary">{r.title}</div>
                      {r.acceptanceState === 'acceptee' ? (
                        <span className="ds-accept-badge">ACCEPTÉ{r.acceptanceExpiresAt ? ` · ${fmtDate(r.acceptanceExpiresAt)}` : ''}</span>
                      ) : r.acceptanceState === 'en_attente' ? (
                        <span className="ds-accept-badge pending">ACCEPTATION EN ATTENTE</span>
                      ) : r.acceptanceState === 'expiree' ? (
                        <span className="ds-accept-badge pending">REVALIDATION REQUISE</span>
                      ) : null}
                      {treatmentPlanNeedsAttention(r.treatmentPlan) ? (
                        <span className="ds-accept-badge pending">{r.treatmentPlan === 'en_retard' ? 'PLAN EN RETARD' : r.treatmentPlan === 'a_recoter' ? 'À RECOTER' : 'TRAITEMENT À PLANIFIER'}</span>
                      ) : null}
                    </td>
                    <td className="ds-muted">{r.businessValue ?? '-'}</td>
                    <td><Level band={r.grossBand} gv={`${r.grossG}×${r.grossV}`} /></td>
                    <td><span className="ds-chip">{TREATMENT_LABEL[r.treatment] ?? r.treatment}</span></td>
                    <td><Level band={r.netBand} gv={`${r.netG}×${r.netV}`} /></td>
                    <td>{r.residualTarget ? <Level band={r.residualTarget} gv={BAND_LABEL[r.residualTarget]} target /> : <span className="ds-mono">-</span>}</td>
                    <td>
                      <div className="ds-owner">
                        <span className="ds-avatar" title={r.ownerName ?? undefined}>{initials(r.ownerName)}</span>
                        <span>{r.ownerName ?? '-'}</span>
                      </div>
                    </td>
                    <td className="ds-mono">{fmtDate(r.nextReview)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected.size > 0 ? (
        <div
          className="card"
          style={{
            position: 'sticky',
            bottom: 16,
            marginTop: 14,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            borderColor: 'var(--accent)',
            zIndex: 20,
          }}
        >
          <strong>{selected.size} risque{selected.size > 1 ? 's' : ''} sélectionné{selected.size > 1 ? 's' : ''}</strong>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={exportSelectedRisksCsv}>
              Exporter la sélection (CSV)
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>
              Effacer la sélection
            </button>
          </div>
        </div>
      ) : null}

      {canManage && creating ? (
        <RiskCreateDialog slug={slug} scale={scale} scopes={scopes} members={members} bandOf={bandOf} onClose={() => setCreating(false)} />
      ) : null}
      {canManage && configuringScale ? (
        <RiskScaleConfigDialog slug={slug} scale={scale} onClose={() => setConfiguringScale(false)} />
      ) : null}
      {open ? (
        <RiskDrawer slug={slug} scale={scale} members={members} controls={controls} bandOf={bandOf} risk={open} canManage={canManage} onClose={() => setOpenId(null)} />
      ) : null}
    </>
  );
}

function RowFragment({
  g, levels, bandOf, cellCount, gLabel, filter, onPick,
}: {
  g: number; levels: number[]; bandOf: (g: number, v: number) => RiskBand | null; cellCount: (g: number, v: number) => number; gLabel: string; vLabels: string[]; filter: { g: number; v: number } | null; onPick: (g: number, v: number) => void;
}) {
  return (
    <>
      <span className="matrix-corner" style={{ alignSelf: 'center', textAlign: 'center' }} title={gLabel}>{g}</span>
      {levels.map((v) => {
        const band = bandOf(g, v);
        const count = cellCount(g, v);
        const pressed = filter?.g === g && filter?.v === v;
        return (
          <button key={v} type="button" className={`matrix-cell band--${band ?? 'faible'}${count === 0 ? ' matrix-cell--empty' : ''}`} aria-pressed={pressed} title={`Gravité ${g} × Vraisemblance ${v} : ${count} risque${count > 1 ? 's' : ''}`} onClick={() => (count > 0 || pressed ? onPick(g, v) : undefined)}>
            {count > 0 ? count : ''}
          </button>
        );
      })}
    </>
  );
}

// ── Tiroir de détail d'un risque ────────────────────────────────────────
function RiskDrawer({
  slug, scale, members, controls, bandOf, risk, canManage, onClose,
}: {
  slug: string; scale: ScaleView; members: TenantMember[]; controls: ControlLite[]; bandOf: (g: number, v: number) => RiskBand | null; risk: RiskSummary; canManage: boolean; onClose: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [gg, setGg] = useState(risk.grossG);
  const [gv, setGv] = useState(risk.grossV);
  const [ng, setNg] = useState(risk.netG);
  const [nv, setNv] = useState(risk.netV);

  function run(action: () => Promise<{ ok: boolean; error?: { message: string } }>) {
    setError(null);
    start(async () => {
      const res = await action();
      if (res.ok) router.refresh();
      else setError(res.error?.message ?? 'Action refusée.');
    });
  }

  function saveDetails(fd: FormData) {
    run(() => saveRiskDetailsAction(slug, {
      riskId: risk.id,
      title: String(fd.get('title') ?? ''),
      scopeId: risk.scopeId,
      scenario: String(fd.get('scenario') ?? '') || null,
      businessValue: String(fd.get('businessValue') ?? '') || null,
      treatment: String(fd.get('treatment') ?? 'reduire'),
      residualTarget: String(fd.get('residualTarget') ?? '') || null,
      ownerUserId: String(fd.get('ownerUserId') ?? '') || null,
      nextReview: String(fd.get('nextReview') ?? '') || null,
    }));
  }

  const header = (
    <>
      <span className="ds-id" id="risk-drawer-title">{refCode('RSK', risk.id)}</span>
      <span className="ds-level"><span className={`ds-level-swatch sw--${risk.netBand ?? 'faible'}`} /><b>{risk.netBand ? BAND_LABEL[risk.netBand] : '-'} · net</b></span>
      <span className="ds-chip">{risk.scopeName}</span>
    </>
  );

  return (
    <Drawer header={header} labelId="risk-drawer-title" onClose={onClose}>
      <form onSubmit={keepValues(saveDetails)}>
        <div className="drawer-section">
          <label className="field">Intitulé
            <input name="title" defaultValue={risk.title} minLength={2} required disabled={!canManage} />
          </label>
          <label className="field">Scénario
            <textarea name="scenario" defaultValue={risk.scenario ?? ''} rows={2} disabled={!canManage} />
          </label>
          <label className="field">Valeur métier menacée
            <input name="businessValue" defaultValue={risk.businessValue ?? ''} disabled={!canManage} />
          </label>
          <div className="risk-form-grid">
            <label className="field">Traitement
              <select name="treatment" defaultValue={risk.treatment} disabled={!canManage}>
                {Object.entries(TREATMENT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field">Propriétaire
              <select name="ownerUserId" defaultValue={risk.ownerUserId ?? ''} disabled={!canManage}>
                <option value="">- Non attribué -</option>
                {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
              </select>
            </label>
            <label className="field">Niveau résiduel visé
              <select name="residualTarget" defaultValue={risk.residualTarget ?? ''} disabled={!canManage}>
                <option value="">-</option>
                {(Object.keys(BAND_LABEL) as RiskBand[]).map((b) => <option key={b} value={b}>{BAND_LABEL[b]}</option>)}
              </select>
            </label>
            <label className="field">Prochaine revue
              <input type="date" name="nextReview" defaultValue={risk.nextReview?.slice(0, 10) ?? ''} disabled={!canManage} />
            </label>
          </div>
          {canManage ? (
            <button type="submit" className="btn btn-ghost btn-sm" disabled={pending} style={{ marginTop: 8 }}>{pending ? 'Enregistrement…' : 'Enregistrer les détails'}</button>
          ) : null}
        </div>
      </form>

      <div className="drawer-section">
        <p className="drawer-section-label">Cotation</p>
        <div className="rating-row">
          <div className="rating-pair">
            <LevelSelect value={gg} onChange={setGg} name="Gravité brute" labels={scale.gLabels} size={scale.size} disabled={!canManage} />
            <LevelSelect value={gv} onChange={setGv} name="Vraisemblance brute" labels={scale.vLabels} size={scale.size} disabled={!canManage} />
          </div>
          <div className="rating-preview"><Level band={bandOf(gg, gv)} gv={`${gg}×${gv}`} /></div>
        </div>
        <div className="rating-row" style={{ marginTop: 10 }}>
          <div className="rating-pair">
            <LevelSelect value={ng} onChange={setNg} name="Gravité nette" labels={scale.gLabels} size={scale.size} disabled={!canManage} />
            <LevelSelect value={nv} onChange={setNv} name="Vraisemblance nette" labels={scale.vLabels} size={scale.size} disabled={!canManage} />
          </div>
          <div className="rating-preview"><Level band={bandOf(ng, nv)} gv={`${ng}×${nv}`} /></div>
          {canManage ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => run(() => rateRiskAction(slug, { riskId: risk.id, grossG: gg, grossV: gv, netG: ng, netV: nv }))}>Recoter</button>
          ) : null}
        </div>
      </div>

      <TreatmentPlan slug={slug} risk={risk} members={members} canManage={canManage} />
      <AcceptanceSection slug={slug} risk={risk} canManage={canManage} onDone={() => router.refresh()} />
      <ControlLinks slug={slug} riskId={risk.id} controls={controls} canManage={canManage} />
      <CommentsThread slug={slug} objectType="risk" objectId={risk.id} objectTitle={risk.title} />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </Drawer>
  );
}

function RiskCreateDialog({
  slug, scale, scopes, members, bandOf, onClose,
}: {
  slug: string; scale: ScaleView; scopes: ScopeSummary[]; members: TenantMember[]; bandOf: (g: number, v: number) => RiskBand | null; onClose: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [gg, setGg] = useState(3);
  const [gv, setGv] = useState(3);
  // La cotation nette suit la brute tant qu'on ne la modifie pas : sans mesure
  // déjà en place, le risque net est le risque brut.
  const [net, setNet] = useState<{ g: number; v: number } | null>(null);
  const ng = net?.g ?? gg;
  const nv = net?.v ?? gv;

  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await createRiskAction(slug, {
        title: String(fd.get('title') ?? ''),
        scopeId: String(fd.get('scopeId') ?? ''),
        scenario: String(fd.get('scenario') ?? '') || null,
        businessValue: String(fd.get('businessValue') ?? '') || null,
        treatment: String(fd.get('treatment') ?? 'reduire'),
        residualTarget: String(fd.get('residualTarget') ?? '') || null,
        ownerUserId: String(fd.get('ownerUserId') ?? '') || null,
        nextReview: String(fd.get('nextReview') ?? '') || null,
        grossG: gg, grossV: gv, netG: ng, netV: nv,
      });
      if (res.ok) { onClose(); router.refresh(); } else setError(res.error.message);
    });
  }

  return (
    <Dialog title="Nouveau risque" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <label className="field field--full">Intitulé du risque
          <input name="title" placeholder="Rançongiciel paralysant le SI…" minLength={2} required />
        </label>
        <label className="field field--full">Scénario
          <textarea name="scenario" rows={2} placeholder="Comment le risque se matérialise…" />
        </label>
        <div className="risk-form-grid">
          <label className="field">Valeur métier
            <input name="businessValue" placeholder="Continuité des expéditions…" />
          </label>
          <label className="field">Périmètre
            <select name="scopeId" defaultValue={scopes[0]?.id} required>{scopes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          </label>
          <label className="field">Traitement
            <select name="treatment" defaultValue="reduire">{Object.entries(TREATMENT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <label className="field">Propriétaire
            <select name="ownerUserId" defaultValue=""><option value="">- Non attribué -</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select>
          </label>
          <label className="field">Niveau résiduel visé
            <select name="residualTarget" defaultValue=""><option value="">-</option>{(Object.keys(BAND_LABEL) as RiskBand[]).map((b) => <option key={b} value={b}>{BAND_LABEL[b]}</option>)}</select>
          </label>
          <label className="field">Prochaine revue
            <input type="date" name="nextReview" />
          </label>
        </div>
        <div className="rating-block">
          <p className="rating-block-title">Cotation</p>
          <div className="rating-row">
            <div className="rating-pair"><LevelSelect value={gg} onChange={setGg} name="Gravité brute" labels={scale.gLabels} size={scale.size} /><LevelSelect value={gv} onChange={setGv} name="Vraisemblance brute" labels={scale.vLabels} size={scale.size} /></div>
            <div className="rating-preview"><Level band={bandOf(gg, gv)} gv={`${gg}×${gv}`} /></div>
          </div>
          <div className="rating-row" style={{ marginTop: 10 }}>
            <div className="rating-pair"><LevelSelect value={ng} onChange={(n) => setNet({ g: n, v: nv })} name="Gravité nette" labels={scale.gLabels} size={scale.size} /><LevelSelect value={nv} onChange={(n) => setNet({ g: ng, v: n })} name="Vraisemblance nette" labels={scale.vLabels} size={scale.size} /></div>
            <div className="rating-preview"><Level band={bandOf(ng, nv)} gv={`${ng}×${nv}`} /></div>
          </div>
          <p className="risk-mut-hint" style={{ margin: '8px 0 0' }}>Brute : sans aucune mesure. Nette : compte tenu des mesures déjà en place ; elle reste égale à la brute tant que vous ne la modifiez pas.</p>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Création…' : 'Créer le risque'}</button>
        </div>
      </form>
    </Dialog>
  );
}

function AcceptanceSection({ slug, risk, canManage, onDone }: { slug: string; risk: RiskSummary; canManage: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (risk.acceptanceState === 'non_requise') return null;
  const signed = risk.acceptanceState === 'acceptee' || risk.acceptanceState === 'expiree';

  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await acceptRiskAction(slug, { riskId: risk.id, rationale: String(fd.get('rationale') ?? ''), expiresAt: String(fd.get('expiresAt') ?? '') || null });
      if (res.ok) { setOpen(false); onDone(); } else setError(res.error.message);
    });
  }

  return (
    <div className="drawer-section">
      <p className="drawer-section-label">Acceptation formelle</p>
      {signed ? (
        <div className="acc-signature">Acceptée par <b>{risk.acceptedByName ?? '-'}</b> le <b>{risk.acceptedAt ? new Date(risk.acceptedAt).toLocaleDateString('fr-FR') : '-'}</b>.{risk.acceptanceExpiresAt ? <> Revalidation avant <b>{fmtDate(risk.acceptanceExpiresAt)}</b>{risk.acceptanceState === 'expiree' ? ' : échéance dépassée.' : '.'}</> : ' Sans échéance.'}</div>
      ) : (
        <div className="acc-signature" style={{ borderColor: 'color-mix(in srgb, var(--warn) 40%, transparent)', background: 'color-mix(in srgb, var(--warn) 8%, transparent)' }}>Marqué « accepter » sans acceptation signée : <b>à remonter en revue de direction</b>.</div>
      )}
      {canManage ? (open ? (
        <form onSubmit={keepValues(submit)} style={{ marginTop: 10 }}>
          <label className="field">Motivation<textarea name="rationale" rows={2} minLength={10} required placeholder="Pourquoi ce risque résiduel est-il tolérable…" /></label>
          <label className="field">Échéance de revalidation (optionnelle)<input type="date" name="expiresAt" /></label>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Annuler</button><button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Signature…' : 'Signer l’acceptation'}</button></div>
        </form>
      ) : (
        <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setOpen(true)}>{signed ? 'Revalider l’acceptation' : 'Signer l’acceptation'}</button>
      )) : null}
    </div>
  );
}

function planSummary(risk: RiskSummary): string {
  const n = risk.openActionCount;
  const open = `${n} action${n > 1 ? 's' : ''} ouverte${n > 1 ? 's' : ''}`;
  switch (risk.treatmentPlan) {
    case 'non_planifie':
      return `Décision « ${TREATMENT_LABEL[risk.treatment] ?? risk.treatment} » sans action ouverte${risk.residualTarget ? ` : planifiez de quoi ramener le risque au niveau ${BAND_LABEL[risk.residualTarget].toLowerCase()}.` : ' : planifiez au moins une action.'}`;
    case 'a_recoter':
      return 'Toutes les actions sont terminées : recotez le risque net pour constater leur effet, ou planifiez une action complémentaire.';
    case 'en_retard':
      return `${open}, dont ${risk.overdueActionCount} en retard.`;
    case 'en_cours':
      return `${open}, dans les temps.`;
    case 'cible_atteinte':
      return 'Le risque net est au niveau visé : aucune action ouverte.';
    case 'sans_objet':
      return 'Risque accepté : le suivi passe par l’acceptation formelle.';
  }
}

function TreatmentPlan({ slug, risk, members, canManage }: { slug: string; risk: RiskSummary; members: TenantMember[]; canManage: boolean }) {
  const router = useRouter();
  const [actions, setActions] = useState<ActionSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Les compteurs du risque changent après chaque planification : on relit la liste.
  useEffect(() => {
    let alive = true;
    getRiskActionsAction(slug, risk.id).then((res) => {
      if (!alive) return;
      if (res.ok) setActions(res.data);
      else setLoadError(res.error.message);
    });
    return () => { alive = false; };
  }, [slug, risk.id, risk.openActionCount, risk.overdueActionCount]);

  function submit(fd: FormData, form: HTMLFormElement) {
    setError(null);
    start(async () => {
      const res = await planRiskActionAction(slug, {
        riskId: risk.id,
        title: String(fd.get('title') ?? ''),
        ownerUserId: String(fd.get('ownerUserId') ?? '') || null,
        dueDate: String(fd.get('dueDate') ?? ''),
        priority: String(fd.get('priority') ?? 'p2'),
      });
      if (res.ok) {
        form.reset();
        setAdding(false);
        router.refresh();
      } else setError(res.error.message);
    });
  }

  const alert = treatmentPlanNeedsAttention(risk.treatmentPlan);
  return (
    <div className="drawer-section">
      <p className="drawer-section-label">Plan de traitement</p>
      <div className={`risk-plan-state${alert ? ' warn' : ''}`}>
        <b>{PLAN_LABEL[risk.treatmentPlan]}</b> : {planSummary(risk)}
      </div>
      {loadError ? <p className="form-error" role="alert">{loadError}</p> : null}
      {actions === null && !loadError ? <p className="risk-mut-hint">Chargement…</p> : null}
      {actions && actions.length > 0 ? (
        <ul className="risk-plan-list">
          {actions.map((a) => (
            <li key={a.id}>
              <span className="grow">
                <a href={`/t/${slug}/plan-action?ouvrir=${a.id}`}>{a.title}</a>
                <small>{refCode('ACT', a.id)} · {a.ownerName ?? 'non attribuée'} · échéance {fmtDate(a.dueDate)}</small>
              </span>
              <span className={`status-tag st--${a.effectiveStatus}`}>{ACTION_STATUS_LABEL[a.effectiveStatus]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {canManage ? (adding ? (
        <form onSubmit={keepValues(submit)} className="risk-plan-form">
          <label className="field">Action à mener
            <input name="title" minLength={3} maxLength={200} required placeholder="Ex. : tester la restauration des sauvegardes chaque trimestre" />
          </label>
          <div className="risk-form-grid">
            <label className="field">Responsable
              <select name="ownerUserId" defaultValue={risk.ownerUserId ?? ''}>
                <option value="">- Vous-même -</option>
                {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
              </select>
            </label>
            <label className="field">Échéance
              <input type="date" name="dueDate" min={todayParis()} required />
            </label>
            <label className="field">Priorité
              <select name="priority" defaultValue={treatmentActionPriority(risk.netBand)}>
                <option value="p1">P1 : haute</option>
                <option value="p2">P2 : moyenne</option>
                <option value="p3">P3 : basse</option>
              </select>
            </label>
          </div>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setAdding(false); setError(null); }}>Annuler</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Planification…' : 'Planifier l’action'}</button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setAdding(true)}>+ Planifier une action</button>
      )) : null}
    </div>
  );
}

function ControlLinks({ slug, riskId, controls, canManage }: { slug: string; riskId: string; controls: ControlLite[]; canManage: boolean }) {
  const router = useRouter();
  const [linked, setLinked] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let alive = true;
    getRiskControlsAction(slug, riskId).then((res) => {
      if (!alive) return;
      if (res.ok) setLinked(new Set(res.data.controlIds));
      else setError(res.error.message);
    });
    return () => { alive = false; };
  }, [slug, riskId]);

  function toggle(controlId: string, next: boolean) {
    const mark = (on: boolean) => setLinked((s) => { const c = new Set(s ?? []); if (on) c.add(controlId); else c.delete(controlId); return c; });
    setError(null);
    mark(next);
    start(async () => {
      const res = await toggleRiskControlAction(slug, { riskId, controlId, linked: next });
      if (res.ok) router.refresh();
      else { mark(!next); setError(res.error.message); }
    });
  }

  return (
    <div className="drawer-section">
      <p className="drawer-section-label">Contrôles atténuants</p>
      {controls.length === 0 ? (
        <p className="risk-mut-hint">
          {canManage
            ? <>Aucun contrôle interne pour l’instant : <a href={`/t/${slug}/controles`}>partez des contrôles types</a> dans Contrôles internes.</>
            : 'Aucun contrôle interne pour l’instant.'}
        </p>
      ) : linked === null ? (
        error ? null : <p className="risk-mut-hint">Chargement…</p>
      ) : (
        <div className="control-link-list">
          {controls.map((c) => (
            <label className="control-link-row" key={c.id}>
              <input type="checkbox" checked={linked.has(c.id)} disabled={!canManage || pending} onChange={(e) => toggle(c.id, e.target.checked)} />
              {c.title}
            </label>
          ))}
        </div>
      )}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <p className="risk-mut-hint" style={{ marginTop: 6 }}>Un contrôle mutualisé qui atténue ce risque prouve aussi la conformité côté référentiels.</p>
    </div>
  );
}

const BAND_CYCLE: RiskBand[] = ['faible', 'moyen', 'eleve', 'critique'];

function defaultScalePreset(size: number): ScaleView {
  if (size === 3) {
    return {
      size: 3,
      gLabels: ['Mineure', 'Majeure', 'Critique'],
      vLabels: ['Rare', 'Possible', 'Fréquente'],
      bands: [
        ['faible', 'faible', 'moyen'],
        ['faible', 'moyen', 'eleve'],
        ['moyen', 'eleve', 'critique'],
      ],
    };
  }
  if (size === 5) {
    return {
      size: 5,
      gLabels: ['Négligeable', 'Limitée', 'Modérée', 'Importante', 'Critique'],
      vLabels: ['Très rare', 'Rare', 'Possible', 'Probable', 'Quasi certaine'],
      bands: [
        ['faible', 'faible', 'faible', 'moyen', 'moyen'],
        ['faible', 'faible', 'moyen', 'moyen', 'eleve'],
        ['faible', 'moyen', 'moyen', 'eleve', 'eleve'],
        ['moyen', 'moyen', 'eleve', 'eleve', 'critique'],
        ['moyen', 'eleve', 'eleve', 'critique', 'critique'],
      ],
    };
  }
  return {
    size: 4,
    gLabels: ['Négligeable', 'Limitée', 'Importante', 'Critique'],
    vLabels: ['Minimale', 'Significative', 'Forte', 'Maximale'],
    bands: [
      ['faible', 'faible', 'moyen', 'moyen'],
      ['faible', 'moyen', 'moyen', 'eleve'],
      ['moyen', 'moyen', 'eleve', 'critique'],
      ['moyen', 'eleve', 'critique', 'critique'],
    ],
  };
}

function RiskScaleConfigDialog({ slug, scale, onClose }: { slug: string; scale: ScaleView; onClose: () => void }) {
  const router = useRouter();
  const [size, setSize] = useState(scale.size);
  const [gLabels, setGLabels] = useState<string[]>(scale.gLabels);
  const [vLabels, setVLabels] = useState<string[]>(scale.vLabels);
  const [bands, setBands] = useState<RiskBand[][]>(scale.bands.map((row) => [...row]));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function switchSize(nextSize: number) {
    if (nextSize === size) return;
    const preset = defaultScalePreset(nextSize);
    setSize(preset.size);
    setGLabels(preset.gLabels);
    setVLabels(preset.vLabels);
    setBands(preset.bands);
  }

  function cycleCell(gIdx: number, vIdx: number) {
    setBands((prev) =>
      prev.map((row, gi) =>
        gi !== gIdx
          ? row
          : row.map((b, vi) => (vi !== vIdx ? b : BAND_CYCLE[(BAND_CYCLE.indexOf(b) + 1) % BAND_CYCLE.length]!)),
      ),
    );
  }

  function save() {
    setError(null);
    start(async () => {
      const res = await saveRiskScaleAction(slug, { size, gLabels, vLabels, bands });
      if (res.ok) {
        router.refresh();
        onClose();
      } else {
        setError(res.error.message);
      }
    });
  }

  const levels = Array.from({ length: size }, (_, i) => i + 1);

  return (
    <Dialog title="Matrice des risques de l’organisation" onClose={onClose}>
      <p className="ds-muted" style={{ margin: '0 0 14px', fontSize: 12.5 }}>
        Définissez l’échelle propre à votre entreprise (3×3, 4×4 EBIOS RM ou 5×5 ISO 27005). Cliquez sur une cellule pour changer son niveau.
      </p>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <span className="drawer-section-label" style={{ margin: 0 }}>Dimension</span>
        <div className="view-toggle" role="group" aria-label="Taille de la matrice">
          {[3, 4, 5].map((n) => (
            <button key={n} type="button" aria-pressed={size === n} onClick={() => switchSize(n)}>
              {n}×{n}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ marginLeft: 'auto' }}
          onClick={() => {
            const p = defaultScalePreset(size);
            setGLabels(p.gLabels);
            setVLabels(p.vLabels);
            setBands(p.bands);
          }}
        >
          Modèle standard {size}×{size}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
        <div style={{ display: 'grid', gap: 6 }}>
          <span className="drawer-section-label" style={{ margin: 0 }}>Libellés Gravité (G1 à G{size})</span>
          {gLabels.map((lbl, i) => (
            <input
              key={i}
              value={lbl}
              onChange={(e) => setGLabels((prev) => prev.map((x, idx) => (idx === i ? e.target.value : x)))}
              aria-label={`Gravité ${i + 1}`}
              placeholder={`Niveau G${i + 1}`}
            />
          ))}
        </div>
        <div style={{ display: 'grid', gap: 6 }}>
          <span className="drawer-section-label" style={{ margin: 0 }}>Libellés Vraisemblance (V1 à V{size})</span>
          {vLabels.map((lbl, i) => (
            <input
              key={i}
              value={lbl}
              onChange={(e) => setVLabels((prev) => prev.map((x, idx) => (idx === i ? e.target.value : x)))}
              aria-label={`Vraisemblance ${i + 1}`}
              placeholder={`Niveau V${i + 1}`}
            />
          ))}
        </div>
      </div>

      <div style={{ marginBottom: 14 }}>
        <span className="drawer-section-label" style={{ marginBottom: 8, display: 'block' }}>Seuils par cellule (cliquer pour basculer)</span>
        <div className="risk-matrix" style={{ gridTemplateColumns: `28px repeat(${size}, minmax(56px, 1fr))` }}>
          {levels.slice().reverse().map((g) => (
            <div key={g} style={{ display: 'contents' }}>
              <span className="matrix-corner" style={{ alignSelf: 'center', textAlign: 'center' }}>G{g}</span>
              {levels.map((v) => {
                const band = bands[g - 1]?.[v - 1] ?? 'faible';
                return (
                  <button
                    key={v}
                    type="button"
                    className={`matrix-cell band--${band}`}
                    style={{ height: 40, fontSize: 10.5, fontWeight: 600 }}
                    onClick={() => cycleCell(g - 1, v - 1)}
                    title={`G${g} × V${v} : ${BAND_LABEL[band]} (cliquer pour changer)`}
                  >
                    {BAND_LABEL[band]}
                  </button>
                );
              })}
            </div>
          ))}
          <span className="matrix-corner">G/V</span>
          {levels.map((v) => (
            <span key={v} className="matrix-corner" style={{ textAlign: 'center' }}>V{v}</span>
          ))}
        </div>
      </div>

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={save}>
          {pending ? 'Enregistrement…' : 'Enregistrer la matrice'}
        </button>
      </div>
    </Dialog>
  );
}
