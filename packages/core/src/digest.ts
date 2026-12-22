import { workUrgency, type WorkItem } from './work.ts';

/** Heure de Paris à partir de laquelle le récapitulatif du lundi peut partir. */
export const DIGEST_FROM_HOUR = 8;
/** Au-delà, il attend la semaine suivante : personne ne lit ses échéances la nuit. */
export const DIGEST_UNTIL_HOUR = 18;

const PARIS_SLOT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });

/** Le récapitulatif part le lundi en journée, à l'heure de Paris. */
export function digestWindowOpen(now: Date): boolean {
  const parts = PARIS_SLOT.formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  return parts.find((p) => p.type === 'weekday')?.value === 'Mon' && hour >= DIGEST_FROM_HOUR && hour < DIGEST_UNTIL_HOUR;
}

export interface DigestCounts {
  enRetard: number;
  sousSeptJours: number;
}

/** Ce qu'une personne doit traiter, ou null s'il n'y a rien à lui rappeler. */
export function digestCounts(items: readonly WorkItem[], today: string): DigestCounts | null {
  const count = (urgency: string) => items.filter((i) => workUrgency(i.due, today) === urgency).length;
  const counts = { enRetard: count('en_retard'), sousSeptJours: count('cette_semaine') };
  return counts.enRetard + counts.sousSeptJours > 0 ? counts : null;
}
