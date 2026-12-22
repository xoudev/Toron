'use client';

import {
  EBIOS_WORKSHOPS,
  KILL_CHAIN_PHASES,
  LIKELIHOOD_LABEL,
  SCENARIO_STATUS_LABEL,
  computeStakeholderThreat,
  emptyEbiosWorkspace,
  scenarioStatus,
  type EbiosLikelihood,
  type EbiosPhase,
  type EbiosStakeholder,
  type EbiosWorkspaceData,
} from '@toron/core';
import type { EbiosActionRow, EbiosScenarioRow, ExportSummary, ScopeSummary, StudyDetail, StudySummary } from '@toron/db';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, useTransition } from 'react';

import { refCode } from '@/lib/format';
import { keepValues } from '@/lib/forms';

import {
  addActionAction,
  addScenarioAction,
  createActionFromScenarioAction,
  createStudyAction,
  deleteActionAction,
  deleteScenarioAction,
  deleteStudyAction,
  generateRiskAction,
  getStudyAction,
  listStudyExportsAction,
  requestEbiosExportAction,
  saveWorkspaceAction,
  setWorkshopAction,
  unlinkRiskAction,
  updateActionAction,
  updateScenarioAction,
  updateStudyAction,
} from './ebios-actions';

type AssetOption = { id: string; name: string; category: string };

const STATUS_CLASS: Record<string, string> = { a_faire: 'ouverte', en_cours: 'cloturee_a_verifier', cote: 'efficace' };
const LV_TONE: Record<EbiosLikelihood, string> = { v1: 'var(--text-2)', v2: 'var(--warn)', v3: 'var(--danger)', v4: 'var(--danger)' };

const WORKSHOP_HINT: Record<number, string> = {
  1: 'Atelier 1 : définissez les missions, valeurs métier, biens supports (actifs) et événements redoutés. Ajoutez, modifiez ou retirez chaque élément librement.',
  2: 'Atelier 2 : recensez les couples Source de risque / Objectif visé (SR/OV), retenez les plus pertinents et déclinez-les en 1 clic vers l’atelier 4.',
  3: 'Atelier 3 : évaluez la menace des parties prenantes de l’écosystème (formule ANSSI) et formalisez vos scénarios stratégiques.',
  4: 'Atelier 4 : construisez et modifiez la kill chain de chaque scénario opérationnel ; ajouter ou retirer une étape recote automatiquement la vraisemblance.',
  5: 'Atelier 5 : choisissez la gravité et versez vos scénarios dans le registre unique des risques : détachable et réversible à tout moment.',
};

function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `eb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function ExportRow({ slug, exp, onRefresh }: { slug: string; exp: ExportSummary; onRefresh: () => void }) {
  const sealed = exp.status === 'scelle';
  const failed = exp.status === 'echec';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5, padding: '3px 0' }}>
      <span className="export-label">Livrable EBIOS RM · format ANSSI</span>
      {sealed ? (
        <>
          <a className="link-btn" href={`/t/${slug}/exports/${exp.id}/pdf`}>Télécharger le PDF scellé</a>
          {exp.verifySlug ? <a className="link-btn" href={`/verifier/${exp.verifySlug}`} target="_blank" rel="noreferrer">Vérifier le poinçon ↗</a> : null}
          {exp.sha256 ? <span className="ds-mono" title={exp.sha256} style={{ color: 'var(--text-2)' }}>{exp.sha256.slice(0, 12)}…</span> : null}
        </>
      ) : failed ? (
        <span style={{ color: 'var(--danger)' }}>Échec de génération</span>
      ) : (
        <><span style={{ color: 'var(--text-2)' }}>Génération en cours…</span><button className="link-btn" onClick={onRefresh}>Actualiser</button></>
      )}
    </div>
  );
}

export function EbiosBoard({
  slug,
  canManage,
  studies,
  scopes,
  assets,
  gravityLabels,
}: {
  slug: string;
  canManage: boolean;
  studies: StudySummary[];
  scopes: ScopeSummary[];
  assets: AssetOption[];
  gravityLabels: string[];
}) {
  const router = useRouter();
  const [studyId, setStudyId] = useState<string | null>(studies[0]?.id ?? null);
  const [creating, setCreating] = useState(false);
  const [editingStudy, setEditingStudy] = useState(false);
  const [deletingStudy, setDeletingStudy] = useState(false);
  const [detail, setDetail] = useState<StudyDetail | null>(null);
  const [exports, setExports] = useState<ExportSummary[]>([]);
  const [selScenario, setSelScenario] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const loadExports = (id: string) => listStudyExportsAction(slug, id).then((r) => { if (r.ok) setExports(r.data); });
  const reload = (overrideId?: string) => {
    const id = overrideId ?? studyId;
    if (id) {
      getStudyAction(slug, id).then((r) => {
        if (r.ok) {
          setDetail(r.data);
          setSelScenario((curr) => (curr && r.data.scenarios.some((s) => s.id === curr) ? curr : r.data.scenarios[0]?.id ?? null));
        }
      });
      loadExports(id);
    }
  };

  useEffect(() => {
    let a = true;
    if (studyId) {
      getStudyAction(slug, studyId).then((r) => {
        if (a && r.ok) {
          setDetail(r.data);
          setSelScenario((s) => (s && r.data.scenarios.some((sc) => sc.id === s) ? s : r.data.scenarios[0]?.id ?? null));
        }
      });
      listStudyExportsAction(slug, studyId).then((r) => { if (a && r.ok) setExports(r.data); });
    } else {
      setDetail(null);
      setExports([]);
    }
    return () => { a = false; };
  }, [slug, studyId]);

  const generating = exports.some((e) => e.status === 'en_cours');
  useEffect(() => {
    if (!generating || !studyId) return;
    const timer = setInterval(() => { void loadExports(studyId); }, 2500);
    return () => clearInterval(timer);
  }, [generating, studyId, slug]);

  function run(fn: () => Promise<{ ok: boolean; error?: { message: string } }>) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res.ok) { reload(); router.refresh(); }
      else setError(res.error?.message ?? 'Refusé.');
    });
  }

  function mutateWorkspace(mutator: (prev: EbiosWorkspaceData) => EbiosWorkspaceData) {
    if (!detail) return;
    const next = mutator(detail.workspaceData ?? emptyEbiosWorkspace());
    setDetail({ ...detail, workspaceData: next });
    setError(null);
    start(async () => {
      const res = await saveWorkspaceAction(slug, { studyId: detail.id, workspaceData: next as unknown as Record<string, unknown> });
      if (!res.ok) {
        setError(res.error.message);
        reload();
      }
    });
  }

  function saveScenarioGravity(target: EbiosScenarioRow, nextGravity: number | null) {
    if (!detail) return;
    setDetail((prev) =>
      prev
        ? {
            ...prev,
            scenarios: prev.scenarios.map((s) =>
              s.id === target.id ? { ...s, gravity: nextGravity } : s,
            ),
          }
        : prev,
    );
    setError(null);
    start(async () => {
      const res = await updateScenarioAction(slug, {
        scenarioId: target.id,
        riskSource: target.riskSource,
        targetObjective: target.targetObjective,
        gravity: nextGravity,
        notes: target.notes ?? null,
      });
      if (!res.ok) {
        setError(res.error.message);
        reload();
      }
    });
  }

  function promoteToOperational(riskSource: string, targetObjective: string, gravity?: number) {
    if (!detail) return;
    setError(null);
    start(async () => {
      const res = await addScenarioAction(slug, {
        studyId: detail.id,
        riskSource,
        targetObjective,
        gravity: gravity ?? null,
      });
      if (res.ok) {
        await setWorkshopAction(slug, { studyId: detail.id, workshop: 4 });
        setSelScenario(res.data.id);
        reload();
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  if (studies.length === 0 && !detail) {
    return (
      <>
        <div className="empty-state">
          <h2>Aucune étude EBIOS RM</h2>
          <p>Lancez une étude pour dérouler les cinq ateliers de la méthode ANSSI.</p>
          {canManage ? <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => setCreating(true)}>Lancer une étude</button> : null}
        </div>
        {creating ? <CreateDialog slug={slug} scopes={scopes} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setStudyId(id); }} /> : null}
      </>
    );
  }

  const ws = detail?.workspaceData ?? emptyEbiosWorkspace();
  const scenario = detail?.scenarios.find((s) => s.id === selScenario) ?? null;

  return (
    <>
      <div className="ds-toolbar">
        {studies.length > 0 ? (
          <select value={studyId ?? ''} onChange={(e) => { setStudyId(e.target.value); setSelScenario(null); }} aria-label="Étude EBIOS RM">
            {studies.map((s) => <option key={s.id} value={s.id}>{s.title}{s.scopeName ? ` · ${s.scopeName}` : ''}</option>)}
          </select>
        ) : null}
        {detail && canManage ? (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingStudy(true)}>Renommer / périmètre</button>
            <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => setDeletingStudy(true)}>Supprimer l’étude</button>
          </>
        ) : null}
        <span className="spacer" />
        {detail ? <span className="drawer-section-label" style={{ margin: 0 }}>{detail.ratedCount}/{detail.scenarioCount} scénarios cotés</span> : null}
        {detail && canManage ? (
          <button className="btn btn-primary btn-sm" disabled={pending || generating} onClick={() => run(() => requestEbiosExportAction(slug, { studyId: detail.id }))}>
            {generating ? 'Génération…' : 'Exporter PDF scellé'}
          </button>
        ) : null}
        {canManage ? <button className="btn btn-ghost btn-sm" onClick={() => setCreating(true)}>+ Nouvelle étude</button> : null}
      </div>

      {exports.length > 0 ? (
        <div className="ds-table-card" style={{ padding: '10px 14px', marginBottom: 12 }}>
          {exports.map((e) => <ExportRow key={e.id} slug={slug} exp={e} onRefresh={() => studyId && loadExports(studyId)} />)}
        </div>
      ) : null}

      {detail ? (
        <>
          <div className="eb-stepper">
            {EBIOS_WORKSHOPS.map((w) => (
              <button
                key={w.num}
                className="eb-step"
                aria-current={detail.workshop === w.num}
                disabled={pending || !canManage}
                onClick={() => run(() => setWorkshopAction(slug, { studyId: detail.id, workshop: w.num }))}
              >
                <span className="eb-step-num">{w.num}</span>
                <span className="eb-step-label">{w.label}</span>
              </button>
            ))}
          </div>
          <p className="risk-mut-hint" style={{ margin: '-6px 0 14px' }}>{WORKSHOP_HINT[detail.workshop]}</p>

          {/* ── ATELIER 1 : Cadrage, Valeurs métier, Biens supports, Événements redoutés ── */}
          {detail.workshop === 1 ? (
            <Workshop1View ws={ws} assets={assets} canManage={canManage} pending={pending} onChange={mutateWorkspace} />
          ) : null}

          {/* ── ATELIER 2 : Sources de risque & Objectifs visés ── */}
          {detail.workshop === 2 ? (
            <Workshop2View
              ws={ws}
              canManage={canManage}
              pending={pending}
              onChange={mutateWorkspace}
              onPromote={(rs, to) => promoteToOperational(rs, to)}
            />
          ) : null}

          {/* ── ATELIER 3 : Écosystème (Parties prenantes) & Scénarios stratégiques ── */}
          {detail.workshop === 3 ? (
            <Workshop3View
              ws={ws}
              canManage={canManage}
              pending={pending}
              onChange={mutateWorkspace}
              onPromote={(rs, to, g) => promoteToOperational(rs, to, g)}
            />
          ) : null}

          {/* ── ATELIER 4 : Scénarios opérationnels & Kill Chain 100% éditable/supprimable ── */}
          {detail.workshop === 4 ? (
            <div className="ds-two-col" style={{ display: 'grid', gridTemplateColumns: 'minmax(250px, 330px) 1fr', gap: 16, alignItems: 'start' }}>
              <div className="ds-table-card" style={{ padding: 10 }}>
                <div className="ds-toolbar" style={{ padding: '4px 6px', marginBottom: 8 }}>
                  <span className="drawer-section-label" style={{ margin: 0 }}>Scénarios opérationnels ({detail.scenarios.length})</span>
                  <span className="spacer" />
                  {canManage ? <ScenarioAdd slug={slug} studyId={detail.id} onDone={() => reload()} /> : null}
                </div>
                {detail.scenarios.map((s) => {
                  const st = scenarioStatus({ likelihood: s.likelihood, actionCount: s.actions.length });
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className="pr-card"
                      style={{ width: '100%', textAlign: 'left', marginBottom: 8, borderColor: s.id === selScenario ? 'var(--accent)' : undefined }}
                      onClick={() => setSelScenario(s.id)}
                    >
                      <div className="pr-name" style={{ fontSize: 12.5 }}>{s.riskSource}</div>
                      <div className="ds-muted" style={{ fontSize: 11.5 }}>→ {s.targetObjective}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                        <span className={`nc-status ncs--${STATUS_CLASS[st]}`}>{SCENARIO_STATUS_LABEL[st]}</span>
                        {s.likelihood ? <span className="ds-mono" style={{ color: LV_TONE[s.likelihood], fontWeight: 700 }}>{s.likelihood.toUpperCase()}</span> : null}
                        {s.generatedRiskId ? <span className="ds-id" style={{ marginLeft: 'auto', color: 'var(--ok)' }}>→ registre</span> : null}
                      </div>
                    </button>
                  );
                })}
                {detail.scenarios.length === 0 ? (
                  <p className="risk-mut-hint" style={{ padding: 8 }}>
                    Aucun scénario opérationnel. Créez-en un avec « + Scénario » ou déclinaison depuis l’Atelier 2 / 3.
                  </p>
                ) : null}
              </div>

              <div className="ds-table-card" style={{ padding: 16 }}>
                {scenario ? (
                  <KillChain
                    key={scenario.id}
                    slug={slug}
                    scenario={scenario}
                    scopeId={detail.scopeId}
                    gravityLabels={gravityLabels}
                    canManage={canManage}
                    onRun={run}
                    onGravityChange={(g) => saveScenarioGravity(scenario, g)}
                    pending={pending}
                  />
                ) : (
                  <p className="risk-mut-hint">Sélectionnez un scénario pour éditer sa kill chain (ajouter, modifier ou supprimer chaque étape).</p>
                )}
              </div>
            </div>
          ) : null}

          {/* ── ATELIER 5 : Traitement du risque & Synchronisation réversible avec le Registre ── */}
          {detail.workshop === 5 ? (
            <Workshop5View
              slug={slug}
              scenarios={detail.scenarios}
              scopeId={detail.scopeId}
              gravityLabels={gravityLabels}
              canManage={canManage}
              pending={pending}
              onRun={run}
              onGravityChange={saveScenarioGravity}
              onJumpToScenario={(id) => {
                setSelScenario(id);
                run(() => setWorkshopAction(slug, { studyId: detail.id, workshop: 4 }));
              }}
            />
          ) : null}
        </>
      ) : null}

      {error ? <p className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</p> : null}

      {creating ? <CreateDialog slug={slug} scopes={scopes} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setStudyId(id); }} /> : null}

      {editingStudy && detail ? (
        <EditStudyDialog
          slug={slug}
          study={detail}
          scopes={scopes}
          onClose={() => setEditingStudy(false)}
          onSaved={() => { setEditingStudy(false); reload(); router.refresh(); }}
        />
      ) : null}

      {deletingStudy && detail ? (
        <Dialog title="Supprimer cette étude EBIOS RM ?" onClose={() => setDeletingStudy(false)}>
          <p className="hint">
            L’étude <b>{detail.title}</b>, ses ateliers 1 à 5 et ses {detail.scenarios.length} scénario(s) seront supprimés.
            Les risques déjà versés dans le registre unique sont conservés.
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeletingStudy(false)}>Annuler</button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={pending}
              onClick={() => {
                start(async () => {
                  const res = await deleteStudyAction(slug, { studyId: detail.id });
                  if (res.ok) {
                    setDeletingStudy(false);
                    const next = studies.find((s) => s.id !== detail.id)?.id ?? null;
                    setStudyId(next);
                    router.refresh();
                  } else {
                    setError(res.error.message);
                  }
                });
              }}
            >
              Supprimer définitivement
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

// ── ATELIER 1 : Cadrage, Valeurs métier, Biens supports, Événements redoutés ──

function Workshop1View({
  ws,
  assets,
  canManage,
  pending,
  onChange,
}: {
  ws: EbiosWorkspaceData;
  assets: AssetOption[];
  canManage: boolean;
  pending: boolean;
  onChange: (fn: (p: EbiosWorkspaceData) => EbiosWorkspaceData) => void;
}) {
  const [missions, setMissions] = useState(ws.missions);
  const [baseline, setBaseline] = useState(ws.baselineNotes);

  const [bvName, setBvName] = useState('');
  const [bvNature, setBvNature] = useState<'processus' | 'information'>('processus');
  const [bvOwner, setBvOwner] = useState('');

  const [saAssetId, setSaAssetId] = useState('');
  const [saName, setSaName] = useState('');
  const [saBvId, setSaBvId] = useState('');

  const [feLabel, setFeLabel] = useState('');
  const [feImpact, setFeImpact] = useState('');
  const [feGrav, setFeGrav] = useState<1 | 2 | 3 | 4>(3);

  useEffect(() => {
    setMissions(ws.missions);
    setBaseline(ws.baselineNotes);
  }, [ws.missions, ws.baselineNotes]);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="ds-table-card" style={{ padding: 16, display: 'grid', gap: 12 }}>
        <p className="drawer-section-label" style={{ margin: 0 }}>Missions &amp; socle de sécurité</p>
        <div className="ent-form-grid">
          <label className="field">
            Missions de l’organisation / objet de l’étude
            <textarea rows={2} value={missions} onChange={(e) => setMissions(e.target.value)} disabled={!canManage} placeholder="Ex. Assurer la continuité de la chaîne logistique e-commerce…" />
          </label>
          <label className="field">
            Écarts constatés par rapport au socle (ISO 27001 / NIS 2 / Hygiène ANSSI)
            <textarea rows={2} value={baseline} onChange={(e) => setBaseline(e.target.value)} disabled={!canManage} placeholder="Ex. MFA généralisée, segmentation OT en cours…" />
          </label>
        </div>
        {canManage ? (
          <div>
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => onChange((p) => ({ ...p, missions, baselineNotes: baseline }))}>
              Enregistrer le cadrage
            </button>
          </div>
        ) : null}
      </div>

      {/* Valeurs métier */}
      <div className="ds-table-card" style={{ padding: 16, display: 'grid', gap: 12 }}>
        <p className="drawer-section-label" style={{ margin: 0 }}>Valeurs métier ({ws.businessValues.length})</p>
        {canManage ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={bvName} onChange={(e) => setBvName(e.target.value)} placeholder="Ex. Gestion des commandes clients" style={{ flex: 2, minWidth: 200 }} />
            <select value={bvNature} onChange={(e) => setBvNature(e.target.value as 'processus' | 'information')} style={{ width: 150 }}>
              <option value="processus">Processus</option>
              <option value="information">Information</option>
            </select>
            <input value={bvOwner} onChange={(e) => setBvOwner(e.target.value)} placeholder="Responsable (ex. DSI)" style={{ flex: 1, minWidth: 150 }} />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pending || bvName.trim().length < 2}
              onClick={() => {
                onChange((p) => ({
                  ...p,
                  businessValues: [...p.businessValues, { id: uid(), name: bvName.trim(), nature: bvNature, owner: bvOwner.trim(), description: '' }],
                }));
                setBvName('');
                setBvOwner('');
              }}
            >
              + Ajouter
            </button>
          </div>
        ) : null}
        {ws.businessValues.length > 0 ? (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead><tr><th>Valeur métier</th><th style={{ width: 130 }}>Nature</th><th style={{ width: 180 }}>Responsable</th>{canManage ? <th style={{ width: 110 }} /> : null}</tr></thead>
              <tbody>
                {ws.businessValues.map((bv) => (
                  <tr key={bv.id} style={{ cursor: 'default' }}>
                    <td><span className="ds-primary">{bv.name}</span></td>
                    <td><span className="ds-chip">{bv.nature === 'processus' ? 'Processus' : 'Information'}</span></td>
                    <td className="ds-muted">{bv.owner || '-'}</td>
                    {canManage ? (
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => onChange((p) => ({ ...p, businessValues: p.businessValues.filter((x) => x.id !== bv.id) }))}>
                          Retirer
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="ds-muted" style={{ margin: 0 }}>Aucune valeur métier enregistrée.</p>}
      </div>

      {/* Biens supports */}
      <div className="ds-table-card" style={{ padding: 16, display: 'grid', gap: 12 }}>
        <p className="drawer-section-label" style={{ margin: 0 }}>Biens supports ({ws.supportingAssets.length})</p>
        {canManage ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {assets.length > 0 ? (
              <select
                value={saAssetId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSaAssetId(id);
                  const found = assets.find((a) => a.id === id);
                  if (found) setSaName(found.name);
                }}
                style={{ maxWidth: 230 }}
              >
                <option value="">Choisir dans les actifs…</option>
                {assets.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.category})</option>)}
              </select>
            ) : null}
            <input value={saName} onChange={(e) => setSaName(e.target.value)} placeholder="Ou saisir un bien support (ex. Cluster PostgreSQL)" style={{ flex: 2, minWidth: 200 }} />
            <select value={saBvId} onChange={(e) => setSaBvId(e.target.value)} style={{ maxWidth: 210 }}>
              <option value="">Valeur métier associée…</option>
              {ws.businessValues.map((bv) => <option key={bv.id} value={bv.id}>{bv.name}</option>)}
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pending || saName.trim().length < 2}
              onClick={() => {
                const linkedAsset = assets.find((a) => a.id === saAssetId);
                onChange((p) => ({
                  ...p,
                  supportingAssets: [...p.supportingAssets, { id: uid(), name: saName.trim(), businessValueId: saBvId || null, assetId: saAssetId || null, category: linkedAsset?.category ?? 'système' }],
                }));
                setSaAssetId('');
                setSaName('');
              }}
            >
              + Ajouter
            </button>
          </div>
        ) : null}
        {ws.supportingAssets.length > 0 ? (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead><tr><th>Bien support</th><th style={{ width: 130 }}>Catégorie</th><th>Valeur métier</th>{canManage ? <th style={{ width: 110 }} /> : null}</tr></thead>
              <tbody>
                {ws.supportingAssets.map((sa) => (
                  <tr key={sa.id} style={{ cursor: 'default' }}>
                    <td><span className="ds-primary">{sa.name}</span></td>
                    <td><span className="ds-chip">{sa.category}</span></td>
                    <td className="ds-muted">{ws.businessValues.find((b) => b.id === sa.businessValueId)?.name ?? '-'}</td>
                    {canManage ? (
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => onChange((p) => ({ ...p, supportingAssets: p.supportingAssets.filter((x) => x.id !== sa.id) }))}>
                          Retirer
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="ds-muted" style={{ margin: 0 }}>Aucun bien support rattaché.</p>}
      </div>

      {/* Événements redoutés */}
      <div className="ds-table-card" style={{ padding: 16, display: 'grid', gap: 12 }}>
        <p className="drawer-section-label" style={{ margin: 0 }}>Événements redoutés ({ws.fearedEvents.length})</p>
        {canManage ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={feLabel} onChange={(e) => setFeLabel(e.target.value)} placeholder="Ex. Arrêt total des expéditions > 48 h" style={{ flex: 2, minWidth: 200 }} />
            <input value={feImpact} onChange={(e) => setFeImpact(e.target.value)} placeholder="Impact (financier, juridique, image…)" style={{ flex: 1, minWidth: 160 }} />
            <select value={feGrav} onChange={(e) => setFeGrav(Number(e.target.value) as 1 | 2 | 3 | 4)} style={{ width: 150 }}>
              <option value={1}>G1 · Négligeable</option>
              <option value={2}>G2 · Limitée</option>
              <option value={3}>G3 · Importante</option>
              <option value={4}>G4 · Critique</option>
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pending || feLabel.trim().length < 2}
              onClick={() => {
                onChange((p) => ({
                  ...p,
                  fearedEvents: [...p.fearedEvents, { id: uid(), businessValueId: null, label: feLabel.trim(), impact: feImpact.trim(), gravity: feGrav }],
                }));
                setFeLabel('');
                setFeImpact('');
              }}
            >
              + Ajouter
            </button>
          </div>
        ) : null}
        {ws.fearedEvents.length > 0 ? (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead><tr><th>Événement redouté</th><th>Impact</th><th style={{ width: 100 }}>Gravité</th>{canManage ? <th style={{ width: 110 }} /> : null}</tr></thead>
              <tbody>
                {ws.fearedEvents.map((fe) => (
                  <tr key={fe.id} style={{ cursor: 'default' }}>
                    <td><span className="ds-primary">{fe.label}</span></td>
                    <td className="ds-muted">{fe.impact || '-'}</td>
                    <td><span className="ds-chip">G{fe.gravity}</span></td>
                    {canManage ? (
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => onChange((p) => ({ ...p, fearedEvents: p.fearedEvents.filter((x) => x.id !== fe.id) }))}>
                          Retirer
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="ds-muted" style={{ margin: 0 }}>Aucun événement redouté défini.</p>}
      </div>
    </div>
  );
}

// ── ATELIER 2 : Sources de risque & Objectifs visés (SR/OV) ──

function Workshop2View({
  ws,
  canManage,
  pending,
  onChange,
  onPromote,
}: {
  ws: EbiosWorkspaceData;
  canManage: boolean;
  pending: boolean;
  onChange: (fn: (p: EbiosWorkspaceData) => EbiosWorkspaceData) => void;
  onPromote: (riskSource: string, targetObjective: string) => void;
}) {
  const [rs, setRs] = useState('');
  const [to, setTo] = useState('');
  const [motivation, setMotivation] = useState<1 | 2 | 3 | 4>(3);
  const [resources, setResources] = useState<1 | 2 | 3 | 4>(3);

  return (
    <div className="ds-table-card" style={{ padding: 16, display: 'grid', gap: 14 }}>
      <p className="drawer-section-label" style={{ margin: 0 }}>Couples Source de risque / Objectif visé ({ws.srOvCouples.length})</p>
      {canManage ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={rs} onChange={(e) => setRs(e.target.value)} placeholder="Source de risque (ex. Groupe cybercriminel ransomware)" style={{ flex: 2, minWidth: 200 }} />
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Objectif visé (ex. Extorsion par chiffrement SI)" style={{ flex: 2, minWidth: 200 }} />
          <select value={motivation} onChange={(e) => setMotivation(Number(e.target.value) as 1 | 2 | 3 | 4)} style={{ width: 135 }}>
            <option value={1}>Motiv. 1</option><option value={2}>Motiv. 2</option><option value={3}>Motiv. 3</option><option value={4}>Motiv. 4</option>
          </select>
          <select value={resources} onChange={(e) => setResources(Number(e.target.value) as 1 | 2 | 3 | 4)} style={{ width: 135 }}>
            <option value={1}>Ress. 1</option><option value={2}>Ress. 2</option><option value={3}>Ress. 3</option><option value={4}>Ress. 4</option>
          </select>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={pending || rs.trim().length < 2 || to.trim().length < 2}
            onClick={() => {
              onChange((p) => ({
                ...p,
                srOvCouples: [...p.srOvCouples, { id: uid(), riskSource: rs.trim(), targetObjective: to.trim(), motivation, resources, retained: true, rationale: '' }],
              }));
              setRs('');
              setTo('');
            }}
          >
            + Ajouter SR/OV
          </button>
        </div>
      ) : null}

      {ws.srOvCouples.length > 0 ? (
        <div className="ds-scroll">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Source de risque</th>
                <th>Objectif visé</th>
                <th style={{ width: 110 }}>Pertinence</th>
                <th style={{ width: 110 }}>Retenu</th>
                {canManage ? <th style={{ width: 230, textAlign: 'right' }}>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {ws.srOvCouples.map((c) => (
                <tr key={c.id} style={{ cursor: 'default' }}>
                  <td><span className="ds-primary">{c.riskSource}</span></td>
                  <td className="ds-muted">{c.targetObjective}</td>
                  <td className="ds-mono">M{c.motivation} × R{c.resources}</td>
                  <td>
                    <button
                      type="button"
                      className={`pill ${c.retained ? 'pill--ok' : 'pill--muted'}`}
                      style={{ cursor: canManage ? 'pointer' : 'default' }}
                      disabled={!canManage}
                      onClick={() => onChange((p) => ({ ...p, srOvCouples: p.srOvCouples.map((x) => (x.id === c.id ? { ...x, retained: !x.retained } : x)) }))}
                    >
                      {c.retained ? 'Retenu' : 'Écarté'}
                    </button>
                  </td>
                  {canManage ? (
                    <td style={{ textAlign: 'right' }}>
                      <div className="row-actions">
                        <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => onPromote(c.riskSource, c.targetObjective)}>
                          → Scénario A4
                        </button>
                        <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => onChange((p) => ({ ...p, srOvCouples: p.srOvCouples.filter((x) => x.id !== c.id) }))}>
                          Retirer
                        </button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="ds-muted" style={{ margin: 0 }}>Aucun couple Source de risque / Objectif visé saisi.</p>}
    </div>
  );
}

// ── ATELIER 3 : Écosystème (Parties prenantes) & Scénarios stratégiques ──

function Workshop3View({
  ws,
  canManage,
  pending,
  onChange,
  onPromote,
}: {
  ws: EbiosWorkspaceData;
  canManage: boolean;
  pending: boolean;
  onChange: (fn: (p: EbiosWorkspaceData) => EbiosWorkspaceData) => void;
  onPromote: (riskSource: string, targetObjective: string, gravity?: number) => void;
}) {
  const [stName, setStName] = useState('');
  const [stCat, setStCat] = useState<EbiosStakeholder['category']>('prestataire');
  const [dep, setDep] = useState<1 | 2 | 3 | 4>(3);
  const [pen, setPen] = useState<1 | 2 | 3 | 4>(3);
  const [mat, setMat] = useState<1 | 2 | 3 | 4>(2);
  const [trust, setTrust] = useState<1 | 2 | 3 | 4>(2);

  const [ssTitle, setSsTitle] = useState('');
  const [ssRs, setSsRs] = useState('');
  const [ssPath, setSsPath] = useState('');
  const [ssGrav, setSsGrav] = useState<1 | 2 | 3 | 4>(3);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="ds-table-card" style={{ padding: 16, display: 'grid', gap: 12 }}>
        <p className="drawer-section-label" style={{ margin: 0 }}>Cartographie de l’écosystème : Parties prenantes ({ws.stakeholders.length})</p>
        {canManage ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={stName} onChange={(e) => setStName(e.target.value)} placeholder="Ex. Infogéreur Cloud / Prestataire TMA" style={{ flex: 2, minWidth: 190 }} />
            <select value={stCat} onChange={(e) => setStCat(e.target.value as EbiosStakeholder['category'])} style={{ width: 135 }}>
              <option value="prestataire">Prestataire</option>
              <option value="fournisseur">Fournisseur</option>
              <option value="partenaire">Partenaire</option>
              <option value="client">Client</option>
              <option value="interne">Interne</option>
            </select>
            <select value={dep} onChange={(e) => setDep(Number(e.target.value) as 1 | 2 | 3 | 4)} title="Dépendance" style={{ width: 105 }}>
              <option value={1}>Dép. 1</option><option value={2}>Dép. 2</option><option value={3}>Dép. 3</option><option value={4}>Dép. 4</option>
            </select>
            <select value={pen} onChange={(e) => setPen(Number(e.target.value) as 1 | 2 | 3 | 4)} title="Pénétration" style={{ width: 105 }}>
              <option value={1}>Pén. 1</option><option value={2}>Pén. 2</option><option value={3}>Pén. 3</option><option value={4}>Pén. 4</option>
            </select>
            <select value={mat} onChange={(e) => setMat(Number(e.target.value) as 1 | 2 | 3 | 4)} title="Maturité cyber" style={{ width: 105 }}>
              <option value={1}>Mat. 1</option><option value={2}>Mat. 2</option><option value={3}>Mat. 3</option><option value={4}>Mat. 4</option>
            </select>
            <select value={trust} onChange={(e) => setTrust(Number(e.target.value) as 1 | 2 | 3 | 4)} title="Confiance" style={{ width: 105 }}>
              <option value={1}>Conf. 1</option><option value={2}>Conf. 2</option><option value={3}>Conf. 3</option><option value={4}>Conf. 4</option>
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pending || stName.trim().length < 2}
              onClick={() => {
                onChange((p) => ({
                  ...p,
                  stakeholders: [...p.stakeholders, { id: uid(), name: stName.trim(), category: stCat, dependency: dep, penetration: pen, maturity: mat, trust }],
                }));
                setStName('');
              }}
            >
              + Ajouter
            </button>
          </div>
        ) : null}

        {ws.stakeholders.length > 0 ? (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Partie prenante</th>
                  <th style={{ width: 120 }}>Catégorie</th>
                  <th style={{ width: 130 }}>Exposition (D×P)</th>
                  <th style={{ width: 130 }}>Fiabilité (M×C)</th>
                  <th style={{ width: 130 }}>Niveau menace</th>
                  {canManage ? <th style={{ width: 110 }} /> : null}
                </tr>
              </thead>
              <tbody>
                {ws.stakeholders.map((s) => {
                  const score = computeStakeholderThreat(s);
                  return (
                    <tr key={s.id} style={{ cursor: 'default' }}>
                      <td><span className="ds-primary">{s.name}</span></td>
                      <td><span className="ds-chip">{s.category}</span></td>
                      <td className="ds-mono">{score.exposure} ({s.dependency}×{s.penetration})</td>
                      <td className="ds-mono">{score.reliability} ({s.maturity}×{s.trust})</td>
                      <td>
                        <span className={`pill ${score.critical ? 'pill--danger' : 'pill--ok'}`}>
                          {score.threat.toFixed(2)} {score.critical ? '· Critique' : '· Maîtrisé'}
                        </span>
                      </td>
                      {canManage ? (
                        <td style={{ textAlign: 'right' }}>
                          <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => onChange((p) => ({ ...p, stakeholders: p.stakeholders.filter((x) => x.id !== s.id) }))}>
                            Retirer
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="ds-muted" style={{ margin: 0 }}>Aucune partie prenante évaluée.</p>}
      </div>

      <div className="ds-table-card" style={{ padding: 16, display: 'grid', gap: 12 }}>
        <p className="drawer-section-label" style={{ margin: 0 }}>Scénarios stratégiques ({ws.strategicScenarios.length})</p>
        {canManage ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={ssTitle} onChange={(e) => setSsTitle(e.target.value)} placeholder="Intitulé du scénario stratégique" style={{ flex: 2, minWidth: 190 }} />
            <input value={ssRs} onChange={(e) => setSsRs(e.target.value)} placeholder="Source de risque" style={{ flex: 1, minWidth: 150 }} />
            <input value={ssPath} onChange={(e) => setSsPath(e.target.value)} placeholder="Chemin d’attaque (ex. Rebond via compte prestataire VPN)" style={{ flex: 2, minWidth: 200 }} />
            <select value={ssGrav} onChange={(e) => setSsGrav(Number(e.target.value) as 1 | 2 | 3 | 4)} style={{ width: 110 }}>
              <option value={1}>G1</option><option value={2}>G2</option><option value={3}>G3</option><option value={4}>G4</option>
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pending || ssTitle.trim().length < 2}
              onClick={() => {
                onChange((p) => ({
                  ...p,
                  strategicScenarios: [...p.strategicScenarios, { id: uid(), title: ssTitle.trim(), riskSource: ssRs.trim() || 'Source non précisée', targetObjective: ssTitle.trim(), stakeholderId: null, fearedEventId: null, attackPath: ssPath.trim(), gravity: ssGrav }],
                }));
                setSsTitle('');
                setSsRs('');
                setSsPath('');
              }}
            >
              + Ajouter
            </button>
          </div>
        ) : null}
        {ws.strategicScenarios.length > 0 ? (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead><tr><th>Scénario stratégique</th><th>Chemin d’attaque</th><th style={{ width: 85 }}>Gravité</th>{canManage ? <th style={{ width: 230, textAlign: 'right' }}>Actions</th> : null}</tr></thead>
              <tbody>
                {ws.strategicScenarios.map((ss) => (
                  <tr key={ss.id} style={{ cursor: 'default' }}>
                    <td><div className="ds-primary">{ss.title}<small>{ss.riskSource}</small></div></td>
                    <td className="ds-muted">{ss.attackPath || '-'}</td>
                    <td><span className="ds-chip">G{ss.gravity}</span></td>
                    {canManage ? (
                      <td style={{ textAlign: 'right' }}>
                        <div className="row-actions">
                          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => onPromote(ss.riskSource, ss.title, ss.gravity)}>
                            → Opérationnel A4
                          </button>
                          <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => onChange((p) => ({ ...p, strategicScenarios: p.strategicScenarios.filter((x) => x.id !== ss.id) }))}>
                            Retirer
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="ds-muted" style={{ margin: 0 }}>Aucun scénario stratégique formalisé.</p>}
      </div>
    </div>
  );
}

// ── ATELIER 4 : Kill Chain éditable & supprimable ──

function KillChain({
  slug,
  scenario,
  scopeId,
  gravityLabels,
  canManage,
  onRun,
  onGravityChange,
  pending,
}: {
  slug: string;
  scenario: EbiosScenarioRow;
  scopeId: string | null;
  gravityLabels: string[];
  canManage: boolean;
  onRun: (fn: () => Promise<{ ok: boolean; error?: { message: string } }>) => void;
  onGravityChange: (gravity: number | null) => void;
  pending: boolean;
}) {
  const [gravity, setGravity] = useState<number | null>(scenario.gravity ?? null);
  useEffect(() => {
    setGravity(scenario.gravity ?? null);
  }, [scenario.id, scenario.gravity]);
  const [editingScenario, setEditingScenario] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editRs, setEditRs] = useState(scenario.riskSource);
  const [editTo, setEditTo] = useState(scenario.targetObjective);
  const [editNotes, setEditNotes] = useState(scenario.notes ?? '');
  const [editingAction, setEditingAction] = useState<EbiosActionRow | null>(null);
  const hintId = useId();

  const blocker = !scopeId
    ? 'L’étude doit être rattachée à un périmètre pour générer le risque.'
    : !scenario.likelihood
      ? 'Renseignez au moins une étape de la kill chain pour coter le scénario.'
      : gravity === null
        ? 'Choisissez la gravité : l’impact pour l’organisation si le scénario se réalise.'
        : null;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
        <span className="ds-id">{refCode('SCN', scenario.id)}</span>
        {scenario.likelihood ? (
          <span className="eb-vrais" style={{ color: LV_TONE[scenario.likelihood] }}>
            <span className="lv">{scenario.likelihood.toUpperCase()}</span>
            {LIKELIHOOD_LABEL[scenario.likelihood]}
          </span>
        ) : <span className="ds-muted">à construire</span>}
        <span className="spacer" />
        {canManage ? (
          <div className="row-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingScenario((v) => !v)}>
              {editingScenario ? 'Fermer' : 'Modifier'}
            </button>
            <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => setConfirmDelete(true)}>
              Supprimer
            </button>
          </div>
        ) : null}
      </div>

      {editingScenario ? (
        <div style={{ display: 'grid', gap: 10, padding: 12, marginBottom: 14, borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
          <div className="ent-form-grid">
            <label className="field">Source de risque<input value={editRs} onChange={(e) => setEditRs(e.target.value)} /></label>
            <label className="field">Objectif visé<input value={editTo} onChange={(e) => setEditTo(e.target.value)} /></label>
          </div>
          <label className="field">Notes / hypothèses<textarea rows={2} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} /></label>
          <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pending || editRs.trim().length < 2 || editTo.trim().length < 2}
              onClick={() => onRun(async () => {
                const r = await updateScenarioAction(slug, { scenarioId: scenario.id, riskSource: editRs, targetObjective: editTo, notes: editNotes || null });
                if (r.ok) setEditingScenario(false);
                return r;
              })}
            >
              Enregistrer
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingScenario(false)}>Annuler</button>
          </div>
        </div>
      ) : (
        <>
          <h2 style={{ margin: '0 0 2px', fontSize: 15 }}>{scenario.riskSource}</h2>
          <div className="ds-muted" style={{ marginBottom: scenario.notes ? 6 : 12 }}>Objectif visé : {scenario.targetObjective}</div>
          {scenario.notes ? <p className="risk-mut-hint" style={{ margin: '0 0 12px' }}>{scenario.notes}</p> : null}
        </>
      )}

      <p className="drawer-section-label">Mode opératoire : kill chain (cliquer pour modifier ou retirer une étape)</p>
      <div className="eb-killchain">
        {KILL_CHAIN_PHASES.map((ph, i) => {
          const acts = scenario.actions.filter((a) => a.phase === ph.key);
          return (
            <div className="eb-phase" key={ph.key}>
              <p className="eb-phase-head"><span className="eb-phase-n">{i + 1}</span>{ph.label}</p>
              {acts.map((a) => (
                <div className="eb-action" key={a.id}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      {a.mitreId ? <div className="eb-action-tech">{a.mitreId}{a.mitreName ? ` · ${a.mitreName}` : ''}</div> : null}
                      <div className="eb-action-label">{a.label}</div>
                    </div>
                    {canManage ? (
                      <div style={{ display: 'inline-flex', gap: 2, flexShrink: 0 }}>
                        <button type="button" className="link-btn" style={{ fontSize: 11.5 }} title="Modifier l’étape" onClick={() => setEditingAction(a)}>✎</button>
                        <button
                          type="button"
                          className="link-btn"
                          style={{ fontSize: 12, color: 'var(--danger)' }}
                          title="Retirer cette étape (recote automatiquement)"
                          disabled={pending}
                          onClick={() => onRun(() => deleteActionAction(slug, { actionId: a.id }))}
                        >
                          ×
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
              {canManage ? <ActionAdd slug={slug} scenarioId={scenario.id} phase={ph.key} onRun={onRun} pending={pending} /> : null}
              {acts.length === 0 && !canManage ? <span className="ds-muted" style={{ fontSize: 11.5 }}>-</span> : null}
            </div>
          );
        })}
      </div>

      {canManage ? (
        <div style={{ marginTop: 14, display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
          {scenario.generatedRiskId ? (
            <>
              <a className="ds-id" style={{ color: 'var(--ok)' }} href={`/t/${slug}/risques?ouvrir=${scenario.generatedRiskId}`}>Ouvrir le risque dans le registre ↗</a>
              <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => onRun(() => unlinkRiskAction(slug, { scenarioId: scenario.id }))}>
                Délier pour réviser
              </button>
              <span className="risk-mut-hint" style={{ margin: 0 }}>Atelier 5 : risque synchronisé dans le registre unique.</span>
            </>
          ) : (
            <>
              <label className="field" style={{ margin: 0, minWidth: 170 }}>Gravité
                <select
                  value={gravity ?? ''}
                  onChange={(e) => {
                    const next = e.target.value === '' ? null : Number(e.target.value);
                    setGravity(next);
                    onGravityChange(next);
                  }}
                >
                  <option value="">Choisir une gravité</option>
                  {gravityLabels.map((l, i) => <option key={i} value={i + 1}>{i + 1} · {l}</option>)}
                </select>
              </label>
              <button
                className="btn btn-primary btn-sm"
                disabled={pending || blocker !== null}
                title={blocker ?? undefined}
                aria-describedby={hintId}
                onClick={() => scopeId && gravity !== null ? onRun(() => generateRiskAction(slug, { scenarioId: scenario.id, scopeId, gravity })) : undefined}
              >
                Générer le risque dans le registre
              </button>
              <span id={hintId} className="risk-mut-hint" style={{ margin: 0 }}>{blocker ?? 'Atelier 5 : le risque rejoint le registre unique (source EBIOS).'}</span>
            </>
          )}
        </div>
      ) : null}

      {editingAction ? (
        <EditActionDialog
          slug={slug}
          action={editingAction}
          pending={pending}
          onClose={() => setEditingAction(null)}
          onSave={(payload) => onRun(async () => {
            const r = await updateActionAction(slug, payload);
            if (r.ok) setEditingAction(null);
            return r;
          })}
        />
      ) : null}

      {confirmDelete ? (
        <Dialog title="Supprimer ce scénario opérationnel ?" onClose={() => setConfirmDelete(false)}>
          <p className="hint">Le scénario <b>{scenario.riskSource} → {scenario.targetObjective}</b> et ses {scenario.actions.length} étape(s) seront retirés de l’étude.</p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>Annuler</button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={pending}
              onClick={() => onRun(async () => {
                const r = await deleteScenarioAction(slug, { scenarioId: scenario.id });
                if (r.ok) setConfirmDelete(false);
                return r;
              })}
            >
              Supprimer
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

// ── ATELIER 5 : Traitement & Synchronisation réversible ──

function Workshop5View({
  slug,
  scenarios,
  scopeId,
  gravityLabels,
  canManage,
  pending,
  onRun,
  onGravityChange,
  onJumpToScenario,
}: {
  slug: string;
  scenarios: EbiosScenarioRow[];
  scopeId: string | null;
  gravityLabels: string[];
  canManage: boolean;
  pending: boolean;
  onRun: (fn: () => Promise<{ ok: boolean; error?: { message: string } }>) => void;
  onGravityChange: (scenario: EbiosScenarioRow, gravity: number | null) => void;
  onJumpToScenario: (id: string) => void;
}) {
  const [gravByScn, setGravByScn] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(scenarios.filter((s) => s.gravity).map((s) => [s.id, s.gravity!])),
  );
  const [creatingActionId, setCreatingActionId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{ id: string; title: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setGravByScn(Object.fromEntries(scenarios.map((s) => [s.id, s.gravity ?? null])));
  }, [scenarios]);

  async function handleCreateAction(scenarioId: string) {
    setCreatingActionId(scenarioId);
    setActionError(null);
    try {
      const res = await createActionFromScenarioAction(slug, { scenarioId });
      if (res.ok) {
        setActionNotice({ id: res.data.actionId, title: res.data.title });
      } else {
        setActionError(res.error.message);
      }
    } finally {
      setCreatingActionId(null);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {actionNotice ? (
        <div
          className="status"
          role="status"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: 0 }}
        >
          <span>
            Action corrective créée : <b>{actionNotice.title}</b>.{' '}
            <a className="link-btn" href={`/t/${slug}/plan-action?ouvrir=${actionNotice.id}`}>
              Ouvrir dans le plan d’action ↗
            </a>
          </span>
          <button
            type="button"
            className="link-btn"
            aria-label="Fermer la notification"
            onClick={() => setActionNotice(null)}
          >
            ×
          </button>
        </div>
      ) : null}
      {actionError ? <p className="form-error" role="alert" style={{ margin: 0 }}>{actionError}</p> : null}
      <div className="ds-table-card">
        <div className="ds-scroll">
          <table className="ds-table" style={{ minWidth: 880 }}>
            <thead>
              <tr>
                <th style={{ width: 92 }}>ID</th>
                <th>Scénario opérationnel</th>
                <th style={{ width: 110 }}>Vraisemblance</th>
                <th style={{ width: 185 }}>Gravité</th>
                <th style={{ width: 135 }}>Registre</th>
                {canManage ? <th style={{ width: 280, textAlign: 'right' }}>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {scenarios.length === 0 ? (
                <tr><td colSpan={6} className="ds-empty">Aucun scénario opérationnel : construisez-les à l’Atelier 4.</td></tr>
              ) : scenarios.map((s) => {
                const g = gravByScn[s.id] ?? s.gravity ?? 0;
                const busyAction = creatingActionId === s.id;
                return (
                  <tr key={s.id} style={{ cursor: 'default' }}>
                    <td className="ds-id">{refCode('SCN', s.id)}</td>
                    <td>
                      <div className="ds-primary">
                        {s.riskSource}
                        <small>→ {s.targetObjective} ({s.actions.length} étapes)</small>
                      </div>
                    </td>
                    <td>
                      {s.likelihood ? (
                        <span className="ds-mono" style={{ color: LV_TONE[s.likelihood], fontWeight: 700 }}>
                          {s.likelihood.toUpperCase()} · {LIKELIHOOD_LABEL[s.likelihood]}
                        </span>
                      ) : <span className="ds-muted">Non coté</span>}
                    </td>
                    <td>
                      <select
                        value={g || ''}
                        disabled={!canManage || Boolean(s.generatedRiskId)}
                        onChange={(e) => {
                          const next = e.target.value === '' ? null : Number(e.target.value);
                          setGravByScn((p) => ({ ...p, [s.id]: next }));
                          onGravityChange(s, next);
                        }}
                      >
                        <option value="">Choisir…</option>
                        {gravityLabels.map((l, i) => <option key={i} value={i + 1}>{i + 1} · {l}</option>)}
                      </select>
                    </td>
                    <td>
                      {s.generatedRiskId ? (
                        <a className="link-btn" href={`/t/${slug}/risques?ouvrir=${s.generatedRiskId}`}>Voir le risque ↗</a>
                      ) : <span className="ds-muted">Non versé</span>}
                    </td>
                    {canManage ? (
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div className="row-actions" style={{ flexWrap: 'nowrap', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ whiteSpace: 'nowrap' }}
                            onClick={() => onJumpToScenario(s.id)}
                          >
                            Kill chain
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ whiteSpace: 'nowrap' }}
                            disabled={pending || busyAction}
                            title="Créer une action corrective dans le plan d’action"
                            onClick={() => void handleCreateAction(s.id)}
                          >
                            {busyAction ? 'Création…' : '+ Action'}
                          </button>
                          {s.generatedRiskId ? (
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              style={{ whiteSpace: 'nowrap' }}
                              disabled={pending}
                              onClick={() => onRun(() => unlinkRiskAction(slug, { scenarioId: s.id }))}
                            >
                              Délier
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ whiteSpace: 'nowrap' }}
                              disabled={pending || !scopeId || !s.likelihood || !g}
                              onClick={() => scopeId && g ? onRun(() => generateRiskAction(slug, { scenarioId: s.id, scopeId, gravity: g })) : undefined}
                            >
                              Verser
                            </button>
                          )}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function EditActionDialog({
  action,
  pending,
  onClose,
  onSave,
}: {
  slug: string;
  action: EbiosActionRow;
  pending: boolean;
  onClose: () => void;
  onSave: (p: { actionId: string; phase: EbiosPhase; label: string; mitreId: string | null; mitreName: string | null }) => void;
}) {
  const [phase, setPhase] = useState<EbiosPhase>(action.phase);
  const [label, setLabel] = useState(action.label);
  const [mitreId, setMitreId] = useState(action.mitreId ?? '');
  const [mitreName, setMitreName] = useState(action.mitreName ?? '');
  return (
    <Dialog title="Modifier l’étape de l’attaquant" onClose={onClose}>
      <label className="field">Phase kill chain
        <select value={phase} onChange={(e) => setPhase(e.target.value as EbiosPhase)}>
          {KILL_CHAIN_PHASES.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      </label>
      <label className="field">Action de l’attaquant<input value={label} onChange={(e) => setLabel(e.target.value)} minLength={2} required /></label>
      <div className="risk-form-grid">
        <label className="field">Code MITRE ATT&amp;CK<input value={mitreId} onChange={(e) => setMitreId(e.target.value)} placeholder="T1566" /></label>
        <label className="field">Nom technique<input value={mitreName} onChange={(e) => setMitreName(e.target.value)} placeholder="Phishing" /></label>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={pending || label.trim().length < 2}
          onClick={() => onSave({ actionId: action.id, phase, label: label.trim(), mitreId: mitreId.trim() || null, mitreName: mitreName.trim() || null })}
        >
          Enregistrer
        </button>
      </div>
    </Dialog>
  );
}

function ActionAdd({ slug, scenarioId, phase, onRun, pending }: { slug: string; scenarioId: string; phase: EbiosPhase; onRun: (fn: () => Promise<{ ok: boolean; error?: { message: string } }>) => void; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [tid, setTid] = useState('');
  const [tname, setTname] = useState('');
  if (!open) return <button className="link-btn" style={{ fontSize: 11.5 }} onClick={() => setOpen(true)}>+ Étape de l’attaquant</button>;
  return (
    <div style={{ marginTop: 4 }}>
      <input aria-label="Ce que fait l’attaquant" placeholder="Ce que fait l’attaquant" value={label} onChange={(e) => setLabel(e.target.value)} style={{ width: '100%', fontSize: 11.5, marginBottom: 4 }} />
      <div style={{ display: 'flex', gap: 4, marginBottom: 4 }}>
        <input aria-label="Code MITRE ATT&CK" placeholder="T1566" value={tid} onChange={(e) => setTid(e.target.value)} style={{ width: 68, fontSize: 11.5 }} />
        <input aria-label="Nom technique" placeholder="Technique" value={tname} onChange={(e) => setTname(e.target.value)} style={{ flex: 1, fontSize: 11.5, minWidth: 0 }} />
      </div>
      <div style={{ display: 'flex', gap: 4 }}>
        <button className="btn btn-primary btn-sm" style={{ fontSize: 11.5, padding: '2px 8px' }} disabled={pending || label.trim().length < 2} onClick={() => onRun(async () => { const r = await addActionAction(slug, { scenarioId, phase, label: label.trim(), mitreId: tid.trim() || null, mitreName: tname.trim() || null }); if (r.ok) { setLabel(''); setTid(''); setTname(''); setOpen(false); } return r; })}>Ajouter</button>
        <button className="btn btn-ghost btn-sm" style={{ fontSize: 11.5, padding: '2px 8px' }} aria-label="Annuler" onClick={() => setOpen(false)}>×</button>
      </div>
    </div>
  );
}

function ScenarioAdd({ slug, studyId, onDone }: { slug: string; studyId: string; onDone: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await addScenarioAction(slug, { studyId, riskSource: String(fd.get('riskSource') ?? ''), targetObjective: String(fd.get('targetObjective') ?? '') });
      if (res.ok) { setOpen(false); onDone(); router.refresh(); } else setError(res.error.message);
    });
  }
  return (
    <>
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>+ Scénario</button>
      {open ? (
        <Dialog title="Nouveau scénario opérationnel" onClose={() => setOpen(false)}>
          <form onSubmit={keepValues(submit)}>
            <label className="field">Source de risque<input name="riskSource" minLength={2} required placeholder="Ex. Groupe ransomware opportuniste" /></label>
            <label className="field">Objectif visé<input name="targetObjective" minLength={2} required placeholder="Ex. Chiffrement du SI et extorsion" /></label>
            {error ? <p className="form-error" role="alert">{error}</p> : null}
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Annuler</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Ajout…' : 'Ajouter'}</button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}

function CreateDialog({ slug, scopes, onClose, onCreated }: { slug: string; scopes: ScopeSummary[]; onClose: () => void; onCreated: (id: string) => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await createStudyAction(slug, { title: String(fd.get('title') ?? ''), scopeId: String(fd.get('scopeId') ?? '') || null });
      if (res.ok) { router.refresh(); onCreated(res.data.id); } else setError(res.error.message);
    });
  }
  return (
    <Dialog title="Nouvelle étude EBIOS RM" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <label className="field">Intitulé de l’étude<input name="title" minLength={2} required placeholder="Ex. SI Exploitation & Plateforme Cloud 2026" /></label>
        <label className="field">Périmètre rattaché<select name="scopeId" defaultValue={scopes[0]?.id ?? ''}><option value="">Aucun</option>{scopes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Création…' : 'Créer'}</button>
        </div>
      </form>
    </Dialog>
  );
}

function EditStudyDialog({ slug, study, scopes, onClose, onSaved }: { slug: string; study: StudyDetail; scopes: ScopeSummary[]; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await updateStudyAction(slug, { studyId: study.id, title: String(fd.get('title') ?? ''), scopeId: String(fd.get('scopeId') ?? '') || null });
      if (res.ok) onSaved(); else setError(res.error.message);
    });
  }
  return (
    <Dialog title="Modifier l’étude EBIOS RM" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <label className="field">Intitulé<input name="title" defaultValue={study.title} minLength={2} required /></label>
        <label className="field">Périmètre<select name="scopeId" defaultValue={study.scopeId ?? ''}><option value="">Aucun</option>{scopes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </form>
    </Dialog>
  );
}
