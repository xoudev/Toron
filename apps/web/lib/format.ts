// Helpers d'affichage partagés par les écrans de données (client + serveur).
// Purs, sans dépendance serveur.


/** Initiales d'un nom pour l'avatar (2 lettres max). */
export function initials(name: string | null | undefined): string {
  if (!name) return '—';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

/** Date AAAA-MM-JJ → JJ/MM/AAAA (tiret insécable non ajouté). */
export function frDate(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

export { refCode, todayParis } from '@toron/core';
