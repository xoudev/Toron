/**
 * Règles métier de la gestion documentaire (module 5.6) et catalogue de
 * modèles riches ISO 27001 / ISO 9001 / NIS 2 / RGPD. Pures et testées.
 */

import { canEditModule, modulePermission, type AccessSubject } from './authz.ts';
import type { ProcessFamily, ProcessInteraction, ProcessKpi, ProcessRequirement, Sipoc } from './processes.ts';
import { PROCESS_FAMILY_LABEL, WORKFLOW_LABEL, type ProcessWorkflow } from './processes.ts';

export const DOCUMENT_TYPES = [
  'pssi',
  'politique',
  'procedure',
  'charte',
  'pca_pra',
  'fiche_processus',
  'autre',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Libellé affiché d'un type (registre, fiche, en-tête des exports). */
export const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = {
  pssi: 'PSSI',
  politique: 'Politique',
  procedure: 'Procédure',
  charte: 'Charte',
  pca_pra: 'PCA / PRA',
  fiche_processus: 'Fiche processus',
  autre: 'Autre',
};

export const DOCUMENT_VERSION_STATUSES = ['brouillon', 'en_revue', 'publie'] as const;
export type DocumentVersionStatus = (typeof DOCUMENT_VERSION_STATUSES)[number];

export const DOCUMENT_VERSION_STATUS_LABEL: Record<DocumentVersionStatus, string> = {
  brouillon: 'Brouillon',
  en_revue: 'En approbation',
  publie: 'Publiée',
};

/**
 * RM §5.6 : une version PUBLIÉE est immuable ; seule une version en brouillon
 * peut être modifiée (contenu, statut). Une version « en_revue » est figée
 * en attente d'approbation (ou de retour en brouillon).
 */
export function canEditVersion(status: DocumentVersionStatus): boolean {
  return status === 'brouillon';
}

export function canSubmitForReview(status: DocumentVersionStatus): boolean {
  return status === 'brouillon';
}

export function canApproveVersion(subject: AccessSubject): boolean {
  return canEditModule(subject, 'documents') && canEditModule(subject, 'organisation');
}

/**
 * Prochaine version semver par défaut : incrément mineur pour un nouveau
 * brouillon (2.4 → 2.5) ; « 1.0 » si aucune version. N'impose rien — l'auteur
 * peut saisir une majeure. Tolère l'absence de patch.
 */
export function nextSemver(latest: string | null): string {
  if (!latest) return '1.0';
  const parts = latest.trim().replace(/^v/i, '').split('.');
  const major = Number(parts[0]);
  const minor = Number(parts[1] ?? '0');
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return '1.0';
  return `${major}.${minor + 1}`;
}

/** Une date de revue est dépassée si elle est strictement antérieure à aujourd'hui. */
export function reviewOverdue(reviewDue: Date | null, today: Date): boolean {
  if (!reviewDue) return false;
  const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day(reviewDue) < day(today);
}

// ── Éditeur riche : helpers & catalogue de modèles ISO/SMSI/QMS ────────

export interface DocumentTemplate {
  label: string;
  html: string;
}

export type TemplateCategory = 'smsi' | 'qms' | 'continuite' | 'gouvernance';

export const TEMPLATE_CATEGORY_LABEL: Record<TemplateCategory, string> = {
  smsi: 'SMSI & Sécurité',
  qms: 'Qualité · ISO 9001',
  continuite: 'Continuité & Crise',
  gouvernance: 'Gouvernance & RH',
};

export interface RichDocumentTemplate {
  key: string;
  title: string;
  defaultTitle: string;
  docType: DocumentType;
  category: TemplateCategory;
  normRef: string;
  description: string;
  html: string;
}

const H1 = (t: string): string => `<h1>${t}</h1>`;
const SUB = (t: string): string => `<p><em>${t}</em></p>`;
const CALLOUT = (title: string, body: string): string =>
  `<blockquote><p><strong>${title}</strong><br>${body}</p></blockquote>`;
const WARN_CALLOUT = (title: string, body: string): string =>
  `<blockquote><p><strong>Point d’attention : ${title}</strong><br>${body}</p></blockquote>`;

const REVISION_TABLE =
  '<h2>Historique des révisions</h2>' +
  '<table><thead><tr><th>Version</th><th>Date</th><th>Auteur</th><th>Nature de la modification</th></tr></thead>' +
  '<tbody><tr><td>1.0</td><td>AAAA-MM-JJ</td><td>Rédacteur</td><td>Création initiale et soumission pour approbation.</td></tr></tbody></table>';

const RACI_TABLE =
  '<table><thead><tr><th>Activité / Décision</th><th>Responsable (R)</th><th>Approbateur (A)</th><th>Consulté (C)</th><th>Informé (I)</th></tr></thead>' +
  '<tbody>' +
  '<tr><td>Définition et mise à jour</td><td>RSSI / Resp. Qualité</td><td>Direction</td><td>Pilotes de processus</td><td>Équipes</td></tr>' +
  '<tr><td>Application opérationnelle</td><td>Équipes métier &amp; IT</td><td>Responsable de service</td><td>RSSI / Qualité</td><td>Direction</td></tr>' +
  '<tr><td>Contrôle et revue périodique</td><td>Auditeur interne</td><td>Direction</td><td>Pilotes</td><td>Tous</td></tr>' +
  '</tbody></table>';

export const DOCUMENT_TEMPLATE_CATALOG: readonly RichDocumentTemplate[] = [
  {
    key: 'pssi',
    title: 'PSSI complète',
    defaultTitle: 'Politique de sécurité du système d’information (PSSI)',
    docType: 'pssi',
    category: 'smsi',
    normRef: 'ISO 27001 §5.2 · NIS 2',
    description: 'Engagement direction, objectifs de sécurité, classification, gouvernance et révision annuelle.',
    html:
      H1('Politique de sécurité du système d’information (PSSI)') +
      SUB('Document maîtrisé · Version 1.0 · Classification : Interne') +
      CALLOUT('Engagement de la direction (ISO 27001 §5.2)', 'La direction s’engage à protéger les actifs d’information de l’organisation, à respecter les exigences légales (NIS 2, RGPD) et à allouer les ressources nécessaires à l’amélioration continue du SMSI.') +
      '<h2>1. Objet et périmètre d’application</h2>' +
      '<p>La présente PSSI définit les orientations stratégiques de sécurité de l’information pour l’ensemble des sites, collaborateurs, prestataires et systèmes d’information couverts par le périmètre SMSI.</p>' +
      '<h2>2. Principes directeurs</h2>' +
      '<ul><li><strong>Disponibilité :</strong> garantir la continuité des activités critiques selon les objectifs RTO/RPO définis.</li><li><strong>Intégrité :</strong> prévenir toute altération non autorisée des données métier et financières.</li><li><strong>Confidentialité :</strong> appliquer le principe du moindre privilège et le chiffrement des données sensibles.</li><li><strong>Traçabilité &amp; conformité :</strong> journaliser les accès privilégiés et démontrer la conformité aux référentiels applicables.</li></ul>' +
      '<h2>3. Gouvernance et responsabilités (RACI)</h2>' +
      RACI_TABLE +
      '<h2>4. Gestion des risques et incidents</h2>' +
      '<p>Les risques sont appréciés annuellement selon la méthode EBIOS RM et traités via un plan d’action suivi. Tout incident de sécurité fait l’objet d’une qualification immédiate et, le cas échéant, d’une notification réglementaire (ANSSI 24 h / 72 h / J+30, CNIL 72 h).</p>' +
      '<h2>5. Révision et conformité</h2>' +
      '<p>Cette politique est revue au minimum une fois par an en revue de direction, ou à la suite d’un changement majeur d’organisation ou d’incident significatif.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'politique_qualite',
    title: 'Politique Qualité (ISO 9001)',
    defaultTitle: 'Politique Qualité : Engagement de la direction',
    docType: 'politique',
    category: 'qms',
    normRef: 'ISO 9001 §5.2',
    description: 'Axes stratégiques qualité, orientation client, objectifs mesurables et amélioration continue.',
    html:
      H1('Politique Qualité') +
      SUB('Système de management de la qualité (ISO 9001:2015 §5.2) · Version 1.0') +
      CALLOUT('Déclaration de la direction', 'La satisfaction durable de nos clients et la maîtrise de nos processus opérationnels constituent le socle de notre développement. La direction s’engage à respecter les exigences clients, légales et réglementaires, et à améliorer en continu l’efficacité du SMQ.') +
      '<h2>1. Finalité et contexte stratégique</h2>' +
      '<p>Préciser le positionnement de l’entreprise, les attentes majeures des parties intéressées (clients, partenaires, autorités, collaborateurs) et les enjeux internes/externes retenus.</p>' +
      '<h2>2. Axes et objectifs qualité</h2>' +
      '<table><thead><tr><th>Axe stratégique</th><th>Objectif mesurable</th><th>Indicateur (KPI)</th><th>Cible annuelle</th></tr></thead>' +
      '<tbody>' +
      '<tr><td>Satisfaction client</td><td>Réduire les réclamations et accroître la recommandation</td><td>Score NPS / CSAT</td><td>NPS ≥ +40 · CSAT ≥ 85 %</td></tr>' +
      '<tr><td>Maîtrise opérationnelle</td><td>Garantir la conformité et la ponctualité des livrables</td><td>Taux de conformité (OTIF)</td><td>≥ 98 %</td></tr>' +
      '<tr><td>Amélioration continue</td><td>Traiter les causes racines et éviter la récurrence</td><td>Efficacité CAPA à J+90</td><td>≥ 90 %</td></tr>' +
      '</tbody></table>' +
      '<h2>3. Moyens et implication des équipes</h2>' +
      '<p>Chaque pilote de processus dispose de l’autorité nécessaire pour piloter ses indicateurs, traiter les non-conformités et proposer des actions d’amélioration en revue de direction.</p>' +
      '<h2>4. Diffusion et revue</h2>' +
      '<p>La présente politique est communiquée à l’ensemble du personnel, tenue disponible pour les parties intéressées pertinentes et réévaluée chaque année en revue de direction.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'manuel_qualite',
    title: 'Manuel Qualité / SMQ',
    defaultTitle: 'Manuel Qualité : Système de Management de la Qualité (SMQ)',
    docType: 'politique',
    category: 'qms',
    normRef: 'ISO 9001 §4.3 · §4.4',
    description: 'Présentation du SMQ, périmètre, exclusions justifiées, cartographie processus et pilotage.',
    html:
      H1('Manuel Qualité (SMQ)') +
      SUB('Référentiel ISO 9001:2015 · Version 1.0') +
      '<h2>1. Présentation de l’organisme et périmètre du SMQ</h2>' +
      '<p>Décrire les activités, sites géographiques couverts et l’applicabilité des exigences de la norme ISO 9001:2015 (indiquer et justifier toute exigence non applicable, par exemple §8.3 Conception et développement si sans objet).</p>' +
      '<h2>2. Parties intéressées et attentes</h2>' +
      '<table><thead><tr><th>Partie intéressée</th><th>Attentes principales</th><th>Mode de suivi</th></tr></thead>' +
      '<tbody>' +
      '<tr><td>Clients</td><td>Qualité conforme, respect des délais, réactivité en cas d’aléa</td><td>Enquêtes NPS/CSAT, suivi des réclamations</td></tr>' +
      '<tr><td>Collaborateurs</td><td>Clarté des rôles, sécurité au travail, montée en compétences</td><td>Entretiens annuels, plan de formation</td></tr>' +
      '<tr><td>Fournisseurs critiques</td><td>Relations pérennes, cahiers des charges clairs</td><td>Évaluations annuelles, audits fournisseurs</td></tr>' +
      '</tbody></table>' +
      '<h2>3. Approche processus (ISO 9001 §4.4)</h2>' +
      '<ul><li><strong>Processus de Management :</strong> Pilotage stratégique, Amélioration continue &amp; Revue de direction.</li><li><strong>Processus de Réalisation :</strong> Commerce / Prise de commande, Production / Prestation, Livraison &amp; SAV.</li><li><strong>Processus Support :</strong> Ressources humaines, Achats &amp; Fournisseurs, Systèmes d’information.</li></ul>' +
      '<h2>4. Maîtrise documentaire et amélioration</h2>' +
      '<p>Les informations documentées sont versionnées, approuvées avant diffusion et revues périodiquement dans Toron. Les écarts sont traités par analyse de cause racine (5 Pourquoi) et vérification d’efficacité à J+90.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'fiche_processus',
    title: 'Fiche d’identité processus (SIPOC)',
    defaultTitle: 'Fiche d’identité processus : [Nom du processus]',
    docType: 'fiche_processus',
    category: 'qms',
    normRef: 'ISO 9001 §4.4',
    description: 'Finalité, pilote, tableau SIPOC complet, indicateurs de performance, risques et interactions.',
    html:
      H1('Fiche d’identité processus') +
      SUB('Famille : Réalisation · Pilote : À désigner · Version 1.0') +
      '<h2>1. Finalité et domaine d’application</h2>' +
      '<p>Décrire la valeur ajoutée du processus, son déclencheur initial et son livrable final.</p>' +
      '<h2>2. Cartouche SIPOC</h2>' +
      '<table><thead><tr><th>Fournisseurs (S)</th><th>Entrées (I)</th><th>Activités clés (P)</th><th>Sorties (O)</th><th>Clients (C)</th></tr></thead>' +
      '<tbody><tr><td>Client / Processus amont</td><td>Commande, cahier des charges</td><td>1. Réception &amp; contrôle<br>2. Exécution<br>3. Vérification qualité</td><td>Livrable conforme, enregistrement</td><td>Client final / Processus aval</td></tr></tbody></table>' +
      '<h2>3. Indicateurs de performance (KPI)</h2>' +
      '<table><thead><tr><th>Indicateur</th><th>Méthode de calcul</th><th>Fréquence</th><th>Cible</th></tr></thead>' +
      '<tbody><tr><td>Taux de conformité</td><td>Livrables sans réserve / total livrables</td><td>Mensuelle</td><td>≥ 98 %</td></tr><tr><td>Respect des délais</td><td>Livraisons à l’heure / total</td><td>Mensuelle</td><td>≥ 95 %</td></tr></tbody></table>' +
      '<h2>4. Ressources, risques et documents associés</h2>' +
      '<ul><li><strong>Ressources &amp; compétences :</strong> équipes qualifiées, outils SI, équipements contrôlés.</li><li><strong>Risques &amp; opportunités :</strong> reliés au registre des risques Toron.</li><li><strong>Documents liés :</strong> procédures et modes opératoires rattachés.</li></ul>' +
      REVISION_TABLE,
  },
  {
    key: 'procedure',
    title: 'Procédure opérationnelle normalisée',
    defaultTitle: 'Procédure : [Intitulé de la procédure]',
    docType: 'procedure',
    category: 'qms',
    normRef: 'ISO 9001 §7.5 · ISO 27001',
    description: 'Structure complète : objet, acteurs, étapes séquentielles, RACI, preuves et indicateurs.',
    html:
      H1('Procédure opérationnelle') +
      SUB('Version 1.0 · Processus rattaché : À préciser') +
      '<h2>1. Objet et champ d’application</h2>' +
      '<p>Préciser l’objectif de la procédure, les équipes concernées et les éventuelles exclusions.</p>' +
      '<h2>2. Rôles et responsabilités</h2>' +
      RACI_TABLE +
      '<h2>3. Déroulement détaillé</h2>' +
      '<ol><li><strong>Déclenchement :</strong> identifier l’événement d’entrée et les données nécessaires.</li><li><strong>Exécution :</strong> décrire les opérations pas à pas et les règles de décision.</li><li><strong>Contrôle :</strong> points de vérification obligatoires avant validation.</li><li><strong>Clôture &amp; archivage :</strong> enregistrement des preuves dans Toron.</li></ol>' +
      '<h2>4. Enregistrements et preuves attendues</h2>' +
      '<ul><li>Compte-rendu horodaté ou ticket validé.</li><li>Preuve déposée au coffre de preuves (empreinte SHA-256).</li></ul>' +
      REVISION_TABLE,
  },
  {
    key: 'mode_operatoire',
    title: 'Mode opératoire / Instruction terrain',
    defaultTitle: 'Mode opératoire : [Tâche opérationnelle]',
    docType: 'procedure',
    category: 'qms',
    normRef: 'ISO 9001 §8.5.1',
    description: 'Guide pratique terrain : prérequis, sécurité, étapes pas-à-pas, points de contrôle et anomalies.',
    html:
      H1('Mode opératoire') +
      SUB('Instruction de travail · Version 1.0') +
      WARN_CALLOUT('Prérequis &amp; sécurité avant démarrage', 'Vérifier les habilitations, les équipements requis et la version en vigueur du mode opératoire avant d’exécuter la tâche.') +
      '<h2>1. Prérequis et outils</h2>' +
      '<ul><li>Accès applicatif ou poste habilité.</li><li>Fiches de contrôle / consommables conformes.</li></ul>' +
      '<h2>2. Étapes d’exécution</h2>' +
      '<table><thead><tr><th>Étape</th><th>Action à réaliser</th><th>Point de contrôle critique</th></tr></thead>' +
      '<tbody>' +
      '<tr><td>01</td><td>Préparer et vérifier les données / pièces en entrée</td><td>Référence et quantité conformes</td></tr>' +
      '<tr><td>02</td><td>Exécuter l’opération standard</td><td>Paramètres dans les tolérances définies</td></tr>' +
      '<tr><td>03</td><td>Valider et enregistrer la réalisation</td><td>Horodatage et visa opérateur</td></tr>' +
      '</tbody></table>' +
      '<h2>3. Conduite à tenir en cas d’anomalie</h2>' +
      '<p>En cas d’écart constaté : isoler le lot ou suspendre l’opération, alerter immédiatement le responsable d’équipe et ouvrir une non-conformité dans Toron.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'procedure_nc_capa',
    title: 'Procédure Non-conformités & CAPA',
    defaultTitle: 'Procédure de maîtrise des non-conformités et actions correctives (CAPA)',
    docType: 'procedure',
    category: 'qms',
    normRef: 'ISO 9001 §8.7 · §10.2',
    description: 'Détection, isolement, analyse 5 Pourquoi, plan CAPA et vérification d’efficacité à J+90.',
    html:
      H1('Procédure de gestion des non-conformités et CAPA') +
      SUB('ISO 9001 §8.7 &amp; §10.2 · Version 1.0') +
      '<h2>1. Détection et enregistrement</h2>' +
      '<p>Tout écart interne, fournisseur ou réclamation client est enregistré dans le module Non-conformités de Toron avec sa gravité (Mineure, Majeure, Critique) et le processus impacté.</p>' +
      '<h2>2. Traitement curatif immédiat</h2>' +
      '<p>Isoler immédiatement le produit ou service non conforme afin d’éviter toute livraison ou propagation au client.</p>' +
      '<h2>3. Analyse de cause racine (5 Pourquoi)</h2>' +
      '<p>Pour toute non-conformité majeure, critique ou récurrente, le pilote anime une analyse 5 Pourquoi documentée jusqu’à la cause organisationnelle ou technique profonde.</p>' +
      '<h2>4. Plan d’actions correctives et vérification d’efficacité (J+90)</h2>' +
      '<ol><li>Créer les actions correctives dans le plan d’action commun avec responsable et échéance.</li><li>Clôturer la non-conformité une fois les actions soldées.</li><li>Vérifier l’absence de récurrence à J+90 pour confirmer l’efficacité (ou rouvrir la NC en cas d’échec).</li></ol>' +
      REVISION_TABLE,
  },
  {
    key: 'procedure_incidents_nis2',
    title: 'Procédure Incidents & Notification NIS 2',
    defaultTitle: 'Procédure de gestion des incidents de sécurité et notification NIS 2 / RGPD',
    docType: 'procedure',
    category: 'smsi',
    normRef: 'ISO 27001 A.5.24 à A.5.28 · NIS 2 Art. 23 · RGPD Art. 33',
    description: 'Détection, qualification, chronologie ANSSI 24h/72h/J+30, volet CNIL 72h et RETEX.',
    html:
      H1('Procédure de gestion des incidents et notification réglementaire') +
      SUB('NIS 2 Art. 23 · RGPD Art. 33 · ISO 27001 A.5.24 · Version 1.0') +
      WARN_CALLOUT('Délais légaux impératifs', 'Dès la qualification d’un incident important : alerte précoce ANSSI sous 24 h, notification complète sous 72 h (et CNIL sous 72 h en cas de violation de données personnelles), rapport final sous 1 mois (J+30).') +
      '<h2>1. Détection et escalade</h2>' +
      '<p>Tout collaborateur ou outil de supervision (SIEM/EDR) signale sans délai tout événement suspect au RSSI via le module Incidents de Toron.</p>' +
      '<h2>2. Chronologie et seuils de notification</h2>' +
      '<table><thead><tr><th>Échéance</th><th>Autorité</th><th>Livrable attendu</th><th>Responsable</th></tr></thead>' +
      '<tbody>' +
      '<tr><td>≤ 24 h</td><td>ANSSI / CSIRT</td><td>Alerte précoce (soupçon malveillance, impact transfrontalier)</td><td>RSSI</td></tr>' +
      '<tr><td>≤ 72 h</td><td>ANSSI &amp; CNIL (si DCP)</td><td>Évaluation initiale de gravité, indicateurs de compromission, mesures prises</td><td>RSSI / DPO</td></tr>' +
      '<tr><td>≤ J+30</td><td>ANSSI</td><td>Rapport final : causes racines, impact mesuré, actions préventives</td><td>RSSI / Direction</td></tr>' +
      '</tbody></table>' +
      '<h2>3. Confinement, éradication et RETEX</h2>' +
      '<p>Chaque incident clôturé donne lieu à un retour d’expérience documenté et à la mise à jour du registre des risques et des contrôles.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'pca_pra',
    title: 'Plan de continuité & reprise (PCA / PRA)',
    defaultTitle: 'Plan de continuité et de reprise d’activité (PCA / PRA)',
    docType: 'pca_pra',
    category: 'continuite',
    normRef: 'ISO 27001 A.5.29 à A.5.30 · ISO 22301 · NIS 2',
    description: 'Activités critiques, objectifs DMIA/RTO et PDMA/RPO, cellule de crise, bascule et tests annuels.',
    html:
      H1('Plan de continuité et de reprise d’activité (PCA / PRA)') +
      SUB('Version 1.0 · Testé annuellement') +
      '<h2>1. Contexte et activités critiques couvertes</h2>' +
      '<table><thead><tr><th>Activité critique</th><th>Criticité</th><th>DMIA (RTO)</th><th>PDMA (RPO)</th><th>Mode dégradé</th></tr></thead>' +
      '<tbody>' +
      '<tr><td>Production / Exploitation cœur</td><td>Vitale</td><td>8 h</td><td>1 h</td><td>Procédure papier / secours local</td></tr>' +
      '<tr><td>Échanges clients &amp; facturation</td><td>Forte</td><td>24 h</td><td>4 h</td><td>Bascule site secondaire</td></tr>' +
      '</tbody></table>' +
      '<h2>2. Scénarios de sinistre majeurs</h2>' +
      '<ul><li>Cyberattaque de type rançongiciel ou compromission d’infrastructure.</li><li>Indisponibilité prolongée d’un site physique ou d’un hébergeur cloud.</li><li>Défaillance d’un fournisseur critique de rang 1.</li></ul>' +
      '<h2>3. Procédures de déclenchement et de reprise</h2>' +
      '<ol><li>Activation de la cellule de crise par la direction / RSSI.</li><li>Bascule en mode dégradé et communication aux équipes et clients.</li><li>Restauration technique depuis les sauvegardes immuables et vérification d’intégrité.</li><li>Retour progressif à la normale et clôture de crise.</li></ol>' +
      '<h2>4. Programme d’exercices</h2>' +
      '<p>Des exercices (tests de restauration, exercices sur table, tests de bascule) sont conduits chaque année et consignés dans le module Continuité d’activité de Toron.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'politique_sauvegardes',
    title: 'Politique de sauvegarde & restauration',
    defaultTitle: 'Politique de sauvegarde et de tests de restauration',
    docType: 'politique',
    category: 'continuite',
    normRef: 'ISO 27001 A.8.13 · NIS 2',
    description: 'Règle 3-2-1-1-0, chiffrement, immutabilité hors-ligne, rétention et tests trimestriels.',
    html:
      H1('Politique de sauvegarde et de restauration') +
      SUB('ISO 27001 A.8.13 · Version 1.0') +
      CALLOUT('Règle d’architecture 3-2-1-1-0', '3 copies des données, sur 2 supports distincts, dont 1 copie externalisée, 1 copie immuable ou hors-ligne (air-gap), et 0 erreur lors des tests de restauration.') +
      '<h2>1. Plan de sauvegarde par classe d’actifs</h2>' +
      '<table><thead><tr><th>Actif / Base</th><th>Fréquence</th><th>Rétention</th><th>Immutabilité</th><th>Test restauration</th></tr></thead>' +
      '<tbody>' +
      '<tr><td>Bases de données production</td><td>Quotidienne + WAL continu</td><td>30 j + 12 mois mensuels</td><td>Oui (WORM / S3 Object Lock)</td><td>Trimestriel</td></tr>' +
      '<tr><td>Configurations infra &amp; secrets</td><td>À chaque changement</td><td>90 jours</td><td>Oui (chiffrée)</td><td>Semestriel</td></tr>' +
      '</tbody></table>' +
      '<h2>2. Chiffrement et séparation des accès</h2>' +
      '<p>Les sauvegardes sont chiffrées en transit et au repos (AES-256). Les comptes d’administration de la plateforme de sauvegarde sont strictement séparés de l’annuaire principal (MFA obligatoire).</p>' +
      '<h2>3. Preuves de test</h2>' +
      '<p>Chaque test de restauration mesure le temps effectif de reprise (comparé au RTO) et fait l’objet d’un PV déposé dans le coffre de preuves Toron.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'politique_acces',
    title: 'Politique de contrôle d’accès & MFA',
    defaultTitle: 'Politique de gestion des identités, accès et authentification',
    docType: 'politique',
    category: 'smsi',
    normRef: 'ISO 27001 A.5.15 à A.5.18 · A.8.5 · NIS 2',
    description: 'Moindre privilège, cycle JML (arrivée/mobilité/départ), MFA obligatoire et revues d’accès.',
    html:
      H1('Politique de gestion des identités et des accès') +
      SUB('ISO 27001 A.5.15 à A.5.18 &amp; A.8.5 · Version 1.0') +
      '<h2>1. Principes fondamentaux</h2>' +
      '<ul><li><strong>Comptes nominatifs :</strong> aucun compte partagé en production ; toute exception fait l’objet d’une dérogation approuvée.</li><li><strong>Moindre privilège :</strong> les droits sont attribués strictement selon le rôle métier.</li><li><strong>Authentification forte (MFA) :</strong> obligatoire sur tous les accès distants (VPN, cloud, messagerie) et sur 100 % des comptes d’administration.</li></ul>' +
      '<h2>2. Cycle de vie des comptes (Arrivée / Mobilité / Départ)</h2>' +
      '<ol><li><strong>Arrivée :</strong> création sur demande RH validée par le manager.</li><li><strong>Mobilité :</strong> révocation des anciens droits sous 5 jours ouvrés.</li><li><strong>Départ :</strong> désactivation immédiate des accès le jour du départ (et dans l’heure en cas de départ sensible).</li></ol>' +
      '<h2>3. Revues périodiques</h2>' +
      '<p>Les comptes à privilèges sont revus chaque trimestre et l’ensemble des comptes applicatifs chaque semestre. L’attestation de revue est déposée dans Toron.</p>' +
      REVISION_TABLE,
  },
  {
    key: 'charte',
    title: 'Charte informatique & sécurité',
    defaultTitle: 'Charte d’utilisation sécurisée des ressources informatiques',
    docType: 'charte',
    category: 'gouvernance',
    normRef: 'ISO 27001 A.5.10 · A.6.2',
    description: 'Règles d’usage poste/messagerie/télétravail, confidentialité, signalement et engagement signé.',
    html:
      H1('Charte d’utilisation des systèmes d’information') +
      SUB('Opposable à tous les utilisateurs · Version 1.0') +
      '<h2>1. Préambule</h2>' +
      '<p>La présente charte définit les règles d’utilisation sécurisée et responsable des équipements, comptes, messageries et données mis à disposition par l’organisation.</p>' +
      '<h2>2. Règles essentielles au quotidien</h2>' +
      '<ul><li>Verrouiller systématiquement sa session dès que l’on quitte son poste de travail.</li><li>Ne jamais partager ses mots de passe ni ses codes de double authentification.</li><li>Utiliser exclusivement les outils approuvés par l’organisation pour stocker ou partager des données professionnelles (pas d’IA publique non autorisée avec des données confidentielles).</li><li>Signaler immédiatement tout e-mail suspect (hameçonnage), perte ou vol de matériel.</li></ul>' +
      '<h2>3. Télétravail et mobilité</h2>' +
      '<p>Le raccordement depuis l’extérieur s’effectue exclusivement via les dispositifs sécurisés (VPN / MFA) sur des réseaux maîtrisés, avec filtre de confidentialité dans les lieux publics.</p>' +
      '<h2>4. Engagement et prise de connaissance</h2>' +
      '<p>La prise de connaissance de cette charte est tracée individuellement dans Toron (« Lecture obligatoire ») à chaque publication de version majeure.</p>' +
      REVISION_TABLE,
  },
];

export function templateCatalogByKey(key: string): RichDocumentTemplate | null {
  return DOCUMENT_TEMPLATE_CATALOG.find((t) => t.key === key) ?? null;
}

export const DOCUMENT_TEMPLATES: Record<DocumentType, DocumentTemplate> = {
  pssi: { label: 'PSSI', html: DOCUMENT_TEMPLATE_CATALOG.find((t) => t.key === 'pssi')!.html },
  politique: { label: 'Politique', html: DOCUMENT_TEMPLATE_CATALOG.find((t) => t.key === 'politique_qualite')!.html },
  procedure: { label: 'Procédure', html: DOCUMENT_TEMPLATE_CATALOG.find((t) => t.key === 'procedure')!.html },
  charte: { label: 'Charte', html: DOCUMENT_TEMPLATE_CATALOG.find((t) => t.key === 'charte')!.html },
  pca_pra: { label: 'PCA / PRA', html: DOCUMENT_TEMPLATE_CATALOG.find((t) => t.key === 'pca_pra')!.html },
  fiche_processus: { label: 'Fiche processus', html: DOCUMENT_TEMPLATE_CATALOG.find((t) => t.key === 'fiche_processus')!.html },
  autre: {
    label: 'Document',
    html:
      H1('Titre du document') +
      SUB('Version 1.0') +
      '<h2>1. Objet</h2><p>Rédigez le contexte et la finalité de ce document.</p>' +
      '<h2>2. Contenu</h2><p>Développez les règles, procédures ou enregistrements attendus.</p>' +
      REVISION_TABLE,
  },
};

/** Le modèle HTML de départ pour un type de document (ou une clé de catalogue). */
export function documentTemplate(typeOrKey: string): string {
  const fromCatalog = templateCatalogByKey(typeOrKey);
  if (fromCatalog) return fromCatalog.html;
  return (DOCUMENT_TEMPLATES[typeOrKey as DocumentType] ?? DOCUMENT_TEMPLATES.autre).html;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface ProcessDocumentSource {
  name: string;
  family: ProcessFamily;
  workflow: ProcessWorkflow;
  version: string;
  pilotName: string | null;
  sipoc: Sipoc;
  kpis: ProcessKpi[];
  coveredRequirements: ProcessRequirement[];
  interactions: ProcessInteraction[];
  risks: { title: string; netBand: string | null }[];
}

/**
 * Génère une fiche d'identité processus ISO 9001 prête à éditer/publier dans
 * l'éditeur intégré, à partir des données réelles d'un processus QMS.
 */
export function buildProcessDocumentHtml(proc: ProcessDocumentSource, tenantName: string): string {
  const famLabel = PROCESS_FAMILY_LABEL[proc.family];
  const wfLabel = WORKFLOW_LABEL[proc.workflow];
  const cell = (items: readonly string[]) =>
    items.length > 0 ? items.map((x) => escapeHtml(x)).join('<br>') : '-';

  const kpiRows = proc.kpis.length > 0
    ? proc.kpis
        .map(
          (k) =>
            `<tr><td>${escapeHtml(k.label)}</td><td>${escapeHtml(k.actual || '-')}</td><td>${escapeHtml(k.target || '-')}</td><td>${
              k.tone === 'ok' ? 'Conforme' : k.tone === 'warn' ? 'À surveiller' : k.tone === 'danger' ? 'En alerte' : 'Suivi'
            }</td></tr>`,
        )
        .join('')
    : '<tr><td colspan="4">Aucun indicateur renseigné pour l’instant.</td></tr>';

  const reqItems = proc.coveredRequirements.length > 0
    ? `<ul>${proc.coveredRequirements
        .map(
          (r) =>
            `<li><strong>${escapeHtml(r.framework)} ${escapeHtml(r.code)}</strong>${r.mutualized ? ' (contrôle ISO 27001 mutualisé)' : ''}</li>`,
        )
        .join('')}</ul>`
    : '<p>Aucune exigence normative rattachée pour l’instant.</p>';

  const riskItems = proc.risks.length > 0
    ? `<ul>${proc.risks
        .map((r) => `<li>${escapeHtml(r.title)}${r.netBand ? ` (niveau net : ${escapeHtml(r.netBand)})` : ''}</li>`)
        .join('')}</ul>`
    : '<p>Aucun risque rattaché depuis le registre.</p>';

  const interItems = proc.interactions.length > 0
    ? `<ul>${proc.interactions.map((it) => `<li><strong>${escapeHtml(it.dir)}</strong> ${escapeHtml(it.name)}</li>`).join('')}</ul>`
    : '<p>Aucune interaction déclarée.</p>';

  return (
    H1(`Fiche processus : ${escapeHtml(proc.name)}`) +
    SUB(`${escapeHtml(tenantName)} · Famille : ${escapeHtml(famLabel)} · Pilote : ${escapeHtml(proc.pilotName ?? 'Non désigné')} · ${escapeHtml(proc.version)} (${escapeHtml(wfLabel)})`) +
    CALLOUT(
      'Cartouche processus (ISO 9001 §4.4)',
      `Processus : <strong>${escapeHtml(proc.name)}</strong> · Famille : ${escapeHtml(famLabel)} · Pilote : ${escapeHtml(proc.pilotName ?? 'À désigner')} · Version : ${escapeHtml(proc.version)}.`,
    ) +
    '<h2>1. Cartouche SIPOC</h2>' +
    '<table><thead><tr><th>Fournisseurs</th><th>Entrées</th><th>Activités</th><th>Sorties</th><th>Clients</th></tr></thead>' +
    `<tbody><tr><td>${cell(proc.sipoc.suppliers)}</td><td>${cell(proc.sipoc.inputs)}</td><td>${cell(proc.sipoc.activities)}</td><td>${cell(proc.sipoc.outputs)}</td><td>${cell(proc.sipoc.clients)}</td></tr></tbody></table>` +
    '<h2>2. Indicateurs de performance (KPI)</h2>' +
    `<table><thead><tr><th>Indicateur</th><th>Valeur mesurée</th><th>Cible</th><th>État</th></tr></thead><tbody>${kpiRows}</tbody></table>` +
    '<h2>3. Exigences normatives couvertes</h2>' +
    reqItems +
    '<h2>4. Risques et opportunités associés</h2>' +
    riskItems +
    '<h2>5. Interactions avec les autres processus</h2>' +
    interItems +
    REVISION_TABLE
  );
}

/** Conversion légère HTML documentaire -> Markdown propre (export .md). */
export function htmlToMarkdown(html: string): string {
  const decode = (s: string) =>
    s
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

  let md = html
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n---\n\n')
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, t: string) => `# ${t.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, t: string) => `## ${t.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, t: string) => `### ${t.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, (_, t: string) => `#### ${t.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, t: string) => `> ${t.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_, inner: string) => {
      const rows = Array.from(inner.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)).map((m) =>
        Array.from((m[1] ?? '').matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)).map((c) =>
          (c[1] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'),
        ),
      ).filter((r) => r.length > 0);
      if (rows.length === 0) return '';
      const head = rows[0]!;
      const sep = head.map(() => '---');
      const lines = [
        `| ${head.join(' | ')} |`,
        `| ${sep.join(' | ')} |`,
        ...rows.slice(1).map((r) => `| ${r.join(' | ')} |`),
      ];
      return `\n${lines.join('\n')}\n\n`;
    })
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, t: string) => `- ${t.replace(/<[^>]+>/g, '').trim()}\n`)
    .replace(/<\/(ul|ol)>/gi, '\n')
    .replace(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, text: string) => `[${text.replace(/<[^>]+>/g, '').trim()}](${href})`)
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '$1\n\n')
    .replace(/<[^>]+>/g, '');

  md = decode(md)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return `${md}\n`;
}

export const DOCUMENT_CLASSIFICATIONS = ['public', 'interne', 'confidentiel', 'restreint'] as const;
export type DocumentClassification = (typeof DOCUMENT_CLASSIFICATIONS)[number];

export const DOCUMENT_CLASSIFICATION_LABEL: Record<DocumentClassification, string> = {
  public: 'Public',
  interne: 'Interne',
  confidentiel: 'Confidentiel',
  restreint: 'Diffusion restreinte',
};

export const DOCUMENT_CLASSIFICATION_HINT: Record<DocumentClassification, string> = {
  public: 'Visible par tous les membres et diffusable à l’externe (clients, partenaires, auditeurs).',
  interne: 'Visible par l’ensemble des membres de l’organisation.',
  confidentiel: 'Accès limité : Propriétaire, Direction, RSSI, Resp. qualité, Auditeur, propriétaire du document et liste autorisée.',
  restreint: 'Accès strict : Propriétaire, Direction, RSSI, propriétaire du document et liste nominative uniquement.',
};

/** Responsables de l'organisation et auditeurs, rôles personnalisés équivalents compris. */
function readsConfidential(subject: AccessSubject): boolean {
  return canEditModule(subject, 'organisation') || modulePermission(subject, 'audits') === 'constat';
}

/** Rôles système seulement : un rôle personnalisé passe par la liste nominative. */
function readsRestricted(subject: AccessSubject): boolean {
  const role = typeof subject === 'string' ? subject : subject.role;
  return role === 'owner' || role === 'direction' || role === 'rssi';
}

/**
 * Contrôle d'accès réel par classification documentaire (C2/C3/C4).
 * Jamais purement cosmétique : appelé par les requêtes DB, routes de
 * téléchargement, Studio, recherche globale et Pack d'audit.
 */
export function canReadDocument(
  subject: AccessSubject,
  userId: string,
  doc: { classification?: string | null; ownerUserId?: string | null; allowedUserIds?: readonly string[] | null },
): boolean {
  const level = (doc.classification ?? 'interne') as DocumentClassification;
  if (level === 'public' || level === 'interne') return true;
  if (doc.ownerUserId && doc.ownerUserId === userId) return true;
  if (doc.allowedUserIds && doc.allowedUserIds.includes(userId)) return true;
  if (level === 'confidentiel') return readsConfidential(subject);
  if (level === 'restreint') return readsRestricted(subject);
  return false;
}

export type DocumentLayoutPreset = 'classique' | 'moderne' | 'minimal' | 'officiel';
export type DocumentFontPreset = 'sans' | 'serif' | 'corporate' | 'mono';
export type DocumentMarginPreset = 'etroites' | 'normales' | 'larges';
export type DocumentOrientation = 'portrait' | 'paysage';
export type DocumentLogoPosition = 'gauche' | 'centre' | 'droite';

export interface DocumentStyleConfig {
  layout: DocumentLayoutPreset;
  fontFamily: DocumentFontPreset;
  fontSizePt: number;
  lineHeight: number;
  accentColor: string;
  margins: DocumentMarginPreset;
  orientation: DocumentOrientation;
  showLogo: boolean;
  logoPosition: DocumentLogoPosition;
  logoHeightPx: number;
  showCartouche: boolean;
  showClassificationBanner: boolean;
  watermarkText: string;
  headerNote: string;
  footerText: string;
  showPageNumbers: boolean;
}

export const DEFAULT_DOCUMENT_STYLE: DocumentStyleConfig = {
  layout: 'classique',
  fontFamily: 'sans',
  fontSizePt: 10.5,
  lineHeight: 1.6,
  accentColor: '#1e293b',
  margins: 'normales',
  orientation: 'portrait',
  showLogo: true,
  logoPosition: 'gauche',
  logoHeightPx: 38,
  showCartouche: true,
  showClassificationBanner: true,
  watermarkText: '',
  headerNote: '',
  footerText: '',
  showPageNumbers: true,
};

export const DOCUMENT_LAYOUT_LABELS: Record<DocumentLayoutPreset, string> = {
  classique: 'Classique ISO (cartouche encadré)',
  moderne: 'Moderne (bandeau couleur)',
  minimal: 'Minimaliste éditorial',
  officiel: 'Officiel (double filet juridique)',
};

export const DOCUMENT_FONT_LABELS: Record<DocumentFontPreset, string> = {
  sans: 'Moderne Sans (IBM Plex / Inter)',
  serif: 'Éditorial Serif (Georgia)',
  corporate: 'Corporate (Segoe / Calibri)',
  mono: 'Technique (IBM Plex Mono)',
};

export const DOCUMENT_MARGIN_LABELS: Record<DocumentMarginPreset, string> = {
  etroites: 'Étroites (14 mm)',
  normales: 'Normales (20 mm)',
  larges: 'Larges (28 mm)',
};

export const DOCUMENT_ACCENT_PRESETS: readonly { label: string; hex: string }[] = [
  { label: 'Encre', hex: '#1e293b' },
  { label: 'Forêt', hex: '#14532d' },
  { label: 'Marine', hex: '#1d4ed8' },
  { label: 'Ardoise', hex: '#475569' },
  { label: 'Bordeaux', hex: '#881337' },
  { label: 'Ambre', hex: '#92400e' },
];

export function normalizeDocumentStyle(
  raw: unknown,
  tenantBrandColor?: string | null,
  orgDefaultStyle?: unknown,
): DocumentStyleConfig {
  const validHex = (v: unknown): string | null =>
    typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim() : null;
  const org = orgDefaultStyle && typeof orgDefaultStyle === 'object' ? (orgDefaultStyle as Record<string, unknown>) : {};
  const doc = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  // Le style de l'organisation constitue la base uniforme ; seules les clés explicitement
  // définies sur le document le surchargent.
  const src: Record<string, unknown> = { ...org, ...doc };
  const fallbackAccent = validHex(org.accentColor) ?? validHex(tenantBrandColor) ?? DEFAULT_DOCUMENT_STYLE.accentColor;

  const layout = (['classique', 'moderne', 'minimal', 'officiel'] as const).includes(src.layout as DocumentLayoutPreset)
    ? (src.layout as DocumentLayoutPreset)
    : DEFAULT_DOCUMENT_STYLE.layout;
  const fontFamily = (['sans', 'serif', 'corporate', 'mono'] as const).includes(src.fontFamily as DocumentFontPreset)
    ? (src.fontFamily as DocumentFontPreset)
    : DEFAULT_DOCUMENT_STYLE.fontFamily;
  const margins = (['etroites', 'normales', 'larges'] as const).includes(src.margins as DocumentMarginPreset)
    ? (src.margins as DocumentMarginPreset)
    : DEFAULT_DOCUMENT_STYLE.margins;
  const orientation = (['portrait', 'paysage'] as const).includes(src.orientation as DocumentOrientation)
    ? (src.orientation as DocumentOrientation)
    : DEFAULT_DOCUMENT_STYLE.orientation;
  const logoPosition = (['gauche', 'centre', 'droite'] as const).includes(src.logoPosition as DocumentLogoPosition)
    ? (src.logoPosition as DocumentLogoPosition)
    : DEFAULT_DOCUMENT_STYLE.logoPosition;

  const rawSize = typeof src.fontSizePt === 'number' ? src.fontSizePt : Number(src.fontSizePt);
  const fontSizePt = Number.isFinite(rawSize) && rawSize >= 8.5 && rawSize <= 14 ? rawSize : DEFAULT_DOCUMENT_STYLE.fontSizePt;
  const rawLh = typeof src.lineHeight === 'number' ? src.lineHeight : Number(src.lineHeight);
  const lineHeight = Number.isFinite(rawLh) && rawLh >= 1.2 && rawLh <= 2.2 ? rawLh : DEFAULT_DOCUMENT_STYLE.lineHeight;
  const rawLogoH = typeof src.logoHeightPx === 'number' ? src.logoHeightPx : Number(src.logoHeightPx);
  const logoHeightPx = Number.isFinite(rawLogoH) && rawLogoH >= 20 && rawLogoH <= 84 ? Math.round(rawLogoH) : DEFAULT_DOCUMENT_STYLE.logoHeightPx;

  return {
    layout,
    fontFamily,
    fontSizePt,
    lineHeight,
    accentColor: validHex(src.accentColor) ?? fallbackAccent,
    margins,
    orientation,
    showLogo: typeof src.showLogo === 'boolean' ? src.showLogo : DEFAULT_DOCUMENT_STYLE.showLogo,
    logoPosition,
    logoHeightPx,
    showCartouche: typeof src.showCartouche === 'boolean' ? src.showCartouche : DEFAULT_DOCUMENT_STYLE.showCartouche,
    showClassificationBanner: typeof src.showClassificationBanner === 'boolean' ? src.showClassificationBanner : DEFAULT_DOCUMENT_STYLE.showClassificationBanner,
    watermarkText: typeof src.watermarkText === 'string' ? src.watermarkText.slice(0, 60) : '',
    headerNote: typeof src.headerNote === 'string' ? src.headerNote.slice(0, 140) : '',
    footerText: typeof src.footerText === 'string' ? src.footerText.slice(0, 200) : '',
    showPageNumbers: typeof src.showPageNumbers === 'boolean' ? src.showPageNumbers : DEFAULT_DOCUMENT_STYLE.showPageNumbers,
  };
}

const SAFE_STYLE_PROPS = new Set([
  'color',
  'background-color',
  'text-align',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-decoration-line',
]);

function sanitizeInlineStyleValue(rawStyle: string): string {
  const kept: string[] = [];
  for (const part of rawStyle.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const prop = trimmed.slice(0, colon).trim().toLowerCase();
    const val = trimmed.slice(colon + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop) || !val) continue;
    if (/(?:url\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|@import|behavior\s*:)/i.test(val)) {
      continue;
    }
    kept.push(trimmed);
  }
  return kept.join('; ');
}

/**
 * Durcit un fragment HTML avant stockage (défense en profondeur) : retire les
 * balises exécutables et les vecteurs d'événement en itérant jusqu'au point
 * fixe (empêche les contournements par imbrication de type `<scr<script>ipt>`).
 * Préserve les attributs structurels du Studio (`data-callout`,
 * `data-callout-title`, `data-page-break`, `data-type="taskList"`,
 * `data-checked`), les déclarations CSS sûres (`color`, `background-color`,
 * `text-align`, etc.) et les images raster embarquées
 * (`data:image/png|jpeg|jpg|webp|gif`), tout en bloquant `data:image/svg+xml`,
 * `data:text/html`, `javascript:` et `vbscript:`.
 */
export function hardenDocumentHtml(html: string): string {
  let prev = '';
  let cur = html;
  for (let i = 0; i < 6 && cur !== prev; i += 1) {
    prev = cur;
    cur = cur
      .replace(/<\s*(script|style|iframe|object|embed|noscript|template|svg|math)[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<\s*\/?\s*(script|style|iframe|object|embed|link|meta|base|form|svg|math)\b[^>]*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
      .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
      .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
      .replace(/(href|xlink:href)\s*=\s*("|')\s*(?:javascript|data|vbscript)\s*:[^"']*\2/gi, '$1=$2#$2')
      .replace(/(href|xlink:href)\s*=\s*(?:javascript|data|vbscript)\s*:[^\s>]+/gi, '$1="#"')
      .replace(/src\s*=\s*("|')\s*(?:javascript|vbscript)\s*:[^"']*\1/gi, 'src=$1#$1')
      .replace(/src\s*=\s*(?:javascript|vbscript)\s*:[^\s>]+/gi, 'src="#"')
      .replace(/src\s*=\s*("|')\s*data:(?!image\/(?:png|jpeg|jpg|webp|gif);base64,)[^"']*\1/gi, 'src=$1#$1')
      .replace(/src\s*=\s*data:(?!image\/(?:png|jpeg|jpg|webp|gif);base64,)[^\s>]+/gi, 'src="#"')
      .replace(/\sstyle\s*=\s*("|')([^"']*)\1/gi, (_full, quote: string, val: string) => {
        const clean = sanitizeInlineStyleValue(val);
        return clean ? ` style=${quote}${clean}${quote}` : '';
      });
  }
  return cur;
}
