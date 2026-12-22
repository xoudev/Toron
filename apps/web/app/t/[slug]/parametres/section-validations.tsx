'use client';

import { DOCUMENT_TYPES, DOCUMENT_TYPE_LABEL, approverLabel, type ApprovalStep } from '@toron/core';
import type { ApprovalCircuitRow, ApproverCandidate } from '@toron/db';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { CircuitEditor, type CircuitTargetView } from './circuit-editor';
import type { Viewer } from './parametres-client';

export interface ProcessForCircuit {
  id: string;
  name: string;
  pilotName: string | null;
}

export function SectionValidations({ slug, viewer, circuits, candidates, processes }: {
  slug: string;
  viewer: Viewer;
  circuits: ApprovalCircuitRow[];
  candidates: ApproverCandidate[];
  processes: ProcessForCircuit[];
}) {
  const general = circuits.find((c) => !c.processId && !c.documentType) ?? null;
  const fallback = general ? 'Le circuit par défaut s’appliquera.' : 'La direction, le RSSI ou le responsable qualité approuvera.';
  const processTarget = (p: ProcessForCircuit): CircuitTargetView => ({ processId: p.id, documentType: null, title: p.name, fallback });
  const requested = useSearchParams().get('ouvrir');
  const [editing, setEditing] = useState<CircuitTargetView | null>(() => {
    const p = viewer.canConfigure ? processes.find((x) => x.id === requested) : undefined;
    return p ? processTarget(p) : null;
  });
  const nameOf = (id: string) => candidates.find((c) => c.userId === id)?.name;
  const find = (t: Pick<CircuitTargetView, 'processId' | 'documentType'>) => circuits.find((c) => c.processId === t.processId && c.documentType === t.documentType) ?? null;

  const row = (target: CircuitTargetView, note: string | null) => {
    const own = find(target);
    return (
      <li key={target.processId ?? target.documentType ?? 'defaut'} className="circ-row">
        <div>
          <b>{target.title}</b>
          {note ? <small>{note}</small> : null}
        </div>
        {own ? <Path steps={own.steps} nameOf={nameOf} /> : <span className="circ-inherit">{general ? 'Suit le circuit par défaut' : 'Aucun circuit'}</span>}
        {viewer.canConfigure ? (
          <button type="button" className="btn btn-ghost btn-sm" aria-label={`${own ? 'Modifier' : 'Définir'} qui valide : ${target.title}`} onClick={() => setEditing(target)}>{own ? 'Modifier' : 'Définir'}</button>
        ) : null}
      </li>
    );
  };

  return (
    <>
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Circuit par défaut</h2>
            <p className="hint">
              Il s’applique à tous les documents et processus qui n’ont pas leur propre circuit. Quand un brouillon
              est soumis, chaque valideur est prévenu à son tour et le document est publié à la dernière validation.
            </p>
          </div>
          {viewer.canConfigure ? (
            <button type="button" className={`btn ${general ? 'btn-ghost' : 'btn-primary'} btn-sm`} onClick={() => setEditing({ processId: null, documentType: null, title: 'par défaut', fallback })}>
              {general ? 'Modifier' : 'Définir le circuit'}
            </button>
          ) : null}
        </div>
        {general ? <Path steps={general.steps} nameOf={nameOf} /> : (
          <p className="hint">Pas encore de circuit : le propriétaire, la direction, le RSSI ou le responsable qualité approuve, sans relecture imposée.</p>
        )}
      </article>

      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Par processus</h2>
            <p className="hint">Le circuit d’un processus vaut pour sa fiche et pour tous les documents qui lui sont rattachés.</p>
          </div>
        </div>
        {processes.length > 0 ? (
          <ul className="circ-list">{processes.map((p) => row(processTarget(p), p.pilotName ? `Pilote : ${p.pilotName}` : 'Sans pilote'))}</ul>
        ) : <p className="hint">Aucun processus pour le moment. <a href={`/t/${slug}/processus`}>Décrire un premier processus</a></p>}
      </article>

      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Par type de document</h2>
            <p className="hint">Pour les documents sans circuit de processus : par exemple, la PSSI toujours approuvée par la direction.</p>
          </div>
        </div>
        <ul className="circ-list">
          {DOCUMENT_TYPES.map((t) => row({ processId: null, documentType: t, title: DOCUMENT_TYPE_LABEL[t], fallback }, null))}
        </ul>
        {!viewer.canConfigure ? <p className="hint">Lecture seule : les circuits sont définis par le propriétaire, la direction, le RSSI ou le responsable qualité.</p> : null}
      </article>

      {editing ? (
        <CircuitEditor key={`${editing.processId}${editing.documentType}`} slug={slug} target={editing} circuit={find(editing)} candidates={candidates} onClose={() => setEditing(null)} />
      ) : null}
    </>
  );
}

function Path({ steps, nameOf }: { steps: readonly ApprovalStep[]; nameOf: (id: string) => string | undefined }) {
  return (
    <ol className="circ-path">
      {steps.map((s, i) => (
        <li key={i}>
          <small>{s.label}</small>
          <span>{s.approvers.map((a) => approverLabel(a, nameOf)).join(s.rule === 'tous' ? ' et ' : ' ou ')}</span>
        </li>
      ))}
    </ol>
  );
}
