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
      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <strong>Analyses d’impact relatives à la protection des données (AIPD / DPIA · Art. 35)</strong>
          <p className="sub" style={{ margin: '4px 0 0' }}>
            Obligatoire avant tout traitement à risque élevé (données sensibles, surveillance, profilage, grande échelle).
          </p>
        </div>
        {canManage ? (
          <button type="button" className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Fermer' : '+ Nouvelle AIPD'}
          </button>
        ) : null}
      </div>

      {error ? <div className="mut-band" style={{ borderColor: '#ff5d73' }}><p>{error}</p></div> : null}

      {showForm && canManage ? (
        <form className="card" onSubmit={onSubmit} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Intitulé de l’AIPD *</span>
              <input name="title" className="input" required placeholder="Ex. AIPD — Vidéoprotection des entrepôts / IA recrutement" />
            </label>
            <label className="field">
              <span>Traitement Art. 30 associé</span>
              <select name="processingId" className="input" defaultValue="">
                <option value="">Aucun traitement lié</option>
                {processings.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Niveau de risque résiduel</span>
              <select name="residualRisk" className="input" defaultValue="modere">
                {DPIA_RISK_LEVELS.map((r: DpiaRiskLevel) => (
                  <option key={r} value={r}>{DPIA_RISK_LEVEL_LABEL[r]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>DPO / Relecteur</span>
              <select name="reviewerUserId" className="input" defaultValue="">
                <option value="">Non désigné</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Prochaine révision</span>
              <input name="nextReviewAt" type="date" className="input" />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Nécessité et proportionnalité</span>
              <textarea name="necessitySummary" className="input" rows={2} placeholder="Finalité déterminée, minimisation des données, durées de conservation, information des personnes..." />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Risques pour les droits et libertés</span>
              <textarea name="risksSummary" className="input" rows={2} placeholder="Accès illégitime, modification non désirée, disparition de données..." />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Mesures de sécurité et garanties prévues</span>
              <textarea name="mitigationMeasures" className="input" rows={2} placeholder="Chiffrement, pseudonymisation, purge automatique, MFA, DPA sous-traitants..." />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Annuler</button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? 'Enregistrement...' : 'Enregistrer l’AIPD'}
            </button>
          </div>
        </form>
      ) : null}

      {dpias.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '32px 24px' }}>
          <h3 style={{ margin: '0 0 8px' }}>Aucune AIPD enregistrée</h3>
          <p className="sub" style={{ margin: 0 }}>Documentez vos analyses d’impact Art. 35 et faites-les valider par votre DPO ou RSSI.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {dpias.map((d) => (
            <div key={d.id} className="card" style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{d.title}</div>
                  <div className="sub" style={{ fontSize: 12, marginTop: 2 }}>
                    {d.processingName ? `Traitement : ${d.processingName}` : 'Traitement libre'}
                    {d.reviewerName ? ` · Relecteur : ${d.reviewerName}` : ''}
                    {d.validatedAt ? ` · Validée le ${d.validatedAt}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="badge">{DPIA_STATUS_LABEL[d.status]}</span>
                  <span
                    className="badge"
                    style={dpiaNeedsCnilConsultation(d.residualRisk) ? { color: '#ff5d73', borderColor: '#ff5d73' } : undefined}
                  >
                    Risque résiduel : {DPIA_RISK_LEVEL_LABEL[d.residualRisk]}
                  </span>
                </div>
              </div>
              {d.necessitySummary || d.risksSummary || d.mitigationMeasures ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, fontSize: 13 }}>
                  {d.necessitySummary ? <div><strong style={{ display: 'block', marginBottom: 2 }}>Proportionnalité</strong><span className="sub">{d.necessitySummary}</span></div> : null}
                  {d.risksSummary ? <div><strong style={{ display: 'block', marginBottom: 2 }}>Risques identifiés</strong><span className="sub">{d.risksSummary}</span></div> : null}
                  {d.mitigationMeasures ? <div><strong style={{ display: 'block', marginBottom: 2 }}>Mesures prévues</strong><span className="sub">{d.mitigationMeasures}</span></div> : null}
                </div>
              ) : null}
              {canManage ? (
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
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
                  <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => removeDpia(d.id)}>
                    Supprimer
                  </button>
                </div>
              ) : null}
            </div>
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
      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <strong>Demandes d’exercice de droits (DSAR · Art. 15 à 22 RGPD)</strong>
          <p className="sub" style={{ margin: '4px 0 0' }}>
            Délai légal de réponse : 1 mois (30 jours), prolongeable de 2 mois en cas de demande complexe.
          </p>
        </div>
        {canManage ? (
          <button type="button" className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Fermer' : '+ Nouvelle demande DSAR'}
          </button>
        ) : null}
      </div>

      {error ? <div className="mut-band" style={{ borderColor: '#ff5d73' }}><p>{error}</p></div> : null}

      {showForm && canManage ? (
        <form className="card" onSubmit={onSubmit} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <label className="field">
              <span>Référence interne</span>
              <input name="reference" className="input" placeholder="Auto (ex. DSAR-2026-01)" />
            </label>
            <label className="field">
              <span>Demandeur (initiales ou réf. client) *</span>
              <input name="requesterLabel" className="input" required placeholder="Ex. Client #4821 — M. Dupont" />
            </label>
            <label className="field">
              <span>Droit exercé</span>
              <select name="rightType" className="input" defaultValue="acces">
                {DSAR_RIGHT_TYPES.map((t: DsarRightType) => (
                  <option key={t} value={t}>{DSAR_RIGHT_LABEL[t]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Date de réception</span>
              <input name="receivedAt" type="date" className="input" defaultValue={today} />
            </label>
            <label className="field">
              <span>Responsable du traitement</span>
              <select name="ownerUserId" className="input" defaultValue="">
                <option value="">Moi-même</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 22 }}>
              <input type="checkbox" name="identityVerified" />
              <span>Identité vérifiée</span>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Annuler</button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? 'Enregistrement...' : 'Enregistrer la demande'}
            </button>
          </div>
        </form>
      ) : null}

      {dsars.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '32px 24px' }}>
          <h3 style={{ margin: '0 0 8px' }}>Aucune demande d’exercice de droits</h3>
          <p className="sub" style={{ margin: 0 }}>Enregistrez ici chaque demande d’accès, effacement ou portabilité pour prouver le respect du délai légal de 30 jours.</p>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Référence & demandeur</th>
                <th>Droit</th>
                <th>Échéance légale</th>
                <th>Identité</th>
                <th>Statut</th>
                {canManage ? <th style={{ textAlign: 'right' }}>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {dsars.map((r) => {
                const effDue = dsarEffectiveDueDate(r);
                const state = dsarDeadlineState(r, today);
                const days = dsarDaysRemaining(effDue, today);
                return (
                  <tr key={r.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{r.reference}</div>
                      <div className="sub" style={{ fontSize: 12 }}>{r.requesterLabel}</div>
                    </td>
                    <td>{DSAR_RIGHT_LABEL[r.rightType]}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      <div>{effDue}{r.extendedDueAt ? ' (prolongée)' : ''}</div>
                      {state === 'en_retard' ? (
                        <span className="badge" style={{ color: '#ff5d73', borderColor: '#ff5d73', marginTop: 4 }}>
                          Retard ({Math.abs(days)} j)
                        </span>
                      ) : state === 'bientot' ? (
                        <span className="badge" style={{ color: '#ffb020', borderColor: '#ffb020', marginTop: 4 }}>
                          J-{days}
                        </span>
                      ) : state === 'a_temps' ? (
                        <span className="sub" style={{ fontSize: 12 }}>Reste {days} j</span>
                      ) : null}
                    </td>
                    <td>{r.identityVerified ? 'Vérifiée' : 'À vérifier'}</td>
                    <td><span className="badge">{DSAR_STATUS_LABEL[r.status]}</span></td>
                    {canManage ? (
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          {!r.identityVerified && isDsarOpen(r.status) ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={pending}
                              onClick={() => startTransition(async () => { await updateDsarAction(slug, { id: r.id, identityVerified: true, status: 'en_cours' }); })}
                            >
                              Valider ID
                            </button>
                          ) : null}
                          {!r.extendedDueAt && isDsarOpen(r.status) ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={pending}
                              onClick={() => startTransition(async () => { await updateDsarAction(slug, { id: r.id, extendTwoMonthsFrom: r.dueAt }); })}
                            >
                              +2 mois
                            </button>
                          ) : null}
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
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
