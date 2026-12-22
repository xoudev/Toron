import type { TrustCertification, TrustFaqItem, WorkflowDefinition } from '@toron/core';

import type { Person } from './entreprise.ts';

// Vie du système de management de Nullsec Corp : plan d'action, formations,
// enquêtes, continuité, revues, vie privée, IA, confiance et automatisations.

type Origin = 'risk' | 'finding' | 'incident' | 'nc' | 'assessment' | 'review' | 'manual' | 'supplier' | 'control' | 'exercise' | 'vulnerability';
export interface DemoAction {
  key: string;
  title: string;
  description: string;
  origin: Origin;
  /** Clé de l'objet d'origine dans le jeu de données. */
  from: string | null;
  owner: Person;
  due: string;
  priority: 'p1' | 'p2' | 'p3';
  /** Charge en jours. */
  effort: number;
  status: 'planifie' | 'en_cours' | 'termine' | 'verification';
  created: string;
  updated: string;
  controls?: readonly string[];
  requirements?: readonly string[];
  subtasks?: readonly (readonly [string, boolean])[];
  comments?: readonly (readonly [Person, string, string])[];
}

export const ACTIONS: readonly DemoAction[] = [
  {
    key: 'compteur', title: 'Compter les postes par opérateur et par script sur vingt-quatre heures', origin: 'vulnerability', from: 'quota', owner: 'elodie', due: '2027-01-15', priority: 'p1', effort: 8, status: 'en_cours', created: '2026-11-16', updated: '2026-12-21',
    description: 'Remplacer le seuil par envoi par un compteur glissant. Au-delà de vingt postes, la seconde validation devient obligatoire, quel que soit le découpage.',
    controls: ['developpement.cycle', 'gouvernance.changements'], requirements: ['iso27001:A.8.32'],
    subtasks: [['Analyse de menaces et conception', true], ['Développement et tests unitaires', true], ['Recette sur le parc simulé de 400 machines', false], ['Contrôle par Fructidor Sécurité', false], ['Déploiement par paliers', false]],
    comments: [['elodie', '2026-12-16T18:10:00+01:00', 'En recette depuis ce soir. Les 400 machines simulées passent, je prolonge jusqu’à début janvier avec trois opérateurs en parallèle.'], ['ines', '2026-12-17T09:05:00+01:00', 'Merci. La dérogation court jusqu’au 15, il n’y aura pas de prolongation : préviens-moi si la date bouge.']],
  },
  {
    key: 'delai-validation', title: 'Fixer à quinze minutes le délai de réponse du second valideur', origin: 'nc', from: 'seuil', owner: 'yanis', due: '2027-01-08', priority: 'p1', effort: 2, status: 'en_cours', created: '2026-12-15', updated: '2026-12-21',
    description: 'La validation prenait plus d’une heure, ce qui a poussé au découpage. Désigner un valideur de permanence, mesurer l’attente et la présenter chaque mardi.',
    subtasks: [['Planning du valideur de permanence', true], ['Mesure du temps d’attente dans Hune', false]],
  },
  {
    key: 'pilotes', title: 'Tester tout pilote sur dix postes témoins avant diffusion', origin: 'incident', from: 'script', owner: 'elodie', due: '2027-01-29', priority: 'p2', effort: 4, status: 'planifie', created: '2026-12-15', updated: '2026-12-15',
    description: 'Constituer un groupe témoin par modèle de poste chez les clients volontaires, avec vingt-quatre heures d’observation.',
  },
  {
    key: 'rapport-nis2', title: 'Rédiger le rapport final de l’incident du 11 décembre', origin: 'incident', from: 'script', owner: 'ines', due: '2027-01-08', priority: 'p1', effort: 2, status: 'planifie', created: '2026-12-14', updated: '2026-12-14',
    description: 'Cause, mesures appliquées, suites. À transmettre avant le 10 janvier.',
  },
  {
    key: 'jetons', title: 'Limiter les jetons techniques à une heure', origin: 'incident', from: 'jeton', owner: 'hugo', due: '2026-06-30', priority: 'p1', effort: 6, status: 'termine', created: '2026-05-19', updated: '2026-06-24',
    description: 'Remplacer les jetons permanents par des identifiants temporaires délivrés par Vault.', controls: ['acces.authentification'],
    subtasks: [['Inventaire des jetons actifs', true], ['Migration de l’outil de tickets', true], ['Migration de la forge', true]],
  },
  {
    key: 'secrets', title: 'Rechercher les secrets sur toutes les branches avant l’envoi du code', origin: 'risk', from: 'rebond', owner: 'elodie', due: '2026-05-29', priority: 'p1', effort: 3, status: 'termine', created: '2026-05-19', updated: '2026-05-22',
    description: 'Contrôle local bloquant et analyse nocturne de l’ensemble des dépôts.', controls: ['developpement.cycle'],
  },
  {
    key: 'signature-hsm', title: 'Exiger deux personnes pour toute signature d’agent', origin: 'risk', from: 'rebond', owner: 'elodie', due: '2027-02-26', priority: 'p1', effort: 10, status: 'en_cours', created: '2026-09-22', updated: '2026-12-10',
    description: 'La clé est dans un module matériel, mais une seule personne peut encore déclencher la signature. Passer à un quorum de deux sur quatre.', controls: ['exploitation.cryptographie'],
    subtasks: [['Achat du second module', true], ['Cérémonie de clés', false], ['Mise à jour de la chaîne de livraison', false]],
  },
  {
    key: 'paliers', title: 'Rendre les paliers de déploiement obligatoires', origin: 'risk', from: 'script', owner: 'elodie', due: '2027-01-22', priority: 'p1', effort: 5, status: 'en_cours', created: '2026-12-15', updated: '2026-12-18',
    description: 'Un pour cent, dix pour cent, puis la totalité, avec arrêt automatique si plus de 2 % des agents se déconnectent.', controls: ['gouvernance.changements'],
  },
  {
    key: 'session-courte', title: 'Lier la session d’administration au poste', origin: 'risk', from: 'privileges', owner: 'hugo', due: '2027-03-12', priority: 'p2', effort: 7, status: 'planifie', created: '2026-10-12', updated: '2026-10-12',
    description: 'Empêcher la réutilisation d’une session volée sur une autre machine en la liant au certificat du poste.', controls: ['administration.comptes'],
  },
  {
    key: 'coffre-mission', title: 'Limiter l’accès des prestataires aux rapports de leur mission', origin: 'risk', from: 'rapports', owner: 'ines', due: '2026-10-30', priority: 'p2', effort: 3, status: 'termine', created: '2026-09-22', updated: '2026-10-27',
    description: 'Un espace par mission, accès retiré à la remise du rapport.', controls: ['acces.politique'],
  },
  {
    key: 'envois-massifs', title: 'Détecter les envois massifs depuis la messagerie', origin: 'assessment', from: 'iso-certification', owner: 'yanis', due: '2027-03-26', priority: 'p2', effort: 5, status: 'planifie', created: '2026-12-04', updated: '2026-12-04',
    description: 'Règle de corrélation : plus de cinquante pièces jointes ou deux gigaoctets vers l’extérieur en une heure.', requirements: ['iso27001:A.8.12'],
  },
  {
    key: 'doublure', title: 'Former une doublure à la grappe d’hyperviseurs', origin: 'risk', from: 'personne-cle', owner: 'hugo', due: '2027-01-29', priority: 'p1', effort: 15, status: 'en_cours', created: '2026-09-22', updated: '2026-12-08',
    description: 'Sarah Moreau doit pouvoir reconstruire un nœud et lancer une bascule seule.',
    subtasks: [['Procédures de reconstruction écrites', true], ['Reconstruction d’un nœud en binôme', true], ['Bascule conduite seule pendant l’exercice de mars', false]],
  },
  {
    key: 'sauvegarde-controle', title: 'Comparer chaque nuit la liste des bases et celle des sauvegardes', origin: 'risk', from: 'sauvegarde', owner: 'hugo', due: '2026-08-31', priority: 'p2', effort: 2, status: 'termine', created: '2026-07-10', updated: '2026-08-19',
    description: 'Alerte au SOC si une base n’a pas de sauvegarde depuis vingt-quatre heures.', controls: ['exploitation.sauvegardes'],
  },
  {
    key: 'capacite-lille', title: 'Porter la capacité de secours de Lille à 80 % du parc', origin: 'risk', from: 'hebergeur', owner: 'hugo', due: '2027-04-30', priority: 'p2', effort: 12, status: 'planifie', created: '2026-10-20', updated: '2026-10-20',
    description: 'Ajouter un quatrième serveur. Devis de Germinal Datacenter reçu, décision en revue de direction.',
  },
  {
    key: 'rappel-iban', title: 'Rappeler tout fournisseur qui change ses coordonnées bancaires', origin: 'risk', from: 'virement', owner: 'adrien', due: '2026-06-15', priority: 'p2', effort: 1, status: 'termine', created: '2026-05-18', updated: '2026-06-03',
    description: 'Appel au numéro du contrat, jamais à celui du message ; double signature au-delà de 5 000 €.',
  },
  {
    key: 'cloisonnement-trim', title: 'Contrôler le cloisonnement du laboratoire chaque trimestre', origin: 'nc', from: 'flux', owner: 'hugo', due: '2026-12-16', priority: 'p2', effort: 1, status: 'termine', created: '2026-09-18', updated: '2026-12-16',
    description: 'Test automatisé depuis le laboratoire vers les trois autres zones, résultat joint au coffre.', controls: ['reseau.cloisonnement'],
  },
  {
    key: 'fin-regles', title: 'Imposer une date de fin à toute règle de pare-feu temporaire', origin: 'nc', from: 'flux', owner: 'hugo', due: '2026-10-16', priority: 'p2', effort: 1, status: 'termine', created: '2026-09-18', updated: '2026-10-05',
    description: 'Champ obligatoire dans la demande de changement, désactivation automatique à la date prévue.', controls: ['reseau.filtrage'],
  },
  {
    key: 'limite-bastion', title: 'Limiter les élévations à quatre heures', origin: 'finding', from: 'f-elevation', owner: 'hugo', due: '2026-10-09', priority: 'p2', effort: 1, status: 'termine', created: '2026-09-15', updated: '2026-10-09',
    description: 'Réglage du bastion et numéro de ticket obligatoire.', controls: ['administration.comptes'],
  },
  {
    key: 'journaux-nantes', title: 'Collecter les journaux des commutateurs de Nantes', origin: 'finding', from: 'f-journaux', owner: 'hugo', due: '2027-01-14', priority: 'p3', effort: 1, status: 'planifie', created: '2026-09-18', updated: '2026-12-02',
    description: 'À faire pendant l’intervention de mise à jour du 14 janvier.', controls: ['exploitation.journalisation'],
  },
  {
    key: 'micrologiciel', title: 'Mettre à jour les commutateurs de Nantes', origin: 'vulnerability', from: 'terrapin', owner: 'hugo', due: '2027-01-14', priority: 'p2', effort: 1, status: 'planifie', created: '2026-12-02', updated: '2026-12-14',
    description: 'Coupure de deux heures à partir de 19 h, bureau prévenu.', controls: ['exploitation.vulnerabilites'],
  },
  {
    key: 'prestataires', title: 'Ajouter les prestataires à la procédure d’arrivée et de départ', origin: 'nc', from: 'prestataire', owner: 'sofia', due: '2026-12-15', priority: 'p2', effort: 3, status: 'en_cours', created: '2026-07-22', updated: '2026-12-08',
    description: 'Date de fin obligatoire sur chaque compte externe, responsable de mission chargé du signalement.', controls: ['personnes.mouvements'], requirements: ['iso27001:A.6.5', 'recyf:4.4-EI/EE'],
    subtasks: [['Date de fin sur les vingt-deux comptes externes', true], ['Rédaction de la version 1.1', true], ['Approbation par la direction', false]],
    comments: [['sofia', '2026-12-08T17:20:00+01:00', 'Version 1.1 rédigée. Nadia relit la partie contrats cette semaine, puis je la soumets.']],
  },
  {
    key: 'procedure-fournisseurs', title: 'Faire approuver la procédure des fournisseurs', origin: 'finding', from: 'f-fournisseurs', owner: 'sofia', due: '2026-12-18', priority: 'p1', effort: 4, status: 'verification', created: '2026-09-21', updated: '2026-12-17',
    description: 'Attendue par l’organisme de certification avant le 22 janvier.', controls: ['fournisseurs.suivi', 'fournisseurs.contrats'], requirements: ['iso27001:A.5.19', 'recyf:3.B.1-EI/EE'],
  },
  {
    key: 'eval-messidor', title: 'Évaluer Messidor Renseignement et signer l’avenant', origin: 'supplier', from: 'messidor', owner: 'sofia', due: '2027-01-22', priority: 'p1', effort: 2, status: 'en_cours', created: '2026-12-01', updated: '2026-12-18',
    description: 'Réponses reçues le 18 décembre. Ramener la notification d’incident de 72 à 24 heures et obtenir la liste des sous-traitants.', controls: ['fournisseurs.suivi'],
  },
  {
    key: 'eval-floreal', title: 'Évaluer Floréal Avocats', origin: 'supplier', from: 'floreal', owner: 'sofia', due: '2027-01-22', priority: 'p2', effort: 1, status: 'planifie', created: '2026-12-01', updated: '2026-12-15',
    description: 'Questionnaire envoyé le 15 décembre.',
  },
  {
    key: 'relecteurs', title: 'Former deux relecteurs de rapports et réserver leur temps', origin: 'nc', from: 'delai', owner: 'ines', due: '2026-11-30', priority: 'p2', effort: 6, status: 'en_cours', created: '2026-06-18', updated: '2026-12-02',
    description: 'Une demi-journée de relecture par mission dans le planning. Un premier relecteur est autonome, le second termine sa formation.',
    subtasks: [['Premier relecteur autonome', true], ['Second relecteur autonome', false], ['Nouveau modèle de rapport', true]],
  },
  {
    key: 'politiques-auto', title: 'Automatiser le contrôle des politiques signées pendant la bascule', origin: 'exercise', from: 'bascule-octobre', owner: 'elodie', due: '2027-03-05', priority: 'p2', effort: 6, status: 'en_cours', created: '2026-10-12', updated: '2026-12-03',
    description: 'La vérification manuelle a pris cinquante minutes et fait dépasser l’objectif de quatre heures.', controls: ['continuite.exercices'],
  },
  {
    key: 'faux-positifs', title: 'Ramener la part de faux positifs sous 35 %', origin: 'review', from: 'revue-decembre', owner: 'yanis', due: '2027-03-31', priority: 'p2', effort: 10, status: 'planifie', created: '2026-12-18', updated: '2026-12-18',
    description: 'Revoir les vingt règles les plus bruyantes, qui produisent 63 % des alertes closes sans suite.',
  },
  {
    key: 'recrutement-rssi', title: 'Recruter un adjoint à la responsable de la sécurité', origin: 'review', from: 'revue-decembre', owner: 'adrien', due: '2027-04-30', priority: 'p2', effort: 8, status: 'planifie', created: '2026-12-18', updated: '2026-12-18',
    description: 'Poste validé au budget 2027. Reprend le suivi des vulnérabilités et la relecture des rapports.',
  },
  {
    key: 'notice-candidats', title: 'Compléter la notice d’information des candidats', origin: 'assessment', from: 'rgpd-2026', owner: 'sofia', due: '2027-01-20', priority: 'p3', effort: 1, status: 'planifie', created: '2026-11-20', updated: '2026-11-20',
    description: 'Ajouter la durée de conservation de deux ans et la manière de s’y opposer.', requirements: ['rgpd:Art.13'],
  },
  {
    key: 'fiches-connaissance', title: 'Relire les fiches de connaissance de plus d’un an', origin: 'finding', from: 'q-connaissance', owner: 'hugo', due: '2026-10-30', priority: 'p3', effort: 5, status: 'en_cours', created: '2026-06-18', updated: '2026-11-24',
    description: 'Soixante-deux fiches à relire, quarante et une faites à fin novembre.',
  },
  {
    key: 'exercice-crise', title: 'Préparer l’exercice de crise de mars', origin: 'manual', from: null, owner: 'yanis', due: '2027-02-26', priority: 'p2', effort: 4, status: 'planifie', created: '2026-12-01', updated: '2026-12-01',
    description: 'Scénario : agent Hune modifié chez trois clients un samedi matin, presse au téléphone à 11 h.', controls: ['continuite.crise'],
  },
];

export const TRAININGS = [
  { key: 'dirigeants', title: 'Responsabilités des dirigeants au titre de NIS 2', kind: 'formation_dirigeants', on: '2026-03-04', minutes: 180, audience: 'Comité de direction', expected: 6, attended: 6, provider: 'Floréal Avocats', notes: 'Obligations, sanctions, approbation des mesures, étude d’un incident chez un infogérant.', evidence: null, attendees: ['adrien', 'ines', 'sofia', 'elodie', 'yanis', 'hugo'] },
  { key: 'phishing-mars', title: 'Exercice d’hameçonnage — faux partage de document', kind: 'phishing', on: '2026-03-17', minutes: null, audience: 'Tous les salariés', expected: 87, attended: 87, provider: null, notes: '87 messages envoyés : 14 clics (16 %), 3 identifiants saisis, 31 signalements. Délai du premier signalement : 11 minutes.', evidence: null, attendees: [] },
  { key: 'dev', title: 'Développement sécurisé : modéliser les menaces d’une commande à distance', kind: 'metier', on: '2026-05-06', minutes: 420, audience: 'Équipe de développement de Nantes', expected: 14, attended: 13, provider: 'CyberLearn', notes: 'Atelier sur trois fonctions réelles de Hune. Une absence pour maladie, rattrapée le 28 mai.', evidence: null, attendees: ['elodie'] },
  { key: 'rgpd', title: 'Données personnelles dans les journaux et les tickets', kind: 'rgpd', on: '2026-06-02', minutes: 90, audience: 'SOC et support', expected: 38, attended: 36, provider: null, notes: 'Organisée après l’incident du 18 mai : ce qu’un ticket ne doit pas contenir, comment masquer un extrait de journal.', evidence: null, attendees: ['yanis', 'sofia', 'hugo'] },
  { key: 'phishing-octobre', title: 'Exercice d’hameçonnage — fausse invitation à un salon', kind: 'phishing', on: '2026-10-13', minutes: null, audience: 'Tous les salariés', expected: 91, attended: 91, provider: null, notes: '91 messages envoyés : 5 clics (5,5 %), aucun identifiant saisi, 58 signalements. Premier signalement au bout de 3 minutes.', evidence: 'hameconnage', attendees: [] },
  { key: 'annuelle', title: 'Sensibilisation annuelle 2026', kind: 'sensibilisation', on: '2026-11-18', minutes: 60, audience: 'Tous les salariés', expected: 92, attended: 88, provider: 'CyberLearn', notes: 'Deux séances par site. Thèmes : signaler sans crainte, contournements de procédure, assistants d’intelligence artificielle. Quatre personnes en congé long.', evidence: 'emargement', attendees: ['adrien', 'ines', 'sofia', 'yanis', 'elodie', 'hugo', 'thomas', 'nadia'] },
  { key: 'qualite', title: 'Écrire un rapport lisible par un dirigeant', kind: 'qualite', on: '2027-01-19', minutes: 210, audience: 'Consultants tests d’intrusion et conseil', expected: 14, attended: null, provider: null, notes: 'Exercice sur trois rapports anonymisés.', evidence: null, attendees: [] },
] as const satisfies readonly {
  key: string; title: string; kind: string; on: string; minutes: number | null; audience: string; expected: number; attended: number | null;
  provider: string | null; notes: string; evidence: string | null; attendees: readonly Person[];
}[];

/** Enquêtes : effectifs réels, les scores sont calculés par l'application. */
export const SURVEYS = [
  { key: 'nps-juin', title: 'Recommandation client — premier semestre 2026', method: 'nps', segment: 'Clients des services managés', on: '2026-06-12', invited: 109, respondents: 61, promoters: 31, passives: 22, detractors: 8, satisfied: null, target: 45, owner: 'sofia', evidence: null, findings: 'Points forts : disponibilité des analystes, clarté des appels. Points faibles : rapports mensuels trop longs, délai des tests d’intrusion. Les huit détracteurs ont été rappelés.' },
  { key: 'csat-pentest', title: 'Satisfaction après un test d’intrusion — 2026', method: 'csat', segment: 'Clients audités', on: '2026-11-27', invited: 42, respondents: 31, promoters: null, passives: null, detractors: null, satisfied: 28, target: 90, owner: 'ines', evidence: null, findings: 'La restitution orale est très appréciée. Les trois avis négatifs portent sur le délai de remise.' },
  { key: 'nps-decembre', title: 'Recommandation client — second semestre 2026', method: 'nps', segment: 'Clients des services managés', on: '2026-12-04', invited: 118, respondents: 74, promoters: 41, passives: 26, detractors: 7, satisfied: null, target: 45, owner: 'sofia', evidence: 'enquete', findings: 'Progression de huit points. Le rapport mensuel d’une page est cité par vingt-deux clients. Enquête close avant l’incident du 11 décembre : une mesure ciblée des quatre clients touchés est prévue en février.' },
] as const satisfies readonly {
  key: string; title: string; method: 'nps' | 'csat'; segment: string; on: string; invited: number; respondents: number; promoters: number | null; passives: number | null;
  detractors: number | null; satisfied: number | null; target: number; owner: Person; evidence: string | null; findings: string;
}[];

export interface DemoActivity {
  key: string;
  name: string;
  description: string;
  owner: Person;
  process: string;
  criticality: 1 | 2 | 3 | 4;
  rto: number;
  rpo: number;
  degraded: string;
  assets: readonly string[];
  suppliers: readonly string[];
}
export const CONTINUITY_ACTIVITIES: readonly DemoActivity[] = [
  { key: 'supervision', name: 'Supervision et traitement des alertes', description: '118 clients surveillés jour et nuit. Au-delà d’une heure, une attaque en cours peut atteindre son but.', owner: 'yanis', process: 'soc', criticality: 4, rto: 1, rpo: 0.25, degraded: 'Astreinte de Lille sur la console de secours, alertes critiques seulement.', assets: ['siem', 'journaux', 'flux-journaux', 'hyperviseurs'], suppliers: ['germinal', 'nivose', 'ventose'] },
  { key: 'hune', name: 'Plateforme Hune', description: 'Correctifs, scripts et prise en main sur 14 600 postes et serveurs.', owner: 'elodie', process: 'infogerance', criticality: 4, rto: 4, rpo: 0.25, degraded: 'Les agents restent autonomes 72 heures avec la dernière politique reçue.', assets: ['hune', 'signature', 'flux-agents', 'flux-secours'], suppliers: ['brumaire', 'germinal'] },
  { key: 'support', name: 'Support aux clients', description: 'Appels et tickets, 1 900 par mois en moyenne.', owner: 'hugo', process: 'support', criticality: 3, rto: 4, rpo: 4, degraded: 'Ligne de secours et tickets sur papier, saisie au retour.', assets: ['tickets'], suppliers: ['ventose'] },
  { key: 'portail', name: 'Portail et rapports clients', description: 'Rapports mensuels et suivi des alertes.', owner: 'elodie', process: 'infogerance', criticality: 3, rto: 24, rpo: 4, degraded: 'Envoi des rapports par lien chiffré.', assets: ['portail'], suppliers: ['brumaire'] },
  { key: 'pentest', name: 'Tests d’intrusion', description: 'Trois à cinq missions en parallèle.', owner: 'ines', process: 'pentest', criticality: 2, rto: 72, rpo: 24, degraded: 'Missions reportées avec l’accord du client.', assets: ['labo', 'rapports'], suppliers: [] },
  { key: 'paie', name: 'Paie et administration', description: 'Versement des salaires le 27 de chaque mois.', owner: 'nadia', process: 'rh', criticality: 2, rto: 120, rpo: 24, degraded: 'Reconduction de la paie du mois précédent, régularisée ensuite.', assets: ['rh'], suppliers: ['prairial'] },
];

export const CONTINUITY_EXERCISES = [
  { key: 'restauration-avril', title: 'Restauration de l’annuaire et de Vault', kind: 'restauration', on: '2026-04-22', status: 'realise', result: 'atteint', minutes: 74, findings: 'Annuaire et coffre reconstruits dans un réseau isolé, connexion d’essai réussie avec trois comptes.', evidence: null, lead: 'hugo', activities: ['supervision', 'hune'] },
  { key: 'restauration-juillet', title: 'Restauration des dépôts de code', kind: 'restauration', on: '2026-07-08', status: 'realise', result: 'partiel', minutes: 310, findings: 'Délai tenu, mais onze heures de travail perdues au lieu de quatre admises. La sauvegarde ne tournait que la nuit ; elle passe toutes les quatre heures depuis le 20 juillet.', evidence: 'restauration-t3', lead: 'hugo', activities: ['hune'] },
  { key: 'bascule-octobre', title: 'Bascule du SOC et de Hune sur Lille', kind: 'bascule', on: '2026-10-08', status: 'realise', result: 'partiel', minutes: 275, findings: 'Supervision rétablie en 52 minutes pour un objectif d’une heure. Hune rétablie en 4 h 35 pour un objectif de 4 heures : la vérification manuelle des politiques signées a pris 50 minutes.', evidence: 'bascule', lead: 'yanis', activities: ['supervision', 'hune'] },
  { key: 'restauration-octobre', title: 'Restauration de la base Hune depuis la copie hors site', kind: 'restauration', on: '2026-10-21', status: 'realise', result: 'atteint', minutes: 168, findings: 'Perte de données mesurée : six minutes.', evidence: 'restauration-t4', lead: 'hugo', activities: ['hune'] },
  { key: 'alerte-decembre', title: 'Test de l’annuaire de crise un dimanche', kind: 'alerte', on: '2026-12-06', status: 'realise', result: 'atteint', minutes: 34, findings: 'Neuf personnes sur neuf jointes en 34 minutes. Un numéro personnel corrigé.', evidence: null, lead: 'sofia', activities: ['supervision'] },
  { key: 'restauration-janvier', title: 'Restauration du coffre des rapports', kind: 'restauration', on: '2027-01-27', status: 'planifie', result: null, minutes: null, findings: null, evidence: null, lead: 'hugo', activities: ['pentest'] },
  { key: 'crise-mars', title: 'Exercice de crise : agent Hune modifié chez trois clients', kind: 'crise', on: '2027-03-13', status: 'planifie', result: null, minutes: null, findings: null, evidence: null, lead: 'yanis', activities: ['supervision', 'hune', 'support'] },
] as const satisfies readonly {
  key: string; title: string; kind: string; on: string; status: 'planifie' | 'realise'; result: 'atteint' | 'partiel' | null; minutes: number | null;
  findings: string | null; evidence: string | null; lead: Person; activities: readonly string[];
}[];

export const REVIEWS = [
  {
    key: 'revue-juin', title: 'Revue de direction — juin 2026', status: 'close', held: '2026-06-25', next: '2026-12-18',
    participants: ['adrien', 'ines', 'sofia', 'yanis', 'elodie', 'hugo'],
    decisions: [
      ['Porter l’effectif du SOC de 21 à 24 personnes avant octobre pour tenir trois nuits consécutives au plus.', null],
      ['Engager la certification ISO/IEC 27001 avec un audit d’étape 1 en février 2027.', null],
      ['Accepter le risque de vol d’ordinateur portable pour douze mois, au vu du chiffrement.', null],
      ['Financer le test d’intrusion externe de Hune en novembre.', null],
    ],
  },
  {
    key: 'revue-decembre', title: 'Revue de direction — décembre 2026', status: 'tenue', held: '2026-12-18', next: '2027-06-24',
    participants: ['adrien', 'ines', 'sofia', 'yanis', 'elodie', 'hugo', 'thomas'],
    decisions: [
      ['Maintenir l’audit de certification le 9 février malgré l’incident du 11 décembre ; le correctif et ses preuves seront présentés à l’auditeur.', null],
      ['Donner la priorité à la réduction des faux positifs sur le raccordement de nouveaux clients au premier trimestre.', 'faux-positifs'],
      ['Ouvrir un poste d’adjoint à la responsable de la sécurité.', 'recrutement-rssi'],
      ['Reporter à la revue de juin la décision sur le quatrième serveur de Lille, dans l’attente d’un second devis.', 'capacite-lille'],
    ],
  },
  { key: 'revue-juin-2027', title: 'Revue de direction — juin 2027', status: 'planifie', held: null, next: '2027-06-24', participants: ['adrien', 'ines', 'sofia'], decisions: [] },
] as const satisfies readonly {
  key: string; title: string; status: string; held: string | null; next: string; participants: readonly Person[]; decisions: readonly (readonly [string, string | null])[];
}[];

export interface DemoProcessing {
  key: string;
  name: string;
  purpose: string;
  basis: 'consentement' | 'contrat' | 'obligation_legale' | 'interet_legitime';
  basisDetail: string;
  subjects: readonly string[];
  categories: readonly string[];
  sensitive: boolean;
  recipients: string;
  retention: string;
  security: string;
  owner: Person;
  suppliers: readonly string[];
}
export const PROCESSING: readonly DemoProcessing[] = [
  { key: 'personnel', name: 'Gestion du personnel', purpose: 'Contrats, temps de travail, congés, formation et entretiens.', basis: 'contrat', basisDetail: 'Exécution du contrat de travail.', subjects: ['Salariés', 'Alternants', 'Stagiaires'], categories: ['Identité', 'Vie professionnelle', 'Avis d’aptitude'], sensitive: false, recipients: 'Ressources humaines, responsable direct, médecine du travail.', retention: 'Durée du contrat, puis cinq ans.', security: 'Espace réservé à trois personnes, chiffré, accès tracé.', owner: 'nadia', suppliers: [] },
  { key: 'paie', name: 'Paie et déclarations sociales', purpose: 'Calculer et verser les salaires, déclarer les cotisations.', basis: 'obligation_legale', basisDetail: 'Code du travail et code de la sécurité sociale.', subjects: ['Salariés'], categories: ['Identité', 'Numéro de sécurité sociale', 'Rémunération', 'Coordonnées bancaires'], sensitive: false, recipients: 'Prairial Paie, organismes sociaux, administration fiscale.', retention: 'Bulletins : cinq ans chez l’employeur ; pièces comptables : dix ans.', security: 'Portail du prestataire avec double authentification, deux utilisateurs.', owner: 'nadia', suppliers: ['prairial'] },
  { key: 'recrutement', name: 'Recrutement', purpose: 'Examiner les candidatures et organiser les entretiens.', basis: 'interet_legitime', basisDetail: 'Intérêt à recruter ; mise en balance écrite le 6 mars 2026.', subjects: ['Candidats'], categories: ['Identité', 'Parcours', 'Diplômes', 'Références'], sensitive: false, recipients: 'Ressources humaines, responsable du poste.', retention: 'Deux ans après le dernier contact, sauf opposition.', security: 'Dossier réservé au recrutement, effacement automatique.', owner: 'nadia', suppliers: [] },
  { key: 'clients', name: 'Relation avec les clients et les prospects', purpose: 'Suivre les contrats, les factures, le support et la prospection.', basis: 'contrat', basisDetail: 'Contrat pour les clients ; intérêt légitime pour la prospection professionnelle ; consentement pour la lettre d’information.', subjects: ['Contacts des clients', 'Prospects'], categories: ['Identité', 'Coordonnées professionnelles', 'Échanges'], sensitive: false, recipients: 'Commerce, support, comptabilité.', retention: 'Trois ans après la fin de la relation ; factures : dix ans.', security: 'Accès par profil, export limité à deux personnes.', owner: 'sofia', suppliers: ['ventose'] },
  { key: 'journaux', name: 'Supervision de sécurité pour le compte des clients', purpose: 'Détecter les attaques à partir des journaux transmis par les clients. Nullsec Corp agit comme sous-traitant.', basis: 'contrat', basisDetail: 'Instructions du client, annexe de traitement signée avec chaque contrat.', subjects: ['Utilisateurs des clients'], categories: ['Identifiants de connexion', 'Adresses IP', 'Noms de machines', 'Horodatages'], sensitive: false, recipients: 'Analystes du SOC, client concerné.', retention: 'Douze mois, puis effacement automatique.', security: 'Stockage non effaçable, cloisonnement par client, consultation tracée.', owner: 'yanis', suppliers: ['germinal', 'nivose'] },
  { key: 'administration', name: 'Administration à distance des postes des clients', purpose: 'Appliquer les correctifs et assister les utilisateurs. Nullsec Corp agit comme sous-traitant.', basis: 'contrat', basisDetail: 'Instructions du client, fiche d’accès validée.', subjects: ['Utilisateurs des clients'], categories: ['Nom de session', 'Nom du poste', 'Logiciels installés'], sensitive: false, recipients: 'Opérateurs Hune, client concerné.', retention: 'Trace des interventions : douze mois.', security: 'Commandes signées, bandeau affiché à l’utilisateur, double validation au-delà de vingt postes.', owner: 'elodie', suppliers: ['brumaire', 'germinal'] },
  { key: 'pentest', name: 'Données rencontrées pendant les tests d’intrusion', purpose: 'Prouver une faille chez un client. Nullsec Corp agit comme sous-traitant.', basis: 'contrat', basisDetail: 'Lettre de mission et règles d’engagement signées.', subjects: ['Salariés et clients de l’organisation testée'], categories: ['Toute donnée accessible par la faille, réduite à un échantillon masqué'], sensitive: false, recipients: 'Responsable de mission, relecteur, client.', retention: 'Rapport : trois ans ; données brutes : effacées à la remise.', security: 'Postes dédiés chiffrés, coffre par mission.', owner: 'ines', suppliers: [] },
  { key: 'locaux', name: 'Badges et vidéoprotection', purpose: 'Contrôler l’accès aux locaux et à la zone SOC.', basis: 'interet_legitime', basisDetail: 'Protection des personnes et des biens ; mise en balance écrite et information affichée.', subjects: ['Salariés', 'Visiteurs'], categories: ['Identité', 'Horaires d’accès', 'Images'], sensitive: false, recipients: 'Responsable infrastructure, autorités sur réquisition.', retention: 'Badges : trois mois ; images : quinze jours.', security: 'Images chiffrées, consultation à deux personnes et tracée. Aucune caméra sur les postes de travail.', owner: 'hugo', suppliers: [] },
];

export const DPIAS = [
  {
    key: 'journaux', processing: 'journaux', title: 'Analyse d’impact — supervision de sécurité', status: 'validee', residual: 'modere', reviewer: 'sofia', validated: '2026-06-01', next: '2027-06-01',
    necessity: 'La détection d’une attaque exige de rapprocher des événements sur plusieurs mois. Les champs collectés sont limités à ceux qu’une règle utilise ; les contenus de messages et l’historique de navigation complet sont exclus. Douze mois correspondent à la durée médiane observée entre une intrusion et sa découverte, avec une marge pour l’enquête.',
    risks: 'Consultation par curiosité d’un analyste ; reconstitution de l’activité d’une personne ; divulgation des journaux de plusieurs clients à la fois ; usage par un client pour surveiller ses salariés.',
    measures: 'Cloisonnement par client, recherche nominative soumise à un numéro d’incident, trace de chaque consultation relue par échantillon chaque mois, pseudonymisation des extraits, clause interdisant l’usage à des fins de contrôle de l’activité.',
    opinion: 'Avis favorable. Je demande un bilan annuel des recherches nominatives et leur justification.',
  },
  {
    key: 'locaux', processing: 'locaux', title: 'Analyse d’impact — vidéoprotection de la zone SOC', status: 'validee', residual: 'faible', reviewer: 'sofia', validated: '2026-09-28', next: '2027-09-28',
    necessity: 'La zone SOC donne accès aux journaux de 118 clients. Le badge seul ne détecte pas un passage à deux. Deux caméras filment les portes, jamais les postes de travail. Quinze jours suffisent pour traiter un signalement.',
    risks: 'Sentiment de surveillance permanente ; détournement pour contrôler les horaires ; consultation non justifiée.',
    measures: 'Angle réglé sur les portes, information affichée et avis du CSE du 24 septembre, consultation par deux personnes avec motif écrit, effacement automatique.',
    opinion: 'Avis favorable. Le contrôle des horaires au moyen des images est exclu par écrit.',
  },
] as const satisfies readonly { key: string; processing: string; title: string; status: string; residual: string; reviewer: Person; validated: string; next: string; necessity: string; risks: string; measures: string; opinion: string }[];

/** Demandes d'exercice des droits : les personnes sont désignées sans être nommées. */
export const DSAR = [
  { key: '2026-01', reference: 'DROITS-2026-01', requester: 'Ancien salarié, départ en 2024', right: 'acces', received: '2026-03-09', due: '2026-04-09', status: 'cloturee', verified: true, closed: '2026-03-30', response: 'Copie du dossier remise par lien chiffré. Les évaluations comportant le nom de tiers ont été masquées.' },
  { key: '2026-02', reference: 'DROITS-2026-02', requester: 'Candidat non retenu', right: 'effacement', received: '2026-05-11', due: '2026-06-11', status: 'cloturee', verified: true, closed: '2026-05-22', response: 'Candidature effacée, y compris des sauvegardes à leur expiration sous trente-cinq jours.' },
  { key: '2026-03', reference: 'DROITS-2026-03', requester: 'Utilisateur d’un client supervisé', right: 'acces', received: '2026-09-14', due: '2026-10-14', status: 'cloturee', verified: true, closed: '2026-10-06', response: 'Demande transmise au client, responsable du traitement, avec les extraits nécessaires. La personne en a été informée.' },
  { key: '2026-04', reference: 'DROITS-2026-04', requester: 'Prospect, société de transport', right: 'opposition', received: '2026-12-16', due: '2027-01-16', status: 'en_cours', verified: false, closed: null, response: null },
] as const;

export const AI_SYSTEMS = [
  { key: 'tri', name: 'Aide au tri des alertes', provider: 'Interne', purpose: 'Classe les alertes de niveau faible et propose un motif de clôture. L’analyste décide ; aucune alerte critique n’est traitée par le modèle.', domain: 'cyber_soc', role: 'provider', level: 'limite', personal: true, oversight: 'Un analyste valide chaque clôture. Cent décisions par semaine sont relues par le niveau 2 ; au-delà de 3 % d’erreurs, l’outil est arrêté.', notice: true, fria: false, doc: true, status: 'approuve', owner: 'yanis', processing: 'journaux', next: '2027-03-01' },
  { key: 'assistant', name: 'Assistant documentaire de Toron', provider: 'Modèle ouvert hébergé en interne', purpose: 'Répond aux questions sur les politiques et procédures en citant le document utilisé.', domain: 'chatbot_copilot', role: 'deployer', level: 'limite', personal: false, oversight: 'Réponse accompagnée de ses sources ; bouton de signalement relu chaque semaine.', notice: true, fria: false, doc: true, status: 'approuve', owner: 'ines', processing: null, next: '2027-06-01' },
  { key: 'code', name: 'Relecture automatique du code', provider: 'Modèle ouvert hébergé en interne', purpose: 'Signale des erreurs probables dans les demandes de fusion. Ne remplace aucun relecteur.', domain: 'productivite', role: 'deployer', level: 'minimal', personal: false, oversight: 'Deux relecteurs humains restent obligatoires sur l’agent et la signature.', notice: true, fria: false, doc: false, status: 'surveillance', owner: 'elodie', processing: null, next: '2027-02-15' },
  { key: 'cv', name: 'Présélection de candidatures', provider: 'Offre d’un éditeur de recrutement', purpose: 'Aurait classé les candidatures reçues par ordre de pertinence.', domain: 'rh_recrutement', role: 'deployer', level: 'haut_risque', personal: true, oversight: 'Projet arrêté avant tout essai : pas d’explication du classement, et volume de candidatures trop faible pour le justifier.', notice: false, fria: false, doc: false, status: 'suspendu', owner: 'nadia', processing: 'recrutement', next: '2027-09-01' },
] as const satisfies readonly {
  key: string; name: string; provider: string; purpose: string; domain: string; role: string; level: string; personal: boolean; oversight: string;
  notice: boolean; fria: boolean; doc: boolean; status: string; owner: Person; processing: string | null; next: string;
}[];

/** Réponses types : [clé, thème, question, réponse, mots-clés, contrôle, responsable, vérifiée le]. */
export const KNOWLEDGE: readonly (readonly [string, string, string, string, readonly string[], string | null, Person, string])[] = [
  ['mfa', 'Accès', 'Exigez-vous une authentification à plusieurs facteurs ?', 'Oui, pour tous les salariés et prestataires, sans exception. Chaque personne utilise une clé matérielle FIDO2, qui résiste à l’hameçonnage. Les codes par SMS sont interdits. Dernier contrôle : 92 salariés sur 92 en décembre 2026.', ['mfa', 'fido2', 'authentification'], 'acces.authentification', 'hugo', '2026-12-01'],
  ['localisation', 'Données', 'Où sont hébergées nos données ?', 'En France : production en région parisienne, secours et sauvegardes à Lille. Aucun transfert hors de l’Union européenne. La liste des sous-traitants est publiée dans notre centre de confiance.', ['hébergement', 'localisation', 'souveraineté'], 'exploitation.cloud', 'hugo', '2026-11-12'],
  ['chiffrement', 'Données', 'Comment les données sont-elles chiffrées ?', 'TLS 1.3 en transit, AES-256 au repos. Les échanges entre les agents Hune et nos serveurs utilisent en plus une authentification mutuelle. Les clés sont conservées dans un coffre dédié ; celle qui signe les commandes est dans un module matériel.', ['chiffrement', 'tls', 'clés'], 'exploitation.cryptographie', 'elodie', '2026-11-12'],
  ['incident', 'Incidents', 'Sous quel délai nous prévenez-vous en cas d’incident ?', 'Sous 24 heures au plus tard après la qualification, par téléphone puis par écrit. Vous recevez la nature de l’incident, les données ou systèmes touchés, les mesures prises et nos conseils immédiats.', ['incident', 'notification', 'délai'], 'incidents.notification', 'yanis', '2026-12-17'],
  ['pentest', 'Vérification', 'Faites-vous tester votre sécurité par un tiers ?', 'Oui, chaque année et après toute refonte importante. Le dernier test de Hune, conduit du 2 au 13 novembre 2026 par un cabinet indépendant, a relevé une faille élevée et trois moyennes. La synthèse et l’état des corrections sont remis sous accord de confidentialité.', ['test d’intrusion', 'audit'], 'exploitation.vulnerabilites', 'ines', '2026-12-17'],
  ['sauvegarde', 'Continuité', 'Testez-vous vos sauvegardes ?', 'Oui, une restauration réelle par trimestre, sur un système différent. Le 21 octobre 2026, la base de Hune a été restaurée en 2 h 48 pour un objectif de 4 heures, avec six minutes de données perdues.', ['sauvegarde', 'restauration', 'rto', 'rpo'], 'exploitation.sauvegardes', 'hugo', '2026-10-21'],
  ['continuite', 'Continuité', 'Que se passe-t-il si votre site de Lyon devient inaccessible ?', 'La supervision reprend depuis Lille en moins d’une heure. Le dernier exercice réel, le 8 octobre 2026, a demandé 52 minutes. Les agents installés chez vous continuent de fonctionner seuls pendant 72 heures.', ['continuité', 'bascule', 'pca'], 'continuite.plans', 'yanis', '2026-10-20'],
  ['certification', 'Conformité', 'Êtes-vous certifiés ISO/IEC 27001 ?', 'Pas encore. L’audit de certification commence le 9 février 2027. Nous pouvons vous transmettre notre déclaration d’applicabilité et la synthèse de l’audit interne sous accord de confidentialité.', ['iso 27001', 'certification'], 'conformite.audit', 'ines', '2026-12-18'],
  ['acces-clients', 'Accès', 'Qui peut accéder à nos postes, et comment le savoir ?', 'Seuls les opérateurs affectés à votre parc. Chaque prise en main affiche un bandeau à l’utilisateur et laisse une trace que vous consultez dans le portail. Une action sur plus de vingt postes demande une seconde validation.', ['accès', 'prise en main', 'traçabilité'], 'acces.politique', 'elodie', '2026-10-09'],
  ['soustraitants', 'Conformité', 'Quels sont vos sous-traitants ultérieurs ?', 'Trois fournisseurs participent au service : Brumaire Cloud (hébergement), Germinal Datacenter (secours à Lille) et Nivôse Détection (agent de détection). Nous vous prévenons trente jours avant tout changement et vous pouvez vous y opposer.', ['sous-traitance', 'rgpd'], 'fournisseurs.contrats', 'sofia', '2026-11-12'],
  ['personnel', 'Ressources humaines', 'Quels contrôles faites-vous avant une embauche ?', 'Identité, diplômes et deux références professionnelles. Pour le SOC, les tests d’intrusion et l’administration, la personne présente aussi un extrait de casier judiciaire, qui n’est ni copié ni conservé. La confidentialité est due pendant cinq ans après le départ.', ['embauche', 'confidentialité'], 'personnes.embauche', 'nadia', '2026-09-30'],
  ['reversibilite', 'Contrat', 'Que deviennent nos données à la fin du contrat ?', 'Elles vous sont restituées dans un format ouvert, puis effacées sous trente jours, sauvegardes comprises sous trente-cinq jours. Une attestation d’effacement et de retrait des accès vous est remise.', ['réversibilité', 'effacement'], 'exploitation.cloud', 'sofia', '2026-11-12'],
];

export interface DemoQuestionnaire {
  key: string;
  title: string;
  client: string;
  due: string;
  status: 'en_cours' | 'en_revue' | 'termine';
  owner: Person;
  /** [rubrique, question, réponse type ou texte, statut, confiance] */
  items: readonly (readonly [string, string, { kb: string } | { text: string } | null, 'a_repondre' | 'suggere' | 'valide', number | null])[];
}
export const QUESTIONNAIRES: readonly DemoQuestionnaire[] = [
  {
    key: 'ardoise', title: 'Questionnaire de sécurité fournisseur 2027', client: 'Ardoise Mutuelle', due: '2027-01-12', status: 'en_cours', owner: 'ines',
    items: [
      ['Gouvernance', 'Votre politique de sécurité est-elle approuvée par la direction et revue chaque année ?', { text: 'Oui. La version 2.0 a été approuvée par le directeur général le 24 février 2026 ; la prochaine revue est prévue en février 2027.' }, 'valide', 96],
      ['Gouvernance', 'Disposez-vous d’une certification de sécurité en cours de validité ?', { kb: 'certification' }, 'valide', 93],
      ['Accès', 'L’authentification multifacteur est-elle imposée à tous les intervenants ?', { kb: 'mfa' }, 'valide', 98],
      ['Accès', 'Comment tracez-vous les interventions sur nos équipements ?', { kb: 'acces-clients' }, 'suggere', 84],
      ['Données', 'Nos données sont-elles hébergées dans l’Union européenne ?', { kb: 'localisation' }, 'valide', 97],
      ['Données', 'Quels algorithmes de chiffrement utilisez-vous ?', { kb: 'chiffrement' }, 'suggere', 88],
      ['Incidents', 'Quel est votre délai contractuel de notification d’un incident ?', { kb: 'incident' }, 'valide', 95],
      ['Continuité', 'Fournissez la date et le résultat de votre dernier test de restauration.', { kb: 'sauvegarde' }, 'suggere', 91],
      ['Continuité', 'Quelle est la durée maximale d’interruption de la supervision ?', { kb: 'continuite' }, 'suggere', 79],
      ['Conformité', 'Listez vos sous-traitants ultérieurs et leur localisation.', { kb: 'soustraitants' }, 'valide', 94],
      ['Conformité', 'Avez-vous subi un incident majeur au cours des douze derniers mois ?', null, 'a_repondre', null],
      ['Conformité', 'Acceptez-vous un audit sur site une fois par an ?', null, 'a_repondre', null],
    ],
  },
  {
    key: 'halle', title: 'Annexe sécurité du contrat de supervision', client: 'Groupe Halle & Marée', due: '2026-11-20', status: 'termine', owner: 'sofia',
    items: [
      ['Données', 'Où sont stockés les journaux collectés ?', { kb: 'localisation' }, 'valide', 97],
      ['Incidents', 'Quel est votre délai d’alerte ?', { kb: 'incident' }, 'valide', 92],
      ['Contrat', 'Décrivez la restitution des données en fin de contrat.', { kb: 'reversibilite' }, 'valide', 95],
      ['Ressources humaines', 'Quelles vérifications précèdent l’embauche des analystes ?', { kb: 'personnel' }, 'valide', 96],
      ['Vérification', 'Transmettez la synthèse de votre dernier test d’intrusion.', { kb: 'pentest' }, 'valide', 90],
    ],
  },
];

export const TRUST_CENTER: { headline: string; intro: string; email: string; certifications: TrustCertification[]; faq: TrustFaqItem[] } = {
  headline: 'Vous nous confiez vos accès. Voici comment nous les protégeons.',
  intro: 'Cette page réunit nos engagements, l’état de notre conformité et nos sous-traitants. Elle est mise à jour par l’équipe sécurité, y compris quand un point n’est pas encore au niveau attendu. Les rapports détaillés sont remis sous accord de confidentialité.',
  email: 'securite@nullsec.example',
  certifications: [
    { id: 'iso27001', name: 'ISO/IEC 27001:2022', status: 'en_cours', issuer: 'Audit d’étape 1 le 9 février 2027', validUntil: '', scope: 'Supervision, infogérance avec Hune, tests d’intrusion, conseil' },
    { id: 'nis2', name: 'NIS 2 — référentiel ReCyF', status: 'en_cours', issuer: 'Autoévaluation de novembre 2026', validUntil: '', scope: 'Entité importante, services managés de sécurité' },
    { id: 'rgpd', name: 'RGPD', status: 'conforme', issuer: 'Bilan annuel de la déléguée à la protection des données', validUntil: '2027-11-20', scope: 'Huit traitements, dont trois pour le compte des clients' },
  ],
  faq: [
    { id: 'faq-1', question: 'Où sont mes données ?', answer: 'En France, chez Brumaire Cloud (région parisienne) et Germinal Datacenter (Lille). Rien ne sort de l’Union européenne.' },
    { id: 'faq-2', question: 'Pouvez-vous agir sur tous mes postes d’un seul geste ?', answer: 'Une action sur plus de vingt postes exige deux personnes et se déploie par paliers. Un contournement de cette règle a été constaté en décembre 2026 ; le correctif est en recette et une surveillance renforcée est en place.' },
    { id: 'faq-3', question: 'Comment signaler une faille ?', answer: 'Écrivez à securite@nullsec.example. Vous recevez un accusé de réception sous deux jours ouvrés. Nous ne poursuivons pas les chercheurs de bonne foi.' },
    { id: 'faq-4', question: 'Qui répond la nuit ?', answer: 'Des analystes salariés de Nullsec Corp, à Lyon et à Lille. La supervision n’est pas sous-traitée.' },
  ],
};

export const TRUST_REQUESTS = [
  { key: 'ardoise', name: 'Service achats', email: 'achats@ardoise-mutuelle.example', company: 'Ardoise Mutuelle', reason: 'Renouvellement du contrat de supervision, dossier de sécurité à joindre au comité des risques de janvier.', status: 'en_attente', at: '2026-12-21T10:12:00+01:00', reviewedBy: null, reviewedAt: null },
  { key: 'halle', name: 'Direction des systèmes d’information', email: 'dsi@halle-maree.example', company: 'Groupe Halle & Marée', reason: 'Vérification avant signature.', status: 'approuvee', at: '2026-11-09T14:30:00+01:00', reviewedBy: 'ines', reviewedAt: '2026-11-09T16:05:00+01:00' },
] as const;

export const AUTOMATIONS: readonly { key: string; name: string; description: string; enabled: boolean; definition: WorkflowDefinition }[] = [
  {
    key: 'preuves', name: 'Renouveler une preuve quinze jours avant son expiration', description: 'Crée une action et prévient la responsable qualité.', enabled: true,
    definition: { version: 1, trigger: 'evidence_expiring_15d', matchMode: 'all', conditions: [], steps: [{ id: 'step-1', kind: 'create_action', priority: 'p2', dueDays: 10 }, { id: 'step-2', kind: 'notify_managers', roles: ['resp_qualite'] }] },
  },
  {
    key: 'vulnerabilites', name: 'Vulnérabilité critique : action sous sept jours', description: 'Ouvre une action prioritaire et prévient la responsable de la sécurité.', enabled: true,
    definition: { version: 1, trigger: 'vuln_critical_open', matchMode: 'all', conditions: [{ id: 'cond-1', field: 'severity', operator: 'eq', value: 'critique' }], steps: [{ id: 'step-1', kind: 'create_action', priority: 'p1', dueDays: 7 }, { id: 'step-2', kind: 'notify_managers', roles: ['rssi'] }] },
  },
  {
    key: 'incident', name: 'Incident important : prévenir la direction', description: 'Prévient la direction et la responsable de la sécurité dès la qualification.', enabled: true,
    definition: { version: 1, trigger: 'nis2_incident_open', matchMode: 'all', conditions: [], steps: [{ id: 'step-1', kind: 'notify_managers', roles: ['direction', 'rssi'] }] },
  },
  {
    key: 'fournisseurs', name: 'Fournisseur critique insuffisant : plan de remédiation', description: 'En préparation, à activer après l’approbation de la procédure des fournisseurs.', enabled: false,
    definition: { version: 1, trigger: 'supplier_insufficient', matchMode: 'all', conditions: [{ id: 'cond-1', field: 'tier', operator: 'eq', value: 't1' }], steps: [{ id: 'step-1', kind: 'create_action', priority: 'p1', dueDays: 30 }] },
  },
];

/** Connecteurs en lancement manuel : les cibles « .example » ne répondent pas, aucune collecte automatique n'est tentée. */
export const CONNECTORS = [
  { key: 'portail', kind: 'http_tls', name: 'Portail client — HTTPS', target: 'https://portail.nullsec.example', control: 'exploitation.cryptographie', at: '2026-12-14T06:00:00+01:00', status: 'conforme', summary: 'Certificat valable 71 jours, TLS 1.3, HSTS actif.', checks: [{ key: 'tls', label: 'Certificat valide', passed: true, detail: 'Expire dans 71 jours.' }, { key: 'hsts', label: 'HSTS actif', passed: true, detail: 'max-age de deux ans.' }] },
  { key: 'messagerie', kind: 'dns_mail', name: 'Messagerie — SPF, DKIM et DMARC', target: 'nullsec.example', control: 'reseau.filtrage', at: '2026-12-14T06:00:00+01:00', status: 'derive', summary: 'DMARC en quarantaine : la politique cible est le rejet.', checks: [{ key: 'spf', label: 'SPF strict', passed: true, detail: 'Politique « -all ».' }, { key: 'dmarc', label: 'DMARC en rejet', passed: false, detail: 'Politique actuelle : quarantaine.' }] },
] as const;

/** Échanges sur les fiches : [type, clé de l'objet, auteur, date, texte, personnes citées]. */
export const COMMENTS: readonly (readonly ['risk' | 'control' | 'document' | 'nc' | 'incident' | 'vulnerability' | 'supplier', string, Person, string, string, readonly Person[]])[] = [
  ['risk', 'script', 'ines', '2026-12-14T14:20:00+01:00', 'Le risque s’est réalisé vendredi, à petite échelle. Je laisse la vraisemblance à 3 tant que le correctif n’est pas en production.', ['elodie']],
  ['risk', 'personne-cle', 'adrien', '2026-12-18T17:45:00+01:00', 'Vu en revue de direction : la doublure doit être prête avant l’exercice de mars. Hugo, dis-moi si le planning tient.', ['hugo']],
  ['risk', 'personne-cle', 'hugo', '2026-12-21T09:30:00+01:00', 'Il tient. Sarah a reconstruit un nœud seule jeudi, il reste la bascule complète.', []],
  ['nc', 'seuil', 'thomas', '2026-12-17T15:00:00+01:00', 'La cause racine me paraît juste. Je vérifierai en avril le temps d’attente du second valideur, pas seulement le blocage technique.', ['elodie', 'yanis']],
  ['document', 'fournisseurs', 'ines', '2026-12-21T11:10:00+01:00', 'Relu. Une remarque : préciser qui tranche quand l’avis de sécurité est défavorable. Pour moi, le directeur général.', ['sofia']],
  ['vulnerability', 'quota', 'yanis', '2026-12-14T08:50:00+01:00', 'Règle de surveillance active depuis samedi 9 h. Deux déclenchements ce week-end, tous deux légitimes.', []],
  ['supplier', 'messidor', 'sofia', '2026-12-21T16:00:00+01:00', 'Réponses reçues. Deux points à négocier : notification sous 24 heures et liste des sous-traitants.', ['yanis']],
  ['incident', 'script', 'yanis', '2026-12-17T10:15:00+01:00', 'Compte rendu remis aux quatre clients. Deux demandent à être présents pendant la recette du correctif, je propose d’accepter.', ['elodie', 'adrien']],
  ['control', 'fournisseurs.suivi', 'thomas', '2026-11-26T09:40:00+01:00', 'D’accord avec « inefficace » : le suivi existe pour les trois critiques, mais rien n’est écrit pour les autres.', ['sofia']],
];

export const CUSTOM_ROLE = {
  key: 'referent-donnees', name: 'Référent données personnelles', description: 'Tient le registre des traitements, les analyses d’impact et les documents associés.', permissions: { traitements: 'gestion', documents: 'gestion', fournisseurs: 'lecture' },
} as const;

/** Historique mensuel : [date, conformité %, risques critiques, élevés, vulnérabilités, actions en retard, preuves à jour %]. */
export const SNAPSHOTS: readonly (readonly [string, number, number, number, number, number, number])[] = [
  ['2026-02-28', 38, 2, 8, 0, 0, 40], ['2026-03-31', 52, 2, 7, 0, 0, 55], ['2026-04-30', 61, 2, 6, 0, 1, 68], ['2026-05-31', 66, 1, 6, 0, 2, 72],
  ['2026-06-30', 71, 1, 5, 0, 1, 78], ['2026-07-31', 73, 1, 5, 0, 1, 80], ['2026-08-31', 75, 0, 5, 0, 1, 84], ['2026-09-30', 74, 0, 4, 1, 2, 83],
  ['2026-10-31', 82, 0, 3, 1, 1, 85], ['2026-11-30', 89, 0, 3, 5, 2, 83],
];
