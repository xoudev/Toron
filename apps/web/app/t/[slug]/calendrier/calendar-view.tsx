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
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {([
            ['retard', 'En retard'],
            ['30j', '30 prochains jours'],
            ['90j', '90 jours'],
            ['tous', 'Année complète'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={horizon === key ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
              onClick={() => setHorizon(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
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
        <div className="card" style={{ textAlign: 'center', padding: '40px 24px' }}>
          <h3 style={{ margin: '0 0 8px' }}>Aucune échéance sur cette période</h3>
          <p className="sub" style={{ margin: 0 }}>
            Dès que vous planifiez une action, un audit, un exercice PCA/PRA, une preuve ou un SLA de vulnérabilité, l’échéance apparaît ici automatiquement.
          </p>
        </div>
      ) : (
        groupedByMonth.map(([monthKey, items]) => (
          <section key={monthKey} className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <header style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ textTransform: 'capitalize' }}>{monthLabel(`${monthKey}-01`)}</strong>
              <span className="sub" style={{ fontSize: 12 }}>{items.length} échéance{items.length > 1 ? 's' : ''}</span>
            </header>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {items.map((ev) => {
                const overdue = ev.date < today;
                return (
                  <a
                    key={ev.id}
                    href={ev.href}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '110px 170px 1fr auto',
                      gap: 12,
                      padding: '12px 18px',
                      borderBottom: '1px solid var(--border)',
                      alignItems: 'center',
                      textDecoration: 'none',
                      color: 'inherit',
                    }}
                  >
                    <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: overdue ? '#ff5d73' : undefined }}>
                      {ev.date}
                    </span>
                    <span className="badge" style={{ justifySelf: 'start' }}>
                      {CALENDAR_CATEGORY_LABEL[ev.category]}
                    </span>
                    <div>
                      <div style={{ fontWeight: 500 }}>{ev.title}</div>
                      {ev.subtitle ? <div className="sub" style={{ fontSize: 12 }}>{ev.subtitle}</div> : null}
                    </div>
                    {overdue ? (
                      <span className="badge" style={{ color: '#ff5d73', borderColor: '#ff5d73' }}>En retard</span>
                    ) : (
                      <span className="sub" style={{ fontSize: 12 }}>Ouvrir</span>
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
