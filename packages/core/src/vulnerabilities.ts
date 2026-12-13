// Vulnérabilités, tests d'intrusion et remédiation (RSSI / AppSec / SecOps).
// Règles métier pures : SLA par sévérité, conversion CVSS, état des échéances et synthèse.

import { addDaysIso } from './dates.ts';

export const VULNERABILITY_SOURCES = [
  'pentest',
  'scan',
  'audit_code',
  'bug_bounty',
  'cti',
  'fournisseur',
] as const;
export type VulnerabilitySource = (typeof VULNERABILITY_SOURCES)[number];

export const VULNERABILITY_SOURCE_LABEL: Record<VulnerabilitySource, string> = {
  pentest: 'Test d’intrusion',
  scan: 'Scan automatisé',
  audit_code: 'Revue de code / SAST',
  bug_bounty: 'Bug bounty / VDP',
  cti: 'Veille CVE / CERT',
  fournisseur: 'Alerte éditeur',
};

export const VULNERABILITY_SEVERITIES = ['critique', 'elevee', 'moyenne', 'faible', 'info'] as const;
export type VulnerabilitySeverity = (typeof VULNERABILITY_SEVERITIES)[number];

export const VULNERABILITY_SEVERITY_LABEL: Record<VulnerabilitySeverity, string> = {
  critique: 'Critique',
  elevee: 'Élevée',
  moyenne: 'Moyenne',
  faible: 'Faible',
  info: 'Information',
};

export const VULNERABILITY_STATUSES = [
  'ouverte',
  'en_cours',
  'retest',
  'corrigee',
  'acceptee',
  'faux_positif',
] as const;
export type VulnerabilityStatus = (typeof VULNERABILITY_STATUSES)[number];

export const VULNERABILITY_STATUS_LABEL: Record<VulnerabilityStatus, string> = {
  ouverte: 'Ouverte',
  en_cours: 'En cours',
  retest: 'À re-tester',
  corrigee: 'Corrigée',
  acceptee: 'Risque accepté',
  faux_positif: 'Faux positif',
};

/** Délais cibles de remédiation par défaut (en jours calendaires). */
export const VULNERABILITY_SLA_DAYS: Record<VulnerabilitySeverity, number> = {
  critique: 7,
  elevee: 30,
  moyenne: 90,
  faible: 180,
  info: 365,
};

export function isVulnerabilityOpen(status: VulnerabilityStatus): boolean {
  return status === 'ouverte' || status === 'en_cours' || status === 'retest';
}

/** Déduit la sévérité CVSS v3.1/v4 à partir d'un score numérique [0, 10]. */
export function severityFromCvss(score: number | null | undefined): VulnerabilitySeverity {
  if (score === null || score === undefined || !Number.isFinite(score)) return 'moyenne';
  if (score >= 9.0) return 'critique';
  if (score >= 7.0) return 'elevee';
  if (score >= 4.0) return 'moyenne';
  if (score > 0) return 'faible';
  return 'info';
}

export function suggestedVulnerabilityDueDate(detectedAt: string, severity: VulnerabilitySeverity): string {
  return addDaysIso(detectedAt, VULNERABILITY_SLA_DAYS[severity]);
}

export type VulnerabilitySlaState = 'en_retard' | 'bientot' | 'a_temps' | 'clos';

export function vulnerabilitySlaState(
  input: { status: VulnerabilityStatus; dueDate: string | null },
  today: string,
): VulnerabilitySlaState {
  if (!isVulnerabilityOpen(input.status)) return 'clos';
  if (!input.dueDate) return 'a_temps';
  if (input.dueDate < today) return 'en_retard';
  const soonCutoff = addDaysIso(today, 7);
  if (input.dueDate <= soonCutoff) return 'bientot';
  return 'a_temps';
}

export interface VulnerabilitySummary {
  total: number;
  open: number;
  criticalOpen: number;
  highOpen: number;
  overdue: number;
  retestPending: number;
  remediated: number;
}

export function vulnerabilitySummary(
  rows: readonly { severity: VulnerabilitySeverity; status: VulnerabilityStatus; dueDate: string | null }[],
  today: string,
): VulnerabilitySummary {
  let open = 0;
  let criticalOpen = 0;
  let highOpen = 0;
  let overdue = 0;
  let retestPending = 0;
  let remediated = 0;

  for (const r of rows) {
    if (isVulnerabilityOpen(r.status)) {
      open += 1;
      if (r.severity === 'critique') criticalOpen += 1;
      if (r.severity === 'elevee') highOpen += 1;
      if (r.status === 'retest') retestPending += 1;
      if (vulnerabilitySlaState(r, today) === 'en_retard') overdue += 1;
    } else if (r.status === 'corrigee') {
      remediated += 1;
    }
  }

  return {
    total: rows.length,
    open,
    criticalOpen,
    highOpen,
    overdue,
    retestPending,
    remediated,
  };
}
