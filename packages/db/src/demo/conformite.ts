import type { SupplierAnswers } from '@toron/core';

import type { Person } from './entreprise.ts';

// Processus, fournisseurs, évaluations, audits, écarts et obligations de
// Nullsec Corp. Reformulations maison : aucun texte de norme n'est repris.

type Tone = 'ok' | 'warn' | 'danger' | 'muted';
export interface DemoProcess {
  key: string;
  family: 'management' | 'realisation' | 'support';
  name: string;
  pilot: Person;
  version: string;
  workflow: 'brouillon' | 'relecture' | 'approuve' | 'publie';
  /** Fournisseurs, entrées, activités, sorties, clients. */
  sipoc: readonly [readonly string[], readonly string[], readonly string[], readonly string[], readonly string[]];
  /** [indicateur, mesure, cible, état] */
  kpis: readonly (readonly [string, string, string, Tone])[];
  /** [référentiel, identifiant, mutualisé] */
  covers: readonly (readonly [string, string, boolean])[];
  interactions: readonly (readonly ['←' | '→' | '↔', string])[];
}

/** Valideur : « @pilote », « @rôle » ou une personne. */
export type DemoApprover = '@pilote' | '@direction' | '@rssi' | '@resp_qualite' | Person;
export interface DemoCircuit {
  process?: string;
  documentType?: 'pssi';
  /** [étape, règle, valideurs] */
  steps: readonly (readonly [string, 'un' | 'tous', readonly DemoApprover[]])[];
}

export const APPROVAL_CIRCUITS: readonly DemoCircuit[] = [
  { steps: [['Vérification qualité', 'un', ['@resp_qualite']], ['Approbation', 'un', ['@direction']]] },
  { documentType: 'pssi', steps: [['Revue de sécurité', 'un', ['@rssi']], ['Approbation', 'un', ['@direction']]] },
  { process: 'soc', steps: [['Relecture du pilote', 'un', ['@pilote']], ['Exigences de sécurité', 'un', ['@rssi']], ['Approbation', 'un', ['@direction']]] },
  { process: 'infogerance', steps: [['Relecture technique', 'tous', ['@pilote', 'hugo']], ['Approbation', 'un', ['@direction']]] },
  { process: 'achats', steps: [['Exigences de sécurité', 'un', ['@rssi']], ['Approbation', 'un', ['@direction']]] },
  { process: 'support', steps: [['Vérification qualité', 'un', ['@resp_qualite']], ['Approbation', 'tous', ['@rssi', '@direction']]] },
];

export interface DemoApprovalRequest {
  key: string;
  /** Version de document (« clé:version ») ou fiche processus. */
  version?: string;
  process?: string;
  by: Person;
  on: string;
  steps: readonly (readonly [string, 'un' | 'tous', readonly Person[]])[];
  /** [étape, valideur, jour, commentaire] */
  decisions: readonly (readonly [number, Person, string, string | null])[];
  closedOn?: string;
}

export const APPROVAL_REQUESTS: readonly DemoApprovalRequest[] = [
  {
    key: 'fiche-soc-1.1', version: 'fiche-soc:1.1', by: 'yanis', on: '2026-12-02',
    steps: [['Exigences de sécurité', 'un', ['ines']], ['Approbation', 'un', ['adrien']]],
    decisions: [[0, 'ines', '2026-12-02', 'Les délais d’escalade correspondent au contrat de service.'], [1, 'adrien', '2026-12-03', null]],
    closedOn: '2026-12-03',
  },
  {
    key: 'fournisseurs-1.0', version: 'fournisseurs:1.0', by: 'sofia', on: '2026-12-17',
    steps: [['Exigences de sécurité', 'un', ['ines']], ['Approbation', 'un', ['adrien']]],
    decisions: [[0, 'ines', '2026-12-18', 'Clause de notification d’incident sous 24 heures bien reprise.']],
  },
  {
    key: 'support', process: 'support', by: 'hugo', on: '2026-12-16',
    steps: [['Vérification qualité', 'un', ['sofia']], ['Approbation', 'tous', ['ines', 'adrien']]],
    decisions: [[0, 'sofia', '2026-12-17', null]],
  },
  {
    key: 'achats', process: 'achats', by: 'sofia', on: '2026-12-18',
    steps: [['Exigences de sécurité', 'un', ['ines']], ['Approbation', 'un', ['adrien']]],
    decisions: [],
  },
];

export const PROCESSES: readonly DemoProcess[] = [
  {
    key: 'pilotage', family: 'management', name: 'Pilotage et stratégie', pilot: 'adrien', version: 'v1.2', workflow: 'publie',
    sipoc: [
      ['Associés', 'Comité de sécurité', 'Clients'],
      ['Résultats financiers', 'Registre des risques', 'Enquêtes de satisfaction'],
      ['Fixer les objectifs annuels', 'Arbitrer les moyens', 'Tenir la revue de direction'],
      ['Objectifs chiffrés', 'Décisions et budgets', 'Compte rendu de revue'],
      ['Tous les processus'],
    ],
    kpis: [['Objectifs annuels atteints', '6 sur 8', '7 sur 8', 'warn'], ['Budget consacré à la sécurité', '8,4 %', '8 %', 'ok']],
    covers: [['9001', '§5.1', true], ['9001', '§6.2', true], ['9001', '§9.3', true], ['27001', '§9.3', true]],
    interactions: [['→', 'Amélioration continue'], ['↔', 'Supervision de sécurité 24 h/24']],
  },
  {
    key: 'amelioration', family: 'management', name: 'Amélioration continue', pilot: 'sofia', version: 'v1.1', workflow: 'publie',
    sipoc: [
      ['Tous les processus', 'Auditeur interne', 'Clients'],
      ['Réclamations', 'Constats d’audit', 'Retours d’expérience'],
      ['Enregistrer les écarts', 'Rechercher la cause', 'Suivre les actions', 'Vérifier l’efficacité'],
      ['Actions correctives', 'Bilan trimestriel'],
      ['Direction', 'Pilotes de processus'],
    ],
    kpis: [['Actions correctives closes dans les délais', '82 %', '90 %', 'warn'], ['Écarts rouverts après vérification', '0', '0', 'ok']],
    covers: [['9001', '§10.2', true], ['9001', '§9.2', true], ['27001', '§10.2', true]],
    interactions: [['←', 'Support aux clients'], ['→', 'Pilotage et stratégie']],
  },
  {
    key: 'soc', family: 'realisation', name: 'Supervision de sécurité 24 h/24', pilot: 'yanis', version: 'v1.1', workflow: 'publie',
    sipoc: [
      ['Clients', 'Éditeur de l’agent de détection', 'Service de renseignement sur les menaces'],
      ['Journaux', 'Alertes', 'Indicateurs de compromission'],
      ['Collecter', 'Trier', 'Analyser', 'Contenir', 'Rendre compte'],
      ['Alertes qualifiées', 'Rapport mensuel', 'Compte rendu d’incident'],
      ['Clients', 'Support aux clients'],
    ],
    kpis: [
      ['Alertes critiques prises en compte sous 15 min', '96,8 %', '95 %', 'ok'],
      ['Durée médiane de qualification', '17 min', '20 min', 'ok'],
      ['Part de faux positifs', '41 %', '< 35 %', 'warn'],
    ],
    covers: [['9001', '§8.5', false], ['27001', 'A.8.15', true], ['27001', 'A.8.16', true], ['27001', 'A.5.25', true]],
    interactions: [['↔', 'Infogérance avec Hune'], ['→', 'Support aux clients'], ['←', 'Systèmes d’information internes']],
  },
  {
    key: 'infogerance', family: 'realisation', name: 'Infogérance avec Hune', pilot: 'elodie', version: 'v1.3', workflow: 'publie',
    sipoc: [
      ['Développement de Hune', 'Clients'],
      ['Contrat et fiche d’accès', 'Inventaire du parc', 'Correctifs des éditeurs'],
      ['Déployer les agents', 'Appliquer les correctifs', 'Exécuter les scripts validés', 'Prendre la main à distance'],
      ['Parc à jour', 'Trace des interventions'],
      ['Clients'],
    ],
    kpis: [
      ['Postes à jour sous 14 jours', '93 %', '95 %', 'warn'],
      ['Actions de masse avec double validation', '99,1 %', '100 %', 'danger'],
      ['Disponibilité de Hune', '99,94 %', '99,9 %', 'ok'],
    ],
    covers: [['9001', '§8.5', false], ['27001', 'A.8.32', true], ['27001', 'A.8.19', true]],
    interactions: [['←', 'Développement de Hune'], ['↔', 'Supervision de sécurité 24 h/24']],
  },
  {
    key: 'pentest', family: 'realisation', name: 'Tests d’intrusion et conseil', pilot: 'ines', version: 'v1.0', workflow: 'publie',
    sipoc: [
      ['Commerce', 'Clients'],
      ['Lettre de mission signée', 'Périmètre', 'Comptes de test'],
      ['Préparer', 'Tester', 'Rédiger', 'Relire', 'Restituer'],
      ['Rapport', 'Synthèse pour la direction', 'Contre-visite'],
      ['Clients'],
    ],
    kpis: [['Rapports remis dans les dix jours ouvrés', '87 %', '95 %', 'warn'], ['Clients satisfaits de la restitution', '90 %', '90 %', 'ok']],
    covers: [['9001', '§8.2', false], ['27001', 'A.8.34', true], ['27001', 'A.5.12', true]],
    interactions: [['→', 'Support aux clients'], ['←', 'Pilotage et stratégie']],
  },
  {
    key: 'dev-hune', family: 'realisation', name: 'Développement de Hune', pilot: 'elodie', version: 'v1.1', workflow: 'publie',
    sipoc: [
      ['Clients', 'Support aux clients', 'Chercheurs en sécurité'],
      ['Demandes', 'Anomalies', 'Vulnérabilités signalées'],
      ['Concevoir', 'Développer', 'Relire', 'Tester', 'Signer', 'Déployer par paliers'],
      ['Version signée', 'Notes de version', 'Nomenclature logicielle'],
      ['Infogérance avec Hune'],
    ],
    kpis: [['Livraisons avec retour arrière', '1 sur 38', '< 1 sur 20', 'ok'], ['Vulnérabilités critiques corrigées sous 7 jours', '100 %', '95 %', 'ok']],
    covers: [['9001', '§8.3', false], ['27001', 'A.8.25', true], ['27001', 'A.8.28', true], ['27001', 'A.8.29', true]],
    interactions: [['→', 'Infogérance avec Hune'], ['←', 'Support aux clients']],
  },
  {
    key: 'support', family: 'realisation', name: 'Support aux clients', pilot: 'hugo', version: 'v1.0', workflow: 'relecture',
    sipoc: [
      ['Clients', 'Supervision de sécurité 24 h/24'],
      ['Appels', 'Tickets', 'Alertes à relayer'],
      ['Qualifier', 'Résoudre', 'Transmettre', 'Confirmer avec le client'],
      ['Ticket résolu', 'Fiche de connaissance'],
      ['Clients', 'Amélioration continue'],
    ],
    kpis: [['Première réponse sous 30 min', '91 %', '90 %', 'ok'], ['Tickets résolus au premier contact', '68 %', '70 %', 'warn']],
    covers: [['9001', '§8.7', false], ['9001', '§9.1', true]],
    interactions: [['→', 'Amélioration continue'], ['←', 'Supervision de sécurité 24 h/24']],
  },
  {
    key: 'si-interne', family: 'support', name: 'Systèmes d’information internes', pilot: 'hugo', version: 'v1.2', workflow: 'publie',
    sipoc: [
      ['Hébergeur', 'Centre de données de Lille', 'Éditeurs'],
      ['Demandes d’accès', 'Correctifs', 'Alertes techniques'],
      ['Exploiter', 'Sauvegarder', 'Corriger', 'Administrer les accès'],
      ['Services disponibles', 'Procès-verbaux de restauration'],
      ['Tous les processus'],
    ],
    kpis: [['Disponibilité des services internes', '99,97 %', '99,9 %', 'ok'], ['Correctifs appliqués dans les délais', '91 %', '95 %', 'warn'], ['Tests de restauration réalisés', '3 sur 3', '1 par trimestre', 'ok']],
    covers: [['9001', '§7.1', true], ['27001', 'A.8.13', true], ['27001', 'A.8.8', true], ['27001', 'A.8.2', true]],
    interactions: [['→', 'Supervision de sécurité 24 h/24'], ['→', 'Développement de Hune']],
  },
  {
    key: 'rh', family: 'support', name: 'Ressources humaines', pilot: 'sofia', version: 'v1.0', workflow: 'publie',
    sipoc: [
      ['Pilotes de processus', 'Prestataire de paie'],
      ['Besoins de recrutement', 'Entretiens annuels'],
      ['Recruter', 'Accueillir', 'Former', 'Accompagner les départs'],
      ['Contrat signé', 'Plan de formation', 'Fiche de mouvement'],
      ['Tous les processus'],
    ],
    kpis: [['Salariés à jour de sensibilisation', '95,7 %', '95 %', 'ok'], ['Départs volontaires sur douze mois', '9,8 %', '< 12 %', 'ok']],
    covers: [['9001', '§7.2', true], ['27001', 'A.6.1', true], ['27001', 'A.6.3', true], ['27001', 'A.6.5', true]],
    interactions: [['→', 'Systèmes d’information internes']],
  },
  {
    key: 'achats', family: 'support', name: 'Achats et fournisseurs', pilot: 'sofia', version: 'v0.9', workflow: 'relecture',
    sipoc: [
      ['Demandeurs', 'Fournisseurs'],
      ['Fiche d’achat', 'Questionnaire de sécurité', 'Attestations'],
      ['Classer', 'Évaluer', 'Contractualiser', 'Suivre'],
      ['Contrat avec annexe de sécurité', 'Avis de sécurité'],
      ['Tous les processus'],
    ],
    kpis: [['Fournisseurs critiques évalués depuis moins d’un an', '3 sur 3', '100 %', 'ok'], ['Fournisseurs importants évalués', '3 sur 5', '100 %', 'danger']],
    covers: [['9001', '§8.4', true], ['27001', 'A.5.19', true], ['27001', 'A.5.20', true], ['27001', 'A.5.22', true]],
    interactions: [['→', 'Systèmes d’information internes']],
  },
];

export interface DemoSupplier {
  key: string;
  name: string;
  tier: 't1' | 't2' | 't3';
  services: string;
  data: readonly string[];
  contract: 'a_faire' | 'en_cours' | 'conforme';
  owner: Person;
  nextReview: string;
  /** [date, réponses, note de l'évaluateur] */
  assessments: readonly (readonly [string, SupplierAnswers, string])[];
  /** [nature, intitulé, émise le, valable jusqu'au] */
  attestations: readonly (readonly [string, string, string, string | null])[];
}

const answers = (values: string): SupplierAnswers => {
  const keys = ['gouvernance', 'mfa', 'chiffrement', 'localisation', 'incidents', 'continuite', 'vulnerabilites', 'sous_traitance', 'rgpd', 'reversibilite', 'audit'];
  const map = { o: 'oui', p: 'partiel', n: 'non', x: 'na' } as const;
  return Object.fromEntries(keys.map((k, i) => [k, map[values[i] as keyof typeof map]])) as SupplierAnswers;
};

export const SUPPLIERS: readonly DemoSupplier[] = [
  {
    key: 'brumaire', name: 'Brumaire Cloud', tier: 't1', services: 'Hébergement de la production de Hune et du portail client, stockage objet verrouillé.',
    data: ['Comptes des opérateurs', 'Inventaires des parcs clients', 'Sauvegardes chiffrées'], contract: 'conforme', owner: 'hugo', nextReview: '2027-05-18',
    assessments: [['2026-05-18', answers('ooooooopooo'), 'Dossier complet. La liste des sous-traitants ultérieurs est fournie, mais sans engagement de prévenir avant un changement ; point repris dans l’avenant de juillet.']],
    attestations: [['iso27001', 'Certificat ISO/IEC 27001, périmètre hébergement', '2025-03-02', '2028-03-01'], ['secnumcloud', 'Qualification en cours, offre région Paris', '2026-01-15', null], ['dpa', 'Accord de traitement des données signé', '2026-04-02', null]],
  },
  {
    key: 'germinal', name: 'Germinal Datacenter', tier: 't1', services: 'Hébergement physique de la baie de Lille : hyperviseurs, sauvegarde et site de secours.',
    data: ['Aucune donnée en clair (disques chiffrés)'], contract: 'conforme', owner: 'hugo', nextReview: '2027-05-26',
    assessments: [['2026-05-26', answers('ooxooopooxo'), 'Visite du site le 26 mai : contrôle d’accès, énergie et détection incendie conformes. Pas de test d’intrusion annuel du système de gestion des accès ; engagement obtenu pour 2027.']],
    attestations: [['iso27001', 'Certificat ISO/IEC 27001, centre de données de Lille', '2024-02-10', '2027-02-09'], ['assurance', 'Responsabilité civile professionnelle 2026', '2026-01-01', '2026-12-31']],
  },
  {
    key: 'nivose', name: 'Nivôse Détection', tier: 't1', services: 'Édition de l’agent de détection installé sur les postes et serveurs internes et chez 71 clients.',
    data: ['Télémétrie des postes', 'Noms d’utilisateurs', 'Noms de machines'], contract: 'conforme', owner: 'yanis', nextReview: '2027-06-09',
    assessments: [['2026-06-09', answers('oooopooopoo'), 'Données hébergées en France. Notification des incidents prévue sous 48 heures au contrat ; ramenée à 24 heures par avenant signé le 3 juillet.']],
    attestations: [['iso27001', 'Certificat ISO/IEC 27001, édition et hébergement', '2025-09-22', '2028-09-21'], ['pentest', 'Synthèse du test d’intrusion externe 2026', '2026-04-10', '2027-04-09']],
  },
  {
    key: 'ventose', name: 'Ventôse Télécom', tier: 't2', services: 'Liens internet, réseau entre sites, téléphonie et renvoi du standard.',
    data: ['Numéros appelés', 'Messages vocaux'], contract: 'conforme', owner: 'hugo', nextReview: '2028-03-20',
    assessments: [['2026-03-20', answers('opoooopooop'), 'Portail de gestion protégé par un code à usage unique, sans clé matérielle. Accès de Nullsec Corp limité à deux personnes.']],
    attestations: [['iso27001', 'Certificat ISO/IEC 27001, services aux entreprises', '2024-11-05', '2027-11-04']],
  },
  {
    key: 'prairial', name: 'Prairial Paie', tier: 't2', services: 'Établissement de la paie et déclarations sociales.',
    data: ['Identité', 'Numéro de sécurité sociale', 'Rémunération', 'Coordonnées bancaires'], contract: 'conforme', owner: 'nadia', nextReview: '2028-02-12',
    assessments: [['2026-02-12', answers('oooopoppooo'), 'Réponses cohérentes avec les pièces. Délai de notification à préciser et test de restauration à joindre à la prochaine évaluation.']],
    attestations: [['soc2', 'Rapport de type 2, exercice 2025', '2026-01-28', '2027-01-27'], ['dpa', 'Accord de traitement des données signé', '2026-02-12', null]],
  },
  {
    key: 'fructidor', name: 'Fructidor Sécurité', tier: 't2', services: 'Test d’intrusion externe annuel de Hune et du portail client.',
    data: ['Failles de Hune', 'Schémas d’architecture'], contract: 'conforme', owner: 'elodie', nextReview: '2028-10-05',
    assessments: [['2026-10-05', answers('ooooopoxxoo'), 'Auditeurs nommés au contrat, postes chiffrés, rapport remis par coffre. Continuité sans objet au vu de la prestation ponctuelle, notée partielle.']],
    attestations: [['autre', 'Engagement individuel de confidentialité des trois auditeurs', '2026-10-19', '2029-10-18'], ['assurance', 'Responsabilité civile professionnelle 2026', '2026-01-01', '2026-12-31']],
  },
  {
    key: 'messidor', name: 'Messidor Renseignement', tier: 't2', services: 'Flux de renseignement sur les menaces et surveillance des fuites d’identifiants.',
    data: ['Domaines des clients', 'Adresses électroniques exposées'], contract: 'en_cours', owner: 'yanis', nextReview: '2026-11-30',
    assessments: [], attestations: [],
  },
  {
    key: 'floreal', name: 'Floréal Avocats', tier: 't2', services: 'Conseil juridique : contrats, NIS 2 et protection des données.',
    data: ['Contrats clients', 'Dossiers d’incident'], contract: 'en_cours', owner: 'sofia', nextReview: '2026-12-31',
    assessments: [], attestations: [['autre', 'Secret professionnel, lettre de mission signée', '2026-01-20', null]],
  },
  {
    key: 'pluviose', name: 'Pluviôse Fournitures', tier: 't3', services: 'Fournitures de bureau et mobilier.', data: [], contract: 'conforme', owner: 'sofia', nextReview: '2028-01-15', assessments: [], attestations: [],
  },
  {
    key: 'vendemiaire', name: 'Vendémiaire Entretien', tier: 't3', services: 'Entretien des locaux de Lyon et de Lille, hors zone SOC.', data: [], contract: 'conforme', owner: 'hugo', nextReview: '2028-01-15', assessments: [], attestations: [['assurance', 'Attestation d’assurance 2026', '2026-01-01', '2026-12-31']],
  },
];

/** Demandes envoyées par le portail fournisseur. Seule l'empreinte du jeton est conservée. */
export const SUPPLIER_REQUESTS = [
  {
    key: 'messidor', supplier: 'messidor', contact: 'Service conformité', email: 'conformite@messidor-renseignement.example', due: '2027-01-15', expires: '2027-01-29', status: 'soumise', requestedBy: 'sofia',
    message: 'Dans le cadre de notre certification ISO/IEC 27001, merci de répondre au questionnaire et de joindre vos attestations. Comptez vingt minutes.',
    submittedAt: '2026-12-18T16:42:00+01:00', answers: answers('oooppoonooo'),
    comments: { localisation: 'Données en France. Un outil de traduction, hébergé hors de l’Union, traite des extraits publics sans donnée de client.', incidents: 'Délai contractuel actuel : 72 heures. Nous acceptons 24 heures par avenant.', sous_traitance: 'Liste en cours de mise à jour, disponible en janvier.' },
  },
  {
    key: 'floreal', supplier: 'floreal', contact: 'Secrétariat du cabinet', email: 'secretariat@floreal-avocats.example', due: '2027-01-15', expires: '2027-01-29', status: 'envoyee', requestedBy: 'sofia',
    message: 'Merci de compléter ce questionnaire avant le 15 janvier. Les questions techniques peuvent être transmises à votre prestataire informatique.',
    submittedAt: null, answers: {}, comments: {},
  },
] as const satisfies readonly {
  key: string; supplier: string; contact: string; email: string; due: string; expires: string; status: string; requestedBy: Person;
  message: string; submittedAt: string | null; answers: SupplierAnswers; comments: Record<string, string>;
}[];

type ItemStatus = 'conforme' | 'ecart' | 'non_applicable' | 'a_evaluer';
/** Exigences décrites à la main ; les autres reprennent la mise en œuvre des contrôles qui les couvrent. */
export type ItemOverrides = Readonly<Record<string, readonly [ItemStatus, string]>>;

export const ISO27001_ITEMS: ItemOverrides = {
  '7.1': ['conforme', 'Budget 2026 : 8,4 % des charges de fonctionnement pour la sécurité, une personne à temps plein sur le système de management, temps dédié chiffré pour chaque pilote.'],
  '7.4': ['conforme', 'Plan de communication annexé à la PSSI : qui informe qui, quand et par quel canal, y compris les clients et les autorités en cas d’incident.'],
  'A.5.3': ['conforme', 'La personne qui demande ne décide pas : appliqué aux accès, aux dérogations, aux documents et aux changements. L’auditeur interne n’exerce aucune activité auditée.'],
  'A.5.8': ['conforme', 'Chaque projet comporte une fiche de sécurité validée au lancement et avant la mise en service. Onze fiches ouvertes en 2026.'],
  'A.5.14': ['conforme', 'Liens chiffrés à durée limitée pour les documents confidentiels, coffre dédié pour les rapports, protocole TLP avec les clients et les pairs.'],
  'A.5.19': ['ecart', 'La procédure de sélection et de suivi des fournisseurs est rédigée mais pas encore approuvée. Deux fournisseurs importants sur cinq ne sont pas évalués.'],
  'A.5.22': ['ecart', 'Le suivi annuel est tenu pour les trois fournisseurs critiques. Il manque les points avec Messidor Renseignement et Floréal Avocats.'],
  'A.5.36': ['conforme', 'Contrôles d’application au programme d’audit et revues d’efficacité trimestrielles, résultats présentés en comité de sécurité.'],
  'A.6.5': ['ecart', 'La procédure couvre les salariés mais pas les prestataires : un compte externe est resté actif dix-neuf jours en juillet. Version 1.1 en rédaction.'],
  'A.7.7': ['conforme', 'Verrouillage après cinq minutes, armoires fermées, tournée mensuelle : trois rappels en 2026 sur les trois sites.'],
  'A.8.6': ['conforme', 'Seuils d’alerte à 70 % et 85 % sur le stockage des journaux et les hyperviseurs, projection trimestrielle à douze mois.'],
  'A.8.8': ['ecart', 'Délais tenus pour les failles critiques et élevées, sauf une dérogation en cours. Quatre failles moyennes dépassent quatre-vingt-dix jours à Nantes.'],
  'A.8.11': ['conforme', 'La recette utilise un parc simulé. Les extraits de journaux joints aux tickets sont pseudonymisés par l’outil avant l’envoi.'],
  'A.8.12': ['ecart', 'Clés USB bloquées et liens externes contrôlés, mais aucune détection des envois massifs depuis la messagerie. Règle de corrélation prévue au premier trimestre 2027.'],
  'A.8.14': ['conforme', 'Hébergeur principal et site de Lille avec réplication continue ; bascule éprouvée le 8 octobre 2026.'],
  'A.8.23': ['conforme', 'Résolveur DNS filtrant sur tous les postes, y compris à distance ; catégories malveillantes et domaines récents bloqués.'],
  'A.8.30': ['non_applicable', 'Aucun développement n’est confié à l’extérieur : Hune et les outils internes sont développés par l’équipe de Nantes. À réexaminer si ce choix change.'],
  'A.8.32': ['ecart', 'Le seuil de double validation des actions de masse a été contourné le 11 décembre. Correctif en recette, livraison prévue le 15 janvier 2027 ; mesures compensatoires en place.'],
};

export const RECYF_ITEMS: ItemOverrides = {
  '2.C.1-EI/EE': ['conforme', 'Analyse de conformité tenue dans Toron, revue chaque semestre et après chaque changement de périmètre.'],
  '2.C.2-EI/EE': ['conforme', 'Chaque écart porte une action, un responsable et une échéance ; suivi mensuel en comité de sécurité.'],
  '2.C.3-EI/EE': ['conforme', 'Aucune mesure alternative à ce jour. Les adaptations passeraient par une dérogation motivée.'],
  '3.B.1-EI/EE': ['ecart', 'Exigences de sécurité présentes dans les contrats des fournisseurs critiques, encore absentes de deux contrats importants.'],
  '4.4-EI/EE': ['ecart', 'Départs des salariés maîtrisés ; la fin de mission des prestataires n’est pas encore prévue par la procédure.'],
  '5.B.3-EI/EE': ['ecart', 'Correctifs appliqués dans les délais, sauf sur les commutateurs de Nantes (intervention le 14 janvier).'],
  '5.B.7-EI/EE': ['conforme', 'Inventaire des versions et dates de fin de support tenu à jour par Hune ; alerte six mois avant l’échéance.'],
  '5.B.8-EI/EE': ['conforme', 'Logiciels distribués par un dépôt interne, alimenté depuis les éditeurs avec vérification des signatures.'],
  '5.B.9-EI/EE': ['conforme', 'Deux machines hors support, toutes deux dans le laboratoire isolé ; risque accepté le 10 décembre 2026.'],
};

export const RGPD_ITEMS: ItemOverrides = {
  'Art.5.1': ['conforme', 'Finalités, données et durées fixées pour les huit traitements ; effacement automatique des journaux au bout de douze mois.'],
  'Art.5.2': ['conforme', 'Registre, analyses d’impact, accords de sous-traitance et preuves réunis dans Toron.'],
  'Art.6.1': ['conforme', 'Base légale documentée pour chaque traitement ; mise en balance écrite pour les deux qui reposent sur l’intérêt légitime.'],
  'Art.7': ['conforme', 'Un seul consentement recueilli, pour la lettre d’information : preuve horodatée et lien de retrait dans chaque envoi.'],
  'Art.9': ['conforme', 'Seul l’avis d’aptitude est conservé, sans donnée médicale. Le casier judiciaire est présenté, jamais copié.'],
  'Art.12': ['conforme', 'Notices relues par deux personnes extérieures au service avant publication.'],
  'Art.13': ['ecart', 'Notice destinée aux candidats à compléter : la durée de conservation de deux ans n’y figure pas.'],
  'Art.15': ['conforme', 'Quatre demandes en 2026, dont trois closes en dix-huit jours en moyenne.'],
  'Art.16-17': ['conforme', 'Procédure d’effacement testée en mai, sauvegardes comprises : expiration sous trente-cinq jours.'],
  'Art.18-21': ['conforme', 'Opposition à la prospection prise en compte sous deux jours ouvrés.'],
  'Art.28': ['ecart', 'Accords signés avec les sous-traitants critiques et la paie ; celui de Messidor Renseignement est en négociation.'],
  'Art.33': ['conforme', 'Notification du 20 mai 2026 envoyée en 54 heures. Registre des violations à jour : un cas.'],
  'Art.34': ['conforme', 'Critères de risque élevé intégrés à la procédure d’incident ; aucune communication aux personnes nécessaire en 2026.'],
};

export const ISO9001_ITEMS: ItemOverrides = {
  '4.1': ['conforme', 'Note de contexte commune à la sécurité et à la qualité, revue en janvier.'],
  '4.2': ['conforme', 'Clients, salariés, autorités, assureur et associés : attentes recensées et reliées aux objectifs.'],
  '4.3': ['conforme', 'Quatre activités et trois sites couverts, sans exclusion.'],
  '4.4': ['conforme', 'Dix processus décrits, chacun avec un pilote et des indicateurs.'],
  '5.1': ['conforme', 'Le directeur général rencontre cinq clients par trimestre et en rend compte au comité de direction.'],
  '5.2': ['conforme', 'Politique qualité approuvée le 5 mai 2026, affichée sur les trois sites.'],
  '5.3': ['conforme', 'Rôles définis dans les fiches de processus et l’organigramme.'],
  '6.1': ['conforme', 'Risques et opportunités de chaque processus reliés au registre unique.'],
  '6.2': ['ecart', 'Deux objectifs sur huit ne sont pas atteints à fin novembre : délai de remise des rapports et clôture des actions correctives.'],
  '6.3': ['a_evaluer', ''],
  '7.1': ['conforme', 'Effectif du SOC porté de 21 à 24 personnes en 2026 ; matériel renouvelé tous les quatre ans.'],
  '7.2': ['conforme', 'Matrice de compétences et parcours par métier, binôme de six semaines pour les analystes.'],
  '7.5': ['conforme', 'Documents gérés dans Toron, versions et approbations tracées.'],
  '8.2': ['conforme', 'Périmètre, exclusions et niveau de service confirmés par écrit avant chaque mission.'],
  '8.4': ['ecart', 'Même écart que pour la sécurité : procédure des fournisseurs à approuver, deux évaluations manquantes.'],
  '8.7': ['a_evaluer', ''],
  '9.1': ['conforme', 'Deux enquêtes de recommandation et une enquête de satisfaction en 2026, indicateurs suivis chaque trimestre.'],
  '9.2': ['conforme', 'Audit ciblé des processus Support et Tests d’intrusion en juin 2026.'],
  '9.3': ['conforme', 'Revue tenue le 25 juin et le 18 décembre 2026.'],
  '10.2': ['conforme', 'Cause recherchée pour chaque écart, efficacité vérifiée à trois mois.'],
  '10.3': ['a_evaluer', ''],
};

/** Campagnes d'évaluation, de la plus ancienne à la plus récente pour un même référentiel. */
export const ASSESSMENTS = [
  { key: 'iso-initiale', framework: 'iso27001', scope: 'smsi', label: 'Évaluation initiale — mars 2026', status: 'cloturee', started: '2026-03-02T09:00:00+01:00', closed: '2026-03-27T17:00:00+01:00', assessor: 'ines' },
  { key: 'iso-certification', framework: 'iso27001', scope: 'smsi', label: 'Préparation à la certification — décembre 2026', status: 'en_cours', started: '2026-11-30T09:00:00+01:00', closed: null, assessor: 'ines' },
  { key: 'recyf-2026', framework: 'recyf', scope: 'smsi', label: 'Analyse de conformité NIS 2 — second semestre 2026', status: 'cloturee', started: '2026-11-02T09:00:00+01:00', closed: '2026-11-27T16:30:00+01:00', assessor: 'ines' },
  { key: 'rgpd-2026', framework: 'rgpd', scope: 'smsi', label: 'Bilan annuel RGPD — 2026', status: 'cloturee', started: '2026-11-09T09:00:00+01:00', closed: '2026-11-20T17:00:00+01:00', assessor: 'sofia' },
  { key: 'iso9001-2026', framework: 'iso9001', scope: 'qms', label: 'Autoévaluation qualité — quatrième trimestre 2026', status: 'en_cours', started: '2026-12-01T09:00:00+01:00', closed: null, assessor: 'sofia' },
] as const;

/** Exigences encore en écart lors de l'évaluation initiale de mars, avant la mise en place des contrôles. */
export const ISO27001_MARCH_GAPS: Readonly<Record<string, string>> = {
  '6.2': 'Objectifs énoncés mais sans mesure ni responsable.',
  '7.5': 'Procédures éparpillées entre trois espaces de stockage, sans versions.',
  '9.2': 'Aucun audit interne réalisé.',
  '9.3': 'Aucune revue de direction tenue.',
  'A.5.7': 'Bulletins reçus sans personne chargée de les lire.',
  'A.5.12': 'Aucun niveau de classification.',
  'A.5.13': 'Aucun marquage des documents.',
  'A.5.18': 'Aucune revue des accès.',
  'A.5.19': 'Fournisseurs non classés.',
  'A.5.20': 'Clauses de sécurité dans un contrat sur dix.',
  'A.5.21': 'Aucune vérification des dépendances logicielles.',
  'A.5.22': 'Aucun suivi formalisé.',
  'A.5.24': 'Fiche d’astreinte seulement, sans grille de gravité.',
  'A.5.27': 'Retours d’expérience oraux.',
  'A.5.29': 'Bascule sur Lille jamais essayée.',
  'A.5.30': 'Délais de reprise non définis.',
  'A.6.3': 'Sensibilisation limitée à l’arrivée.',
  'A.6.5': 'Coupure des accès laissée à l’initiative du responsable.',
  'A.8.2': 'Droits d’administration permanents pour onze personnes.',
  'A.8.4': 'Relecture du code recommandée mais non obligatoire.',
  'A.8.8': 'Correctifs appliqués sans délai défini.',
  'A.8.9': 'Configurations modifiées à la main.',
  'A.8.12': 'Aucune mesure.',
  'A.8.13': 'Sauvegardes quotidiennes, restauration jamais testée.',
  'A.8.16': 'Le SOC surveillait les clients mais pas l’entreprise elle-même.',
  'A.8.22': 'Laboratoire de Nantes sur le même réseau que les bureaux.',
  'A.8.25': 'Pas de politique écrite.',
  'A.8.29': 'Tests de sécurité à la demande.',
  'A.8.32': 'Déploiements de Hune sans paliers.',
};

export interface DemoFinding {
  key: string;
  ref: string;
  type: 'conforme' | 'observation' | 'nc_mineure' | 'nc_majeure';
  description: string;
}
export interface DemoAudit {
  key: string;
  title: string;
  framework: string;
  scope: 'smsi' | 'qms';
  status: 'planifie' | 'en_cours' | 'clos';
  planned: string;
  lead: Person | null;
  findings: readonly DemoFinding[];
}

export const AUDITS: readonly DemoAudit[] = [
  {
    key: 'interne-2026', title: 'Audit interne du SMSI — septembre 2026', framework: 'iso27001', scope: 'smsi', status: 'clos', planned: '2026-09-14', lead: 'thomas',
    findings: [
      { key: 'f-cycle', ref: 'A.8.25', type: 'conforme', description: 'Dix livraisons de Hune suivies de la demande à la production : relecture, analyses et signature présentes à chaque fois.' },
      { key: 'f-mfa', ref: 'A.8.5', type: 'conforme', description: 'Vingt-cinq comptes tirés au sort, tous protégés par une clé FIDO2.' },
      { key: 'f-elevation', ref: 'A.8.2', type: 'nc_mineure', description: 'Trois élévations de privilèges sur trente ont duré plus de huit heures ; deux n’avaient pas de numéro de ticket.' },
      { key: 'f-flux', ref: 'A.8.22', type: 'nc_majeure', description: 'Une règle de filtrage oubliée depuis un déménagement permettait au laboratoire de Nantes de joindre le serveur de fichiers interne.' },
      { key: 'f-prestataire', ref: 'A.6.5', type: 'nc_mineure', description: 'Un compte de prestataire est resté actif dix-neuf jours après la fin de mission. La procédure ne traite que les salariés.' },
      { key: 'f-fournisseurs', ref: 'A.5.19', type: 'observation', description: 'La procédure des fournisseurs est appliquée aux trois critiques mais n’est pas écrite. À formaliser avant l’audit de certification.' },
      { key: 'f-journaux', ref: 'A.8.15', type: 'observation', description: 'Deux commutateurs de Nantes n’envoient pas leurs journaux. Impact faible, à corriger avec la mise à jour du micrologiciel.' },
    ],
  },
  {
    key: 'qualite-2026', title: 'Audit ciblé qualité — support et tests d’intrusion', framework: 'iso9001', scope: 'qms', status: 'clos', planned: '2026-06-16', lead: 'thomas',
    findings: [
      { key: 'q-support', ref: '9.1', type: 'conforme', description: 'Quarante tickets examinés : délai de première réponse et confirmation du client présents dans tous les cas.' },
      { key: 'q-delai', ref: '8.2', type: 'nc_mineure', description: 'Cinq rapports sur vingt-deux remis après le délai de dix jours ouvrés, sans que le client ait été prévenu.' },
      { key: 'q-connaissance', ref: '7.5', type: 'observation', description: 'Un quart des fiches de connaissance n’a pas été relu depuis plus d’un an.' },
    ],
  },
  {
    key: 'fournisseurs-2027', title: 'Audit ciblé — chaîne d’approvisionnement', framework: 'recyf', scope: 'smsi', status: 'planifie', planned: '2027-01-25', lead: 'thomas', findings: [],
  },
  {
    key: 'certification-2027', title: 'Audit de certification ISO/IEC 27001 — étape 1', framework: 'iso27001', scope: 'smsi', status: 'planifie', planned: '2027-02-09', lead: null, findings: [],
  },
];

/** Pièces demandées par l'organisme de certification : [code, intitulé, précision, responsable, échéance, statut, preuve, document, réponse, commentaire de l'auditeur]. */
export const PBC_REQUESTS: readonly (readonly [string, string, string, Person, string, 'demandee' | 'en_cours' | 'fournie' | 'validee' | 'rejetee', string | null, string | null, string | null, string | null])[] = [
  ['ISO-01', 'Politique de sécurité approuvée', 'Version en vigueur, avec la preuve de l’approbation par la direction.', 'ines', '2027-01-15', 'validee', null, 'pssi', 'Version 2.0, approuvée le 24 février 2026.', 'Conforme à l’attendu.'],
  ['ISO-02', 'Déclaration d’applicabilité', 'Version datée, avec la justification des exclusions.', 'ines', '2027-01-22', 'en_cours', null, null, null, null],
  ['ISO-03', 'Rapport d’audit interne', 'Rapport complet et suivi des écarts.', 'thomas', '2027-01-15', 'fournie', 'audit-interne', null, 'Rapport de septembre 2026. Trois écarts, dont un vérifié efficace.', null],
  ['ISO-04', 'Compte rendu de la dernière revue de direction', 'Éléments d’entrée, décisions et participants.', 'adrien', '2027-01-15', 'fournie', 'revue-decembre', null, 'Revue du 18 décembre 2026.', null],
  ['ISO-05', 'Preuve d’un test de restauration récent', 'Moins de six mois, avec la durée mesurée.', 'hugo', '2027-01-15', 'validee', 'restauration-t4', null, 'Base Hune restaurée le 21 octobre en 2 h 48.', 'Conforme. Prévoir le procès-verbal du premier trimestre pour l’étape 2.'],
  ['ISO-06', 'Évaluation des fournisseurs importants', 'Tous les fournisseurs des niveaux 1 et 2.', 'sofia', '2027-01-22', 'rejetee', null, null, 'Six évaluations transmises sur huit attendues.', 'Il manque les dossiers de Messidor Renseignement et de Floréal Avocats. Joindre aussi la procédure approuvée.'],
  ['ISO-07', 'Liste des personnes habilitées à la zone SOC', 'Liste nominative et preuve de la dernière revue.', 'hugo', '2027-01-22', 'demandee', null, null, null, null],
];

export interface DemoNonconformity {
  key: string;
  title: string;
  description: string;
  source: 'interne' | 'fournisseur' | 'reclamation_client';
  process: string;
  gravity: 'mineure' | 'majeure' | 'critique';
  cost: string | null;
  immediate: string;
  root: { probleme: string; pourquoi: readonly string[]; cause_racine: string } | null;
  status: 'ouverte' | 'en_traitement' | 'cloturee_a_verifier' | 'efficace' | 'rouverte';
  opened: string;
  detectedBy: Person;
  owner: Person;
  closed: string | null;
  check: string | null;
}

export const NONCONFORMITIES: readonly DemoNonconformity[] = [
  {
    key: 'seuil', title: 'Double validation contournée : 312 postes redémarrés en boucle', source: 'reclamation_client', process: 'infogerance', gravity: 'critique', cost: '18400.00',
    description: 'Quatre clients ont perdu l’usage de 312 postes pendant plus de quatre heures après l’envoi d’un pilote par lots de moins de vingt postes. Voir l’incident du 11 décembre 2026.',
    immediate: 'Pilote précédent rétabli, mises à jour de pilotes suspendues jusqu’au 5 janvier, règle de surveillance ajoutée au SOC, geste commercial d’un mois pour les quatre clients.',
    root: {
      probleme: 'Un opérateur a pu envoyer un pilote à 312 postes sans seconde validation.',
      pourquoi: [
        'Le lot était découpé en dix-sept envois de moins de vingt postes.',
        'Hune compte les postes par envoi et non par opérateur.',
        'La règle a été écrite pour protéger des erreurs de sélection, pas d’un découpage volontaire.',
        'Le découpage était devenu une habitude, car la validation prenait plus d’une heure en journée.',
        'Aucun délai n’était fixé au second valideur et personne ne mesurait l’attente.',
      ],
      cause_racine: 'Un contrôle conçu sans mesurer la contrainte qu’il impose : les équipes l’ont contourné pour tenir leurs délais.',
    },
    status: 'en_traitement', opened: '2026-12-14T11:30:00+01:00', detectedBy: 'yanis', owner: 'elodie', closed: null, check: null,
  },
  {
    key: 'elevation', title: 'Élévations de privilèges sans limite de durée', source: 'interne', process: 'si-interne', gravity: 'mineure', cost: null,
    description: 'Constat de l’audit interne : trois élévations sur trente ont dépassé huit heures, deux n’avaient pas de ticket.',
    immediate: 'Sessions encore ouvertes fermées le jour même, relecture des enregistrements : aucune action anormale.',
    root: {
      probleme: 'Des droits d’administration temporaires restent ouverts.',
      pourquoi: ['Le bastion ne fermait pas les sessions.', 'Le réglage par défaut du produit est sans limite.', 'La politique disait « temporaire » sans donner de durée.'],
      cause_racine: 'Une règle sans valeur mesurable ne peut pas être appliquée par l’outil.',
    },
    status: 'cloturee_a_verifier', opened: '2026-09-15T17:00:00+02:00', detectedBy: 'thomas', owner: 'hugo', closed: '2026-10-09T15:00:00+02:00', check: '2027-01-11',
  },
  {
    key: 'flux', title: 'Flux oublié entre le laboratoire de Nantes et le réseau interne', source: 'interne', process: 'si-interne', gravity: 'majeure', cost: null,
    description: 'Constat de l’audit interne : une règle ouverte pour un déménagement permettait au laboratoire de joindre le serveur de fichiers.',
    immediate: 'Règle supprimée le 18 septembre, journaux des neuf mois précédents analysés : aucun accès depuis le laboratoire.',
    root: {
      probleme: 'Une règle temporaire est restée ouverte neuf mois.',
      pourquoi: ['Elle n’avait pas de date de fin.', 'La demande de changement n’imposait pas de l’indiquer.', 'La revue semestrielle des règles n’avait pas encore eu lieu.'],
      cause_racine: 'Aucune date de fin obligatoire pour une règle temporaire.',
    },
    status: 'efficace', opened: '2026-09-16T18:00:00+02:00', detectedBy: 'thomas', owner: 'hugo', closed: '2026-09-25T12:00:00+02:00', check: '2026-12-16',
  },
  {
    key: 'prestataire', title: 'Compte d’un prestataire resté actif dix-neuf jours', source: 'interne', process: 'rh', gravity: 'mineure', cost: null,
    description: 'La mission s’est terminée le 1er juillet, le compte a été coupé le 20. Aucune connexion pendant cette période.',
    immediate: 'Compte supprimé, vérification des vingt-deux comptes externes : tous rattachés à une mission en cours.',
    root: {
      probleme: 'La fin de mission n’a pas été signalée à l’infrastructure.',
      pourquoi: ['Les ressources humaines ne suivent que les salariés.', 'La procédure ne cite pas les prestataires.', 'Les comptes externes n’avaient pas de date de fin.'],
      cause_racine: 'Le cycle de vie des prestataires n’a pas de responsable désigné.',
    },
    status: 'en_traitement', opened: '2026-07-21T10:00:00+02:00', detectedBy: 'thomas', owner: 'sofia', closed: null, check: null,
  },
  {
    key: 'delai', title: 'Rapports de tests d’intrusion remis en retard', source: 'reclamation_client', process: 'pentest', gravity: 'mineure', cost: '6200.00',
    description: 'Deux clients se sont plaints d’un retard de six et neuf jours ouvrés. L’audit de juin en a relevé cinq sur vingt-deux missions.',
    immediate: 'Appel aux deux clients, remise d’une synthèse provisoire et pénalité contractuelle appliquée.',
    root: {
      probleme: 'La relecture attend la disponibilité d’une seule personne.',
      pourquoi: ['Seule la responsable de la sécurité relisait les rapports.', 'Aucun créneau de relecture n’était réservé au planning.', 'Le modèle de rapport demandait deux jours de mise en forme.'],
      cause_racine: 'La relecture n’est pas comptée dans la charge des missions.',
    },
    status: 'en_traitement', opened: '2026-06-17T14:00:00+02:00', detectedBy: 'sofia', owner: 'ines', closed: null, check: null,
  },
  {
    key: 'cles', title: 'Lot de neuf clés de sécurité défectueuses', source: 'fournisseur', process: 'achats', gravity: 'mineure', cost: '540.00',
    description: 'Neuf clés FIDO2 d’un même lot ne répondaient plus après quatre mois.',
    immediate: 'Clés de secours distribuées, dérogation encadrée pour deux analystes du SOC.',
    root: {
      probleme: 'Plus de clés en panne que de clés en réserve.',
      pourquoi: ['Le lot avait un défaut de soudure reconnu par le fabricant.', 'La réserve était fixée à cinq clés depuis 2024, pour 58 salariés.'],
      cause_racine: 'Le stock de réserve ne suivait pas l’effectif.',
    },
    status: 'efficace', opened: '2026-07-30T09:00:00+02:00', detectedBy: 'yanis', owner: 'hugo', closed: '2026-08-24T17:30:00+02:00', check: '2026-11-24',
  },
];

/** Obligations du catalogue : [clé, responsable, statut, commentaire, échéance]. */
export const OBLIGATIONS: readonly (readonly [string, Person, 'a_evaluer' | 'en_cours' | 'conforme' | 'non_applicable', string | null, string | null])[] = [
  ['nis2_enregistrement', 'ines', 'en_cours', 'Dossier préparé : coordonnées, secteur, adresses IP exposées et contacts d’astreinte. Reste à confirmer par la direction.', '2027-01-31'],
  ['nis2_gouvernance', 'adrien', 'conforme', 'Mesures approuvées en revue de direction, dirigeants formés le 4 mars 2026.', '2027-03-04'],
  ['nis2_mesures', 'ines', 'en_cours', 'Trois écarts ouverts sur le référentiel ReCyF, tous planifiés avant fin mars.', '2027-03-31'],
  ['nis2_chaine', 'sofia', 'en_cours', 'Trois fournisseurs critiques évalués ; deux importants en attente.', '2027-01-29'],
  ['nis2_notification', 'ines', 'conforme', 'Délais tenus en mai et en décembre 2026.', null],
  ['nis2_controle', 'sofia', 'conforme', 'Preuves réunies et à jour, exportables en une heure.', null],
  ['rgpd_registre', 'sofia', 'conforme', 'Huit traitements, revus le 12 novembre 2026.', '2027-11-12'],
  ['rgpd_information', 'sofia', 'en_cours', 'Notice des candidats à compléter.', '2027-01-20'],
  ['rgpd_droits', 'sofia', 'conforme', 'Délai moyen de réponse : dix-huit jours.', null],
  ['rgpd_sous_traitants', 'sofia', 'en_cours', 'Accord de Messidor Renseignement en négociation.', '2027-01-29'],
  ['rgpd_violations', 'sofia', 'conforme', 'Une violation notifiée en 2026, dans les délais.', null],
  ['rgpd_dpo', 'adrien', 'conforme', 'Sofia Brandt désignée le 2 février 2026 et déclarée à la CNIL.', null],
];

/** Obligations propres à l'entreprise : [clé, régime, titre, source, description, responsable, statut, échéance]. */
export const OWN_OBLIGATIONS: readonly (readonly [string, 'sectoriel' | 'contractuel' | 'autre', string, string, string, Person, 'a_evaluer' | 'en_cours' | 'conforme', string | null])[] = [
  ['clients-24h', 'contractuel', 'Prévenir les clients concernés sous 24 heures en cas d’incident', 'Contrats de services managés, annexe de sécurité', 'Clause présente dans onze contrats, appliquée à tous les clients depuis juin 2026.', 'yanis', 'conforme', null],
  ['ia', 'sectoriel', 'Classer les systèmes d’intelligence artificielle et tenir leur documentation', 'Règlement (UE) 2024/1689', 'Quatre systèmes recensés, dont un suspendu avant toute mise en service.', 'ines', 'en_cours', '2027-02-26'],
  ['assurance', 'contractuel', 'Déclarer à l’assureur tout incident majeur sous cinq jours', 'Police cyber 2026, article 7', 'Déclaration de l’incident du 11 décembre faite le 15.', 'adrien', 'conforme', null],
  ['cse', 'autre', 'Consulter le comité social et économique avant tout nouvel outil de surveillance', 'Code du travail, art. L. 2312-38', 'Avis rendus le 19 mars (charte) et le 24 septembre 2026 (supervision des postes).', 'sofia', 'conforme', null],
];

/** Constats de mars pour les exigences dont le contrôle a été écrit plus tard. */
export const ISO27001_MARCH_ITEMS: ItemOverrides = {
  '7.1': ['conforme', 'Budget 2026 voté en janvier, responsable de la sécurité à temps plein.'],
  '7.2': ['ecart', 'Compétences connues des responsables mais non recensées.'],
  '7.3': ['ecart', 'Sensibilisation à l’arrivée, sans rappel annuel.'],
  '7.4': ['ecart', 'Aucun plan de communication écrit.'],
  '10.1': ['ecart', 'Améliorations décidées au fil de l’eau, sans suivi.'],
  '10.2': ['ecart', 'Écarts corrigés sans recherche de cause ni vérification.'],
  'A.5.3': ['conforme', 'Demande et approbation des accès déjà séparées dans l’outil de tickets.'],
  'A.5.8': ['ecart', 'Sécurité abordée en cours de projet, sans fiche dédiée.'],
  'A.5.10': ['ecart', 'Charte en projet, avis du CSE rendu le 19 mars.'],
  'A.5.14': ['conforme', 'Coffre chiffré déjà utilisé pour remettre les rapports.'],
  'A.5.25': ['ecart', 'Qualification laissée à l’appréciation de l’analyste.'],
  'A.5.26': ['ecart', 'Réponse efficace en pratique, sans étapes écrites.'],
  'A.5.28': ['conforme', 'Copie et empreinte des journaux déjà pratiquées par l’équipe de réponse à incident.'],
  'A.5.31': ['ecart', 'Obligations connues du cabinet juridique, sans registre interne.'],
  'A.5.32': ['conforme', 'Licences suivies par la comptabilité, licences libres vérifiées à la construction.'],
  'A.5.33': ['ecart', 'Durées de conservation fixées pour la comptabilité seulement.'],
  'A.5.35': ['ecart', 'Aucun regard indépendant depuis 2024.'],
  'A.5.36': ['ecart', 'Aucun contrôle de l’application des règles.'],
  'A.6.4': ['ecart', 'Règlement intérieur muet sur la sécurité de l’information.'],
  'A.6.7': ['ecart', 'Réseau privé en place, règles de télétravail non écrites.'],
  'A.6.8': ['ecart', 'Signalement par courriel au support, sans délai de réponse.'],
  'A.7.7': ['conforme', 'Verrouillage automatique après cinq minutes et armoires fermées.'],
  'A.7.9': ['ecart', 'Pas de filtre de confidentialité pour les consultants.'],
  'A.7.10': ['ecart', 'Clés USB autorisées sans contrôle.'],
  'A.7.14': ['conforme', 'Disques broyés par un prestataire, certificats conservés.'],
  'A.8.6': ['conforme', 'Seuils d’alerte en place sur le stockage et les hyperviseurs.'],
  'A.8.10': ['ecart', 'Effacement à la demande, sans durée fixée.'],
  'A.8.11': ['conforme', 'Aucune donnée réelle en recette.'],
  'A.8.14': ['conforme', 'Réplication vers Lille active, bascule encore à éprouver.'],
  'A.8.19': ['conforme', 'Installation réservée aux administrateurs.'],
  'A.8.23': ['conforme', 'Résolveur DNS filtrant actif sur tous les postes.'],
  'A.8.26': ['ecart', 'Exigences de sécurité portées par les développeurs, non consignées.'],
  'A.8.27': ['conforme', 'Connexions sortantes et commandes signées dès la conception de Hune.'],
  'A.8.28': ['ecart', 'Bonnes pratiques partagées, sans règle écrite.'],
  'A.8.31': ['conforme', 'Trois environnements séparés depuis 2024.'],
  'A.8.33': ['conforme', 'Parc simulé utilisé pour les essais.'],
  'A.8.34': ['conforme', 'Tests réalisés dans des fenêtres convenues avec le SOC.'],
};
