'use client';

import {
  PROCESS_FAMILIES,
  PROCESS_FAMILY_LABEL,
  PROCESS_HEALTH_LABEL,
  SIPOC_COLUMNS,
  WORKFLOW_LABEL,
  WORKFLOW_STATUSES,
  processTransition,
  type ProcessFamily,
  type ProcessHealth,
  type ProcessInteraction,
  type ProcessKpi,
  type ProcessRequirement,
  type Sipoc,
  type Tone,
} from '@toron/core';
import type { ProcessDetail, ProcessSummary, TenantMember } from '@toron/db';
import { Dialog, Drawer } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';

import { ApprovalPanel } from '@/components/approval-panel';
import { initials, refCode } from '@/lib/format';
import { useOpenItem } from '@/lib/use-open-item';

import {
  addProcessRiskAction,
  createProcessAction,
  generateProcessDocumentAction,
  getProcessAction,
  removeProcessRiskAction,
  setProcessWorkflowAction,
  updateProcessAction,
  type ProcessView,
} from './process-actions';

const SIPOC_KEYS = ['suppliers', 'inputs', 'activities', 'outputs', 'clients'] as const;

const WF_CLASS: Record<string, string> = { brouillon: 'ouverte', relecture: 'cloturee_a_verifier', approuve: 'en_traitement', publie: 'efficace' };
const TONE_TEXT: Record<Tone, string> = { ok: 'var(--ok)', warn: 'var(--warn)', danger: 'var(--danger)', muted: 'var(--text-2)' };
const BAND_CLASS: Record<string, string> = { faible: 'efficace', moyen: 'cloturee_a_verifier', eleve: 'en_traitement', critique: 'ouverte' };

const FAMILY_META: Record<ProcessFamily, { subtitle: string; flow: string }> = {
  management: { subtitle: 'Orientation, politique, audits et revue de direction', flow: 'Pilote et oriente ↓' },
  realisation: { subtitle: 'Chaîne de valeur opérationnelle de la demande client à la livraison', flow: 'Exigence client → Valeur livrée' },
  support: { subtitle: 'Ressources, compétences, infrastructure SI et maîtrise fournisseurs', flow: '↑ Soutient la réalisation' },
};

export function ProcessBoard({
  slug,
  canManage,
  processes,
  risks,
  members,
}: {
  slug: string;
  canManage: boolean;
  processes: ProcessSummary[];
  risks: { id: string; title: string; netBand: string | null }[];
  members: TenantMember[];
}) {
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [healthFilter, setHealthFilter] = useState<'tous' | ProcessHealth>('tous');
  const [view, setView] = useState<'map' | 'table'>('map');
  const [openId, setOpenId] = useOpenItem(processes.map((x) => x.id));

  const kpis = useMemo(() => {
    const total = processes.length;
    const published = processes.filter((p) => p.workflow === 'publie' || p.workflow === 'approuve').length;
    const alert = processes.filter((p) => p.health === 'en_alerte').length;
    const watch = processes.filter((p) => p.health === 'a_surveiller').length;
    const mutualized = processes.reduce((s, p) => s + p.mutualizedCount, 0);
    const byFam = {
      management: processes.filter((p) => p.family === 'management').length,
      realisation: processes.filter((p) => p.family === 'realisation').length,
      support: processes.filter((p) => p.family === 'support').length,
    };
    return { total, published, alert, watch, mutualized, byFam, maturityPct: total > 0 ? Math.round((published / total) * 100) : 0 };
  }, [processes]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return processes.filter((p) => {
      if (healthFilter !== 'tous' && p.health !== healthFilter) return false;
      if (q && !(p.name.toLowerCase().includes(q) || (p.pilotName ?? '').toLowerCase().includes(q) || refCode('PRC', p.id).toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [processes, query, healthFilter]);

  return (
    <>
      {/* Bandeau KPI QMS (ISO 9001 §4.4) */}
      <div className="bcp-kpis" style={{ marginBottom: 16 }}>
        <div className="card kpi">
          <span className="kpi-label">Processus cartographiés</span>
          <span className="kpi-value">{kpis.total}</span>
          <span className="kpi-sub">{kpis.byFam.management} management · {kpis.byFam.realisation} réalisation · {kpis.byFam.support} support</span>
        </div>
        <div className={`card kpi ${kpis.maturityPct >= 80 ? 'kpi--ok' : ''}`}>
          <span className="kpi-label">Maturité documentaire</span>
          <span className="kpi-value">{kpis.maturityPct}%</span>
          <span className="kpi-sub">{kpis.published} sur {kpis.total} approuvé{kpis.published > 1 ? 's' : ''} / publié{kpis.published > 1 ? 's' : ''}</span>
        </div>
        <div className={`card kpi ${kpis.alert > 0 ? 'kpi--danger' : kpis.watch > 0 ? 'kpi--warn' : 'kpi--ok'}`}>
          <span className="kpi-label">Santé du système QMS</span>
          <span className="kpi-value">{kpis.alert} alerte{kpis.alert > 1 ? 's' : ''}</span>
          <span className="kpi-sub">{kpis.watch} à surveiller · {kpis.total - kpis.alert - kpis.watch} sain{kpis.total - kpis.alert - kpis.watch > 1 ? 's' : ''}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Mutualisation ISO 27001</span>
          <span className="kpi-value">{kpis.mutualized}</span>
          <span className="kpi-sub">contrôles sécurité adossés au QMS</span>
        </div>
      </div>

      {/* Barre de recherche, filtres et sélecteur de vue */}
      <div className="ds-toolbar">
        <div className="ds-search">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 20.5 20.5" /></svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher processus, pilote, PRC…" />
        </div>
        <div className="ds-legend" role="group" aria-label="Filtrer par santé">
          {([
            ['tous', 'Tous', null],
            ['en_alerte', 'En alerte', 'var(--danger)'],
            ['a_surveiller', 'À surveiller', 'var(--warn)'],
            ['sain', 'Sains', 'var(--ok)'],
          ] as const).map(([key, label, color]) => (
            <button
              key={key}
              type="button"
              className="ds-legend-item"
              aria-pressed={healthFilter === key}
              onClick={() => setHealthFilter(key)}
            >
              {color ? <span className="ds-legend-swatch" style={{ '--sw': color } as React.CSSProperties} /> : null}
              {label}
            </button>
          ))}
        </div>
        <div className="ds-legend" role="group" aria-label="Mode d’affichage">
          <button type="button" className="ds-legend-item" aria-pressed={view === 'map'} onClick={() => setView('map')}>Cartographie</button>
          <button type="button" className="ds-legend-item" aria-pressed={view === 'table'} onClick={() => setView('table')}>Tableau</button>
        </div>
        <span className="spacer" />
        {canManage ? <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>+ Nouveau processus</button> : null}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <h2>Aucun processus dans cette vue</h2>
          <p>{processes.length === 0 ? 'Cartographiez vos processus QMS par famille (Management, Réalisation, Support).' : 'Modifiez vos filtres pour afficher les autres processus.'}</p>
        </div>
      ) : view === 'map' ? (
        <div className="pr-tiers">
          {PROCESS_FAMILIES.map((fam) => {
            const inFam = filtered.filter((p) => p.family === fam);
            if (inFam.length === 0) return null;
            return (
              <section className={`card pr-tier pr-tier--${fam}`} key={fam}>
                <header className="pr-tier-head">
                  <div>
                    <p className="pr-family-label" style={{ margin: 0 }}>{PROCESS_FAMILY_LABEL[fam]} · {inFam.length}</p>
                    <span className="ds-muted" style={{ fontSize: 12 }}>{FAMILY_META[fam].subtitle}</span>
                  </div>
                  <span className="ds-chip">{FAMILY_META[fam].flow}</span>
                </header>
                <div className="pr-grid">
                  {inFam.map((p) => (
                    <div className="pr-card" key={p.id} onClick={() => setOpenId(p.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(p.id); } }}>
                      <div className="pr-card-top">
                        <span className={`pr-health h--${p.health}`} title={PROCESS_HEALTH_LABEL[p.health]} />
                        <span className="pr-name">{p.name}</span>
                      </div>
                      <div className="pr-card-badges">
                        <span className={`nc-status ncs--${WF_CLASS[p.workflow]}`}>{WORKFLOW_LABEL[p.workflow]}</span>
                        <span className="ds-mono" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{p.version}</span>
                        {p.riskCount > 0 ? <span className="ds-chip" title="Risques liés">{p.riskCount} risque{p.riskCount > 1 ? 's' : ''}</span> : null}
                      </div>
                      <div className="pr-card-meta">
                        <span className="ds-avatar">{initials(p.pilotName)}</span>
                        <span>{p.pilotName ?? 'Non attribué'}</span>
                        {p.mutualizedCount > 0 ? <span className="pr-mut" title="Contrôles 27001 mutualisés">⟡ {p.mutualizedCount}</span> : null}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="ds-table-card">
          <div className="ds-scroll">
            <table className="ds-table" style={{ minWidth: 880 }}>
              <thead>
                <tr>
                  <th style={{ width: 82 }}>ID</th>
                  <th>Processus</th>
                  <th style={{ width: 120 }}>Famille</th>
                  <th style={{ width: 160 }}>Pilote</th>
                  <th style={{ width: 80 }}>Version</th>
                  <th style={{ width: 115 }}>Statut</th>
                  <th style={{ width: 115 }}>Santé</th>
                  <th style={{ width: 90 }}>Risques</th>
                  <th style={{ width: 105 }}>ISO 27001</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} onClick={() => setOpenId(p.id)}>
                    <td className="ds-id">{refCode('PRC', p.id)}</td>
                    <td><span className="ds-primary">{p.name}</span></td>
                    <td><span className="ds-chip">{PROCESS_FAMILY_LABEL[p.family]}</span></td>
                    <td><div className="ds-owner"><span className="ds-avatar">{initials(p.pilotName)}</span><span>{p.pilotName ?? '-'}</span></div></td>
                    <td className="ds-mono">{p.version}</td>
                    <td><span className={`nc-status ncs--${WF_CLASS[p.workflow]}`}>{WORKFLOW_LABEL[p.workflow]}</span></td>
                    <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}><span className={`pr-health h--${p.health}`} />{PROCESS_HEALTH_LABEL[p.health]}</span></td>
                    <td className="ds-mono">{p.riskCount}</td>
                    <td className="ds-mono" style={{ color: p.mutualizedCount > 0 ? 'var(--accent)' : 'var(--text-3)' }}>{p.mutualizedCount > 0 ? `⟡ ${p.mutualizedCount}` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating ? <CreateDialog slug={slug} members={members} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenId(id); }} /> : null}
      {openId ? <ProcessDrawer slug={slug} processId={openId} canManage={canManage} risks={risks} members={members} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function Cartouche({ sipoc }: { sipoc: Sipoc }) {
  return (
    <div className="sipoc">
      {SIPOC_COLUMNS.map((c) => (
        <div className="sipoc-col" key={c.key}>
          <h4>{c.label}</h4>
          <ul>{(sipoc[c.key] ?? []).map((it, i) => <li key={i}>{it}</li>)}{(sipoc[c.key] ?? []).length === 0 ? <li style={{ color: 'var(--text-3)' }}>-</li> : null}</ul>
        </div>
      ))}
    </div>
  );
}

function ProcessDrawer({
  slug,
  processId,
  canManage,
  risks,
  members,
  onClose,
}: {
  slug: string;
  processId: string;
  canManage: boolean;
  risks: { id: string; title: string; netBand: string | null }[];
  members: TenantMember[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [d, setD] = useState<ProcessView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();

  const reload = () => getProcessAction(slug, processId).then((r) => { if (r.ok) setD(r.data); });
  useEffect(() => { let a = true; getProcessAction(slug, processId).then((r) => { if (a && r.ok) setD(r.data); }); return () => { a = false; }; }, [slug, processId]);

  function run(fn: () => Promise<{ ok: boolean; error?: { message: string } }>) {
    setError(null);
    start(async () => { const res = await fn(); if (res.ok) { await reload(); router.refresh(); } else setError(res.error?.message ?? 'Refusé.'); });
  }

  function generateFiche() {
    setError(null);
    start(async () => {
      const res = await generateProcessDocumentAction(slug, processId);
      if (res.ok) {
        window.location.assign(`/t/${slug}/documents/editer/${res.data.documentId}`);
      } else {
        setError(res.error.message);
      }
    });
  }

  if (!d) return null;

  const linkedIds = new Set(d.risks.map((r) => r.id));
  const addable = risks.filter((r) => !linkedIds.has(r.id));

  const header = (
    <>
      <span className="ds-id" id="pr-title">{refCode('PRC', d.id)}</span>
      <span className={`nc-status ncs--${WF_CLASS[d.workflow]}`}>{WORKFLOW_LABEL[d.workflow]}</span>
      <span className="ds-mono" style={{ color: 'var(--text-2)' }}>{d.version}</span>
    </>
  );

  return (
    <Drawer header={header} labelId="pr-title" onClose={onClose}>
      <div style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>{d.name}</h2>
          <div className="ds-muted">{PROCESS_FAMILY_LABEL[d.family as ProcessFamily]} · pilote {d.pilotName ?? '-'} · {PROCESS_HEALTH_LABEL[d.health]}</div>
        </div>
        {canManage && !editing ? (
          <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={generateFiche}>
              {pending ? 'Génération…' : '✎ Générer la fiche dans le Studio'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Éditer la fiche</button>
          </div>
        ) : null}
      </div>

      {canManage ? (
        <div className="drawer-section">
          <p className="drawer-section-label">Cycle de vie</p>
          <div className="status-flow">
            {WORKFLOW_STATUSES.map((s) => {
              const move = processTransition({ from: d.workflow, to: s, hasCircuit: d.hasCircuit, openRequest: d.openRequest });
              const blocked = s !== d.workflow && move.kind === 'refuser' ? move.reason : undefined;
              return (
                <button key={s} type="button" className="btn btn-ghost btn-sm" aria-pressed={d.workflow === s} disabled={pending || blocked !== undefined} title={blocked} onClick={() => run(() => setProcessWorkflowAction(slug, { processId: d.id, workflow: s }))}>
                  {s !== d.workflow && move.kind === 'soumettre' ? 'Soumettre à validation' : WORKFLOW_LABEL[s]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <ApprovalPanel slug={slug} target={{ processId: d.id }} revision={`${d.workflow}|${d.pilotUserId}`} onChange={reload} />

      {editing ? (
        <EditForm slug={slug} process={d} members={members} pending={pending} onCancel={() => setEditing(false)} onRun={(fn) => run(async () => { const r = await fn(); if (r.ok) setEditing(false); return r; })} />
      ) : (
        <>
          <div className="drawer-section">
            <p className="drawer-section-label">Cartouche SIPOC</p>
            <Cartouche sipoc={d.sipoc} />
          </div>

          {d.kpis.length > 0 ? (
            <div className="drawer-section">
              <p className="drawer-section-label">Indicateurs</p>
              {d.kpis.map((k, i) => (
                <div className="kpi-row" key={i}>
                  <div className="kpi-head"><span>{k.label}</span><span style={{ color: TONE_TEXT[k.tone], fontWeight: 600 }}>{k.actual}</span></div>
                  <div className="kpi-target">cible {k.target}</div>
                </div>
              ))}
            </div>
          ) : null}

          {d.coveredRequirements.length > 0 ? (
            <div className="drawer-section">
              <p className="drawer-section-label">Exigences couvertes</p>
              <div className="exig-list">
                {d.coveredRequirements.map((e, i) => (
                  <span className={`exig ${e.mutualized ? 'mut' : ''}`} key={i}>{e.mutualized ? <span className="fil" /> : null}{e.framework} {e.code}</span>
                ))}
              </div>
              {d.mutualizedCount > 0 ? <p className="risk-mut-hint" style={{ marginTop: 6 }}>Le témoin d’accentuation indique qu’un contrôle ISO 27001 s’adosse à ce processus : sécurité et qualité mutualisées.</p> : null}
            </div>
          ) : null}
        </>
      )}

      <div className="drawer-section">
        <p className="drawer-section-label">Risques liés · {d.risks.length}</p>
        {d.risks.length === 0 ? <p className="risk-mut-hint">Aucun risque rattaché.</p> : d.risks.map((r) => (
          <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 12.5 }}>
            <span className="ds-id">{refCode('RSK', r.id)}</span>
            <a href={`/t/${slug}/risques?ouvrir=${r.id}`} style={{ flex: 1 }}>{r.title}</a>
            {r.netBand ? <span className={`nc-status ncs--${BAND_CLASS[r.netBand] ?? 'ouverte'}`}>{r.netBand}</span> : null}
            {canManage ? <button aria-label="Retirer" className="link-btn" disabled={pending} onClick={() => run(() => removeProcessRiskAction(slug, { processId: d.id, riskId: r.id }))}>×</button> : null}
          </div>
        ))}
        {canManage && addable.length > 0 ? (
          <select defaultValue="" style={{ marginTop: 8, width: '100%' }} disabled={pending} onChange={(e) => { const v = e.target.value; if (v) run(() => addProcessRiskAction(slug, { processId: d.id, riskId: v })); e.target.value = ''; }}>
            <option value="">+ Rattacher un risque du registre…</option>
            {addable.map((r) => <option key={r.id} value={r.id}>{refCode('RSK', r.id)} · {r.title}</option>)}
          </select>
        ) : null}
      </div>

      {!editing && d.interactions.length > 0 ? (
        <div className="drawer-section">
          <p className="drawer-section-label">Interactions</p>
          <div className="pr-interactions">
            {d.interactions.map((it, i) => <div className="pr-interaction" key={i}><span className="dir">{it.dir}</span>{it.name}</div>)}
          </div>
        </div>
      ) : null}

      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </Drawer>
  );
}

function EditForm({
  slug,
  process,
  members,
  pending,
  onCancel,
  onRun,
}: {
  slug: string;
  process: ProcessDetail;
  members: TenantMember[];
  pending: boolean;
  onCancel: () => void;
  onRun: (fn: () => Promise<{ ok: boolean; error?: { message: string } }>) => void;
}) {
  const [name, setName] = useState(process.name);
  const [family, setFamily] = useState<ProcessFamily>(process.family);
  const [pilotUserId, setPilotUserId] = useState(process.pilotUserId ?? '');
  const [version, setVersion] = useState(process.version);
  const [sipoc, setSipoc] = useState<Record<string, string>>(() => Object.fromEntries(SIPOC_KEYS.map((k) => [k, (process.sipoc[k] ?? []).join('\n')])));
  const [kpis, setKpis] = useState<ProcessKpi[]>(process.kpis);
  const [reqs, setReqs] = useState<ProcessRequirement[]>(process.coveredRequirements);
  const [inter, setInter] = useState<ProcessInteraction[]>(process.interactions);

  function save() {
    const sipocPayload = Object.fromEntries(SIPOC_KEYS.map((k) => [k, (sipoc[k] ?? '').split('\n').map((s) => s.trim()).filter(Boolean)])) as unknown as Sipoc;
    onRun(() => updateProcessAction(slug, {
      processId: process.id,
      name: name.trim() || process.name,
      family,
      pilotUserId: pilotUserId || null,
      version: version.trim() || process.version,
      sipoc: sipocPayload,
      kpis: kpis.filter((k) => k.label.trim()),
      coveredRequirements: reqs.filter((r) => r.framework.trim() && r.code.trim()),
      interactions: inter.filter((i) => i.name.trim()),
    }));
  }

  return (
    <>
      <div className="drawer-section">
        <p className="drawer-section-label">Identité du processus</p>
        <label className="field">Intitulé<input value={name} onChange={(e) => setName(e.target.value)} minLength={2} required /></label>
        <div className="risk-form-grid">
          <label className="field">Famille<select value={family} onChange={(e) => setFamily(e.target.value as ProcessFamily)}>{PROCESS_FAMILIES.map((f) => <option key={f} value={f}>{PROCESS_FAMILY_LABEL[f]}</option>)}</select></label>
          <label className="field">Pilote<select value={pilotUserId} onChange={(e) => setPilotUserId(e.target.value)}><option value="">- Non attribué -</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
          <label className="field">Version<input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="v1.0" /></label>
        </div>
      </div>

      <div className="drawer-section">
        <p className="drawer-section-label">Cartouche SIPOC <span style={{ fontWeight: 400, color: 'var(--text-3)' }}>· un élément par ligne</span></p>
        <div className="sipoc">
          {SIPOC_COLUMNS.map((c) => (
            <div className="sipoc-col" key={c.key}>
              <h4>{c.label}</h4>
              <textarea rows={4} value={sipoc[c.key] ?? ''} onChange={(e) => setSipoc((s) => ({ ...s, [c.key]: e.target.value }))} style={{ width: '100%', fontSize: 11.5 }} />
            </div>
          ))}
        </div>
      </div>

      <div className="drawer-section">
        <p className="drawer-section-label">Indicateurs</p>
        {kpis.map((k, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
            <input placeholder="Libellé" value={k.label} onChange={(e) => setKpis((xs) => xs.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} style={{ flex: 2, minWidth: 0, fontSize: 12 }} />
            <input placeholder="Réel" value={k.actual} onChange={(e) => setKpis((xs) => xs.map((x, j) => j === i ? { ...x, actual: e.target.value } : x))} style={{ width: 68, fontSize: 12 }} />
            <input placeholder="Cible" value={k.target} onChange={(e) => setKpis((xs) => xs.map((x, j) => j === i ? { ...x, target: e.target.value } : x))} style={{ width: 68, fontSize: 12 }} />
            <select value={k.tone} onChange={(e) => setKpis((xs) => xs.map((x, j) => j === i ? { ...x, tone: e.target.value as Tone } : x))} style={{ fontSize: 12 }}>
              <option value="ok">Conforme</option><option value="warn">Vigilance</option><option value="danger">Alerte</option><option value="muted">Suivi</option>
            </select>
            <button type="button" className="link-btn" aria-label="Retirer" onClick={() => setKpis((xs) => xs.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setKpis((xs) => [...xs, { label: '', actual: '', target: '', tone: 'ok' }])}>+ Indicateur</button>
      </div>

      <div className="drawer-section">
        <p className="drawer-section-label">Exigences couvertes <span style={{ fontWeight: 400, color: 'var(--text-3)' }}>· cochez « 27001 » pour la mutualisation</span></p>
        {reqs.map((r, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
            <input placeholder="Réf. (9001)" value={r.framework} onChange={(e) => setReqs((xs) => xs.map((x, j) => j === i ? { ...x, framework: e.target.value } : x))} style={{ width: 84, fontSize: 12 }} />
            <input placeholder="Code (§8.5)" value={r.code} onChange={(e) => setReqs((xs) => xs.map((x, j) => j === i ? { ...x, code: e.target.value } : x))} style={{ flex: 1, minWidth: 0, fontSize: 12 }} />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}><input type="checkbox" checked={r.mutualized} onChange={(e) => setReqs((xs) => xs.map((x, j) => j === i ? { ...x, mutualized: e.target.checked } : x))} />27001</label>
            <button type="button" className="link-btn" aria-label="Retirer" onClick={() => setReqs((xs) => xs.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReqs((xs) => [...xs, { framework: '9001', code: '', mutualized: false }])}>+ Exigence</button>
      </div>

      <div className="drawer-section">
        <p className="drawer-section-label">Interactions</p>
        {inter.map((it, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
            <select value={it.dir} onChange={(e) => setInter((xs) => xs.map((x, j) => j === i ? { ...x, dir: e.target.value as ProcessInteraction['dir'] } : x))} style={{ fontSize: 12 }}>
              <option value="←">←</option><option value="→">→</option><option value="↔">↔</option>
            </select>
            <input placeholder="Processus" value={it.name} onChange={(e) => setInter((xs) => xs.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} style={{ flex: 1, minWidth: 0, fontSize: 12 }} />
            <button type="button" className="link-btn" aria-label="Retirer" onClick={() => setInter((xs) => xs.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInter((xs) => [...xs, { dir: '↔', name: '' }])}>+ Interaction</button>
      </div>

      <div className="dialog-actions">
        <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={onCancel}>Annuler</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={save}>{pending ? 'Enregistrement…' : 'Enregistrer la fiche'}</button>
      </div>
    </>
  );
}

const METIER_TEMPLATES: { name: string; family: ProcessFamily }[] = [
  { name: 'Direction & pilotage', family: 'management' },
  { name: 'Qualité & amélioration continue', family: 'management' },
  { name: 'Commercial & ventes', family: 'realisation' },
  { name: 'Production / Opérations', family: 'realisation' },
  { name: 'Service client / SAV', family: 'realisation' },
  { name: 'Ressources humaines', family: 'support' },
  { name: 'Finance & comptabilité', family: 'support' },
  { name: 'Systèmes d’information', family: 'support' },
  { name: 'Achats & approvisionnements', family: 'support' },
  { name: 'Juridique & conformité', family: 'support' },
  { name: 'Maintenance', family: 'support' },
];

function CreateDialog({ slug, members, onClose, onCreated }: { slug: string; members: TenantMember[]; onClose: () => void; onCreated: (id: string) => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [family, setFamily] = useState<ProcessFamily>('realisation');
  const [pilotUserId, setPilotUserId] = useState('');
  const [version, setVersion] = useState('');
  const [pending, start] = useTransition();
  function submit() {
    setError(null);
    start(async () => {
      const res = await createProcessAction(slug, { family, name, pilotUserId: pilotUserId || null, version: version || undefined });
      if (res.ok) { router.refresh(); onCreated(res.data.id); } else setError(res.error.message);
    });
  }
  return (
    <Dialog title="Nouveau processus" onClose={onClose}>
      <div className="drawer-section" style={{ marginTop: 0 }}>
        <p className="drawer-section-label">Modèles métier <span style={{ fontWeight: 400, color: 'var(--text-3)' }}>· un clic pré-remplit</span></p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {METIER_TEMPLATES.map((t) => (
            <button key={t.name} type="button" className="ds-chip" style={{ cursor: 'pointer' }} onClick={() => { setName(t.name); setFamily(t.family); }}>{t.name}</button>
          ))}
        </div>
      </div>
      <label className="field">Intitulé<input value={name} onChange={(e) => setName(e.target.value)} minLength={2} required placeholder="Ressources humaines" /></label>
      <div className="risk-form-grid">
        <label className="field">Famille<select value={family} onChange={(e) => setFamily(e.target.value as ProcessFamily)}>{PROCESS_FAMILIES.map((f) => <option key={f} value={f}>{PROCESS_FAMILY_LABEL[f]}</option>)}</select></label>
        <label className="field">Pilote<select value={pilotUserId} onChange={(e) => setPilotUserId(e.target.value)}><option value="">-</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
        <label className="field">Version<input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="v1.0" /></label>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="dialog-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button><button type="button" className="btn btn-primary btn-sm" disabled={pending || name.trim().length < 2} onClick={submit}>{pending ? 'Création…' : 'Créer'}</button></div>
    </Dialog>
  );
}
