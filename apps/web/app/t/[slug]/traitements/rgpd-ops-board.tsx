'use client';

import {
  DPIA_RISK_LEVELS,
  DPIA_RISK_LEVEL_LABEL,
  DPIA_STATUS_LABEL,
  DSAR_RIGHT_LABEL,
  DSAR_RIGHT_TYPES,
  DSAR_STATUS_LABEL,
  dpiaNeedsCnilConsultation,
  dsarDaysRemaining,
  dsarDeadlineState,
  dsarEffectiveDueDate,
  isDsarOpen,
  type DpiaRiskLevel,
  type DpiaStatus,
  type DsarRightType,
} from '@toron/core';
import type { DpiaRow, DsarRow } from '@toron/db';
import { useState, useTransition } from 'react';

import { RowMenu, type RowMenuItem } from '@/components/row-menu';

import {
  createDpiaAction,
  createDsarAction,
  deleteDpiaAction,
  updateDpiaStatusAction,
  updateDsarAction,
} from './rgpd-ops-actions';

export function DpiaBoard({
  slug,
  canManage,
  dpias,
  processings,
  members,
}: {
  slug: string;
  canManage: boolean;
  dpias: DpiaRow[];
  processings: { id: string; name: string }[];
  members: { id: string; name: string }[];
}) {
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setError(null);
    startTransition(async () => {
      const res = await createDpiaAction(slug, fd);
      if (!res.ok) setError(res.message);
      else {
        form.reset();
        setShowForm(false);
      }
    });
  }

  function changeStatus(id: string, status: DpiaStatus) {
    setError(null);
    startTransition(async () => {
      const res = await updateDpiaStatusAction(slug, { id, status });
      if (!res.ok) setError(res.message);
    });
  }

  function removeDpia(id: string) {
    setError(null);
    startTransition(async () => {
      const res = await deleteDpiaAction(slug, id);
      if (!res.ok) setError(res.message);
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card ent-bar">
        <div>
          <strong style={{ fontSize: 14 }}>Analyses d’impact relatives à la protection des données (AIPD / DPIA · Art. 35)</strong>
          <p className="sub" style={{ margin: '4px 0 0' }}>
            Obligatoire avant tout traitement à risque élevé (données sensibles, surveillance, profilage, grande échelle).
          </p>
        </div>
        {canManage ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Fermer le formulaire' : '+ Nouvelle AIPD'}
          </button>
        ) : null}
      </div>

      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}

      {showForm && canManage ? (
        <form className="card ent-form-card" onSubmit={onSubmit}>
          <h2>Nouvelle analyse d’impact (AIPD)</h2>
          <div className="ent-form-grid">
            <label className="field field--full">
              Intitulé de l’AIPD *
              <input name="title" required placeholder="Ex. AIPD : Vidéoprotection des entrepôts / IA recrutement" />
            </label>
            <label className="field">
              Traitement Art. 30 associé
              <select name="processingId" defaultValue="">
                <option value="">Aucun traitement lié</option>
                {processings.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="field">
              Niveau de risque résiduel
              <select name="residualRisk" defaultValue="modere">
                {DPIA_RISK_LEVELS.map((r: DpiaRiskLevel) => (
                  <option key={r} value={r}>{DPIA_RISK_LEVEL_LABEL[r]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              DPO / Relecteur
              <select name="reviewerUserId" defaultValue="">
                <option value="">Non désigné</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label className="field">
              Prochaine révision
              <input name="nextReviewAt" type="date" />
            </label>
            <label className="field field--full">
              Nécessité et proportionnalité
              <textarea name="necessitySummary" rows={2} placeholder="Finalité déterminée, minimisation des données, durées de conservation, information des personnes..." />
            </label>
            <label className="field field--full">
              Risques pour les droits et libertés
              <textarea name="risksSummary" rows={2} placeholder="Accès illégitime, modification non désirée, disparition de données..." />
            </label>
            <label className="field field--full">
              Mesures de sécurité et garanties prévues
              <textarea name="mitigationMeasures" rows={2} placeholder="Chiffrement, pseudonymisation, purge automatique, MFA, DPA sous-traitants..." />
            </label>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowForm(false)}>Annuler</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              {pending ? 'Enregistrement…' : 'Enregistrer l’AIPD'}
            </button>
          </div>
        </form>
      ) : null}

      {dpias.length === 0 ? (
        <div className="card ent-empty">
          <h3>Aucune AIPD enregistrée</h3>
          <p>Documentez vos analyses d’impact Art. 35 et faites-les valider par votre DPO ou RSSI.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {dpias.map((d) => (
            <article key={d.id} className="card settings-card">
              <div className="settings-card-head">
                <div>
                  <h2>{d.title}</h2>
                  <p className="hint">
                    {d.processingName ? `Traitement : ${d.processingName}` : 'Traitement libre'}
                    {d.reviewerName ? ` · Relecteur : ${d.reviewerName}` : ''}
                    {d.validatedAt ? ` · Validée le ${d.validatedAt}` : ''}
                  </p>
                </div>
                <div className="row-actions">
                  <span className={`badge ${d.status === 'validee' ? 'badge--ok' : d.status === 'a_revoir' ? 'badge--warn' : ''}`}>
                    {DPIA_STATUS_LABEL[d.status]}
                  </span>
                  <span className={`badge ${dpiaNeedsCnilConsultation(d.residualRisk) ? 'badge--danger' : ''}`}>
                    Risque résiduel : {DPIA_RISK_LEVEL_LABEL[d.residualRisk]}
                  </span>
                </div>
              </div>
              {d.necessitySummary || d.risksSummary || d.mitigationMeasures ? (
                <div className="ent-form-grid" style={{ fontSize: 13 }}>
                  {d.necessitySummary ? <div><strong style={{ display: 'block', marginBottom: 4 }}>Proportionnalité</strong><span className="ds-muted">{d.necessitySummary}</span></div> : null}
                  {d.risksSummary ? <div><strong style={{ display: 'block', marginBottom: 4 }}>Risques identifiés</strong><span className="ds-muted">{d.risksSummary}</span></div> : null}
                  {d.mitigationMeasures ? <div><strong style={{ display: 'block', marginBottom: 4 }}>Mesures prévues</strong><span className="ds-muted">{d.mitigationMeasures}</span></div> : null}
                </div>
              ) : null}
              {canManage ? (
                <div className="settings-actions" style={{ marginTop: 2 }}>
                  {d.status === 'brouillon' ? (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => changeStatus(d.id, 'en_revue_dpo')}>
                      Soumettre au DPO
                    </button>
                  ) : null}
                  {d.status !== 'validee' ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => changeStatus(d.id, 'validee')}>
                      Valider l’AIPD
                    </button>
                  ) : (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => changeStatus(d.id, 'a_revoir')}>
                      Marquer à revoir
                    </button>
                  )}
                  <button type="button" className="btn btn-danger-ghost btn-sm" disabled={pending} onClick={() => removeDpia(d.id)}>
                    Supprimer
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function DsarBoard({
  slug,
  today,
  canManage,
  dsars,
  members,
}: {
  slug: string;
  today: string;
  canManage: boolean;
  dsars: DsarRow[];
  members: { id: string; name: string }[];
}) {
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setError(null);
    startTransition(async () => {
      const res = await createDsarAction(slug, fd);
      if (!res.ok) setError(res.message);
      else {
        form.reset();
        setShowForm(false);
      }
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card ent-bar">
        <div>
          <strong style={{ fontSize: 14 }}>Demandes d’exercice de droits (DSAR · Art. 15 à 22 RGPD)</strong>
          <p className="sub" style={{ margin: '4px 0 0' }}>
            Délai légal de réponse : 1 mois (30 jours), prolongeable de 2 mois en cas de demande complexe.
          </p>
        </div>
        {canManage ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Fermer le formulaire' : '+ Nouvelle demande DSAR'}
          </button>
        ) : null}
      </div>

      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}

      {showForm && canManage ? (
        <form className="card ent-form-card" onSubmit={onSubmit}>
          <h2>Enregistrer une demande DSAR</h2>
          <div className="ent-form-grid">
            <label className="field">
              Référence interne
              <input name="reference" maxLength={60} placeholder="Auto (ex. DSAR-2026-01)" />
            </label>
            <label className="field">
              Demandeur (initiales ou réf. client) *
              <input name="requesterLabel" required minLength={2} maxLength={180} placeholder="Ex. Client #4821 : M. Dupont" />
            </label>
            <label className="field">
              Droit exercé
              <select name="rightType" defaultValue="acces">
                {DSAR_RIGHT_TYPES.map((t: DsarRightType) => (
                  <option key={t} value={t}>{DSAR_RIGHT_LABEL[t]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Date de réception
              <input name="receivedAt" type="date" defaultValue={today} />
            </label>
            <label className="field">
              Responsable du traitement
              <select name="ownerUserId" defaultValue="">
                <option value="">Moi-même</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label className="ent-inline-check">
              <input type="checkbox" name="identityVerified" />
              <span>Identité vérifiée</span>
            </label>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowForm(false)}>Annuler</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              {pending ? 'Enregistrement…' : 'Enregistrer la demande'}
            </button>
          </div>
        </form>
      ) : null}

      {dsars.length === 0 ? (
        <div className="card ent-empty">
          <h3>Aucune demande d’exercice de droits</h3>
          <p>Enregistrez ici chaque demande d’accès, effacement ou portabilité pour prouver le respect du délai légal de 30 jours.</p>
        </div>
      ) : (
        <div className="ds-table-card">
          <div className="ds-scroll">
            <table className="ds-table" style={{ minWidth: 820 }}>
              <thead>
                <tr>
                  <th>Référence & demandeur</th>
                  <th style={{ width: 170 }}>Droit</th>
                  <th style={{ width: 175 }}>Échéance légale</th>
                  <th style={{ width: 120 }}>Identité</th>
                  <th style={{ width: 125 }}>Statut</th>
                  {canManage ? <th style={{ width: 240, textAlign: 'right' }}>Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {dsars.map((r) => {
                  const effDue = dsarEffectiveDueDate(r);
                  const state = dsarDeadlineState(r, today);
                  const days = dsarDaysRemaining(effDue, today);
                  return (
                    <tr key={r.id} style={{ cursor: 'default' }}>
                      <td>
                        <div className="ds-primary">
                          {r.reference}
                          <small>{r.requesterLabel}</small>
                        </div>
                      </td>
                      <td>{DSAR_RIGHT_LABEL[r.rightType]}</td>
                      <td className="ds-mono" style={{ whiteSpace: 'nowrap' }}>
                        <div>{effDue}{r.extendedDueAt ? ' (prolongée)' : ''}</div>
                        {state === 'en_retard' ? (
                          <span className="badge badge--danger" style={{ marginTop: 4 }}>
                            Retard ({Math.abs(days)} j)
                          </span>
                        ) : state === 'bientot' ? (
                          <span className="badge badge--warn" style={{ marginTop: 4 }}>
                            J-{days}
                          </span>
                        ) : state === 'a_temps' ? (
                          <span className="ds-muted" style={{ fontSize: 11.5 }}>Reste {days} j</span>
                        ) : null}
                      </td>
                      <td>
                        <span className={`pill ${r.identityVerified ? 'pill--ok' : 'pill--warn'}`}>
                          {r.identityVerified ? 'Vérifiée' : 'À vérifier'}
                        </span>
                      </td>
                      <td><span className="badge">{DSAR_STATUS_LABEL[r.status]}</span></td>
                      {canManage ? (
                        <td style={{ textAlign: 'right' }}>
                          {(() => {
                            const items: RowMenuItem[] = [];
                            if (!r.identityVerified && isDsarOpen(r.status)) {
                              items.push({
                                label: 'Valider identité',
                                disabled: pending,
                                onClick: () => startTransition(async () => { await updateDsarAction(slug, { id: r.id, identityVerified: true, status: 'en_cours' }); }),
                              });
                            }
                            if (!r.extendedDueAt && isDsarOpen(r.status)) {
                              items.push({
                                label: 'Prolonger (+2 mois)',
                                disabled: pending,
                                onClick: () => startTransition(async () => { await updateDsarAction(slug, { id: r.id, extendTwoMonthsFrom: r.dueAt }); }),
                              });
                            }
                            return (
                              <div className="tbl-actions">
                                {isDsarOpen(r.status) ? (
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={pending}
                                    onClick={() => startTransition(async () => { await updateDsarAction(slug, { id: r.id, status: 'cloturee' }); })}
                                  >
                                    Clôturer
                                  </button>
                                ) : null}
                                {items.length > 0 ? <RowMenu items={items} ariaLabel={`Actions pour ${r.requesterLabel}`} /> : null}
                              </div>
                            );
                          })()}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
