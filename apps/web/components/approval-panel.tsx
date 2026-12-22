'use client';

import { APPROVAL_RULE_LABEL, APPROVAL_STATUS_LABEL } from '@toron/core';
import type { ApprovalRequestView } from '@toron/db';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useTransition } from 'react';

import {
  decideApprovalAction, getApprovalsAction, withdrawApprovalAction, type ApprovalsView, type ApprovalTarget, type CircuitView,
} from '@/app/t/[slug]/approval-actions';
import { initials } from '@/lib/format';

const day = (d: Date | string) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

const SOURCE_NOTE: Record<CircuitView['source'], string> = {
  processus: 'Circuit défini pour ce processus.',
  type: 'Circuit défini pour ce type de document.',
  defaut: 'Circuit par défaut de votre organisation.',
};

/** Qui doit valider, où on en est, et les boutons pour trancher quand c'est son tour. */
export function ApprovalPanel({ slug, target, revision, onChange }: {
  slug: string;
  target: ApprovalTarget;
  /** Change quand l'objet change (nouvelle version, nouveau statut) : recharge le suivi. */
  revision: string;
  onChange?: () => void;
}) {
  const router = useRouter();
  const [view, setView] = useState<ApprovalsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [comment, setComment] = useState('');
  const [pending, start] = useTransition();
  const targetKey = 'documentId' in target ? target.documentId : target.processId;
  const isDocument = 'documentId' in target;

  const load = useCallback(
    () => getApprovalsAction(slug, isDocument ? { documentId: targetKey } : { processId: targetKey }),
    [slug, isDocument, targetKey],
  );
  useEffect(() => {
    let alive = true;
    void load().then((res) => {
      if (!alive) return;
      if (res.ok) setView(res.data);
      else setError(res.error.message);
    });
    return () => { alive = false; };
  }, [load, revision]);

  if (!view) return error ? <div className="drawer-section"><p className="form-error" role="alert">{error}</p></div> : null;
  const open = view.requests.find((r) => r.status === 'en_cours') ?? null;
  const past = view.requests.filter((r) => r !== open);
  if (!view.circuit && !open && past.length === 0 && !view.canConfigure) return null;

  function after(fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) {
    setError(null);
    setMessage(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) { setError(res.error); return; }
      setRefusing(false);
      setComment('');
      setMessage(res.message);
      const next = await load();
      if (next.ok) setView(next.data);
      onChange?.();
      router.refresh();
    });
  }
  const decide = (decision: 'approuve' | 'refuse') => after(async () => {
    const res = await decideApprovalAction(slug, { requestId: open!.id, decision, comment: comment.trim() || null });
    return res.ok ? { ok: true, message: res.data.message } : { ok: false, error: res.error.message };
  });
  const withdraw = () => after(async () => {
    const res = await withdrawApprovalAction(slug, { ...target, requestId: open!.id });
    return res.ok ? { ok: true, message: 'Demande retirée : vous pouvez de nouveau modifier le brouillon.' } : { ok: false, error: res.error.message };
  });
  const settingsHref = `/t/${slug}/parametres?section=validations${isDocument ? '' : `&ouvrir=${targetKey}`}`;

  return (
    <div className="drawer-section">
      <p className="drawer-section-label">Validation</p>

      {open ? (
        <div className={`appr-card${open.myTurn ? ' is-mine' : ''}`}>
          <p className="appr-lead">
            {open.myTurn ? <b>C’est à vous de valider.</b> : <b>{waitingSentence(open)}</b>}
            <span>Soumis par {open.requestedByName ?? 'un ancien membre'} le {day(open.requestedAt)}.</span>
          </p>
          <Steps request={open} />
          {open.myTurn ? (
            refusing ? (
              <div className="appr-refuse">
                <label className="field">
                  Que faut-il reprendre ?
                  <textarea rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Ex. Le délai de retrait des accès manque au chapitre 3." autoFocus />
                </label>
                <div className="row-actions">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => { setRefusing(false); setComment(''); }}>Annuler</button>
                  <button type="button" className="btn btn-danger btn-sm" disabled={pending || comment.trim().length < 3} onClick={() => decide('refuse')}>
                    {pending ? 'Envoi…' : 'Refuser et renvoyer à l’auteur'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="appr-actions">
                <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => decide('approuve')}>{pending ? 'Enregistrement…' : 'Valider'}</button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setRefusing(true)}>Demander une reprise</button>
              </div>
            )
          ) : null}
          {view.canWithdraw && !refusing ? (
            <button type="button" className="link-btn" disabled={pending} onClick={withdraw}>Retirer la demande</button>
          ) : null}
        </div>
      ) : view.circuit ? (
        <>
          <ol className="appr-path">
            {view.circuit.steps.map((s, i) => (
              <li key={i}>
                <span className="appr-num" aria-hidden="true">{i + 1}</span>
                <span><b>{s.label}</b><small>{s.approvers.join(s.rule === 'tous' ? ' et ' : ' ou ')}</small></span>
              </li>
            ))}
          </ol>
          <p className="risk-mut-hint">
            {SOURCE_NOTE[view.circuit.source]} {view.canConfigure ? <a href={settingsHref}>Modifier qui valide</a> : null}
          </p>
        </>
      ) : view.canConfigure ? (
        <p className="risk-mut-hint">
          Aucun circuit défini : le propriétaire, la direction, le RSSI ou le responsable qualité approuve. <a href={settingsHref}>Choisir qui valide</a>
        </p>
      ) : null}

      {message ? <p className="appr-done" role="status">{message}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}

      {past.length > 0 ? (
        <details className="appr-past">
          <summary>Validations précédentes ({past.length})</summary>
          {past.map((r) => (
            <div key={r.id} className="appr-card">
              <p className="appr-lead">
                <b>{APPROVAL_STATUS_LABEL[r.status]}{r.closedAt ? ` le ${day(r.closedAt)}` : ''}</b>
                <span>Soumis par {r.requestedByName ?? 'un ancien membre'} le {day(r.requestedAt)}.</span>
              </p>
              <Steps request={r} />
            </div>
          ))}
        </details>
      ) : null}
    </div>
  );
}

function waitingSentence(r: ApprovalRequestView): string {
  const step = r.steps.find((s) => s.state === 'en_cours');
  const names = step?.approvers.filter((a) => step.waitingFor.includes(a.userId)).map((a) => a.name) ?? [];
  if (!step || names.length === 0) return 'Validation en cours.';
  const list = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${step.rule === 'tous' ? 'et' : 'ou'} ${names.at(-1)}`;
  return `En attente de ${list}.`;
}

const STATE_LABEL = { faite: 'Validée', passee: 'Passée : l’auteur en est le seul valideur', en_cours: 'En cours', a_venir: 'À venir', refusee: 'Refusée' } as const;

function Steps({ request }: { request: ApprovalRequestView }) {
  return (
    <ol className="appr-steps">
      {request.steps.map((s, i) => {
        const state = s.state === 'en_cours' && request.status !== 'en_cours' ? 'a_venir' : s.state;
        return (
          <li key={i} className={`appr-step is-${state}`}>
            <span className="appr-num" aria-hidden="true">{state === 'faite' ? '✓' : state === 'refusee' ? '×' : i + 1}</span>
            <div>
              <p><b>{s.label}</b> <small>{STATE_LABEL[state]}{s.approvers.length > 1 ? ` · ${APPROVAL_RULE_LABEL[s.rule].toLowerCase()}` : ''}</small></p>
              <ul>
                {s.approvers.map((a) => (
                  <li key={a.userId}>
                    <span className="ds-avatar" aria-hidden="true">{initials(a.name)}</span>
                    <span>
                      {a.name}
                      {a.decision ? <small> · {a.decision === 'approuve' ? 'a validé' : 'a demandé une reprise'}{a.decidedAt ? ` le ${day(a.decidedAt)}` : ''}</small> : null}
                      {a.comment ? <q>{a.comment}</q> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
