/**
 * Lightweight bilingual (FR / EN) dictionary for Toron UI shell & navigation.
 * Controlled via the `toron-locale` cookie (default: `fr`).
 */

export type ToronLocale = 'fr' | 'en';

export function normalizeLocale(raw: string | null | undefined): ToronLocale {
  return raw?.toLowerCase().startsWith('en') ? 'en' : 'fr';
}

export const NAV_LABELS: Record<ToronLocale, Record<string, string>> = {
  fr: {
    group_pilotage: 'Pilotage',
    group_risques: 'Risques',
    group_management: 'Système de management',
    group_qualite: 'Qualité',
    group_systeme: 'Système',
    dashboard: 'Tableau de bord',
    my_work: 'Mon travail',
    analytics: 'Analytique 12 mois',
    calendar: 'Calendrier SMSI',
    frameworks: 'Référentiels',
    controls: 'Contrôles internes',
    obligations: 'Obligations',
    processing: 'Traitements RGPD',
    questionnaires: 'Questionnaires sécurité',
    trust_center: 'Centre de confiance',
    board_report: 'Rapport de direction',
    action_plan: 'Plan d’action',
    risks: 'Registre des risques',
    ebios: 'Ateliers EBIOS RM',
    vulnerabilities: 'Vulnérabilités',
    incidents: 'Incidents',
    continuity: 'Continuité d’activité',
    assets: 'Cartographie des actifs',
    documents: 'Documents',
    evidences: 'Preuves',
    exceptions: 'Dérogations',
    audits: 'Audits internes & PBC',
    suppliers: 'Fournisseurs',
    training: 'Sensibilisation',
    mgmt_review: 'Revue de direction',
    processes: 'Processus',
    nc: 'Non-conformités',
    satisfaction: 'Satisfaction client',
    connectors: 'Connecteurs continus',
    import_excel: 'Importer depuis Excel',
    settings: 'Paramètres',
    account_security: 'Sécurité du compte',
    switch_org: 'Changer d’organisation',
  },
  en: {
    group_pilotage: 'Governance',
    group_risques: 'Risk Management',
    group_management: 'Management System',
    group_qualite: 'Quality (QMS)',
    group_systeme: 'System',
    dashboard: 'Dashboard',
    my_work: 'My Work',
    analytics: '12-Month Analytics',
    calendar: 'ISMS Calendar',
    frameworks: 'Frameworks',
    controls: 'Internal Controls',
    obligations: 'Obligations',
    processing: 'GDPR Processing',
    questionnaires: 'Security Questionnaires',
    trust_center: 'Trust Center',
    board_report: 'Executive Report',
    action_plan: 'Action Plan',
    risks: 'Risk Register',
    ebios: 'EBIOS RM Workshops',
    vulnerabilities: 'Vulnerabilities',
    incidents: 'Incidents',
    continuity: 'Business Continuity',
    assets: 'Asset Inventory',
    documents: 'Policies & Docs',
    evidences: 'Evidence Vault',
    exceptions: 'Exceptions',
    audits: 'Audits & PBC Room',
    suppliers: 'Vendors & Third Parties',
    training: 'Awareness & Training',
    mgmt_review: 'Management Review',
    processes: 'Processes',
    nc: 'Nonconformities',
    satisfaction: 'Customer Satisfaction',
    connectors: 'Continuous Connectors',
    import_excel: 'Import from Excel',
    settings: 'Settings',
    account_security: 'Account Security',
    switch_org: 'Switch Organization',
  },
};

export function tNav(locale: ToronLocale, key: string): string {
  return NAV_LABELS[locale][key] ?? NAV_LABELS.fr[key] ?? key;
}
