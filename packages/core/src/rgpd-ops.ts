// RGPD opérationnel : Analyses d'impact (AIPD / DPIA Art. 35) et
// Demandes d'exercice de droits (DSAR Art. 15-22, délai légal 1 mois / 30 jours).

import { addDaysIso } from './dates.ts';

// ── AIPD / DPIA (Art. 35 RGPD) ───────────────────────────────────────────

export const DPIA_STATUSES = ['brouillon', 'en_revue_dpo', 'validee', 'a_revoir'] as const;
export type DpiaStatus = (typeof DPIA_STATUSES)[number];

export const DPIA_STATUS_LABEL: Record<DpiaStatus, string> = {
  brouillon: 'Brouillon',
  en_revue_dpo: 'En revue DPO',
  validee: 'Validée',
  a_revoir: 'À revoir',
};

export const DPIA_RISK_LEVELS = ['faible', 'modere', 'eleve', 'inacceptable'] as const;
export type DpiaRiskLevel = (typeof DPIA_RISK_LEVELS)[number];

export const DPIA_RISK_LEVEL_LABEL: Record<DpiaRiskLevel, string> = {
  faible: 'Faible',
  modere: 'Modéré',
  eleve: 'Élevé (avis CNIL requis)',
  inacceptable: 'Inacceptable',
};

export function dpiaNeedsCnilConsultation(residualRisk: DpiaRiskLevel): boolean {
  return residualRisk === 'eleve' || residualRisk === 'inacceptable';
}

// ── DSAR — Exercice des droits (Art. 15-22 RGPD) ─────────────────────────

export const DSAR_RIGHT_TYPES = [
  'acces',
  'rectification',
  'effacement',
  'limitation',
  'portabilite',
  'opposition',
] as const;
export type DsarRightType = (typeof DSAR_RIGHT_TYPES)[number];

export const DSAR_RIGHT_LABEL: Record<DsarRightType, string> = {
  acces: 'Accès (Art. 15)',
  rectification: 'Rectification (Art. 16)',
  effacement: 'Effacement (Art. 17)',
  limitation: 'Limitation (Art. 18)',
  portabilite: 'Portabilité (Art. 20)',
  opposition: 'Opposition (Art. 21)',
};

export const DSAR_STATUSES = ['recue', 'en_cours', 'cloturee', 'refusee'] as const;
export type DsarStatus = (typeof DSAR_STATUSES)[number];

export const DSAR_STATUS_LABEL: Record<DsarStatus, string> = {
  recue: 'Reçue',
  en_cours: 'En traitement',
  cloturee: 'Clôturée',
  refusee: 'Refusée (motivée)',
};

export const DSAR_LEGAL_DAYS = 30;
export const DSAR_EXTENDED_DAYS = 90;

export function dsarDefaultDueDate(receivedAt: string): string {
  return addDaysIso(receivedAt, DSAR_LEGAL_DAYS);
}

export function dsarEffectiveDueDate(input: { dueAt: string; extendedDueAt?: string | null }): string {
  return input.extendedDueAt || input.dueAt;
}

export function isDsarOpen(status: DsarStatus): boolean {
  return status === 'recue' || status === 'en_cours';
}

export type DsarDeadlineState = 'en_retard' | 'bientot' | 'a_temps' | 'cloturee';

export function dsarDeadlineState(
  input: { status: DsarStatus; dueAt: string; extendedDueAt?: string | null },
  today: string,
): DsarDeadlineState {
  if (!isDsarOpen(input.status)) return 'cloturee';
  const deadline = dsarEffectiveDueDate(input);
  if (deadline < today) return 'en_retard';
  if (deadline <= addDaysIso(today, 7)) return 'bientot';
  return 'a_temps';
}

export function dsarDaysRemaining(deadlineIso: string, todayIso: string): number {
  const a = Date.parse(`${deadlineIso}T00:00:00Z`);
  const b = Date.parse(`${todayIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((a - b) / 86_400_000);
}
