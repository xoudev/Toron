'use client';

import {
  PORTAL_COMMENT_MAX, SUPPLIER_ANSWERS, SUPPLIER_ANSWER_LABEL, type SupplierAnswer,
} from '@toron/core';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { savePortalAction } from './actions';

export interface PortalQuestionItem {
  key: string;
  theme: string;
  label: string;
}

export function PortalForm({
  token,
  questions,
  answers: initialAnswers,
  comments: initialComments,
}: {
  token: string;
  questions: PortalQuestionItem[];
  answers: Record<string, string>;
  comments: Record<string, string>;
}) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<string, string>>(initialAnswers);
  const [comments, setComments] = useState<Record<string, string>>(initialComments);
  const [openComments, setOpenComments] = useState<Set<string>>(() => new Set(Object.keys(initialComments)));
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  const missingCount = questions.filter((q) => !answers[q.key]).length;
  const answered = questions.length - missingCount;

  function save(submit: boolean) {
    setStatus(null);
    start(async () => {
      const r = await savePortalAction(token, { answers, comments, submit });
      if (!r.ok) {
        setStatus({ kind: 'error', text: r.error.message });
        setConfirming(false);
        return;
      }
      if (r.data.submitted) {
        router.refresh();
        return;
      }
      const at = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      setStatus({ kind: 'ok', text: `Brouillon enregistré à ${at}.` });
    });
  }

  function choose(key: string, a: SupplierAnswer) {
    setAnswers((prev) => ({ ...prev, [key]: a }));
    setConfirming(false);
  }

  return (
    <form className="portal-form" onSubmit={(e) => { e.preventDefault(); setConfirming(true); }}>
      {questions.map((q, i) => {
        const head = i === 0 || questions[i - 1]!.theme !== q.theme ? <h2 className="portal-theme">{q.theme}</h2> : null;
        const commentOpen = openComments.has(q.key);
        return (
          <div key={q.key}>
            {head}
            <fieldset className={`portal-question${answers[q.key] ? ' is-answered' : ''}`}>
              <legend><span className="portal-num">{i + 1}</span>{q.label}</legend>
              <div className="sup-answers" role="radiogroup" aria-label={`Réponse à la question ${i + 1}`}>
                {SUPPLIER_ANSWERS.map((a) => (
                  <label key={a}>
                    <input type="radio" name={`q-${q.key}`} value={a} checked={answers[q.key] === a} onChange={() => choose(q.key, a)} />
                    {SUPPLIER_ANSWER_LABEL[a]}
                  </label>
                ))}
              </div>
              {commentOpen ? (
                <label className="field portal-comment">
                  Commentaire (précisions, périmètre, pièces disponibles)
                  <textarea
                    rows={2} maxLength={PORTAL_COMMENT_MAX} value={comments[q.key] ?? ''}
                    onChange={(e) => setComments((prev) => ({ ...prev, [q.key]: e.target.value }))}
                  />
                </label>
              ) : (
                <button type="button" className="portal-add-comment" onClick={() => setOpenComments((prev) => new Set(prev).add(q.key))}>
                  Ajouter un commentaire
                </button>
              )}
            </fieldset>
          </div>
        );
      })}

      <div className="portal-bar" aria-live="polite">
        <span className="portal-progress">
          <span className="portal-progress-track"><span style={{ width: `${questions.length ? Math.round((answered / questions.length) * 100) : 0}%` }} /></span>
          {answered}/{questions.length} réponses
        </span>
        {status ? <span className={status.kind === 'error' ? 'form-error' : 'portal-saved'} role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</span> : null}
        <span className="spacer" />
        {confirming ? (
          <>
            <span className="portal-confirm">Envoyer définitivement vos réponses ?</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)} disabled={pending}>Revoir</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => save(true)} disabled={pending}>{pending ? 'Envoi…' : 'Confirmer l’envoi'}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(false)} disabled={pending}>{pending ? 'Enregistrement…' : 'Enregistrer le brouillon'}</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending || missingCount > 0} title={missingCount > 0 ? 'Répondez à toutes les questions pour envoyer' : undefined}>
              Envoyer mes réponses
            </button>
          </>
        )}
      </div>
    </form>
  );
}
