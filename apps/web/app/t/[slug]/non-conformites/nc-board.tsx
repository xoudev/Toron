'use client';

import type { NcDetail, NcSummary } from '@toron/db';
import { Dialog, Drawer } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';

import { CommentsThread } from '@/components/comments-thread';
import { refCode } from '@/lib/format';
import { keepValues } from '@/lib/forms';
import { useOpenItem } from '@/lib/use-open-item';

import {
  createCorrectiveActionAction,
  createNcAction,
  getNcAction,
  transitionNcAction,
  updateNcAction,
} from './nc-actions';

const SOURCE_LABEL: Record<string, string> = { interne: 'Interne', fournisseur: 'Fournisseur', reclamation_client: 'Réclamation client' };
const GRAVITY_LABEL: Record<string, string> = { mineure: 'Mineure', majeure: 'Majeure', critique: 'Critique' };
const STATUS_LABEL: Record<string, string> = { ouverte: 'Ouverte', en_traitement: 'En traitement', cloturee_a_verifier: 'À vérifier', efficace: 'Efficace', rouverte: 'Rouverte' };

function euro(n: number | null): string {
  return n == null ? '-' : `${n.toLocaleString('fr-FR')} €`;
}
function frDate(d: string | null): string {
  if (!d) return '-';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}
interface Whys { probleme: string; pourquoi: string[]; cause_racine: string }
function asWhys(rc: unknown): Whys {
  const r = (rc ?? {}) as Partial<Whys>;
  return { probleme: r.probleme ?? '', pourquoi: Array.isArray(r.pourquoi) ? r.pourquoi : [], cause_racine: r.cause_racine ?? '' };
}

export function NcBoard({
  slug,
  canManage,
  ncs,
  processOptions,
  initialCreateSource,
}: {
  slug: string;
  canManage: boolean;
  ncs: NcSummary[];
  processOptions: string[];
  initialCreateSource?: string | null;
}) {
  const [creating, setCreating] = useState(Boolean(initialCreateSource && canManage));
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('toutes');
  const [sourceFilter, setSourceFilter] = useState<string>('toutes');
  const [gravityFilter, setGravityFilter] = useState<string>('toutes');
  const [openId, setOpenId] = useOpenItem(ncs.map((x) => x.id));

  const kpis = useMemo(() => {
    const open = ncs.filter((n) => n.status === 'ouverte' || n.status === 'en_traitement' || n.status === 'rouverte');
    const majorOpen = open.filter((n) => n.gravity === 'majeure' || n.gravity === 'critique').length;
    const totalCost = ncs.reduce((s, n) => s + (n.costEstimate ?? 0), 0);
    const toVerify = ncs.filter((n) => n.status === 'cloturee_a_verifier').length;
    const dueVerify = ncs.filter((n) => n.effectivenessDue).length;
    const effective = ncs.filter((n) => n.status === 'efficace').length;
    const closedTotal = effective + toVerify;
    const effectivePct = closedTotal > 0 ? Math.round((effective / closedTotal) * 100) : null;
    return { openCount: open.length, majorOpen, totalCost, toVerify, dueVerify, effective, effectivePct };
  }, [ncs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ncs.filter((n) => {
      if (statusFilter === 'ouvertes' && !(n.status === 'ouverte' || n.status === 'en_traitement' || n.status === 'rouverte')) return false;
      if (statusFilter !== 'toutes' && statusFilter !== 'ouvertes' && n.status !== statusFilter) return false;
      if (sourceFilter !== 'toutes' && n.source !== sourceFilter) return false;
      if (gravityFilter !== 'toutes' && n.gravity !== gravityFilter) return false;
      if (q) {
        const hay = `${refCode('NC', n.id)} ${n.title} ${n.processRef ?? ''} ${SOURCE_LABEL[n.source] ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ncs, query, statusFilter, sourceFilter, gravityFilter]);

  return (
    <>
      {/* Bandeau KPI Non-conformités & Coût de non-qualité (CNQ) */}
      <div className="bcp-kpis" style={{ marginBottom: 16 }}>
        <div className={`card kpi ${kpis.majorOpen > 0 ? 'kpi--danger' : kpis.openCount > 0 ? 'kpi--warn' : 'kpi--ok'}`}>
          <span className="kpi-label">NC en cours</span>
          <span className="kpi-value">{kpis.openCount}</span>
          <span className="kpi-sub">{kpis.majorOpen > 0 ? `dont ${kpis.majorOpen} majeure${kpis.majorOpen > 1 ? 's' : ''} / critique${kpis.majorOpen > 1 ? 's' : ''}` : 'aucune majeure ouverte'}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Coût de non-qualité (CNQ)</span>
          <span className="kpi-value">{kpis.totalCost > 0 ? `${kpis.totalCost.toLocaleString('fr-FR')} €` : '0 €'}</span>
          <span className="kpi-sub">cumul estimé sur {ncs.length} NC</span>
        </div>
        <div className={`card kpi ${kpis.dueVerify > 0 ? 'kpi--warn' : ''}`}>
          <span className="kpi-label">Vérification J+90</span>
          <span className="kpi-value">{kpis.toVerify}</span>
          <span className="kpi-sub">{kpis.dueVerify > 0 ? `${kpis.dueVerify} échue${kpis.dueVerify > 1 ? 's' : ''} à statuer` : 'aucune vérification échue'}</span>
        </div>
        <div className={`card kpi ${kpis.effective > 0 ? 'kpi--ok' : ''}`}>
          <span className="kpi-label">CAPA efficaces</span>
          <span className="kpi-value">{kpis.effectivePct !== null ? `${kpis.effectivePct}%` : '-'}</span>
          <span className="kpi-sub">{kpis.effective} non-conformité{kpis.effective > 1 ? 's' : ''} soldée{kpis.effective > 1 ? 's' : ''}</span>
        </div>
      </div>

      {/* Barre de recherche & filtres */}
      <div className="ds-toolbar">
        <div className="ds-search">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 20.5 20.5" /></svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher NC, processus, motif…" />
        </div>
        <div className="ds-legend" role="group" aria-label="Filtrer par statut">
          {([
            ['toutes', `Toutes · ${ncs.length}`],
            ['ouvertes', `En cours · ${kpis.openCount}`],
            ['cloturee_a_verifier', `À vérifier · ${kpis.toVerify}`],
            ['efficace', `Efficaces · ${kpis.effective}`],
          ] as const).map(([key, label]) => (
            <button key={key} type="button" className="ds-legend-item" aria-pressed={statusFilter === key} onClick={() => setStatusFilter(key)}>
              {label}
            </button>
          ))}
        </div>
        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} aria-label="Filtrer par source">
          <option value="toutes">Toutes sources</option>
          {Object.entries(SOURCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={gravityFilter} onChange={(e) => setGravityFilter(e.target.value)} aria-label="Filtrer par gravité">
          <option value="toutes">Toutes gravités</option>
          {Object.entries(GRAVITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="spacer" />
        {canManage ? <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>+ Déclarer une NC</button> : null}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <h2>Aucune non-conformité dans cette vue</h2>
          <p>{ncs.length === 0 ? 'Déclarez une NC pour lancer l’analyse de cause racine (5 Pourquoi) et les actions correctives CAPA.' : 'Ajustez vos filtres pour afficher les autres non-conformités.'}</p>
        </div>
      ) : (
        <div className="ds-table-card"><div className="ds-scroll">
          <table className="ds-table" style={{ minWidth: 900 }}>
            <thead><tr>
              <th style={{ width: 76 }}>ID</th>
              <th style={{ minWidth: 260 }}>Non-conformité</th>
              <th style={{ width: 200 }}>Processus</th>
              <th style={{ width: 96 }}>Gravité</th>
              <th style={{ width: 98 }}>Coût NQ</th>
              <th style={{ width: 68 }}>CAPA</th>
              <th style={{ width: 140 }}>Statut</th>
            </tr></thead>
            <tbody>
              {filtered.map((n) => (
                <tr key={n.id} onClick={() => setOpenId(n.id)}>
                  <td className="ds-id">{refCode('NC', n.id)}</td>
                  <td><div className="ds-primary">{n.title}<small>{SOURCE_LABEL[n.source] ?? n.source}</small></div></td>
                  <td className="ds-muted">{n.processRef ?? '-'}</td>
                  <td><span className={`badge ${n.gravity === 'critique' ? 'badge--danger' : n.gravity === 'majeure' ? 'badge--warn' : ''}`}>{GRAVITY_LABEL[n.gravity] ?? n.gravity}</span></td>
                  <td className="nc-cost">{euro(n.costEstimate)}</td>
                  <td className="ds-mono">{n.correctiveActionCount}</td>
                  <td>
                    <span className={`nc-status ncs--${n.status}`}>{STATUS_LABEL[n.status] ?? n.status}</span>
                    {n.effectivenessDue ? <span className="nc-status ncs--cloturee_a_verifier" style={{ marginLeft: 4 }}>échue</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}

      {creating ? (
        <CreateDialog
          slug={slug}
          processOptions={processOptions}
          defaultSource={initialCreateSource ?? 'interne'}
          onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); setOpenId(id); }}
        />
      ) : null}
      {openId ? <NcDrawer slug={slug} ncId={openId} canManage={canManage} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function NcDrawer({ slug, ncId, canManage, onClose }: { slug: string; ncId: string; canManage: boolean; onClose: () => void }) {
  const router = useRouter();
  const [d, setD] = useState<NcDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const reload = () => getNcAction(slug, ncId).then((r) => { if (r.ok) setD(r.data); });
  useEffect(() => { let alive = true; getNcAction(slug, ncId).then((r) => { if (alive && r.ok) setD(r.data); }); return () => { alive = false; }; }, [slug, ncId]);

  function run(fn: () => Promise<{ ok: boolean; error?: { message: string } }>) {
    setError(null);
    start(async () => { const res = await fn(); if (res.ok) { await reload(); router.refresh(); } else setError(res.error?.message ?? 'Action refusée.'); });
  }

  if (!d) return null;
  const whys = asWhys(d.rootCause);
  const stepDone: [boolean, boolean, boolean, boolean, boolean] = [
    true,
    Boolean(d.immediateAction?.trim()),
    Boolean(whys.cause_racine.trim() || whys.pourquoi.some((w) => w.trim())),
    d.correctiveActions.length > 0,
    d.status === 'efficace',
  ];
  const stepLabels = ['Détection', 'Curatif', '5 Pourquoi', 'CAPA', 'Efficacité'];

  const header = (
    <>
      <span className="ds-id" id="nc-drawer-title">{refCode('NC', d.id)}</span>
      <span className="ds-chip">{SOURCE_LABEL[d.source] ?? d.source}</span>
      <span className={`nc-status ncs--${d.status}`}>{STATUS_LABEL[d.status] ?? d.status}</span>
    </>
  );

  return (
    <Drawer header={header} labelId="nc-drawer-title" onClose={onClose}>
      <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>{d.title}</h2>
      <div className="ds-muted" style={{ marginBottom: 12 }}>{GRAVITY_LABEL[d.gravity]} · coût NQ {euro(d.costEstimate)} · {d.processRef ?? 'processus non précisé'}</div>

      {/* Progression CAPA 5 étapes */}
      <div className="nc-progress" aria-label="Avancement du cycle CAPA">
        {stepLabels.map((label, idx) => (
          <div key={label} className={`nc-progress-item${stepDone[idx] ? ' is-done' : ''}`}>
            <span className="nc-progress-dot">{stepDone[idx] ? '✓' : idx + 1}</span>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <Step n={1} title="Description & détection" done={stepDone[0]}><p className="ds-muted" style={{ margin: 0 }}>{d.description ?? '-'}</p></Step>

      <ImmediateStep slug={slug} nc={d} canManage={canManage} done={stepDone[1]} onDone={reload} />
      <WhysStep slug={slug} nc={d} whys={whys} canManage={canManage} done={stepDone[2]} onDone={reload} />

      <Step n={4} title="Actions correctives liées (CAPA · moteur commun)" done={stepDone[3]}>
        {d.correctiveActions.length === 0 ? <p className="risk-mut-hint" style={{ margin: '0 0 6px' }}>Aucune action corrective.</p> : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
            {d.correctiveActions.map((a) => (
              <a className="capa-chip" key={a.id} href={`/t/${slug}/plan-action?ouvrir=${a.id}`}>
                <span className="ds-id">{refCode('ACT', a.id)}</span>
                <span>{a.title}</span>
              </a>
            ))}
          </div>
        )}
        {canManage ? <AddCapa slug={slug} ncId={d.id} onDone={reload} /> : null}
      </Step>

      <Step n={5} title="Clôture & vérification d’efficacité (J+90)" done={stepDone[4]}>
        {d.status === 'cloturee_a_verifier' ? (
          <>
            <div className="efficacy-note"><b>Efficacité à vérifier.</b> Clôturée ; contrôle planifié le <b>{frDate(d.effectivenessCheckAt)}</b> (J+90).{d.effectivenessDue ? ' Échéance atteinte.' : ''}</div>
            {canManage ? (
              <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
                <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => transitionNcAction(slug, { ncId: d.id, transition: 'confirm' }))}>Confirmer l’efficacité</button>
                <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => run(() => transitionNcAction(slug, { ncId: d.id, transition: 'reopen' }))}>Rouvrir la NC</button>
              </div>
            ) : null}
          </>
        ) : d.status === 'efficace' ? (
          <p style={{ color: 'var(--ok)', fontSize: 13, margin: 0 }}>✓ Efficacité confirmée : non-conformité soldée.</p>
        ) : (
          <>
            <p className="ds-muted" style={{ margin: '0 0 8px' }}>À la clôture, Toron planifie automatiquement une vérification d’efficacité à J+90.</p>
            {canManage ? <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => transitionNcAction(slug, { ncId: d.id, transition: 'close' }))}>Clôturer la NC</button> : null}
          </>
        )}
      </Step>
      <CommentsThread slug={slug} objectType="nonconformity" objectId={d.id} objectTitle={d.title} />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </Drawer>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <div className={`nc-step${done ? ' is-done' : ''}`}>
      <div className="nc-step-head">
        <span className={`nc-step-num${done ? ' is-done' : ''}`}>{done ? '✓' : n}</span>
        <span className="nc-step-title">{title}</span>
      </div>
      {children}
    </div>
  );
}

function ImmediateStep({ slug, nc, canManage, done, onDone }: { slug: string; nc: NcDetail; canManage: boolean; done: boolean; onDone: () => void }) {
  const [val, setVal] = useState(nc.immediateAction ?? '');
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Step n={2} title="Action immédiate (curative)" done={done}>
      {canManage ? (
        <>
          <textarea rows={2} value={val} onChange={(e) => { setVal(e.target.value); setSaved(false); }} placeholder="Isoler le lot, corriger immédiatement le symptôme…" style={{ width: '100%' }} />
          <div className="row-actions" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => start(async () => { await updateNcAction(slug, { ncId: nc.id, immediateAction: val.trim() || null }); setSaved(true); onDone(); })}>
              {pending ? 'Enregistrement…' : 'Enregistrer'}
            </button>
            {saved ? <span style={{ color: 'var(--ok)', fontSize: 12 }}>Enregistré.</span> : null}
          </div>
        </>
      ) : <p className="ds-muted" style={{ margin: 0 }}>{nc.immediateAction ?? '-'}</p>}
    </Step>
  );
}

function WhysStep({ slug, nc, whys, canManage, done, onDone }: { slug: string; nc: NcDetail; whys: { probleme: string; pourquoi: string[]; cause_racine: string }; canManage: boolean; done: boolean; onDone: () => void }) {
  const [problem, setProblem] = useState(whys.probleme);
  const [list, setList] = useState<string[]>(whys.pourquoi.length ? whys.pourquoi : ['']);
  const [root, setRoot] = useState(whys.cause_racine);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  return (
    <Step n={3} title="Analyse de cause racine : 5 Pourquoi" done={done}>
      {canManage ? (
        <>
          <input value={problem} onChange={(e) => { setProblem(e.target.value); setSaved(false); }} placeholder="Problème constaté…" style={{ width: '100%', marginBottom: 8 }} />
          <div className="whys">
            {list.map((w, i) => (
              <div className="why-row" key={i}>
                <span className="why-n">Pourquoi {i + 1} ?</span>
                <input value={w} onChange={(e) => { setList((s) => s.map((x, j) => (j === i ? e.target.value : x))); setSaved(false); }} style={{ flex: 1 }} />
                {list.length > 1 ? (
                  <button type="button" className="link-btn" aria-label={`Retirer pourquoi ${i + 1}`} onClick={() => { setList((s) => s.filter((_, j) => j !== i)); setSaved(false); }}>×</button>
                ) : null}
              </div>
            ))}
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
            {list.length < 6 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setList((s) => [...s, ''])}>+ Ajouter un Pourquoi</button> : null}
          </div>
          <div className="root-cause" style={{ marginTop: 10 }}>
            <label className="field" style={{ margin: 0 }}>Cause racine<input value={root} onChange={(e) => { setRoot(e.target.value); setSaved(false); }} placeholder="La cause profonde identifiée…" /></label>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-start', marginTop: 10 }}>
            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => start(async () => { await updateNcAction(slug, { ncId: nc.id, problem: problem.trim() || null, whys: list.map((w) => w.trim()).filter(Boolean), rootCauseText: root.trim() || null }); setSaved(true); onDone(); })}>
              {pending ? 'Enregistrement…' : 'Enregistrer l’analyse'}
            </button>
            {saved ? <span style={{ color: 'var(--ok)', fontSize: 12 }}>Analyse enregistrée.</span> : null}
          </div>
        </>
      ) : (
        <div className="whys">
          {whys.probleme ? <div className="ds-muted"><b>Problème :</b> {whys.probleme}</div> : null}
          {whys.pourquoi.map((w, i) => <div className="why-row" key={i}><span className="why-n">Pourquoi {i + 1}</span><span style={{ fontSize: 12.5 }}>{w}</span></div>)}
          {whys.cause_racine ? <div className="root-cause"><b>Cause racine :</b> {whys.cause_racine}</div> : null}
        </div>
      )}
    </Step>
  );
}

function AddCapa({ slug, ncId, onDone }: { slug: string; ncId: string; onDone: () => void }) {
  const [title, setTitle] = useState('');
  const [pending, start] = useTransition();
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
      <input placeholder="Nouvelle action corrective…" value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1 }} />
      <button type="button" className="btn btn-ghost btn-sm" disabled={pending || title.trim().length < 2} onClick={() => start(async () => { await createCorrectiveActionAction(slug, { ncId, title: title.trim() }); setTitle(''); onDone(); })}>+ Plan d’action</button>
    </div>
  );
}

function CreateDialog({
  slug,
  processOptions,
  defaultSource,
  onClose,
  onCreated,
}: {
  slug: string;
  processOptions: string[];
  defaultSource: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const cost = String(fd.get('costEstimate') ?? '').trim();
      const res = await createNcAction(slug, {
        title: String(fd.get('title') ?? ''),
        description: String(fd.get('description') ?? '') || null,
        source: String(fd.get('source') ?? 'interne'),
        gravity: String(fd.get('gravity') ?? 'mineure'),
        processRef: String(fd.get('processRef') ?? '') || null,
        costEstimate: cost ? Number(cost) : null,
      });
      if (res.ok) { router.refresh(); onCreated(res.data.id); } else setError(res.error.message);
    });
  }
  return (
    <Dialog title="Déclarer une non-conformité" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <label className="field">Intitulé<input name="title" minLength={2} required autoFocus placeholder="Écarts d’étiquetage, retard de livraison…" /></label>
        <label className="field">Description<textarea name="description" rows={2} placeholder="Faits constatés, lot ou service impacté…" /></label>
        <div className="risk-form-grid">
          <label className="field">Source<select name="source" defaultValue={defaultSource}>{Object.entries(SOURCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field">Gravité<select name="gravity" defaultValue="majeure">{Object.entries(GRAVITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field">Processus concerné
            {processOptions.length > 0 ? (
              <select name="processRef" defaultValue="">
                <option value="">- Non précisé -</option>
                {processOptions.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
              </select>
            ) : (
              <input name="processRef" placeholder="Réalisation · Expédition…" />
            )}
          </label>
          <label className="field">Coût NQ estimé (€)<input name="costEstimate" type="number" min="0" step="1" placeholder="Ex. 1500" /></label>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Création…' : 'Déclarer la NC'}</button>
        </div>
      </form>
    </Dialog>
  );
}
