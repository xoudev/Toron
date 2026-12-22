'use client';

import {
  APPROVAL_RULE_LABEL, APPROVER_ROLES, MAX_APPROVAL_STEPS, MAX_STEP_APPROVERS, MEMBERSHIP_ROLE_LABEL, approverKey, approverLabel,
  type ApprovalStep, type ApproverRef, type DocumentType, type MembershipRole,
} from '@toron/core';
import type { ApprovalCircuitRow, ApproverCandidate } from '@toron/db';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { deleteApprovalCircuitAction, saveApprovalCircuitAction } from '../approval-actions';

export interface CircuitTargetView {
  processId: string | null;
  documentType: DocumentType | null;
  title: string;
  /** Ce qui s'appliquera si on supprime ce circuit. */
  fallback: string;
}

/** Départs courants : on choisit, puis on ajuste. */
const PRESETS: { key: string; label: string; steps: ApprovalStep[] }[] = [
  { key: 'pilote-direction', label: 'Pilote, puis direction', steps: [
    { label: 'Relecture', rule: 'un', approvers: [{ kind: 'pilote' }] },
    { label: 'Approbation', rule: 'un', approvers: [{ kind: 'role', role: 'direction' }] },
  ] },
  { key: 'qualite-direction', label: 'Responsable qualité, puis direction', steps: [
    { label: 'Vérification', rule: 'un', approvers: [{ kind: 'role', role: 'resp_qualite' }] },
    { label: 'Approbation', rule: 'un', approvers: [{ kind: 'role', role: 'direction' }] },
  ] },
  { key: 'rssi', label: 'RSSI seul', steps: [{ label: 'Approbation', rule: 'un', approvers: [{ kind: 'role', role: 'rssi' }] }] },
];

const NEW_STEP: ApprovalStep = { label: 'Approbation', rule: 'un', approvers: [] };

export function CircuitEditor({ slug, target, circuit, candidates, onClose }: {
  slug: string;
  target: CircuitTargetView;
  circuit: ApprovalCircuitRow | null;
  candidates: ApproverCandidate[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [steps, setSteps] = useState<ApprovalStep[]>(circuit?.steps ?? PRESETS[0]!.steps);
  const [authorMayApprove, setAuthorMayApprove] = useState(circuit?.authorMayApprove ?? false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const nameOf = (id: string) => candidates.find((c) => c.userId === id)?.name;

  const update = (index: number, patch: Partial<ApprovalStep>) => setSteps((all) => all.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  function move(index: number, by: -1 | 1) {
    setSteps((all) => {
      const next = [...all];
      const [step] = next.splice(index, 1);
      next.splice(index + by, 0, step!);
      return next;
    });
  }
  function submit(fn: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) { setError(res.error.message); return; }
      router.refresh();
      onClose();
    });
  }
  const key = { processId: target.processId, documentType: target.documentType };

  return (
    <Dialog title={`Qui valide : ${target.title}`} onClose={onClose}>
      <div className="circ-presets" role="group" aria-label="Partir d’un modèle">
        <span>Partir de :</span>
        {PRESETS.map((p) => (
          <button key={p.key} type="button" className="ds-chip" onClick={() => setSteps(p.steps)}>{p.label}</button>
        ))}
      </div>

      <ol className="circ-steps">
        {steps.map((s, i) => (
          <li key={i} className="circ-step">
            <span className="appr-num" aria-hidden="true">{i + 1}</span>
            <div className="circ-step-body">
              <div className="circ-step-head">
                <input value={s.label} maxLength={60} aria-label={`Nom de l’étape ${i + 1}`} onChange={(e) => update(i, { label: e.target.value })} />
                <button type="button" className="link-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Monter l’étape ${i + 1}`}>Monter</button>
                <button type="button" className="link-btn" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label={`Descendre l’étape ${i + 1}`}>Descendre</button>
                <button type="button" className="link-btn" disabled={steps.length === 1} onClick={() => setSteps((all) => all.filter((_, x) => x !== i))} aria-label={`Retirer l’étape ${i + 1}`}>Retirer</button>
              </div>
              <div className="circ-approvers">
                {s.approvers.map((a) => (
                  <span key={approverKey(a)} className="circ-approver">
                    <span>{approverLabel(a, nameOf)}{roleNote(a, candidates)}</span>
                    <button type="button" aria-label={`Retirer ${approverLabel(a, nameOf)}`} onClick={() => update(i, { approvers: s.approvers.filter((x) => approverKey(x) !== approverKey(a)) })}>×</button>
                  </span>
                ))}
                {s.approvers.length < MAX_STEP_APPROVERS ? (
                  <ApproverPicker taken={s.approvers} candidates={candidates} step={i + 1} onAdd={(a) => update(i, { approvers: [...s.approvers, a] })} />
                ) : null}
              </div>
              {needsRule(s) ? (
                <div className="circ-rule" role="radiogroup" aria-label={`Règle de l’étape ${i + 1}`}>
                  {(['un', 'tous'] as const).map((rule) => (
                    <label key={rule}><input type="radio" name={`rule-${i}`} checked={s.rule === rule} onChange={() => update(i, { rule })} /> {APPROVAL_RULE_LABEL[rule]}</label>
                  ))}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {steps.length < MAX_APPROVAL_STEPS ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSteps((all) => [...all, NEW_STEP])}>+ Ajouter une étape</button>
      ) : null}

      <label className="circ-author">
        <input type="checkbox" checked={authorMayApprove} onChange={(e) => setAuthorMayApprove(e.target.checked)} />
        <span>
          <b>L’auteur peut valider son propre travail</b>
          <small>Déconseillé : un auditeur attend que quelqu’un d’autre relise. À réserver aux très petites équipes.</small>
        </span>
      </label>

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        {circuit ? (
          <button type="button" className="btn btn-danger-ghost btn-sm" disabled={pending} title={target.fallback} onClick={() => submit(() => deleteApprovalCircuitAction(slug, key))}>
            {target.processId || target.documentType ? 'Revenir au circuit par défaut' : 'Supprimer ce circuit'}
          </button>
        ) : null}
        <span className="spacer" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={pending || steps.some((s) => s.approvers.length === 0 || s.label.trim().length < 2)} onClick={() => submit(() => saveApprovalCircuitAction(slug, { target: key, steps, authorMayApprove }))}>
          {pending ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </Dialog>
  );
}

/** « Un suffit » ou « tous » n'a de sens que si plusieurs personnes peuvent être désignées. */
const needsRule = (s: ApprovalStep) => s.approvers.length > 1 || s.approvers.some((a) => a.kind === 'role');

/** Qui porte ce rôle aujourd'hui : évite de choisir un rôle que personne n'a. */
function roleNote(a: ApproverRef, candidates: readonly ApproverCandidate[]): string {
  if (a.kind !== 'role') return '';
  const holders = candidates.filter((c) => c.role === a.role).map((c) => c.name);
  if (holders.length === 0) return ' (personne n’a ce rôle)';
  return holders.length <= 2 ? ` (${holders.join(', ')})` : ` (${holders.length} personnes)`;
}

function ApproverPicker({ taken, candidates, step, onAdd }: { taken: readonly ApproverRef[]; candidates: readonly ApproverCandidate[]; step: number; onAdd: (a: ApproverRef) => void }) {
  const used = new Set(taken.map(approverKey));
  function choose(value: string) {
    if (value === 'pilote') onAdd({ kind: 'pilote' });
    else if (value.startsWith('role:')) onAdd({ kind: 'role', role: value.slice(5) as MembershipRole });
    else if (value.startsWith('membre:')) onAdd({ kind: 'membre', userId: value.slice(7) });
  }
  return (
    <select value="" aria-label={`Ajouter un valideur à l’étape ${step}`} onChange={(e) => choose(e.target.value)}>
      <option value="">+ Ajouter un valideur…</option>
      <optgroup label="Selon la fonction">
        <option value="pilote" disabled={used.has('pilote')}>Pilote du processus</option>
        {APPROVER_ROLES.map((r) => <option key={r} value={`role:${r}`} disabled={used.has(`role:${r}`)}>{MEMBERSHIP_ROLE_LABEL[r]}</option>)}
      </optgroup>
      <optgroup label="Une personne">
        {candidates.map((c) => <option key={c.userId} value={`membre:${c.userId}`} disabled={used.has(`membre:${c.userId}`)}>{c.name}</option>)}
      </optgroup>
    </select>
  );
}
