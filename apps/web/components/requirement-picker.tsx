'use client';

import { useMemo, useState } from 'react';

import type { RequirementOption } from '@/lib/requirements';

interface Props {
  requirements: RequirementOption[];
  linkedIds: Set<string>;
  disabled: boolean;
  onToggle: (requirementId: string, next: boolean) => void;
  emptyHint: string;
}

const MAX_UNFILTERED_OPTIONS = 24;

export function RequirementPicker({
  requirements,
  linkedIds,
  disabled,
  onToggle,
  emptyHint,
}: Props) {
  const [filter, setFilter] = useState('');

  const { visible, remainingCount } = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const matched = q
      ? requirements.filter(
          (r) =>
            r.ref.toLowerCase().includes(q) ||
            r.title.toLowerCase().includes(q) ||
            r.frameworkCode.toLowerCase().includes(q) ||
            r.frameworkName.toLowerCase().includes(q),
        )
      : requirements;

    const selected = matched.filter((r) => linkedIds.has(r.id));
    const unselected = matched.filter((r) => !linkedIds.has(r.id));

    if (q) {
      const capped = [...selected, ...unselected].slice(0, 60);
      return { visible: capped, remainingCount: Math.max(0, matched.length - capped.length) };
    }

    const room = Math.max(0, MAX_UNFILTERED_OPTIONS - selected.length);
    const shownUnselected = unselected.slice(0, room);
    return {
      visible: [...selected, ...shownUnselected],
      remainingCount: Math.max(0, unselected.length - shownUnselected.length),
    };
  }, [requirements, linkedIds, filter]);

  if (requirements.length === 0) {
    return <p className="risk-mut-hint">{emptyHint}</p>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="ds-search" style={{ width: '100%' }}>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M16.5 16.5 20.5 20.5" />
        </svg>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filtrer par code ou clause (ex. A.5.15, RECYF, RGPD...)"
          aria-label="Filtrer les exigences"
        />
      </div>

      {visible.length === 0 ? (
        <p className="risk-mut-hint" style={{ margin: 0 }}>Aucune exigence ne correspond à ce filtre.</p>
      ) : (
        <div className="control-link-list" style={{ maxHeight: 220, overflowY: 'auto' }}>
          {visible.map((r) => (
            <label className="control-link-row" key={r.id}>
              <input
                type="checkbox"
                checked={linkedIds.has(r.id)}
                disabled={disabled}
                onChange={(e) => onToggle(r.id, e.target.checked)}
              />
              <span className="ds-id" style={{ flexShrink: 0 }}>
                {r.frameworkCode} {r.ref}
              </span>
              <span style={{ minWidth: 0 }}>{r.title}</span>
            </label>
          ))}
        </div>
      )}

      {remainingCount > 0 ? (
        <p className="risk-mut-hint" style={{ margin: 0 }}>
          + {remainingCount} autre{remainingCount > 1 ? 's' : ''} exigence{remainingCount > 1 ? 's' : ''} : affinez la recherche pour les afficher.
        </p>
      ) : null}
    </div>
  );
}
