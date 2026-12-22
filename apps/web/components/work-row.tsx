import { WORK_KIND_META, dueLabel, workUrgency, type WorkItem, type WorkKind, type WorkUrgency } from '@toron/core';

import { frDate } from '@/lib/format';

// Une action ou une non-conformité sans échéance est un manque à corriger ;
// un processus ou un contrôle n'en porte pas par nature.
const DATED_KINDS: ReadonlySet<WorkKind> = new Set(['action', 'nc', 'incident', 'audit']);

export const WORK_TONE: Record<WorkUrgency, string> = {
  en_retard: 'danger',
  cette_semaine: 'warn',
  ce_mois: 'neutral',
  plus_tard: 'neutral',
  sans_echeance: 'muted',
};

export function WorkRow({ slug, today, item }: { slug: string; today: string; item: WorkItem }) {
  return (
    <a href={`/t/${slug}${item.path ?? WORK_KIND_META[item.kind].path}?ouvrir=${item.id}`}>
      <span className="ds-chip">{WORK_KIND_META[item.kind].label}</span>
      <span className="work-title">
        <b>{item.title}</b>
        <small>{item.detail}</small>
      </span>
      {item.due ? (
        <span className={`work-due tone--${WORK_TONE[workUrgency(item.due, today)]}`}>
          {dueLabel(item.due, today)}
          <small>{frDate(item.due)}</small>
        </span>
      ) : DATED_KINDS.has(item.kind) ? (
        <span className="work-due">Échéance à fixer</span>
      ) : <span />}
    </a>
  );
}
