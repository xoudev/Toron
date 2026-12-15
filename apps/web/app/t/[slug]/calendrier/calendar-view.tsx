'use client';

import {
  CALENDAR_CATEGORIES,
  CALENDAR_CATEGORY_LABEL,
  addDaysIso,
  type CalendarCategory,
  type CalendarEvent,
} from '@toron/core';
import { useMemo, useState } from 'react';

type Horizon = 'retard' | '30j' | '90j' | 'tous';

function monthLabel(isoDate: string): string {
  const [y, m] = isoDate.split('-');
  const d = new Date(Date.UTC(Number(y), Number(m) - 1, 1));
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}

export function CalendarView({
  slug,
  today,
  events,
}: {
  slug: string;
  today: string;
  events: CalendarEvent[];
}) {
  const [horizon, setHorizon] = useState<Horizon>('90j');
  const [category, setCategory] = useState<string>('toutes');

  const filtered = useMemo(() => {
    const d30 = addDaysIso(today, 30);
    const d90 = addDaysIso(today, 90);
    return events.filter((ev) => {
      if (category !== 'toutes' && ev.category !== category) return false;
      if (horizon === 'retard') return ev.date < today;
      if (horizon === '30j') return ev.date <= d30;
      if (horizon === '90j') return ev.date <= d90;
      return true;
    });
  }, [events, horizon, category, today]);

  const groupedByMonth = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of filtered) {
      const key = ev.date.slice(0, 7);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [filtered]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card ent-bar">
        <div className="ds-tabs" style={{ marginBottom: 0 }} role="tablist" aria-label="Horizon temporel">
          {([
            ['retard', 'En retard'],
            ['30j', '30 prochains jours'],
            ['90j', '90 jours'],
            ['tous', 'Année complète'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={horizon === key}
              className={`ds-tab${horizon === key ? ' is-active' : ''}`}
              onClick={() => setHorizon(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ent-bar-group">
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filtrer par catégorie">
            <option value="toutes">Toutes les catégories</option>
            {CALENDAR_CATEGORIES.map((c: CalendarCategory) => (
              <option key={c} value={c}>{CALENDAR_CATEGORY_LABEL[c]}</option>
            ))}
          </select>
          <a className="btn btn-ghost btn-sm" href={`/t/${slug}/calendrier/ics`}>
            Exporter .ics (Outlook / Google)
          </a>
        </div>
      </div>

      {groupedByMonth.length === 0 ? (
        <div className="card ent-empty">
          <h3>Aucune échéance sur cette période</h3>
          <p>
            Dès que vous planifiez une action, un audit, un exercice PCA/PRA, une preuve ou un SLA de vulnérabilité, l’échéance apparaît ici automatiquement.
          </p>
        </div>
      ) : (
        groupedByMonth.map(([monthKey, items]) => (
          <section key={monthKey} className="card" style={{ overflow: 'hidden' }}>
            <header className="cal-group-head">
              <strong>{monthLabel(`${monthKey}-01`)}</strong>
              <span className="ds-muted" style={{ fontSize: 12 }}>{items.length} échéance{items.length > 1 ? 's' : ''}</span>
            </header>
            <div>
              {items.map((ev) => {
                const overdue = ev.date < today;
                return (
                  <a key={ev.id} href={ev.href} className="cal-row">
                    <span className={`cal-date${overdue ? ' is-overdue' : ''}`}>
                      {ev.date}
                    </span>
                    <span className="badge" style={{ justifySelf: 'start' }}>
                      {CALENDAR_CATEGORY_LABEL[ev.category]}
                    </span>
                    <div>
                      <div className="ds-primary">{ev.title}</div>
                      {ev.subtitle ? <div className="ds-muted" style={{ fontSize: 12 }}>{ev.subtitle}</div> : null}
                    </div>
                    {overdue ? (
                      <span className="badge badge--danger">En retard</span>
                    ) : (
                      <span className="ds-muted" style={{ fontSize: 12 }}>Ouvrir →</span>
                    )}
                  </a>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
