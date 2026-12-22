'use client';

import { useState } from 'react';

export interface PriorityItem {
  id: string;
  n: number;
  label: string;
  tag: string;
  href: string;
  tone: 'danger' | 'warn';
}

export function DashboardPriorities({
  items,
  hasData,
}: {
  items: PriorityItem[];
  hasData: boolean;
}) {
  const [filter, setFilter] = useState<'all' | 'danger' | 'warn'>('all');
  const [expanded, setExpanded] = useState(false);

  const criticalCount = items.filter((p) => p.tone === 'danger').length;
  const warnCount = items.filter((p) => p.tone === 'warn').length;
  const filtered =
    filter === 'all' ? items : items.filter((p) => p.tone === filter);
  const visible = expanded ? filtered : filtered.slice(0, 6);
  const remaining = filtered.length - visible.length;

  return (
    <article className="cockpit-panel cockpit-triage">
      <div className="cockpit-panel-head">
        <div className="cockpit-head-title">
          <h2>À surveiller dans l’organisation</h2>
          <span className={`cockpit-count${items.length === 0 ? ' is-zero' : ''}`}>
            {items.length}
          </span>
        </div>

        {items.length > 0 ? (
          <div className="cockpit-tabs" role="tablist" aria-label="Filtrer les priorités">
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              onClick={() => { setFilter('all'); setExpanded(false); }}
            >
              Toutes <span>{items.length}</span>
            </button>
            {criticalCount > 0 ? (
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'danger'}
                onClick={() => { setFilter('danger'); setExpanded(false); }}
              >
                Critiques <span>{criticalCount}</span>
              </button>
            ) : null}
            {warnCount > 0 ? (
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'warn'}
                onClick={() => { setFilter('warn'); setExpanded(false); }}
              >
                Vigilance <span>{warnCount}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {items.length === 0 ? (
        hasData ? (
          <p className="dash-allclear">Aucune échéance dépassée ni point bloquant cette semaine.</p>
        ) : (
          <p className="dash-empty-note">
            Les priorités apparaîtront ici dès que vos risques, actions, preuves et documents seront suivis.
          </p>
        )
      ) : (
        <>
          <ul className="triage-list">
            {visible.map((p) => (
              <li key={p.id}>
                <a className={`triage-row tone--${p.tone}`} href={p.href}>
                  <span className="triage-rail" aria-hidden="true" />
                  <span className="triage-tag">{p.tag}</span>
                  <span className="triage-num mono">{p.n}</span>
                  <span className="triage-label">{p.label}</span>
                  <span className="triage-arrow" aria-hidden="true">→</span>
                </a>
              </li>
            ))}
          </ul>

          {filtered.length > 6 ? (
            <button
              type="button"
              className="triage-more"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded
                ? 'Réduire la liste'
                : `Afficher ${remaining} autre${remaining > 1 ? 's' : ''} priorité${remaining > 1 ? 's' : ''}`}
            </button>
          ) : null}
        </>
      )}
    </article>
  );
}
