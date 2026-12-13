// Calendrier annuel SMSI / GRC et export iCalendar (RFC 5545 .ics).
// Agrège toutes les échéances vivantes du système de management sans double saisie.

export const CALENDAR_CATEGORIES = [
  'action',
  'preuve',
  'document',
  'controle',
  'audit',
  'continuite',
  'revue_direction',
  'derogation',
  'vulnerabilite',
  'dsar',
  'formation',
  'fournisseur',
] as const;

export type CalendarCategory = (typeof CALENDAR_CATEGORIES)[number];

export const CALENDAR_CATEGORY_LABEL: Record<CalendarCategory, string> = {
  action: 'Plan d’action',
  preuve: 'Renouvellement preuve',
  document: 'Revue documentaire',
  controle: 'Revue de contrôle',
  audit: 'Audit',
  continuite: 'Exercice PCA / PRA',
  revue_direction: 'Revue de direction',
  derogation: 'Échéance dérogation',
  vulnerabilite: 'SLA Vulnérabilité',
  dsar: 'Délai RGPD (DSAR)',
  formation: 'Sensibilisation',
  fournisseur: 'Revue fournisseur',
};

export interface CalendarEvent {
  id: string;
  date: string; // YYYY-MM-DD
  category: CalendarCategory;
  title: string;
  subtitle?: string;
  href: string;
  urgent?: boolean;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function isoDateToIcsDay(iso: string): string {
  return iso.replace(/-/g, '').slice(0, 8);
}

/** Génère un fichier .ics conforme RFC 5545 importable dans Outlook, Google Calendar, Apple Calendar. */
export function buildIcsCalendar(input: {
  calendarName: string;
  events: readonly CalendarEvent[];
  baseUrl?: string;
  now?: Date;
}): string {
  const stamp = (input.now ?? new Date())
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const origin = (input.baseUrl ?? '').replace(/\/$/, '');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Toron GRC//Calendrier SMSI//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(input.calendarName)}`,
  ];

  for (const ev of input.events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) continue;
    const day = isoDateToIcsDay(ev.date);
    const uid = `${ev.id.replace(/[^a-zA-Z0-9._-]/g, '_')}@toron.local`;
    const summary = `[${CALENDAR_CATEGORY_LABEL[ev.category]}] ${ev.title}`;
    const descParts = [ev.subtitle, origin ? `${origin}${ev.href}` : ev.href].filter(Boolean);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${day}`);
    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    if (descParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join(' — '))}`);
    }
    lines.push(`CATEGORIES:${escapeIcsText(CALENDAR_CATEGORY_LABEL[ev.category])}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
