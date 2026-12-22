import type { EbiosWorkspaceData } from '@toron/core';

import type { Person } from './entreprise.ts';

// Contrôles, actifs, risques, étude EBIOS RM, vulnérabilités, incidents,
// dérogations et revues d'accès de Nullsec Corp.

/** Contrôles repris du catalogue : [modèle, responsable, mise en œuvre chez Nullsec Corp, activé le]. */
export const CONTROLS: readonly (readonly [string, Person, string, string])[] = [
  ['gouvernance.contexte', 'ines', 'Note de contexte revue chaque janvier : enjeux, parties intéressées (clients, ANSSI, assureur, salariés) et limites du périmètre.', '2026-01-19'],
  ['gouvernance.pssi', 'ines', 'PSSI v2.0 approuvée le 24 février 2026, lue et acceptée dans Toron par chaque titulaire de compte.', '2026-02-24'],
  ['gouvernance.organisation', 'adrien', 'Comité de sécurité le premier mardi du mois ; responsabilités nommées au chapitre 4 de la PSSI.', '2026-02-24'],
  ['gouvernance.objectifs', 'ines', 'Cinq objectifs chiffrés, relevés chaque mois et présentés au comité.', '2026-03-03'],
  ['gouvernance.documentation', 'sofia', 'Documents gérés dans Toron : approbation par une autre personne que l’auteur, revue annuelle.', '2026-02-24'],
  ['gouvernance.changements', 'elodie', 'Demande de changement avec retour arrière décrit ; production figée du vendredi midi au lundi matin.', '2026-03-10'],
  ['gouvernance.veille', 'yanis', 'Bulletins du CERT-FR et flux de renseignement lus chaque matin par le SOC ; adhésion à un réseau d’échange entre pairs.', '2026-03-03'],
  ['gouvernance.revue_direction', 'adrien', 'Deux revues par an, en juin et en décembre, communes à la sécurité et à la qualité.', '2026-06-25'],
  ['risques.appreciation', 'ines', 'Étude EBIOS RM annuelle et registre unique ; acceptation écrite du directeur général au-dessus du niveau moyen.', '2026-02-10'],
  ['personnes.embauche', 'nadia', 'Identité, diplômes et deux références vérifiés ; casier présenté pour le SOC, les tests d’intrusion et l’administration.', '2026-03-10'],
  ['personnes.contrats', 'nadia', 'Clause de confidentialité de cinq ans dans tous les contrats de travail et de prestation.', '2026-03-10'],
  ['personnes.charte', 'ines', 'Charte annexée au règlement intérieur après avis du CSE, acceptée dans Toron.', '2026-04-02'],
  ['personnes.sensibilisation', 'ines', 'Session annuelle obligatoire, parcours CyberLearn par métier et deux exercices d’hameçonnage par an.', '2026-04-14'],
  ['personnes.mouvements', 'nadia', 'Fiche d’arrivée dix jours avant ; accès coupés à l’heure de départ communiquée par les ressources humaines.', '2026-03-10'],
  ['personnes.teletravail', 'hugo', 'Réseau privé obligatoire, filtre de confidentialité fourni, impression confidentielle interdite hors des locaux.', '2026-04-02'],
  ['actifs.recensement', 'ines', 'Quatre activités, vingt-deux actifs supports, un responsable par activité.', '2026-02-10'],
  ['actifs.inventaire', 'hugo', 'Inventaire alimenté par Hune et par l’hyperviseur, rapproché de la comptabilité chaque trimestre.', '2026-03-17'],
  ['actifs.classification', 'ines', 'Quatre niveaux, marquage en tête de document, protocole TLP avec les clients et les pairs.', '2026-04-21'],
  ['actifs.supports', 'hugo', 'Clés USB bloquées par défaut ; effacement cryptographique puis broyage avec certificat.', '2026-04-21'],
  ['acces.politique', 'hugo', 'Cinq profils types ; toute exception est limitée dans le temps et tracée.', '2026-03-17'],
  ['acces.comptes', 'hugo', 'Comptes nominatifs créés depuis la fiche d’arrivée ; comptes de service avec propriétaire nommé.', '2026-03-17'],
  ['acces.revue', 'hugo', 'Revue trimestrielle des comptes à privilèges et des accès clients, semestrielle pour le reste.', '2026-04-07'],
  ['acces.authentification', 'hugo', 'Clé FIDO2 pour tous, deux clés par personne ; secrets dans Vault, durée de vie d’une heure pour les accès techniques.', '2026-01-26'],
  ['acces.distants', 'hugo', 'Réseau privé chiffré, clé FIDO2 et vérification de l’état du poste avant toute connexion.', '2026-01-26'],
  ['administration.comptes', 'hugo', 'Quatre administrateurs, comptes « adm- » dédiés, élévation de quatre heures au plus par le bastion.', '2026-03-17'],
  ['administration.annuaires', 'hugo', 'Annuaire cloisonné par niveau, deux comptes de secours sous scellés dont l’usage alerte le SOC.', '2026-03-24'],
  ['postes.terminaux', 'hugo', '104 postes administrés par Hune ; un poste non conforme perd l’accès au réseau interne.', '2026-02-02'],
  ['postes.chiffrement', 'hugo', 'Disques chiffrés, clé de récupération dans Vault, contrôle quotidien de l’état.', '2026-02-02'],
  ['postes.malveillants', 'yanis', 'Agent de détection sur tous les postes et serveurs, isolement possible en un geste depuis le SOC.', '2026-02-02'],
  ['exploitation.vulnerabilites', 'hugo', 'Analyse hebdomadaire des serveurs et quotidienne des images ; délais de 7, 30, 90 et 180 jours.', '2026-04-14'],
  ['exploitation.configuration', 'hugo', 'Configurations décrites en code, appliquées par la chaîne d’intégration, écart signalé chaque nuit.', '2026-04-14'],
  ['exploitation.sauvegardes', 'hugo', 'Trois copies dont une verrouillée trente jours ; un test de restauration par trimestre.', '2026-04-07'],
  ['exploitation.journalisation', 'yanis', 'Journaux envoyés en continu vers une zone non effaçable, conservés un an, horloges synchronisées.', '2026-03-03'],
  ['exploitation.cryptographie', 'elodie', 'TLS 1.3, AES-256, signature Ed25519 des commandes ; clé dans un module matériel, accès à deux personnes.', '2026-04-28'],
  ['exploitation.cloud', 'hugo', 'Hébergement dans l’Union européenne uniquement ; plan de réversibilité testé tous les deux ans.', '2026-03-24'],
  ['reseau.cloisonnement', 'hugo', 'Quatre zones : interne, production, SOC, laboratoire ; refus par défaut entre elles.', '2026-03-24'],
  ['reseau.filtrage', 'hugo', 'Pare-feu redondants à Lyon et à Lille, règles revues chaque semestre, sorties limitées à une liste.', '2026-03-24'],
  ['developpement.cycle', 'elodie', 'Relecture obligatoire, analyses bloquantes, artefacts signés, déploiement progressif 1 %, 10 %, 100 %.', '2026-04-28'],
  ['developpement.environnements', 'elodie', 'Comptes et secrets distincts par environnement ; recette sur un parc simulé de 400 machines.', '2026-04-28'],
  ['fournisseurs.cartographie', 'sofia', 'Dix fournisseurs classés en trois niveaux, dont trois critiques.', '2026-05-05'],
  ['fournisseurs.contrats', 'sofia', 'Annexe de sécurité type : notification sous 24 heures, audit, localisation, réversibilité.', '2026-05-05'],
  ['fournisseurs.suivi', 'sofia', 'Questionnaire annuel des fournisseurs critiques par le portail Toron, alerte avant expiration des attestations.', '2026-05-05'],
  ['incidents.procedure', 'yanis', 'Trois niveaux, astreinte permanente, fiches réflexes à jour dans la console du SOC.', '2026-03-31'],
  ['incidents.signalement', 'yanis', 'Poste 3000 à toute heure et bouton « Signaler » de la messagerie ; réponse sous une heure.', '2026-03-31'],
  ['incidents.notification', 'ines', 'Échéancier NIS 2 et RGPD calculé dès la qualification ; clients prévenus sous 24 heures.', '2026-06-15'],
  ['incidents.retex', 'yanis', 'Retour d’expérience sous quinze jours pour tout incident majeur, actions inscrites au plan d’action.', '2026-03-31'],
  ['continuite.bia', 'sofia', 'Bilan d’impact de mars 2026 : six activités, deux vitales.', '2026-03-24'],
  ['continuite.plans', 'yanis', 'Plan de continuité v1.1 : quatre scénarios, bascule de Lyon sur Lille.', '2026-05-12'],
  ['continuite.crise', 'adrien', 'Cellule de crise réunie en une heure, ligne de conférence indépendante de la messagerie.', '2026-05-12'],
  ['continuite.exercices', 'yanis', 'Une bascule réelle et un exercice de crise par an au minimum.', '2026-05-12'],
  ['physique.acces', 'hugo', 'Badge nominatif, accompagnement des visiteurs, zone SOC réservée à vingt-six badges.', '2026-02-02'],
  ['physique.protection', 'hugo', 'Baies fermées, onduleurs contrôlés chaque année, détection d’eau et de fumée.', '2026-02-02'],
  ['conformite.obligations', 'sofia', 'Registre des obligations revu chaque trimestre avec le cabinet juridique.', '2026-05-05'],
  ['conformite.donnees_personnelles', 'sofia', 'Registre de huit traitements, réponses aux demandes sous un mois.', '2026-03-24'],
  ['conformite.aipd', 'sofia', 'Analyse d’impact avant tout traitement à risque ; deux réalisées en 2026.', '2026-06-01'],
  ['conformite.audit', 'thomas', 'Programme annuel : un audit interne complet et deux audits ciblés.', '2026-05-19'],
  ['conformite.actions_correctives', 'sofia', 'Écart analysé jusqu’à sa cause, efficacité vérifiée trois mois après la clôture.', '2026-05-19'],
];

/** Revues d'efficacité : [contrôle, date, relecteur, méthode, résultat, constat, preuve]. */
export const CONTROL_REVIEWS: readonly (readonly [string, string, Person, string, string, string, string | null])[] = [
  ['acces.authentification', '2026-09-15', 'thomas', 'echantillonnage', 'efficace', 'Vingt-cinq comptes tirés au sort : tous protégés par une clé FIDO2. Deux salariés n’avaient pas encore reçu leur clé de secours, remise le lendemain.', 'mfa-t3'],
  ['administration.comptes', '2026-09-15', 'thomas', 'echantillonnage', 'partiellement_efficace', 'Trois élévations sur trente dépassaient huit heures et deux n’avaient pas de numéro de ticket. Limite de quatre heures appliquée au bastion depuis le 9 octobre.', null],
  ['exploitation.sauvegardes', '2026-10-21', 'ines', 'test_technique', 'efficace', 'Base Hune restaurée depuis la copie hors site en 2 h 48 pour un objectif de 4 heures ; perte de données mesurée : 6 minutes.', 'restauration-t4'],
  ['exploitation.sauvegardes', '2026-07-08', 'ines', 'test_technique', 'partiellement_efficace', 'Dépôts de code restaurés en 5 h 10, mais onze heures de travail perdues : la sauvegarde ne tournait que la nuit.', 'restauration-t3'],
  ['exploitation.vulnerabilites', '2026-12-04', 'ines', 'revue_documentaire', 'partiellement_efficace', 'Délais tenus pour toutes les failles critiques ; quatre failles moyennes sur vingt-trois dépassent quatre-vingt-dix jours, toutes dans le laboratoire de Nantes.', 'scan-hebdo'],
  ['developpement.cycle', '2026-09-17', 'thomas', 'observation', 'efficace', 'Dix livraisons suivies de bout en bout : relecture, analyses et signature présentes à chaque fois.', null],
  ['reseau.cloisonnement', '2026-09-16', 'thomas', 'test_technique', 'partiellement_efficace', 'Un flux oublié permettait au laboratoire de joindre le serveur de fichiers interne. Règle supprimée le 18 septembre, revue complète demandée.', null],
  ['incidents.procedure', '2026-06-12', 'ines', 'entretien', 'efficace', 'Trois analystes de nuit interrogés : niveaux, contacts et délais connus.', null],
  ['personnes.sensibilisation', '2026-11-20', 'nadia', 'revue_documentaire', 'efficace', '88 salariés sur 92 à jour ; les quatre absents sont en congé long et suivront la session à leur retour.', 'emargement'],
  ['personnes.mouvements', '2026-07-21', 'thomas', 'echantillonnage', 'partiellement_efficace', 'Neuf départs contrôlés : huit accès coupés dans l’heure, un compte de prestataire resté ouvert dix-neuf jours.', null],
  ['fournisseurs.suivi', '2026-11-25', 'ines', 'revue_documentaire', 'inefficace', 'Deux fournisseurs importants sur cinq n’ont jamais été évalués et la procédure n’est pas encore approuvée.', null],
  ['continuite.exercices', '2026-10-12', 'ines', 'observation', 'partiellement_efficace', 'Supervision rétablie en 52 minutes. Hune rétablie en 4 h 35 pour un objectif de 4 heures.', 'bascule'],
  ['physique.acces', '2026-09-14', 'thomas', 'observation', 'efficace', 'Registre des visiteurs complet à Lyon et à Lille ; accès de la zone SOC conforme à la liste.', null],
  ['conformite.donnees_personnelles', '2026-11-12', 'ines', 'revue_documentaire', 'efficace', 'Registre complet, trois demandes sur trois traitées en moins d’un mois.', null],
  ['postes.chiffrement', '2026-12-01', 'yanis', 'test_technique', 'efficace', '104 postes sur 104 chiffrés, clés de récupération présentes dans le coffre.', 'postes'],
  ['postes.terminaux', '2026-12-01', 'ines', 'revue_documentaire', 'efficace', '104 postes rattachés à Hune, dont douze en réserve. Deux postes isolés automatiquement en novembre pour un correctif manquant, revenus à la normale le jour même.', 'postes'],
  ['postes.malveillants', '2026-12-02', 'ines', 'test_technique', 'efficace', 'Fichier de test déposé sur trois postes et un serveur : quatre alertes reçues en moins de deux minutes.', null],
  ['exploitation.journalisation', '2026-12-02', 'ines', 'revue_documentaire', 'partiellement_efficace', 'Conservation d’un an vérifiée sur vingt sources. Les deux commutateurs de Nantes n’envoient toujours pas leurs journaux ; branchement prévu le 14 janvier.', 'journaux'],
  ['exploitation.sauvegardes', '2026-12-02', 'ines', 'revue_documentaire', 'efficace', 'Aucune base sans sauvegarde de moins de vingt-quatre heures en novembre ; copie verrouillée présente pour les trente derniers jours.', null],
  ['gouvernance.veille', '2026-11-03', 'ines', 'entretien', 'efficace', 'Dix bulletins d’octobre pris au hasard : tous lus dans la journée, trois ont donné lieu à une vérification du parc.', null],
  ['gouvernance.changements', '2026-12-16', 'thomas', 'echantillonnage', 'partiellement_efficace', 'Quinze changements d’infrastructure conformes. Le script du 11 décembre a contourné la double validation par des envois de vingt postes : la règle existe, l’outil ne l’impose pas encore.', null],
  ['actifs.inventaire', '2026-09-18', 'ines', 'revue_documentaire', 'efficace', 'Inventaire rapproché de la comptabilité : aucun écart sur les serveurs, un écran de Nantes non recensé.', 'inventaire'],
  ['acces.comptes', '2026-10-08', 'ines', 'echantillonnage', 'efficace', 'Trente comptes contrôlés, tous nominatifs et rattachés à une fiche d’arrivée. Chaque compte de service a un propriétaire.', 'revue-acces'],
  ['acces.revue', '2026-10-08', 'thomas', 'revue_documentaire', 'efficace', 'Revue du troisième trimestre menée dans les délais ; les retraits décidés sont effectifs.', 'revue-acces'],
  ['acces.distants', '2026-07-15', 'ines', 'test_technique', 'efficace', 'Connexion tentée depuis un poste sans correctif, puis sans clé matérielle : refusée dans les deux cas.', null],
  ['incidents.signalement', '2026-10-16', 'ines', 'test_technique', 'efficace', 'Exercice d’octobre : premier signalement au bout de trois minutes, cinquante-huit au total sur quatre-vingt-onze messages.', 'hameconnage'],
  ['incidents.retex', '2026-09-17', 'thomas', 'revue_documentaire', 'efficace', 'Retour d’expérience de l’incident de mai rendu en treize jours ; trois actions sur trois terminées.', null],
  ['conformite.actions_correctives', '2026-12-17', 'thomas', 'revue_documentaire', 'partiellement_efficace', 'Causes recherchées pour les six écarts de l’année. 82 % des actions sont faites à la date prévue, pour un objectif de 90 %.', null],
  ['gouvernance.objectifs', '2026-12-21', 'adrien', 'revue_documentaire', 'partiellement_efficace', 'Indicateurs relevés chaque mois. Deux cibles manquées : délai de remise des rapports et délai des actions correctives.', 'revue-decembre'],
  ['reseau.filtrage', '2026-09-18', 'ines', 'revue_documentaire', 'partiellement_efficace', '214 règles relues, neuf supprimées. Une règle temporaire de décembre 2025 était restée active faute de date de fin.', null],
  ['exploitation.configuration', '2026-10-14', 'ines', 'test_technique', 'efficace', 'Réglage modifié volontairement sur un serveur de recette : écart signalé la nuit suivante, configuration rétablie.', null],
  ['actifs.supports', '2026-10-28', 'ines', 'echantillonnage', 'efficace', 'Onze disques détruits depuis avril, onze certificats présents.', null],
];

export type AssetCategory = 'materiel' | 'logiciel' | 'donnees' | 'flux';
/** Actifs : [clé, nom, catégorie, description, responsable, D, I, C, P]. */
export const ASSETS: readonly (readonly [string, string, AssetCategory, string, Person, number, number, number, number])[] = [
  ['hune', 'Hune — plateforme d’infogérance', 'logiciel', 'Serveurs d’application et passerelle des agents, 14 600 postes et serveurs gérés. Hébergement en région parisienne, secours à Lille.', 'elodie', 4, 4, 4, 4],
  ['signature', 'Clé de signature des commandes Hune', 'donnees', 'Paire Ed25519 conservée dans un module matériel. Sa perte ou son vol permettrait d’agir sur tous les parcs.', 'elodie', 3, 4, 4, 4],
  ['siem', 'Moteur de corrélation du SOC', 'logiciel', 'Collecte et corrélation de 1,9 milliard d’événements par mois, règles de détection et tableaux de bord des analystes.', 'yanis', 4, 4, 3, 4],
  ['journaux', 'Journaux de sécurité des clients', 'donnees', 'Douze mois de journaux de 118 clients, stockage non effaçable.', 'yanis', 3, 4, 4, 4],
  ['rapports', 'Coffre des rapports de tests d’intrusion', 'donnees', 'Rapports des trois dernières années : failles détaillées et preuves d’exploitation chez les clients.', 'ines', 2, 3, 4, 4],
  ['bastion', 'Bastion d’administration', 'logiciel', 'Point de passage unique des administrateurs, sessions enregistrées.', 'hugo', 3, 4, 4, 4],
  ['annuaire', 'Annuaire et authentification centrale', 'logiciel', 'Identités des salariés et des prestataires, clés FIDO2, fédération avec les applications.', 'hugo', 4, 4, 3, 4],
  ['vault', 'Coffre de secrets Vault', 'logiciel', 'Secrets applicatifs, identifiants temporaires de bases de données, clés de récupération des postes.', 'hugo', 3, 4, 4, 3],
  ['git', 'Forge logicielle et chaîne de construction', 'logiciel', 'Dépôts de code, intégration continue et registre d’images signées.', 'elodie', 3, 4, 3, 3],
  ['edr', 'Agents de détection des postes et serveurs', 'logiciel', 'Protection des 104 postes et 61 serveurs de Nullsec Corp.', 'yanis', 3, 3, 2, 3],
  ['tickets', 'Outil de tickets et base de connaissances', 'logiciel', 'Demandes des clients, comptes rendus d’intervention, fiches réflexes.', 'hugo', 3, 3, 3, 3],
  ['portail', 'Portail client', 'logiciel', 'Rapports mensuels, suivi des alertes et trace des prises en main.', 'elodie', 3, 3, 3, 3],
  ['cyberlearn', 'CyberLearn — plateforme de formation', 'logiciel', 'Parcours de sensibilisation interne et proposé aux clients.', 'nadia', 1, 2, 2, 2],
  ['hyperviseurs', 'Hyperviseurs de Lille', 'materiel', 'Trois serveurs en grappe au centre de données de Lille : secours de Hune, SOC et outils internes.', 'hugo', 4, 3, 3, 2],
  ['sauvegardes', 'Baie de sauvegarde et copies verrouillées', 'materiel', 'Baie de Lille, stockage objet hors site verrouillé trente jours, disques hors ligne à Lyon.', 'hugo', 4, 4, 4, 3],
  ['parefeu', 'Pare-feu de Lyon et de Lille', 'materiel', 'Deux paires redondantes, terminaison du réseau privé.', 'hugo', 4, 3, 2, 3],
  ['postes', 'Parc de 104 postes de travail', 'materiel', '92 postes attribués et 12 en réserve, chiffrés et administrés par Hune.', 'hugo', 2, 2, 3, 2],
  ['labo', 'Laboratoire de tests d’intrusion', 'materiel', 'Réseau isolé : postes d’attaque, cibles de démonstration, matériel radio.', 'ines', 2, 2, 3, 2],
  ['rh', 'Dossiers du personnel et paie', 'donnees', 'Contrats, rémunérations, visites médicales (aptitude seulement).', 'nadia', 2, 3, 4, 2],
  ['flux-agents', 'Liaison des agents Hune', 'flux', 'Connexions sortantes chiffrées avec authentification mutuelle, commandes signées.', 'elodie', 4, 4, 3, 3],
  ['flux-journaux', 'Collecte des journaux des clients', 'flux', 'Flux chiffrés depuis les collecteurs installés chez les clients.', 'yanis', 3, 4, 3, 3],
  ['flux-secours', 'Réplication entre l’hébergeur et Lille', 'flux', 'Réplication continue de la base Hune, retard mesuré en permanence.', 'hugo', 4, 4, 3, 2],
];

type Band = 'faible' | 'moyen' | 'eleve' | 'critique';
export interface DemoRisk {
  key: string;
  title: string;
  value: string;
  scenario: string;
  source: 'manual' | 'ebios';
  gross: readonly [number, number];
  net: readonly [number, number];
  treatment: 'reduire' | 'transferer' | 'accepter' | 'eviter';
  target: Band;
  owner: Person;
  nextReview: string;
  controls: readonly string[];
  assets: readonly string[];
  processes: readonly string[];
  /** Cotation nette de février 2026, avant traitement complet. */
  february: readonly [number, number];
  acceptance?: { by: Person; at: string; rationale: string; expires: string };
}

export const RISKS: readonly DemoRisk[] = [
  {
    key: 'rebond', title: 'Compromission de Hune et propagation aux parcs des clients', source: 'ebios',
    value: 'Confiance des 118 clients, disponibilité de 14 600 postes et serveurs',
    scenario: 'Un groupe criminel compromet le poste d’un développeur par une dépendance piégée, obtient un accès à la chaîne de construction et tente de faire signer une mise à jour de l’agent. Une commande malveillante signée chiffrerait en quelques minutes les parcs de tous les clients.',
    gross: [4, 3], net: [4, 2], february: [4, 3], treatment: 'reduire', target: 'moyen', owner: 'elodie', nextReview: '2027-02-10',
    controls: ['developpement.cycle', 'exploitation.cryptographie', 'developpement.environnements', 'gouvernance.changements', 'acces.authentification'],
    assets: ['hune', 'signature', 'git', 'flux-agents'], processes: ['dev-hune', 'infogerance'],
  },
  {
    key: 'script', title: 'Script défectueux exécuté sur l’ensemble du parc d’un client', source: 'manual',
    value: 'Continuité d’activité des clients',
    scenario: 'Un opérateur lance une mise à jour mal testée sans palier. Les postes redémarrent en boucle ; le client arrête sa production une demi-journée et engage notre responsabilité. Cas survenu à petite échelle le 11 décembre 2026.',
    gross: [4, 3], net: [3, 3], february: [4, 3], treatment: 'reduire', target: 'moyen', owner: 'elodie', nextReview: '2027-01-31',
    controls: ['gouvernance.changements', 'developpement.cycle'], assets: ['hune', 'flux-agents'], processes: ['infogerance'],
  },
  {
    key: 'privileges', title: 'Détournement du compte d’un administrateur', source: 'ebios',
    value: 'Intégrité du système interne et des accès aux clients',
    scenario: 'Un attaquant vole la session ouverte d’un administrateur par une page piégée et passe par le bastion avant l’expiration. Il crée un compte durable et consulte les coffres de secrets.',
    gross: [4, 3], net: [4, 1], february: [4, 2], treatment: 'reduire', target: 'moyen', owner: 'hugo', nextReview: '2027-02-10',
    controls: ['administration.comptes', 'administration.annuaires', 'acces.authentification', 'acces.revue', 'exploitation.journalisation'],
    assets: ['bastion', 'annuaire', 'vault'], processes: ['si-interne'],
  },
  {
    key: 'rapports', title: 'Fuite des rapports de tests d’intrusion', source: 'ebios',
    value: 'Confidentialité des failles de nos clients',
    scenario: 'Un rapport est envoyé à une mauvaise adresse, ou un coffre est consulté avec un compte volé. Les failles décrites sont exploitées avant d’être corrigées ; plusieurs clients rompent leur contrat.',
    gross: [4, 2], net: [3, 2], february: [4, 2], treatment: 'reduire', target: 'moyen', owner: 'ines', nextReview: '2027-02-10',
    controls: ['actifs.classification', 'acces.politique', 'acces.revue'], assets: ['rapports'], processes: ['pentest'],
  },
  {
    key: 'rancongiciel', title: 'Rançongiciel sur le système interne', source: 'manual',
    value: 'Fonctionnement de l’entreprise, image d’un spécialiste de la sécurité',
    scenario: 'Une pièce jointe exécutée sur un poste du service commercial mène au chiffrement du serveur de fichiers et de l’outil de tickets. Le SOC, cloisonné, continue de fonctionner, mais le support est arrêté.',
    gross: [4, 3], net: [3, 2], february: [3, 3], treatment: 'reduire', target: 'moyen', owner: 'ines', nextReview: '2027-02-10',
    controls: ['postes.malveillants', 'exploitation.sauvegardes', 'reseau.cloisonnement', 'personnes.sensibilisation'],
    assets: ['tickets', 'postes', 'sauvegardes'], processes: ['si-interne'],
  },
  {
    key: 'soc-arret', title: 'Interruption de la supervision 24 h/24', source: 'manual',
    value: 'Détection des attaques chez les clients',
    scenario: 'Incendie, coupure électrique ou évacuation du site de Lyon pendant la nuit. Si la bascule vers Lille échoue, des attaques en cours ne sont pas vues pendant plusieurs heures.',
    gross: [4, 2], net: [3, 1], february: [4, 2], treatment: 'reduire', target: 'moyen', owner: 'yanis', nextReview: '2027-04-08',
    controls: ['continuite.plans', 'continuite.exercices', 'continuite.crise'], assets: ['siem', 'hyperviseurs', 'flux-journaux'], processes: ['soc'],
  },
  {
    key: 'hebergeur', title: 'Défaillance de l’hébergeur de production', source: 'manual',
    value: 'Disponibilité de Hune et du portail',
    scenario: 'Panne régionale, liquidation ou rachat par un groupe soumis à un droit étranger. La bascule sur Lille tient quelques semaines, mais la capacité y est limitée à 60 % du parc.',
    gross: [4, 2], net: [3, 2], february: [4, 2], treatment: 'reduire', target: 'moyen', owner: 'hugo', nextReview: '2027-03-24',
    controls: ['exploitation.cloud', 'continuite.plans', 'fournisseurs.suivi'], assets: ['hune', 'portail', 'flux-secours'], processes: ['infogerance'],
  },
  {
    key: 'sauvegarde', title: 'Sauvegardes inutilisables le jour où l’on en a besoin', source: 'manual',
    value: 'Capacité à redémarrer',
    scenario: 'Une sauvegarde se termine sans erreur mais omet une base ajoutée récemment. L’absence n’est découverte qu’à la restauration, après un sinistre.',
    gross: [4, 2], net: [3, 1], february: [4, 2], treatment: 'reduire', target: 'moyen', owner: 'hugo', nextReview: '2027-04-07',
    controls: ['exploitation.sauvegardes'], assets: ['sauvegardes'], processes: ['si-interne'],
  },
  {
    key: 'personne-cle', title: 'Départ d’une personne clé de l’infrastructure', source: 'manual',
    value: 'Maintien en condition du système',
    scenario: 'Hugo Lenoir est le seul à maîtriser la grappe d’hyperviseurs et la réplication. Un départ ou un arrêt long retarderait toute reprise et bloquerait les évolutions.',
    gross: [3, 3], net: [3, 3], february: [3, 3], treatment: 'reduire', target: 'moyen', owner: 'adrien', nextReview: '2027-01-31',
    controls: ['gouvernance.documentation'], assets: ['hyperviseurs', 'flux-secours'], processes: ['si-interne', 'rh'],
  },
  {
    key: 'notification', title: 'Notification tardive d’un incident', source: 'manual',
    value: 'Respect de NIS 2, du RGPD et des contrats',
    scenario: 'Un incident survenu un week-end est qualifié tard ; l’alerte part après 24 heures. Sanction possible, et pénalités prévues par onze contrats.',
    gross: [3, 3], net: [3, 1], february: [3, 2], treatment: 'reduire', target: 'moyen', owner: 'ines', nextReview: '2027-06-15',
    controls: ['incidents.notification', 'incidents.procedure'], assets: [], processes: ['soc'],
  },
  {
    key: 'virement', title: 'Fraude au virement', source: 'manual',
    value: 'Trésorerie',
    scenario: 'Un faux courriel du directeur général ou d’un fournisseur demande un changement de coordonnées bancaires, appuyé par un appel à la voix imitée.',
    gross: [3, 3], net: [2, 2], february: [3, 2], treatment: 'reduire', target: 'moyen', owner: 'adrien', nextReview: '2027-05-15',
    controls: ['personnes.sensibilisation'], assets: [], processes: ['achats'],
  },
  {
    key: 'sinistre-lille', title: 'Sinistre sur le site de Lille', source: 'manual',
    value: 'Équipe de support et site de secours',
    scenario: 'Dégât des eaux ou incendie dans les bureaux de Lille. Les équipes travaillent à distance ; les pertes matérielles et d’exploitation sont assurées.',
    gross: [3, 2], net: [2, 2], february: [3, 2], treatment: 'transferer', target: 'moyen', owner: 'adrien', nextReview: '2027-09-30',
    controls: ['physique.protection', 'continuite.plans'], assets: ['parefeu'], processes: ['support'],
  },
  {
    key: 'labo', title: 'Failles non corrigées dans le laboratoire de Nantes', source: 'manual',
    value: 'Isolement du laboratoire',
    scenario: 'Les cibles d’entraînement sont volontairement vulnérables. Une erreur de cloisonnement en ferait un point d’entrée vers le réseau interne.',
    gross: [3, 3], net: [2, 2], february: [3, 3], treatment: 'accepter', target: 'moyen', owner: 'ines', nextReview: '2027-06-10',
    controls: ['reseau.cloisonnement', 'reseau.filtrage'], assets: ['labo'], processes: ['pentest'],
    acceptance: { by: 'adrien', at: '2026-12-10T15:30:00+01:00', expires: '2027-12-10', rationale: 'Ces machines doivent rester vulnérables pour servir à l’entraînement. Le réseau est isolé, le contrôle du cloisonnement devient trimestriel. Acceptation à revoir dans un an.' },
  },
  {
    key: 'portable', title: 'Perte ou vol d’un ordinateur portable en mission', source: 'manual',
    value: 'Données des clients en cours d’audit',
    scenario: 'Un consultant se fait voler son sac dans un train. Le disque est chiffré et la session verrouillée ; restent la perte de travail et l’information du client.',
    gross: [3, 3], net: [1, 3], february: [2, 3], treatment: 'accepter', target: 'moyen', owner: 'ines', nextReview: '2027-06-10',
    controls: ['postes.chiffrement', 'personnes.teletravail'], assets: ['postes'], processes: ['pentest'],
    acceptance: { by: 'adrien', at: '2026-06-25T11:00:00+02:00', expires: '2027-06-25', rationale: 'Trois vols en quatre ans, aucun accès aux données grâce au chiffrement. Le risque restant est limité à la valeur du matériel.' },
  },
];

const couple = (id: string, riskSource: string, targetObjective: string, motivation: 1 | 2 | 3 | 4, resources: 1 | 2 | 3 | 4, retained: boolean, rationale: string) =>
  ({ id, riskSource, targetObjective, motivation, resources, retained, rationale });

const CRIMINAL = 'Groupe criminel spécialisé dans les rançongiciels';
const STATE = 'Service de renseignement étranger';
const INSIDER = 'Salarié ou prestataire malveillant';

export const EBIOS_TITLE = 'Hune et supervision managée — étude 2026';
export const EBIOS_WORKSPACE: EbiosWorkspaceData = {
  missions: 'Nullsec Corp administre à distance 14 600 postes et serveurs pour 118 clients avec la plateforme Hune et surveille leurs journaux 24 heures sur 24. L’étude couvre Hune, le SOC, leurs équipes et leurs fournisseurs directs. Les tests d’intrusion sont traités sous l’angle de la confidentialité des rapports.',
  baselineNotes: 'Socle retenu : guide d’hygiène de l’ANSSI, annexe A de la norme ISO/IEC 27001 et référentiel ReCyF. Écarts principaux au 31 mars 2026 : élévations de privilèges non limitées dans le temps, dépôts de code sauvegardés une seule fois par jour, laboratoire de Nantes insuffisamment cloisonné.',
  businessValues: [
    { id: 'vm-1', name: 'Exécution de commandes sur les parcs clients', nature: 'processus', owner: 'Élodie Marchetti', description: 'Mises à jour, scripts et prise en main à distance, avec des droits d’administration.' },
    { id: 'vm-2', name: 'Détection et réponse 24 h/24', nature: 'processus', owner: 'Yanis Ferrand', description: 'Collecte, corrélation, qualification et alerte.' },
    { id: 'vm-3', name: 'Rapports de tests d’intrusion', nature: 'information', owner: 'Inès Carvalho', description: 'Failles non corrigées, chemins d’attaque et preuves.' },
    { id: 'vm-4', name: 'Clé de signature des commandes', nature: 'information', owner: 'Élodie Marchetti', description: 'Garantit aux agents que la commande vient bien de Nullsec Corp.' },
    { id: 'vm-5', name: 'Journaux de sécurité des clients', nature: 'information', owner: 'Yanis Ferrand', description: 'Un an d’historique, dont des données personnelles de connexion.' },
  ],
  supportingAssets: [
    { id: 'bs-1', name: 'Serveurs Hune', businessValueId: 'vm-1', assetId: null, category: 'logiciel' },
    { id: 'bs-2', name: 'Forge logicielle et chaîne de construction', businessValueId: 'vm-1', assetId: null, category: 'logiciel' },
    { id: 'bs-3', name: 'Module matériel de signature', businessValueId: 'vm-4', assetId: null, category: 'materiel' },
    { id: 'bs-4', name: 'Moteur de corrélation', businessValueId: 'vm-2', assetId: null, category: 'logiciel' },
    { id: 'bs-5', name: 'Postes des analystes de Lyon et de Lille', businessValueId: 'vm-2', assetId: null, category: 'materiel' },
    { id: 'bs-6', name: 'Coffre des rapports', businessValueId: 'vm-3', assetId: null, category: 'logiciel' },
    { id: 'bs-7', name: 'Stockage non effaçable des journaux', businessValueId: 'vm-5', assetId: null, category: 'materiel' },
    { id: 'bs-8', name: 'Bastion et annuaire', businessValueId: 'vm-1', assetId: null, category: 'logiciel' },
  ],
  fearedEvents: [
    { id: 'er-1', businessValueId: 'vm-1', label: 'Une commande malveillante est exécutée chez plusieurs clients', impact: 'Arrêt simultané de clients, mise en cause de notre responsabilité, survie de l’entreprise menacée.', gravity: 4 },
    { id: 'er-2', businessValueId: 'vm-4', label: 'La clé de signature est utilisée par un tiers', impact: 'Perte de confiance totale ; tous les agents doivent être réinstallés.', gravity: 4 },
    { id: 'er-3', businessValueId: 'vm-2', label: 'La supervision est aveugle pendant plus d’une heure', impact: 'Une attaque en cours n’est pas vue ; pénalités contractuelles.', gravity: 3 },
    { id: 'er-4', businessValueId: 'vm-3', label: 'Des rapports sont divulgués', impact: 'Failles exploitées chez les clients, résiliations, atteinte à la réputation.', gravity: 4 },
    { id: 'er-5', businessValueId: 'vm-5', label: 'Des journaux sont modifiés ou effacés', impact: 'Enquête impossible, preuves irrecevables.', gravity: 3 },
    { id: 'er-6', businessValueId: 'vm-1', label: 'Hune est indisponible plus de quatre heures', impact: 'Correctifs et support retardés ; mécontentement des clients.', gravity: 2 },
  ],
  srOvCouples: [
    couple('sr-1', CRIMINAL, 'Chiffrer les parcs des clients et exiger une rançon', 4, 4, true, 'Mode opératoire connu contre les infogérants : un seul accès ouvre des centaines de victimes.'),
    couple('sr-2', CRIMINAL, 'Voler et revendre les rapports de tests d’intrusion', 3, 3, true, 'Valeur marchande élevée, sans attaque visible.'),
    couple('sr-3', STATE, 'Écouter durablement un client par notre intermédiaire', 3, 4, true, 'Neuf clients travaillent pour la défense ou l’énergie.'),
    couple('sr-4', INSIDER, 'Emporter des données ou nuire avant un départ', 2, 3, true, 'Accès étendus de certaines fonctions ; un cas mineur en 2024.'),
    couple('sr-5', 'Concurrent', 'Obtenir la liste des clients et les tarifs', 2, 1, false, 'Impact limité, couvert par les mesures générales.'),
    couple('sr-6', 'Militant', 'Dégrader le site vitrine', 1, 2, false, 'Site statique, rétabli en quelques minutes.'),
  ],
  stakeholders: [
    { id: 'pp-1', name: 'Brumaire Cloud (hébergeur)', category: 'fournisseur', dependency: 4, penetration: 3, maturity: 4, trust: 3 },
    { id: 'pp-2', name: 'Germinal Datacenter', category: 'fournisseur', dependency: 3, penetration: 2, maturity: 3, trust: 3 },
    { id: 'pp-3', name: 'Auteurs de dépendances libres', category: 'partenaire', dependency: 4, penetration: 4, maturity: 2, trust: 2 },
    { id: 'pp-4', name: 'Prestataires de tests d’intrusion', category: 'prestataire', dependency: 2, penetration: 3, maturity: 3, trust: 3 },
    { id: 'pp-5', name: 'Administrateurs des clients', category: 'client', dependency: 2, penetration: 3, maturity: 2, trust: 2 },
    { id: 'pp-6', name: 'Ventôse Télécom', category: 'fournisseur', dependency: 3, penetration: 1, maturity: 3, trust: 3 },
  ],
  strategicScenarios: [
    { id: 'ss-1', title: 'Attaque par la chaîne logicielle', riskSource: CRIMINAL, targetObjective: 'Chiffrer les parcs des clients et exiger une rançon', stakeholderId: 'pp-3', fearedEventId: 'er-1', attackPath: 'Prise de contrôle d’une dépendance peu suivie, exécution dans la chaîne de construction, tentative de signature d’un agent modifié, diffusion à tous les parcs.', gravity: 4 },
    { id: 'ss-2', title: 'Vol de session d’un administrateur', riskSource: STATE, targetObjective: 'Écouter durablement un client par notre intermédiaire', stakeholderId: null, fearedEventId: 'er-5', attackPath: 'Page piégée visant un administrateur, réutilisation de sa session, passage par le bastion, création d’un compte durable et consultation des journaux.', gravity: 4 },
    { id: 'ss-3', title: 'Accès frauduleux au coffre des rapports', riskSource: CRIMINAL, targetObjective: 'Voler et revendre les rapports de tests d’intrusion', stakeholderId: 'pp-4', fearedEventId: 'er-4', attackPath: 'Compromission du poste d’un prestataire, utilisation de son accès au coffre, extraction progressive des rapports.', gravity: 4 },
    { id: 'ss-4', title: 'Abus d’accès par un opérateur', riskSource: INSIDER, targetObjective: 'Emporter des données ou nuire avant un départ', stakeholderId: null, fearedEventId: 'er-1', attackPath: 'Opérateur en conflit, script destructeur lancé sur les parcs qui lui sont attribués pendant son préavis.', gravity: 3 },
  ],
};

export interface DemoScenario {
  key: string;
  source: string;
  objective: string;
  strategicRef: string;
  likelihood: 'v1' | 'v2' | 'v3' | 'v4';
  gravity: number;
  risk: string | null;
  notes: string;
  /** [phase, technique MITRE ATT&CK, nom, action de l'attaquant] */
  chain: readonly (readonly ['connaitre' | 'rentrer' | 'trouver' | 'exploiter', string, string, string])[];
}

export const EBIOS_SCENARIOS: readonly DemoScenario[] = [
  {
    key: 'chaine', source: CRIMINAL, objective: 'Chiffrer les parcs des clients et exiger une rançon', strategicRef: 'Attaque par la chaîne logicielle',
    likelihood: 'v3', gravity: 4, risk: 'rebond',
    notes: 'Vraisemblance ramenée à 2 après traitement : dépendances figées, délai de sept jours, double relecture et signature hors ligne.',
    chain: [
      ['connaitre', 'T1593', 'Recherche sur des sites ouverts', 'Repérer les bibliothèques utilisées par Hune dans les avis de sécurité et les offres d’emploi'],
      ['connaitre', 'T1589', 'Identités', 'Identifier les développeurs de Nantes et leurs contributions publiques'],
      ['rentrer', 'T1195.001', 'Compromission de dépendances', 'Publier une version piégée d’une bibliothèque de journalisation'],
      ['rentrer', 'T1059.004', 'Interpréteur de commandes Unix', 'Exécuter le code piégé pendant la construction'],
      ['trouver', 'T1552.001', 'Secrets dans des fichiers', 'Chercher des jetons dans l’environnement de construction'],
      ['trouver', 'T1078', 'Comptes valides', 'Réutiliser un jeton pour accéder au registre d’images'],
      ['exploiter', 'T1072', 'Outils de déploiement', 'Faire diffuser un agent modifié par Hune'],
      ['exploiter', 'T1486', 'Chiffrement pour impact', 'Chiffrer les postes des clients de façon simultanée'],
    ],
  },
  {
    key: 'session', source: STATE, objective: 'Écouter durablement un client par notre intermédiaire', strategicRef: 'Vol de session d’un administrateur',
    likelihood: 'v3', gravity: 4, risk: 'privileges',
    notes: 'La clé FIDO2 bloque l’hameçonnage classique ; il reste le vol d’une session déjà ouverte sur le poste.',
    chain: [
      ['connaitre', 'T1591', 'Informations sur l’organisation', 'Cartographier l’équipe infrastructure à partir des réseaux professionnels'],
      ['rentrer', 'T1566.002', 'Hameçonnage par lien', 'Attirer un administrateur vers une page piégée sur un sujet technique'],
      ['rentrer', 'T1539', 'Vol de cookie de session', 'Dérober la session active du navigateur'],
      ['trouver', 'T1550.004', 'Utilisation du cookie de session', 'Se connecter au bastion avant l’expiration de la session'],
      ['trouver', 'T1098', 'Manipulation de comptes', 'Ajouter une clé d’authentification à un compte de service'],
      ['exploiter', 'T1213', 'Données de référentiels', 'Consulter les journaux et la documentation du client visé'],
      ['exploiter', 'T1567.002', 'Exfiltration vers un stockage en ligne', 'Extraire les données par petits volumes'],
    ],
  },
  {
    key: 'coffre', source: CRIMINAL, objective: 'Voler et revendre les rapports de tests d’intrusion', strategicRef: 'Accès frauduleux au coffre des rapports',
    likelihood: 'v3', gravity: 4, risk: 'rapports',
    notes: 'Les prestataires n’accèdent plus qu’aux rapports de leur mission depuis octobre 2026.',
    chain: [
      ['connaitre', 'T1589', 'Identités', 'Identifier les prestataires cités dans des conférences'],
      ['rentrer', 'T1199', 'Relation de confiance', 'Passer par le poste personnel d’un prestataire'],
      ['trouver', 'T1213', 'Données de référentiels', 'Parcourir le coffre avec le compte du prestataire'],
      ['exploiter', 'T1567.002', 'Exfiltration vers un stockage en ligne', 'Copier les rapports de plusieurs clients'],
    ],
  },
  {
    key: 'operateur', source: INSIDER, objective: 'Emporter des données ou nuire avant un départ', strategicRef: 'Abus d’accès par un opérateur',
    likelihood: 'v2', gravity: 3, risk: null,
    notes: 'Double validation au-delà de vingt postes et retrait des droits de masse dès l’annonce d’un départ. Risque suivi avec celui du script défectueux.',
    chain: [
      ['rentrer', 'T1078', 'Comptes valides', 'Utiliser ses propres droits pendant le préavis'],
      ['trouver', 'T1072', 'Outils de déploiement', 'Préparer un script visant les parcs attribués'],
      ['exploiter', 'T1485', 'Destruction de données', 'Lancer le script la nuit précédant le départ'],
    ],
  },
];

export interface DemoVulnerability {
  key: string;
  title: string;
  source: 'pentest' | 'scan' | 'audit_code' | 'bug_bounty' | 'cti' | 'fournisseur';
  campaign: string;
  cve: string | null;
  cvss: string;
  severity: 'critique' | 'elevee' | 'moyenne' | 'faible' | 'info';
  status: 'ouverte' | 'en_cours' | 'retest' | 'corrigee' | 'acceptee' | 'faux_positif';
  detected: string;
  due: string;
  remediated: string | null;
  asset: string;
  risk: string | null;
  owner: Person;
  description: string;
  remediation: string | null;
}

const PENTEST = 'Test d’intrusion externe de Hune — novembre 2026';
export const VULNERABILITIES: readonly DemoVulnerability[] = [
  { key: 'quota', title: 'Double validation contournable par découpage d’une action de masse', source: 'pentest', campaign: PENTEST, cve: null, cvss: '8.1', severity: 'elevee', status: 'en_cours', detected: '2026-11-13', due: '2027-01-15', remediated: null, asset: 'hune', risk: 'script', owner: 'elodie', description: 'Le seuil de vingt postes est vérifié par requête. Un opérateur authentifié peut lancer dix actions de dix-neuf postes sans seconde validation. Le compteur doit porter sur l’opérateur, le script et une fenêtre glissante de vingt-quatre heures.', remediation: 'Correctif relu, en recette sur le parc simulé depuis le 16 décembre. En attendant, une règle du SOC signale plus de vingt postes par heure et par opérateur. Échéance repoussée du 13 décembre au 15 janvier par dérogation.' },
  { key: 'rapport-lien', title: 'Lien de partage d’un rapport valide après révocation', source: 'pentest', campaign: PENTEST, cve: null, cvss: '6.5', severity: 'moyenne', status: 'retest', detected: '2026-11-13', due: '2027-02-11', remediated: null, asset: 'portail', risk: 'rapports', owner: 'elodie', description: 'Le lien reste utilisable jusqu’à quinze minutes après sa révocation, le temps que le cache expire.', remediation: 'Cache invalidé à la révocation, livré le 9 décembre. Vérification par l’auditeur prévue en janvier.' },
  { key: 'entete', title: 'Politique de sécurité du contenu trop permissive sur le portail client', source: 'pentest', campaign: PENTEST, cve: null, cvss: '4.7', severity: 'moyenne', status: 'corrigee', detected: '2026-11-13', due: '2027-02-11', remediated: '2026-11-27', asset: 'portail', risk: null, owner: 'elodie', description: 'La politique autorisait les scripts en ligne, ce qui réduit la protection en cas d’injection.', remediation: 'Scripts en ligne supprimés, politique stricte avec jeton par requête.' },
  { key: 'verbeux', title: 'Messages d’erreur révélant la version du serveur d’application', source: 'pentest', campaign: PENTEST, cve: null, cvss: '4.3', severity: 'moyenne', status: 'corrigee', detected: '2026-11-13', due: '2027-02-11', remediated: '2026-11-20', asset: 'hune', risk: null, owner: 'elodie', description: 'Une requête mal formée renvoyait la version exacte du serveur et le chemin d’un module.', remediation: 'Message générique et identifiant de corrélation.' },
  { key: 'openssh', title: 'OpenSSH vulnérable sur deux collecteurs de journaux', source: 'scan', campaign: 'Analyse hebdomadaire — semaine 31', cve: 'CVE-2024-6387', cvss: '8.1', severity: 'elevee', status: 'corrigee', detected: '2026-07-28', due: '2026-08-27', remediated: '2026-07-30', asset: 'siem', risk: null, owner: 'hugo', description: 'Deux collecteurs réinstallés depuis une ancienne image exécutaient une version vulnérable à une exécution de code à distance avant authentification.', remediation: 'Paquets mis à jour, ancienne image supprimée du catalogue, contrôle de version ajouté à la chaîne de construction.' },
  { key: 'nextjs', title: 'Contournement d’autorisation possible sur un outil interne', source: 'cti', campaign: 'Veille — mars 2026', cve: 'CVE-2025-29927', cvss: '9.1', severity: 'critique', status: 'corrigee', detected: '2026-03-12', due: '2026-03-19', remediated: '2026-03-13', asset: 'cyberlearn', risk: null, owner: 'elodie', description: 'Une instance de démonstration de CyberLearn n’avait pas reçu la mise à jour du cadre applicatif ; un en-tête forgé permettait de contourner la vérification d’accès.', remediation: 'Instance mise à jour le lendemain, puis ajoutée à l’inventaire et à l’analyse automatique. Journaux relus : aucune exploitation.' },
  { key: 'runc', title: 'Évasion de conteneur possible dans le laboratoire', source: 'scan', campaign: 'Analyse hebdomadaire — semaine 36', cve: 'CVE-2024-21626', cvss: '8.6', severity: 'elevee', status: 'acceptee', detected: '2026-09-01', due: '2026-10-01', remediated: null, asset: 'labo', risk: 'labo', owner: 'ines', description: 'Machine d’entraînement volontairement vulnérable, utilisée pour former les consultants à l’évasion de conteneur.', remediation: 'Risque accepté le 10 décembre 2026 avec le laboratoire. Machine étiquetée et isolée.' },
  { key: 'terrapin', title: 'Négociation SSH affaiblie sur les commutateurs de Nantes', source: 'scan', campaign: 'Analyse hebdomadaire — semaine 37', cve: 'CVE-2023-48795', cvss: '5.9', severity: 'moyenne', status: 'ouverte', detected: '2026-09-08', due: '2026-12-07', remediated: null, asset: 'labo', risk: null, owner: 'hugo', description: 'Les commutateurs du bureau de Nantes acceptent une négociation SSH affaiblie. L’attaque suppose une position d’interception sur le réseau d’administration.', remediation: 'Mise à jour du micrologiciel livrée par le constructeur le 1er décembre ; intervention planifiée le 14 janvier.' },
  { key: 'jeton', title: 'Jeton d’intégration exposé dans un dépôt privé', source: 'audit_code', campaign: 'Recherche de secrets — mai 2026', cve: null, cvss: '7.6', severity: 'elevee', status: 'corrigee', detected: '2026-05-18', due: '2026-06-17', remediated: '2026-05-18', asset: 'git', risk: 'rebond', owner: 'elodie', description: 'Un jeton d’accès à l’outil de tickets figurait dans un fichier de test. Il a été utilisé par un tiers : voir l’incident du 18 mai.', remediation: 'Jeton révoqué dans l’heure, historique nettoyé, contrôle bloquant avant l’envoi du code, jetons limités à une heure.' },
  { key: 'journal-agent', title: 'Nom d’utilisateur Windows écrit en clair dans les journaux de l’agent', source: 'bug_bounty', campaign: 'Signalements externes 2026', cve: null, cvss: '3.3', severity: 'faible', status: 'en_cours', detected: '2026-11-30', due: '2027-05-29', remediated: null, asset: 'flux-agents', risk: null, owner: 'elodie', description: 'Signalé par une chercheuse indépendante. Le journal local de l’agent contient le nom de session, lisible par un administrateur du poste.', remediation: 'Pseudonymisation prévue dans la version 4.8 de l’agent.' },
];

export interface DemoIncident {
  key: string;
  title: string;
  description: string;
  severity: 'mineur' | 'majeur' | 'critique';
  status: 'ouvert' | 'qualifie' | 'clos';
  opened: string;
  qualified: string | null;
  important: boolean;
  criteria: Record<string, boolean> | null;
  gdpr: boolean;
  rex: string | null;
  owner: Person;
  closed: string | null;
  events: readonly (readonly [string, string, string, Person])[];
  /** [nature, envoyée le] : l'échéance est calculée depuis la qualification. */
  notifications: readonly (readonly ['alerte_24h' | 'notification_72h' | 'rapport_30j' | 'cnil_72h', string | null])[];
}

export const INCIDENTS: readonly DemoIncident[] = [
  {
    key: 'jeton', title: 'Accès non autorisé à l’outil de tickets par un jeton exposé',
    description: 'Un jeton d’intégration présent dans un fichier de test a été utilisé depuis une adresse inconnue pour lire 214 tickets de six clients entre 6 h 12 et 8 h 47. Les tickets contenaient des noms, des adresses électroniques et des descriptions techniques, aucun mot de passe.',
    severity: 'majeur', status: 'clos', opened: '2026-05-18T08:52:00+02:00', qualified: '2026-05-18T10:15:00+02:00', important: true,
    criteria: { perturbation_operationnelle: false, pertes_financieres: false, impact_tiers: true }, gdpr: true,
    rex: 'Cause : le jeton, créé en 2024 pour un essai, n’expirait pas et donnait accès à tous les tickets. Le contrôle des secrets ne couvrait que la branche principale. Ce qui a fonctionné : détection par la règle « nouvelle adresse sur un compte de service », révocation en 23 minutes, six clients appelés dans la matinée. Ce qui a manqué : une liste des jetons actifs et un modèle de message prêt à l’emploi. Suites : jetons limités à une heure, contrôle bloquant sur toutes les branches, délai de notification des clients ramené à 24 heures dans la procédure.',
    owner: 'yanis', closed: '2026-06-15T17:00:00+02:00',
    events: [
      ['2026-05-18T08:52:00+02:00', 'detection', 'Alerte de corrélation : le compte de service de l’outil de tickets se connecte depuis une adresse jamais vue.', 'yanis'],
      ['2026-05-18T09:15:00+02:00', 'mesure', 'Jeton révoqué, compte de service désactivé, adresses d’origine bloquées.', 'hugo'],
      ['2026-05-18T10:15:00+02:00', 'qualification', 'Qualifié important au sens de NIS 2 : données de six clients consultées. Volet RGPD ouvert.', 'ines'],
      ['2026-05-18T11:40:00+02:00', 'communication', 'Les six clients concernés sont appelés, puis reçoivent un message écrit avec la liste de leurs tickets consultés.', 'yanis'],
      ['2026-05-19T09:20:00+02:00', 'analyse', 'Le jeton provient d’un fichier de test poussé en mars 2024. Aucun autre accès sur les douze mois de journaux.', 'elodie'],
      ['2026-05-22T16:00:00+02:00', 'mesure', 'Contrôle des secrets étendu à toutes les branches ; onze anciens jetons supprimés.', 'elodie'],
      ['2026-06-02T14:00:00+02:00', 'analyse', 'Réunion de retour d’expérience avec les équipes du SOC, du développement et de l’infrastructure.', 'yanis'],
    ],
    notifications: [['alerte_24h', '2026-05-18T17:30:00+02:00'], ['notification_72h', '2026-05-20T15:10:00+02:00'], ['rapport_30j', '2026-06-12T11:00:00+02:00'], ['cnil_72h', '2026-05-20T16:45:00+02:00']],
  },
  {
    key: 'hameconnage', title: 'Hameçonnage ciblé du service commercial',
    description: 'Onze commerciaux ont reçu une fausse invitation à un salon professionnel menant à une page de connexion imitée. Un clic, aucun identifiant utilisable : la clé FIDO2 ne répond pas à un autre domaine.',
    severity: 'mineur', status: 'clos', opened: '2026-09-23T09:05:00+02:00', qualified: null, important: false, criteria: null, gdpr: false, rex: null,
    owner: 'yanis', closed: '2026-09-23T16:30:00+02:00',
    events: [
      ['2026-09-23T09:05:00+02:00', 'detection', 'Signalement par trois commerciaux avec le bouton « Signaler ».', 'yanis'],
      ['2026-09-23T09:25:00+02:00', 'mesure', 'Message retiré des onze boîtes, domaine bloqué, poste concerné analysé : aucune trace d’exécution.', 'yanis'],
      ['2026-09-23T16:30:00+02:00', 'mesure', 'Domaine signalé à l’hébergeur ; exemple anonymisé ajouté à la formation.', 'ines'],
    ],
    notifications: [],
  },
  {
    key: 'script', title: 'Redémarrages en boucle après un script de mise à jour',
    description: 'Une mise à jour de pilote poussée par Hune a provoqué le redémarrage en boucle de 312 postes chez quatre clients. L’opérateur avait découpé le lot en actions de moins de vingt postes pour gagner du temps ; la double validation ne s’est pas déclenchée.',
    severity: 'majeur', status: 'qualifie', opened: '2026-12-11T14:20:00+01:00', qualified: '2026-12-11T15:30:00+01:00', important: true,
    criteria: { perturbation_operationnelle: true, pertes_financieres: false, impact_tiers: true }, gdpr: false, rex: null,
    owner: 'elodie', closed: null,
    events: [
      ['2026-12-11T14:20:00+01:00', 'detection', 'Deux clients signalent des redémarrages répétés ; la courbe des agents connectés chute.', 'yanis'],
      ['2026-12-11T14:34:00+01:00', 'mesure', 'Interrupteur d’urgence activé : aucune commande ne part plus vers les parcs.', 'elodie'],
      ['2026-12-11T15:30:00+01:00', 'qualification', 'Qualifié important au sens de NIS 2 : activité de quatre clients perturbée pendant plus de deux heures.', 'ines'],
      ['2026-12-11T16:05:00+01:00', 'communication', 'Les quatre clients sont appelés ; un pont de conférence reste ouvert jusqu’au rétablissement.', 'yanis'],
      ['2026-12-11T18:50:00+01:00', 'mesure', 'Pilote précédent rétabli sur les 312 postes, dont 27 avec une intervention sur place.', 'hugo'],
      ['2026-12-14T10:00:00+01:00', 'analyse', 'Cause confirmée : seuil vérifié par requête et non par opérateur. Même faille que celle relevée par le test d’intrusion de novembre.', 'elodie'],
      ['2026-12-17T09:30:00+01:00', 'communication', 'Compte rendu écrit remis aux quatre clients, avec le calendrier du correctif.', 'elodie'],
    ],
    notifications: [['alerte_24h', '2026-12-11T19:40:00+01:00'], ['notification_72h', '2026-12-14T11:15:00+01:00'], ['rapport_30j', null]],
  },
];

export const EXCEPTIONS = [
  {
    key: 'seuil', title: 'Correction du seuil de double validation reportée au 15 janvier', rule: 'Procédure de gestion des vulnérabilités, chapitre 3 — correction d’une faille élevée sous 30 jours',
    justification: 'Le correctif modifie le moteur d’exécution des commandes. Une livraison avant les congés, sans recette complète sur le parc simulé, ferait courir un risque supérieur à celui de la faille.',
    measures: 'Règle du SOC signalant plus de vingt postes par heure et par opérateur, revue quotidienne des actions de masse par la directrice technique, gel des mises à jour de pilotes jusqu’au 5 janvier.',
    control: 'developpement.cycle', asset: 'hune', requestedBy: 'elodie', owner: 'elodie', starts: '2026-12-13', expires: '2027-01-15', requestedAt: '2026-12-11T18:00:00+01:00',
    status: 'approuvee', decidedBy: 'ines', decidedAt: '2026-12-12T10:20:00+01:00', note: 'Accordée jusqu’au 15 janvier, sans prolongation possible. Point chaque mardi en comité.', closed: null,
  },
  {
    key: 'commutateurs', title: 'Commutateurs de Nantes non corrigés jusqu’à l’intervention de janvier', rule: 'Procédure de gestion des vulnérabilités, chapitre 3 — correction d’une faille moyenne sous 90 jours',
    justification: 'Le constructeur n’a livré le micrologiciel que le 1er décembre. L’intervention coupe le bureau pendant deux heures et nécessite un technicien sur place.',
    measures: 'Administration des commutateurs limitée au bastion, réseau d’administration séparé, surveillance des connexions par le SOC.',
    control: 'exploitation.vulnerabilites', asset: 'labo', requestedBy: 'hugo', owner: 'hugo', starts: '2026-12-15', expires: '2027-01-31', requestedAt: '2026-12-14T09:10:00+01:00',
    status: 'demandee', decidedBy: null, decidedAt: null, note: null, closed: null,
  },
  {
    key: 'imprimante', title: 'Compte partagé sur le traceur du bureau de Lyon', rule: 'Politique de gestion des accès, chapitre 2 — comptes partagés interdits',
    justification: 'Le traceur utilisé pour les affiches de salon ne gère qu’un seul compte.',
    measures: 'Aucune mesure proposée en dehors du changement annuel du mot de passe.',
    control: 'acces.comptes', asset: null, requestedBy: 'hugo', owner: 'hugo', starts: '2026-06-01', expires: '2027-05-31', requestedAt: '2026-05-20T14:00:00+02:00',
    status: 'refusee', decidedBy: 'ines', decidedAt: '2026-05-26T09:00:00+02:00', note: 'Refusée : le serveur d’impression permet d’authentifier chaque personne avant l’envoi au traceur.', closed: null,
  },
  {
    key: 'console', title: 'Accès au SOC sans clé FIDO2 pendant le remplacement d’un lot défectueux', rule: 'Politique de gestion des accès, chapitre 2 — clé FIDO2 obligatoire',
    justification: 'Un lot de neuf clés de sécurité tombait en panne. Le remplacement par le fournisseur prenait trois semaines.',
    measures: 'Code temporaire sur téléphone professionnel géré, accès depuis la salle du SOC seulement, revue quotidienne des connexions concernées.',
    control: 'acces.authentification', asset: 'siem', requestedBy: 'yanis', owner: 'yanis', starts: '2026-08-03', expires: '2026-08-31', requestedAt: '2026-07-31T08:30:00+02:00',
    status: 'cloturee', decidedBy: 'ines', decidedAt: '2026-07-31T11:00:00+02:00', note: 'Accordée pour quatre semaines.', closed: { by: 'ines', at: '2026-08-24T17:15:00+02:00', note: 'Neuf clés remplacées et vérifiées. Stock de réserve porté de cinq à quinze clés.' },
  },
] as const satisfies readonly {
  key: string; title: string; rule: string; justification: string; measures: string; control: string | null; asset: string | null;
  requestedBy: Person; owner: Person; starts: string; expires: string; requestedAt: string; status: string;
  decidedBy: Person | null; decidedAt: string | null; note: string | null; closed: { by: Person; at: string; note: string } | null;
}[];

type Decision = 'en_attente' | 'maintenu' | 'reduire' | 'revoquer';
export interface DemoAccessCampaign {
  key: string;
  title: string;
  system: string;
  reviewer: Person;
  due: string;
  created: string;
  closed: string | null;
  /** [compte, adresse, droits, privilégié, dernière connexion, décision, motif] */
  items: readonly (readonly [string, string | null, string, boolean, string, Decision, string | null])[];
}

export const ACCESS_CAMPAIGNS: readonly DemoAccessCampaign[] = [
  {
    key: 't4-bastion', title: 'Comptes à privilèges — quatrième trimestre 2026', system: 'Bastion d’administration', reviewer: 'hugo', due: '2027-01-08', created: '2026-12-14T09:00:00+01:00', closed: null,
    items: [
      ['adm-hugo.lenoir', 'hugo.lenoir@nullsec.example', 'Administrateur infrastructure', true, '21/12/2026', 'maintenu', 'Titulaire de la fonction.'],
      ['adm-sarah.moreau', 'sarah.moreau@nullsec.example', 'Administrateur infrastructure', true, '18/12/2026', 'en_attente', null],
      ['adm-elodie.marchetti', 'elodie.marchetti@nullsec.example', 'Administrateur Hune, signature', true, '17/12/2026', 'en_attente', null],
      ['adm-secours-1', null, 'Compte de secours sous scellés', true, 'jamais utilisé en 2026', 'maintenu', 'Scellé vérifié le 15 décembre.'],
      ['adm-secours-2', null, 'Compte de secours sous scellés', true, '08/10/2026 (exercice)', 'maintenu', 'Utilisé pendant l’exercice de bascule, scellé refait le lendemain.'],
      ['svc-sauvegarde', null, 'Lecture de toutes les bases', true, '22/12/2026', 'maintenu', 'Compte de service, propriétaire : Hugo Lenoir.'],
      ['svc-ancien-supervision', null, 'Lecture des hyperviseurs', true, '14/03/2026', 'revoquer', 'Ancien outil de supervision arrêté en mars.'],
      ['ext-fructidor-01', 'mission@fructidor-securite.example', 'Accès temporaire de test', false, '13/11/2026', 'revoquer', 'Mission terminée le 13 novembre.'],
    ],
  },
  {
    key: 't4-coffre', title: 'Accès au coffre des rapports — quatrième trimestre 2026', system: 'Coffre des rapports de tests d’intrusion', reviewer: 'ines', due: '2027-01-08', created: '2026-12-14T09:10:00+01:00', closed: null,
    items: [
      ['ines.carvalho', 'ines.carvalho@nullsec.example', 'Propriétaire du coffre', true, '20/12/2026', 'maintenu', 'Propriétaire désignée par la politique de classification.'],
      ['equipe-pentest', null, 'Lecture et écriture, rapports de ses missions', false, '22/12/2026', 'en_attente', null],
      ['thomas.okafor', 'thomas.okafor@nullsec.example', 'Lecture seule', false, '17/09/2026', 'reduire', 'Accès utile pendant l’audit de septembre ; à limiter à l’échantillon de l’audit.'],
    ],
  },
  {
    key: 't3', title: 'Comptes à privilèges — troisième trimestre 2026', system: 'Bastion d’administration', reviewer: 'hugo', due: '2026-10-09', created: '2026-09-28T09:00:00+02:00', closed: '2026-10-08T17:40:00+02:00',
    items: [
      ['adm-hugo.lenoir', 'hugo.lenoir@nullsec.example', 'Administrateur infrastructure', true, '28/09/2026', 'maintenu', 'Titulaire de la fonction.'],
      ['adm-sarah.moreau', 'sarah.moreau@nullsec.example', 'Administrateur infrastructure', true, '27/09/2026', 'maintenu', 'Titulaire de la fonction.'],
      ['adm-elodie.marchetti', 'elodie.marchetti@nullsec.example', 'Administrateur Hune, signature', true, '25/09/2026', 'maintenu', 'Titulaire de la fonction.'],
      ['adm-yanis.ferrand', 'yanis.ferrand@nullsec.example', 'Administrateur de la supervision', true, '02/07/2026', 'reduire', 'Droits d’écriture sur les hyperviseurs retirés, non nécessaires au SOC.'],
      ['ext-integrateur-reseau', 'support@ventose-telecom.example', 'Administration des pare-feu', true, '30/06/2026', 'revoquer', 'Fin de la migration ; accès rouvert sur demande si besoin.'],
    ],
  },
];
