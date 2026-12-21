'use client';

import { PBC_STATUS_LABEL, type PbcStatus } from '@toron/core';
import type { PbcRequestRow } from '@toron/db';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { RowMenu } from '@/components/row-menu';

import {
  createPbcRequestAction,
  decidePbcAction,
  deletePbcRequestAction,
  submitPbcResponseAction,
} from './pbc-actions';

const STATUS_PILL: Record<PbcStatus, string> = {
  demandee: 'pill--warn',
  en_cours: 'pill--info',
  fournie: 'pill--info',
  validee: 'pill--ok',
  rejetee: 'pill--danger',
};

export function PbcPanel({
  slug,
  canManage,
  canRecord,
  requests,
  audits,
  members,
  evidences,
  documents,
}: {
  slug: string;
  canManage: boolean;
  canRecord: boolean;
  requests: PbcRequestRow[];
  audits: { id: string; title: string }[];
  members: { userId: string; name: string }[];
  evidences: { id: string; title: string }[];
  documents: { id: string; title: string }[];
}) {
  const router = useRouter();
  const [showNew, setShowNew] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedEv, setSelectedEv] = useState('');
  const [selectedDoc, setSelectedDoc] = useState('');
  const [note, setNote] = useState('');
  const [auditorComment, setAuditorComment] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const accepted = requests.filter((r) => r.status === 'validee').length;
  const awaiting = requests.filter((r) => r.status === 'demandee' || r.status === 'rejetee').length;

  function openItem(r: PbcRequestRow) {
    setActiveId(r.id);
    setSelectedEv(r.evidenceId ?? '');
    setSelectedDoc(r.documentId ?? '');
    setNote(r.responseNote ?? '');
    setAuditorComment(r.auditorComment ?? '');
  }

  return (
    <section className="card settings-card" style={{ marginTop: 22 }}>
      <div className="settings-card-head">
        <div>
          <h2>Data Room Auditeur : Demandes de preuves PBC ({requests.length})</h2>
          <p className="hint">
            Centralisez la liste PBC (Prepared By Client) de vos auditeurs externes (ISO 27001, SOC 2, NIS 2) :
            assignation, liaison directe d’une preuve scellée ou d’un document maîtrisé, et validation auditeur.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="pill pill--ok">{accepted} acceptée{accepted > 1 ? 's' : ''}</span>
          <span className={`pill ${awaiting > 0 ? 'pill--warn' : 'pill--muted'}`}>{awaiting} attendue{awaiting > 1 ? 's' : ''}</span>
          {canManage || canRecord ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNew((v) => !v)}>
              {showNew ? 'Fermer' : '+ Demande PBC'}
            </button>
          ) : null}
        </div>
      </div>

      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band ent-alert--ok" role="status"><p>{feedback}</p></div> : null}

      {showNew && (canManage || canRecord) ? (
        <form
          style={{ display: 'grid', gap: 12, padding: 16, borderRadius: 'var(--radius-m)', border: '1px solid var(--border)', background: 'var(--surface-2)' }}
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            setError(null);
            setFeedback(null);
            startTransition(async () => {
              const res = await createPbcRequestAction(slug, fd);
              if (!res.ok) setError(res.message);
              else {
                form.reset();
                setShowNew(false);
                setFeedback('Demande PBC ajoutée à la Data Room.');
                router.refresh();
              }
            });
          }}
        >
          <div className="settings-grid">
            <label className="field">
              Référence PBC *
              <input name="code" required defaultValue={`PBC-${String(requests.length + 1).padStart(3, '0')}`} />
            </label>
            <label className="field">
              Intitulé de la preuve attendue *
              <input name="title" required placeholder="Ex. Export des comptes administrateurs AD + revue trimestrielle" />
            </label>
            <label className="field">
              Audit rattaché
              <select name="auditId" defaultValue="">
                <option value="">Audit général</option>
                {audits.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
              </select>
            </label>
            <label className="field">
              Responsable interne
              <select name="assigneeId" defaultValue="">
                <option value="">Non assigné</option>
                {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
              </select>
            </label>
            <label className="field">
              Échéance
              <input name="dueDate" type="date" />
            </label>
          </div>
          <label className="field" style={{ marginBottom: 0 }}>
            Précisions de l’auditeur
            <textarea name="description" rows={2} placeholder="Périmètre, échantillon ou période demandée…" />
          </label>
          <div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              {pending ? 'Création…' : 'Enregistrer la demande PBC'}
            </button>
          </div>
        </form>
      ) : null}

      {requests.length > 0 ? (
        <div className="ds-table-card">
          <div className="ds-scroll">
            <table className="ds-table" style={{ width: '100%', minWidth: 820, tableLayout: 'fixed' }}>
              <thead>
                <tr>
                  <th style={{ width: 82 }}>Code</th>
                  <th>Demande &amp; audit</th>
                  <th style={{ width: 122 }}>Assigné</th>
                  <th style={{ width: 96 }}>Échéance</th>
                  <th style={{ width: 204 }}>Pièce fournie</th>
                  <th style={{ width: 128 }}>Statut</th>
                  <th style={{ width: 122, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id} onClick={() => openItem(r)} style={{ background: activeId === r.id ? 'var(--surface-2)' : undefined }}>
                    <td className="ds-id" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.code}>{r.code}</td>
                    <td>
                      <div className="ds-primary" style={{ minWidth: 0, overflow: 'hidden' }}>
                        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.title}>{r.title}</span>
                        {r.auditTitle ? <small style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.auditTitle}>{r.auditTitle}</small> : null}
                      </div>
                    </td>
                    <td className="ds-muted">
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.assigneeName ?? undefined}>
                        {r.assigneeName ?? '-'}
                      </div>
                    </td>
                    <td className="ds-mono" style={{ whiteSpace: 'nowrap' }}>{r.dueDate ?? '-'}</td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, minWidth: 0 }}>
                        {r.evidenceTitle ? (
                          <span
                            className="ds-chip"
                            style={{ display: 'inline-block', lineHeight: '20px', verticalAlign: 'middle', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            title={`Preuve : ${r.evidenceTitle}`}
                          >
                            Preuve : {r.evidenceTitle}
                          </span>
                        ) : null}
                        {r.documentTitle ? (
                          <span
                            className="ds-chip"
                            style={{ display: 'inline-block', lineHeight: '20px', verticalAlign: 'middle', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            title={`Doc : ${r.documentTitle}`}
                          >
                            Doc : {r.documentTitle}
                          </span>
                        ) : null}
                        {!r.evidenceTitle && !r.documentTitle ? <span className="ds-muted">Aucune pièce</span> : null}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`pill ${STATUS_PILL[r.status]}`}
                        style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {PBC_STATUS_LABEL[r.status]}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div className="tbl-actions" style={{ justifyContent: 'flex-end', gap: 4 }}>
                        <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '0 9px' }} onClick={() => openItem(r)}>Traiter</button>
                        {canManage ? (
                          <RowMenu
                            ariaLabel={`Actions pour ${r.code}`}
                            items={[
                              {
                                label: 'Supprimer',
                                danger: true,
                                disabled: pending,
                                onClick: () => startTransition(async () => {
                                  await deletePbcRequestAction(slug, r.id);
                                  if (activeId === r.id) setActiveId(null);
                                  router.refresh();
                                }),
                              },
                            ]}
                          />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <p className="ds-muted" style={{ margin: 0 }}>
          Aucune demande PBC ouverte. Ajoutez les pièces attendues par votre auditeur pour suivre leur collecte et validation.
        </p>
      )}

      {activeId ? (() => {
        const cur = requests.find((x) => x.id === activeId);
        if (!cur) return null;
        return (
          <div style={{ padding: 18, borderRadius: 'var(--radius-m)', border: '1px solid var(--accent)', background: 'var(--surface-2)', display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <strong>{cur.code} · {cur.title}</strong>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActiveId(null)}>Fermer</button>
            </div>
            {cur.description ? <p className="ds-muted" style={{ margin: 0 }}>{cur.description}</p> : null}

            {canManage ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <span className="drawer-section-label">1. Réponse de l’équipe interne (fournir les preuves)</span>
                <div className="settings-grid">
                  <label className="field">
                    Preuve du Coffre (SHA-256)
                    <select value={selectedEv} onChange={(e) => setSelectedEv(e.target.value)}>
                      <option value="">Aucune</option>
                      {evidences.map((ev) => <option key={ev.id} value={ev.id}>{ev.title}</option>)}
                    </select>
                  </label>
                  <label className="field">
                    Document maîtrisé (PSSI / Procédure)
                    <select value={selectedDoc} onChange={(e) => setSelectedDoc(e.target.value)}>
                      <option value="">Aucun</option>
                      {documents.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
                    </select>
                  </label>
                </div>
                <label className="field" style={{ marginBottom: 0 }}>
                  Commentaire de transmission
                  <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Précisions pour l’auditeur…" />
                </label>
                <div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={pending}
                    onClick={() => startTransition(async () => {
                      const res = await submitPbcResponseAction(slug, {
                        id: cur.id, evidenceId: selectedEv || null, documentId: selectedDoc || null, responseNote: note,
                      });
                      if (res.ok) { setFeedback(`Pièce soumise à l’auditeur pour ${cur.code}.`); router.refresh(); }
                      else setError(res.message);
                    })}
                  >
                    Soumettre à l’auditeur
                  </button>
                </div>
              </div>
            ) : null}

            {canRecord || canManage ? (
              <div style={{ display: 'grid', gap: 10, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <span className="drawer-section-label">2. Décision de l’auditeur</span>
                <label className="field" style={{ marginBottom: 0 }}>
                  Commentaire d’audit / motif de complément
                  <input value={auditorComment} onChange={(e) => setAuditorComment(e.target.value)} placeholder="Ex. Échantillon conforme / Merci de joindre le mois de mars…" />
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={pending}
                    onClick={() => startTransition(async () => {
                      const res = await decidePbcAction(slug, { id: cur.id, status: 'validee', auditorComment });
                      if (res.ok) setFeedback(`${cur.code} marquée Validée.`);
                      else setError(res.message);
                    })}
                  >
                    Accepter la preuve
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-sm"
                    disabled={pending}
                    onClick={() => startTransition(async () => {
                      const res = await decidePbcAction(slug, { id: cur.id, status: 'rejetee', auditorComment });
                      if (res.ok) setFeedback(`Complément demandé sur ${cur.code}.`);
                      else setError(res.message);
                    })}
                  >
                    Demander un complément
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        );
      })() : null}
    </section>
  );
}
