import type { Person } from './entreprise.ts';

// Corps documentaire de Nullsec Corp : textes complets, au format HTML du
// Studio documentaire (balises admises par packages/core/src/document-html.ts).

const h = (t: string): string => `<h2>${t}</h2>`;
const h3 = (t: string): string => `<h3>${t}</h3>`;
const p = (t: string): string => `<p>${t}</p>`;
const ul = (...items: string[]): string => `<ul>${items.map((i) => `<li><p>${i}</p></li>`).join('')}</ul>`;
const ol = (...items: string[]): string => `<ol>${items.map((i) => `<li><p>${i}</p></li>`).join('')}</ol>`;
const table = (head: readonly string[], ...rows: readonly (readonly string[])[]): string =>
  `<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
const note = (tone: 'info' | 'warning' | 'critical' | 'success', title: string, body: string): string =>
  `<div data-callout="${tone}" data-callout-title="${title}" class="doc-callout doc-callout--${tone}"><p>${body}</p></div>`;
const history = (...rows: readonly (readonly [string, string, string, string])[]): string =>
  h('Historique des révisions') + table(['Version', 'Date', 'Auteur', 'Nature de la modification'], ...rows);

export interface DemoVersion {
  semver: string;
  status: 'brouillon' | 'en_revue' | 'publie';
  author: Person;
  createdAt: string;
  submittedAt?: string;
  approver?: Person;
  approvedAt?: string;
  approvalComment?: string;
  changeNote: string;
  body: string;
}

export interface DemoDocument {
  key: string;
  type: 'pssi' | 'politique' | 'procedure' | 'charte' | 'pca_pra' | 'fiche_processus' | 'autre';
  title: string;
  scope: 'smsi' | 'qms';
  owner: Person;
  reviewDue: string;
  classification: 'public' | 'interne' | 'confidentiel' | 'restreint';
  process?: string;
  acknowledgement?: boolean;
  /** Exigences couvertes, « référentiel:identifiant ». */
  covers: readonly string[];
  versions: readonly DemoVersion[];
}

const PSSI_V1 =
  h('1. Objet') +
  p('Cette première politique fixe les règles minimales de sécurité du système d’information de Nullsec Corp, dans l’attente de la politique complète prévue après l’appréciation des risques.') +
  h('2. Règles minimales') +
  ul(
    'Chaque personne dispose d’un compte nominatif et d’une clé matérielle FIDO2.',
    'Les postes sont chiffrés et administrés par l’équipe infrastructure.',
    'Les accès aux environnements des clients passent uniquement par le bastion.',
    'Tout événement suspect est signalé au SOC, au poste 3000, à toute heure.',
  ) +
  h('3. Responsabilités') +
  p('Le directeur général porte la politique. La responsable de la sécurité la met en œuvre et rend compte chaque trimestre au comité de direction.');

const PSSI_V2 =
  note('info', 'Engagement de la direction', 'Nos clients nous confient les clés de leur système d’information. Une faute de sécurité chez nous devient un incident chez eux. La direction s’engage à appliquer d’abord à Nullsec Corp les règles que nous recommandons, à y consacrer au moins 8 % du budget de fonctionnement et à revoir cette politique chaque année. — Adrien Valmont, directeur général') +
  h('1. Objet et périmètre') +
  p('La présente politique fixe les principes de sécurité de l’information applicables à l’ensemble de Nullsec Corp : les trois sites (Lyon, Lille, Nantes), les 92 salariés, les prestataires intervenant sur nos systèmes, et les services rendus aux clients.') +
  p('Elle couvre quatre activités : la supervision de sécurité (SOC 24 h/24), l’infogérance avec la plateforme Hune, les tests d’intrusion et le conseil. Les systèmes propres aux clients restent sous leur responsabilité ; les accès que nous y détenons sont dans le périmètre.') +
  h('2. Objectifs de sécurité pour 2026') +
  table(
    ['Objectif', 'Mesure', 'Cible', 'Responsable'],
    ['Empêcher tout rebond d’une compromission vers un client', 'Scripts Hune exécutés sans double validation', '0', 'Directrice technique'],
    ['Détecter vite', 'Délai médian de prise en compte d’une alerte critique', '15 minutes au plus', 'Responsable du SOC'],
    ['Corriger dans les délais', 'Vulnérabilités critiques corrigées sous 7 jours', '95 %', 'Responsable infrastructure'],
    ['Savoir restaurer', 'Tests de restauration réussis', '4 par an, un par trimestre', 'Responsable infrastructure'],
    ['Former', 'Salariés à jour de leur sensibilisation annuelle', '95 %', 'Responsable de la sécurité'],
  ) +
  h('3. Principes directeurs') +
  h3('3.1 Moindre privilège') +
  p('Un droit s’accorde pour une mission et une durée. Les droits d’administration permanents sont interdits en dehors des quatre administrateurs de l’infrastructure ; les autres élévations sont demandées au bastion, motivées par un numéro de ticket et limitées à quatre heures.') +
  h3('3.2 Séparation des environnements') +
  p('Le système interne, la production de Hune, les outils du SOC et le laboratoire de tests d’intrusion sont quatre zones distinctes. Aucun flux direct n’est autorisé du laboratoire vers les trois autres.') +
  h3('3.3 Double validation des actions de masse') +
  p('Toute action exécutée par Hune sur plus de vingt postes exige la validation d’une seconde personne et un déploiement progressif : 1 %, puis 10 %, puis la totalité du parc, avec un point d’arrêt entre chaque étape.') +
  h3('3.4 Traçabilité') +
  p('Les connexions, élévations de privilèges et actions sur les parcs clients sont journalisées, horodatées et conservées un an. Les journaux sont envoyés en continu vers une zone où même un administrateur ne peut pas les effacer.') +
  h3('3.5 Transparence') +
  p('Un incident qui touche ou peut toucher un client lui est signalé sous 24 heures, y compris quand l’origine est de notre fait.') +
  h('4. Organisation et responsabilités') +
  table(
    ['Rôle', 'Titulaire', 'Responsabilités'],
    ['Directeur général', 'Adrien Valmont', 'Approuve la politique, accepte les risques résiduels, préside la revue de direction.'],
    ['Responsable de la sécurité', 'Inès Carvalho', 'Pilote le système de management, l’appréciation des risques et la gestion des incidents.'],
    ['Responsable du SOC', 'Yanis Ferrand', 'Détecte et traite les incidents, tient l’astreinte, alerte les clients.'],
    ['Directrice technique', 'Élodie Marchetti', 'Garantit la sécurité de Hune, de sa conception à son déploiement.'],
    ['Responsable infrastructure', 'Hugo Lenoir', 'Exploite, sauvegarde et corrige le système interne et l’hébergement.'],
    ['Responsable qualité et conformité', 'Sofia Brandt', 'Tient les registres, suit les écarts, exerce la fonction de déléguée à la protection des données.'],
    ['Auditeur interne', 'Thomas Okafor', 'Vérifie l’application de la politique ; ne contrôle jamais une activité qu’il exerce.'],
  ) +
  p('Le comité de sécurité réunit ces personnes le premier mardi de chaque mois. Il suit les incidents, les indicateurs, les actions en retard et les dérogations.') +
  h('5. Gestion des risques') +
  p('Les risques sont appréciés chaque année, et à chaque changement important, selon la méthode EBIOS RM. Un risque élevé ou critique après traitement ne peut être accepté que par le directeur général, par écrit et pour douze mois au plus.') +
  h('6. Règles applicables à tous') +
  ul(
    'Accès par compte nominatif et clé matérielle FIDO2 ; les codes par SMS sont interdits.',
    'Postes chiffrés, verrouillés après cinq minutes et administrés par Hune.',
    'Secrets stockés dans le coffre Vault ; jamais dans un dépôt, un ticket ou une messagerie.',
    'Données des clients conservées dans l’Union européenne, chiffrées en transit et au repos.',
    'Signalement immédiat de tout événement suspect au SOC (poste 3000), sans crainte de sanction pour une erreur déclarée de bonne foi.',
  ) +
  h('7. Dérogations') +
  p('Une règle qui ne peut pas être appliquée fait l’objet d’une demande de dérogation : justification, mesures compensatoires, durée de douze mois au plus. La personne qui décide n’est jamais celle qui demande.') +
  h('8. Obligations légales') +
  p('Fournisseur de services managés de sécurité de taille moyenne, Nullsec Corp se considère comme entité importante au sens de la directive NIS 2 et applique le référentiel ReCyF. Les traitements de données personnelles respectent le RGPD, pour notre compte comme pour celui de nos clients.') +
  h('9. Non-respect et révision') +
  p('Un manquement délibéré expose à une sanction prévue par le règlement intérieur. La politique est revue chaque année en revue de direction, ainsi qu’après tout incident important.') +
  history(
    ['1.0', '12 janvier 2026', 'Inès Carvalho', 'Règles minimales au lancement du système de management.'],
    ['2.0', '24 février 2026', 'Inès Carvalho', 'Politique complète après l’appréciation des risques : objectifs chiffrés, double validation des actions de masse.'],
  );

const ACCES =
  h('1. Objet') +
  p('Cette politique décrit comment un accès est demandé, accordé, vérifié et retiré, pour le système interne de Nullsec Corp et pour les environnements des clients.') +
  h('2. Identités et authentification') +
  ul(
    'Une personne, une identité : les comptes partagés sont interdits. Les comptes de service ont un propriétaire nommé.',
    'L’authentification passe par l’annuaire central et une clé FIDO2. Chaque salarié reçoit deux clés, dont une de secours conservée hors du poste de travail.',
    'Une session expire après huit heures ; l’accès au bastion, après une heure d’inactivité.',
    'Les mots de passe restants (équipements réseau, comptes de secours) font au moins vingt caractères, sont générés et conservés dans Vault, et changés à chaque départ d’une personne qui les connaissait.',
  ) +
  h('3. Profils d’accès') +
  table(
    ['Profil', 'Population', 'Accès', 'Validation'],
    ['Collaborateur', 'Tous les salariés', 'Messagerie, documents internes, outil de tickets', 'Automatique à l’arrivée'],
    ['Analyste SOC', '24 personnes', 'Console de supervision, lecture des journaux clients', 'Responsable du SOC'],
    ['Opérateur Hune', '16 personnes', 'Prise en main et scripts sur les parcs attribués', 'Directrice technique'],
    ['Auditeur technique', '8 personnes', 'Laboratoire de tests d’intrusion, coffre des rapports', 'Responsable de la sécurité'],
    ['Administrateur', '4 personnes', 'Infrastructure, annuaire, sauvegardes, par le bastion', 'Responsable de la sécurité et directeur général'],
  ) +
  h('4. Administration') +
  note('critical', 'Règle sans exception', 'Aucune tâche d’administration n’est réalisée depuis un poste bureautique ni avec un compte de messagerie. L’administration passe par le bastion, avec un compte dédié et une session enregistrée.') +
  p('Les comptes d’administration sont préfixés « adm- ». Une élévation temporaire est demandée au bastion avec un numéro de ticket ; elle dure quatre heures au plus et peut être prolongée une fois.') +
  p('Deux comptes de secours existent, sous enveloppe scellée dans le coffre de Lyon. Leur utilisation déclenche une alerte au SOC et un compte rendu écrit sous 48 heures.') +
  h('5. Accès aux environnements des clients') +
  ul(
    'Un accès client est ouvert sur la base d’un contrat signé et d’une fiche d’accès validée par le client.',
    'Les opérateurs ne voient que les parcs qui leur sont attribués.',
    'La prise en main à distance d’un poste affiche un bandeau à l’utilisateur et laisse une trace consultable par le client.',
    'Les accès sont retirés le jour de la fin du contrat ; l’attestation de retrait est envoyée au client.',
  ) +
  h('6. Revue des accès') +
  p('Les comptes d’administration et les accès aux parcs clients sont revus chaque trimestre, les autres comptes chaque semestre. Pour chaque compte, le responsable décide de maintenir, réduire ou retirer l’accès. Une décision de retrait est exécutée sous deux jours ouvrés.') +
  h('7. Départ et changement de poste') +
  p('Les accès sont coupés à l’heure de fin de contrat communiquée par les ressources humaines, et au plus tard dans l’heure qui suit. En cas de changement de poste, les anciens droits sont retirés avant l’attribution des nouveaux.') +
  history(
    ['1.0', '17 mars 2026', 'Hugo Lenoir', 'Création.'],
    ['1.1', '9 octobre 2026', 'Hugo Lenoir', 'Élévations limitées à quatre heures, à la suite de l’audit interne de septembre.'],
  );

const INCIDENTS =
  h('1. Objet') +
  p('Cette procédure décrit la conduite à tenir face à un incident de sécurité touchant Nullsec Corp ou un client, de la détection au retour d’expérience.') +
  h('2. Signaler') +
  p('Tout salarié ou prestataire qui constate un événement anormal prévient le SOC immédiatement : poste 3000, à toute heure, ou soc@nullsec.example si la situation n’est pas urgente. On n’éteint pas la machine, on ne supprime rien, on la débranche du réseau si le SOC le demande.') +
  h('3. Qualifier') +
  table(
    ['Niveau', 'Critères', 'Prise en compte', 'Qui est prévenu'],
    ['Mineur', 'Un poste ou un compte, aucune donnée exposée', '4 heures ouvrées', 'Responsable du SOC'],
    ['Majeur', 'Service dégradé, compte à privilèges touché ou données exposées', '30 minutes', 'Responsable de la sécurité, client concerné'],
    ['Critique', 'Atteinte à Hune, à plusieurs clients ou à la supervision 24 h/24', '15 minutes', 'Cellule de crise, directeur général'],
  ) +
  p('L’analyste d’astreinte propose le niveau. La responsable de la sécurité confirme dans l’heure et décide si l’incident est important au sens de NIS 2 : perturbation grave du service, perte financière notable, ou dommage considérable pour des tiers. L’heure de cette décision est celle qui fait courir les délais.') +
  h('4. Contenir et traiter') +
  ol(
    'Isoler : couper l’accès compromis, révoquer les sessions, isoler les postes avec l’agent de détection.',
    'Préserver : copier la mémoire et les journaux avant toute remise en état, calculer leur empreinte, les déposer au coffre de preuves.',
    'Comprendre : établir la chronologie, le point d’entrée et l’étendue.',
    'Éradiquer : supprimer les moyens de persistance, changer les secrets exposés, corriger la faille.',
    'Rétablir : restaurer depuis une sauvegarde saine, surveiller de façon renforcée pendant quatorze jours.',
  ) +
  h('5. Notifier') +
  table(
    ['Échéance', 'Destinataire', 'Contenu', 'Responsable'],
    ['24 heures', 'Clients concernés', 'Nature de l’incident, mesures prises, conseils immédiats', 'Responsable du SOC'],
    ['24 heures', 'ANSSI (incident important)', 'Alerte précoce : origine malveillante supposée, impact transfrontière éventuel', 'Responsable de la sécurité'],
    ['72 heures', 'ANSSI (incident important)', 'Évaluation de la gravité, indicateurs de compromission', 'Responsable de la sécurité'],
    ['72 heures', 'CNIL (violation de données)', 'Catégories et nombre de personnes, conséquences, mesures', 'Déléguée à la protection des données'],
    ['1 mois', 'ANSSI (incident important)', 'Rapport final : cause, mesures appliquées, suites', 'Responsable de la sécurité'],
  ) +
  note('warning', 'Sous-traitant de nos clients', 'Quand l’incident touche des données que nous traitons pour un client, c’est lui qui notifie la CNIL. Nous lui transmettons sous 24 heures les éléments nécessaires.') +
  h('6. Cellule de crise') +
  p('Pour un incident critique, le directeur général réunit la cellule de crise en moins d’une heure, en salle Ampère à Lyon ou par la ligne de conférence de secours, indépendante de notre messagerie. Elle tient une main courante, décide des mesures lourdes et valide toute communication extérieure.') +
  h('7. Retour d’expérience') +
  p('Tout incident majeur ou critique fait l’objet d’un retour d’expérience sous quinze jours, sans recherche de coupable. Il comporte la chronologie, les causes, ce qui a bien fonctionné, ce qui a manqué, et des actions datées, inscrites au plan d’action.') +
  history(
    ['1.0', '31 mars 2026', 'Yanis Ferrand', 'Création.'],
    ['1.1', '15 juin 2026', 'Yanis Ferrand', 'Notification des clients ramenée de 48 à 24 heures après l’incident de mai ; ajout du cas de sous-traitance.'],
  );

const SAUVEGARDE_V1 =
  h('1. Objet') +
  p('Cette procédure définit ce qui est sauvegardé, à quelle fréquence, où, et comment vérifier qu’une restauration fonctionne.') +
  h('2. Règle générale') +
  p('Trois copies des données, sur deux supports différents, dont une hors site. Une des copies est verrouillée en écriture pendant trente jours : ni un administrateur ni un rançongiciel ne peut l’effacer.') +
  h('3. Plan de sauvegarde') +
  table(
    ['Système', 'Fréquence', 'Conservation', 'Perte de données admise', 'Délai de reprise'],
    ['Base de données Hune', 'Continue (journaux), complète chaque nuit', '35 jours', '15 minutes', '4 heures'],
    ['Journaux du SOC', 'Toutes les heures', '12 mois', '1 heure', '8 heures'],
    ['Coffre des rapports de tests d’intrusion', 'Chaque nuit', '3 ans', '24 heures', '24 heures'],
    ['Dépôts de code et chaîne de construction', 'Toutes les 4 heures', '90 jours', '4 heures', '8 heures'],
    ['Annuaire, Vault et bastion', 'Toutes les 4 heures', '35 jours', '4 heures', '2 heures'],
    ['Fichiers bureautiques', 'Chaque nuit', '90 jours', '24 heures', '24 heures'],
  ) +
  h('4. Emplacements') +
  ul(
    'Copie locale : baie de sauvegarde du centre de données de Lille.',
    'Copie hors site : stockage objet de l’hébergeur, région Paris, verrouillage de trente jours.',
    'Copie hors ligne : deux disques chiffrés en rotation mensuelle, au coffre de Lyon.',
  ) +
  h('5. Contrôle quotidien') +
  p('Chaque matin avant 9 h 30, l’administrateur de permanence lit le compte rendu des sauvegardes. Un échec est corrigé et relancé le jour même ; deux échecs consécutifs sur le même système ouvrent un incident.') +
  h('6. Test de restauration') +
  ol(
    'Le responsable infrastructure choisit un système différent chaque trimestre.',
    'La restauration est faite dans un réseau isolé, à partir de la copie hors site.',
    'Une personne du métier vérifie les données : volumes, dernières écritures, échantillon de vingt enregistrements.',
    'Le temps mesuré est comparé au délai de reprise. Le procès-verbal est déposé au coffre de preuves.',
  ) +
  p('Un test qui échoue ou dépasse le délai ouvre une action corrective et est rejoué dans les trente jours.') +
  history(
    ['1.0', '7 avril 2026', 'Hugo Lenoir', 'Création.'],
    ['1.1', '20 juillet 2026', 'Hugo Lenoir', 'Dépôts de code sauvegardés toutes les quatre heures, après le test de restauration du 8 juillet.'],
  );

const CHARTE =
  p('Cette charte s’applique à toute personne qui utilise le système d’information de Nullsec Corp : salariés, alternants, stagiaires et prestataires. Elle est annexée au règlement intérieur, après consultation du comité social et économique le 19 mars 2026.') +
  h('1. Votre poste et vos accès') +
  ul(
    'Votre compte et votre clé de sécurité sont personnels. Ne les prêtez à personne, pas même au support : personne ne vous demandera votre code.',
    'Verrouillez votre session dès que vous quittez votre poste.',
    'N’installez que des logiciels proposés dans le catalogue. S’il en manque un, demandez-le : réponse sous deux jours.',
    'Perte ou vol d’un équipement ou d’une clé : prévenez le SOC tout de suite, au poste 3000 ou au numéro imprimé au dos de votre badge.',
  ) +
  h('2. Les données de nos clients') +
  ul(
    'Consultez uniquement ce que votre mission demande. Chaque accès laisse une trace.',
    'Ne copiez jamais de données d’un client sur un poste, une clé USB ou un service en ligne non approuvé.',
    'Un rapport de test d’intrusion ne quitte le coffre que par le lien de partage chiffré.',
    'Ne parlez pas d’un client dans un lieu public, ni sur les réseaux sociaux.',
  ) +
  h('3. Messagerie et internet') +
  p('La messagerie est un outil de travail. Un usage personnel raisonnable est admis ; classez alors vos messages dans un dossier intitulé « Personnel », qui ne sera pas ouvert sans vous. En cas de doute sur un message, utilisez le bouton « Signaler » : le SOC répond sous une heure.') +
  h('4. Intelligence artificielle') +
  p('Seuls les assistants approuvés et hébergés chez nous peuvent recevoir des informations internes. N’envoyez ni code source, ni journal, ni nom de client à un service grand public. Relisez toujours ce que l’outil produit : vous restez responsable du résultat.') +
  h('5. Travail à distance') +
  ul(
    'Connectez-vous par le réseau privé de l’entreprise, y compris chez vous.',
    'En déplacement, utilisez le filtre de confidentialité et ne laissez jamais votre poste dans une voiture.',
    'Aucun document confidentiel n’est imprimé hors de nos locaux.',
  ) +
  h('6. Ce que l’entreprise contrôle') +
  p('Pour protéger le système, nous conservons pendant un an les journaux de connexion, de navigation et d’accès aux données. Ils servent à la sécurité, jamais à mesurer votre activité. Seuls la responsable de la sécurité et deux analystes désignés peuvent les consulter, sur un motif écrit.') +
  h('7. En cas de manquement') +
  p('Une erreur signalée rapidement n’est pas sanctionnée. Un contournement volontaire des règles peut l’être, selon l’échelle prévue par le règlement intérieur.') +
  history(['1.0', '2 avril 2026', 'Inès Carvalho et Nadia Belkacem', 'Création, après avis du comité social et économique.']);

const PCA =
  h('1. Objet et déclenchement') +
  p('Ce plan permet de maintenir la supervision des 118 clients et l’accès à la plateforme Hune quand un site, un hébergeur ou une équipe devient indisponible. Il est déclenché par le directeur général ou, en son absence, par le responsable du SOC, dès qu’une interruption de plus de trente minutes est prévisible.') +
  h('2. Activités et objectifs') +
  table(
    ['Activité', 'Criticité', 'Reprise au plus tard', 'Perte de données admise', 'Mode dégradé'],
    ['Supervision et traitement des alertes', 'Vitale', '1 heure', '15 minutes', 'Astreinte de Lille sur la console de secours, alertes critiques seulement'],
    ['Plateforme Hune', 'Vitale', '4 heures', '15 minutes', 'Agents autonomes 72 heures avec la dernière politique reçue'],
    ['Support aux clients', 'Importante', '4 heures', '4 heures', 'Ligne téléphonique de secours et tickets sur papier'],
    ['Portail et rapports clients', 'Importante', '24 heures', '4 heures', 'Envoi des rapports par lien chiffré'],
    ['Tests d’intrusion', 'Modérée', '72 heures', '24 heures', 'Missions reportées avec l’accord du client'],
    ['Paie et administration', 'Modérée', '5 jours', '24 heures', 'Reconduction de la paie du mois précédent'],
  ) +
  h('3. Scénarios') +
  h3('3.1 Site de Lyon inaccessible') +
  ol(
    'L’analyste d’astreinte de Lille prend la supervision en moins de trente minutes : la bascule est annoncée sur le canal de secours.',
    'Le standard est renvoyé vers Lille par l’opérateur (code de renvoi au coffre et dans la fiche réflexe).',
    'Les équipes de jour travaillent à distance ; six postes de repli sont réservés à Lille pour les analystes de niveau 2.',
  ) +
  h3('3.2 Hébergeur de production indisponible') +
  ol(
    'Le responsable infrastructure confirme la panne avec l’hébergeur et ouvre le pont de conférence.',
    'Après une heure sans délai de rétablissement ferme, bascule de Hune sur le centre de données de Lille.',
    'La directrice technique vérifie l’intégrité de la base et la signature des politiques avant de rouvrir l’accès aux opérateurs.',
    'Les clients sont informés à la bascule, puis toutes les deux heures.',
  ) +
  h3('3.3 Compromission de Hune') +
  note('critical', 'Interrupteur d’urgence', 'La directrice technique, la responsable de la sécurité ou le responsable du SOC peut, seul et à toute heure, suspendre l’exécution de scripts sur tous les parcs. La décision ne se discute pas pendant l’incident ; elle s’analyse après.') +
  p('Les agents conservent la dernière politique signée et refusent toute nouvelle commande jusqu’à la publication d’une clé de reprise, signée hors ligne par deux personnes.') +
  h3('3.4 Absence massive d’analystes') +
  p('En dessous de quatre analystes disponibles sur vingt-quatre heures, les alertes de niveau faible sont traitées le jour ouvré suivant et les clients en sont avertis. Un renfort de deux consultants formés à la console est mobilisable en douze heures.') +
  h('4. Contacts') +
  p('L’annuaire de crise est imprimé dans chaque site et tenu à jour chaque trimestre par la responsable qualité. Il contient les numéros personnels de la cellule de crise, des fournisseurs critiques, de l’ANSSI, de la CNIL et de l’assureur.') +
  h('5. Exercices') +
  p('Le plan est éprouvé au moins deux fois par an : une bascule réelle et un exercice de crise. Le dernier exercice de bascule, le 8 octobre 2026, a rétabli la supervision en 52 minutes et Hune en 4 heures 35, au-delà de l’objectif de 4 heures. Le délai tient à la vérification manuelle des politiques signées, que l’équipe automatise avant le prochain exercice.') +
  h('6. Retour à la normale') +
  p('Le retour sur le site ou l’hébergeur principal est décidé par le directeur général, réalisé hors heures ouvrées, et suivi d’une surveillance renforcée de 48 heures.') +
  history(
    ['1.0', '12 mai 2026', 'Yanis Ferrand', 'Création à partir du bilan d’impact de mars 2026.'],
    ['1.1', '20 octobre 2026', 'Yanis Ferrand', 'Résultats de l’exercice du 8 octobre, interrupteur d’urgence de Hune.'],
  );

const DEV =
  h('1. Objet') +
  p('Hune s’exécute avec des droits élevés sur 14 600 postes et serveurs de nos clients. Cette politique fixe les règles de conception, de développement et de livraison qui empêchent qu’une erreur ou une compromission chez nous se propage chez eux.') +
  h('2. Conception') +
  ul(
    'Toute nouvelle fonction qui agit sur un poste client passe par une analyse de menaces, consignée dans le ticket de conception.',
    'Les agents ouvrent des connexions sortantes uniquement ; aucun port n’est ouvert chez le client.',
    'Un agent n’exécute que des commandes signées. La clé de signature est dans un module matériel, l’accès à deux personnes.',
    'Les données d’un client sont isolées en base par des règles de sécurité au niveau des lignes, testées à chaque livraison.',
  ) +
  h('3. Développement') +
  table(
    ['Étape', 'Contrôle', 'Blocage'],
    ['Avant l’envoi du code', 'Recherche de secrets, format, analyse statique locale', 'Envoi refusé'],
    ['Demande de fusion', 'Relecture par une personne qui n’a pas écrit le code ; deux relecteurs pour l’agent et la signature', 'Fusion impossible'],
    ['Construction', 'Tests unitaires et d’isolation, analyse statique, analyse des dépendances', 'Construction en échec'],
    ['Image', 'Base minimale, utilisateur sans privilège, analyse des vulnérabilités, nomenclature logicielle', 'Critique ou élevée corrigeable : refus'],
    ['Mise en production', 'Signature de l’artefact, déploiement progressif 1 %, 10 %, 100 %', 'Retour arrière automatique si le taux d’erreur dépasse 2 %'],
  ) +
  h('4. Dépendances') +
  p('Une dépendance est ajoutée après vérification de son auteur, de son activité et de sa licence. Les versions sont figées avec leur empreinte. Les mises à jour de sécurité critiques sont livrées sous sept jours, les autres chaque mois. Aucune version publiée depuis moins de sept jours n’est intégrée, sauf correctif de sécurité vérifié.') +
  h('5. Environnements et données') +
  p('Développement, recette et production sont séparés, avec des comptes et des secrets distincts. Les données des clients ne sortent jamais de la production : la recette utilise un parc simulé de 400 machines, régénéré à chaque version.') +
  h('6. Signalement de vulnérabilités') +
  p('Une adresse publique et un fichier security.txt permettent à quiconque de signaler une faille. Un accusé de réception part sous deux jours ouvrés. Nous ne poursuivons pas les chercheurs de bonne foi et publions un avis après correction.') +
  h('7. Vérification indépendante') +
  p('Hune fait l’objet d’un test d’intrusion externe chaque année et après toute refonte de l’agent ou de la chaîne de signature. Le dernier, réalisé du 2 au 13 novembre 2026, a relevé une faille élevée et trois moyennes ; leur correction est suivie dans le registre des vulnérabilités.') +
  history(
    ['1.0', '28 avril 2026', 'Élodie Marchetti', 'Création.'],
    ['1.1', '1er décembre 2026', 'Élodie Marchetti', 'Deux relecteurs pour l’agent, délai de sept jours avant intégration d’une dépendance.'],
  );

const VULNERABILITES =
  h('1. Objet') +
  p('Cette procédure organise la détection, l’évaluation et la correction des vulnérabilités du système interne, de l’hébergement et de Hune.') +
  h('2. Sources') +
  ul(
    'Analyse des images et des dépendances à chaque construction, puis chaque nuit.',
    'Analyse des serveurs et équipements réseau chaque semaine.',
    'Bulletins du CERT-FR, des éditeurs et du service de renseignement sur les menaces.',
    'Tests d’intrusion annuels et signalements de chercheurs.',
  ) +
  h('3. Délais de correction') +
  table(
    ['Gravité', 'Score CVSS indicatif', 'Délai', 'Si le correctif n’existe pas'],
    ['Critique', '9,0 et plus', '7 jours', 'Mesure de contournement sous 48 heures'],
    ['Élevée', '7,0 à 8,9', '30 jours', 'Mesure de contournement sous 7 jours'],
    ['Moyenne', '4,0 à 6,9', '90 jours', 'Suivi mensuel'],
    ['Faible', 'moins de 4,0', '180 jours', 'Prochaine mise à jour planifiée'],
  ) +
  p('Une vulnérabilité exploitée activement, ou présente sur un système exposé à internet, monte d’un niveau. La responsable de la sécurité tranche en cas de désaccord.') +
  h('4. Traitement') +
  ol(
    'L’analyste de veille crée la fiche : actif touché, gravité, échéance calculée, responsable.',
    'Le responsable de l’actif corrige, ou demande une dérogation motivée avant l’échéance.',
    'La correction est vérifiée par une nouvelle analyse, jointe à la fiche.',
    'Une fiche en retard est revue chaque semaine avec le responsable infrastructure.',
  ) +
  h('5. Fenêtres de maintenance') +
  p('Les correctifs sont appliqués le jeudi de 21 h à minuit. Un correctif critique est appliqué hors fenêtre, après accord du responsable du SOC, pour ne pas interrompre la supervision.') +
  history(['1.0', '14 avril 2026', 'Hugo Lenoir', 'Création.']);

const QUALITE =
  note('success', 'Notre engagement', 'Un client doit pouvoir dormir pendant que nous veillons, et comprendre au matin ce que nous avons fait.') +
  h('1. Ce que nous promettons') +
  ul(
    'Prendre en compte une alerte critique en moins de quinze minutes, jour et nuit.',
    'Écrire des rapports lisibles par un dirigeant, avec des recommandations applicables et classées.',
    'Dire ce que nous ne savons pas, et ce que nous avons raté.',
    'Tenir les dates annoncées, ou prévenir avant qu’elles ne soient dépassées.',
  ) +
  h('2. Nos objectifs pour 2026') +
  table(
    ['Objectif', 'Résultat à fin novembre', 'Cible'],
    ['Alertes critiques prises en compte sous 15 minutes', '96,8 %', '95 %'],
    ['Rapports de tests d’intrusion remis dans les dix jours ouvrés', '87 %', '95 %'],
    ['Recommandation nette des clients', '+46', '+45'],
    ['Actions correctives closes dans les délais', '82 %', '90 %'],
  ) +
  h('3. Comment nous progressons') +
  p('Chaque processus a un pilote et des indicateurs revus chaque trimestre. Les réclamations reçoivent une première réponse sous deux jours ouvrés. Chaque écart est analysé jusqu’à sa cause, corrigé, puis vérifié trois mois plus tard.') +
  p('Cette politique est affichée sur les trois sites, remise à chaque nouvel arrivant et disponible pour nos clients.') +
  history(['1.0', '5 mai 2026', 'Sofia Brandt', 'Création.']);

const CLASSIFICATION =
  h('1. Objet') +
  p('Cette politique indique comment classer une information, la marquer et la manipuler. En l’absence de marquage, une information est réputée interne.') +
  h('2. Niveaux') +
  table(
    ['Niveau', 'Exemples', 'Partage', 'Stockage'],
    ['Public', 'Site vitrine, politique qualité, avis de sécurité', 'Libre', 'Libre'],
    ['Interne', 'Procédures, comptes rendus, organigramme', 'Salariés et prestataires sous contrat', 'Espace documentaire interne'],
    ['Confidentiel', 'Contrats, données personnelles, architecture, journaux de clients', 'Personnes désignées', 'Espace restreint, chiffré'],
    ['Restreint', 'Rapports de tests d’intrusion, clés, plans de crise nominatifs', 'Liste nominative tenue par le propriétaire', 'Coffre dédié, accès tracé'],
  ) +
  h('3. Règles de manipulation') +
  ul(
    'Le niveau figure en tête de chaque document et dans l’objet des messages confidentiels.',
    'Un document confidentiel est envoyé par lien chiffré à durée limitée, jamais en pièce jointe.',
    'Un document restreint n’est ni imprimé ni consulté dans un lieu public.',
    'Les échanges avec nos clients et nos pairs utilisent le protocole TLP : le marquage reçu est respecté et n’est jamais abaissé.',
  ) +
  h('4. Durées de conservation') +
  table(
    ['Information', 'Durée', 'Puis'],
    ['Journaux de sécurité', '12 mois', 'Effacement automatique'],
    ['Rapports de tests d’intrusion', '3 ans après la mission', 'Effacement et attestation au client'],
    ['Dossiers du personnel', 'Durée du contrat, puis 5 ans', 'Effacement'],
    ['Pièces comptables', '10 ans', 'Destruction'],
    ['Candidatures non retenues', '2 ans, sauf opposition', 'Effacement'],
  ) +
  h('5. Destruction') +
  p('Les supports sont effacés de façon cryptographique, puis broyés par un prestataire qui remet un certificat. Le registre des destructions est tenu par le responsable infrastructure.') +
  history(['1.0', '21 avril 2026', 'Inès Carvalho', 'Création.']);

const ARRIVEE_V1 =
  h('1. Avant l’arrivée') +
  ul(
    'Les ressources humaines créent la fiche d’arrivée au moins dix jours avant : poste, site, responsable, profil d’accès.',
    'Pour les fonctions du SOC, des tests d’intrusion et de l’administration : vérification d’identité, des diplômes et de deux références, et extrait de casier judiciaire présenté par la personne (il n’est ni copié ni conservé).',
    'Le contrat comporte la clause de confidentialité, valable cinq ans après le départ.',
  ) +
  h('2. Le premier jour') +
  ol(
    'Remise du poste chiffré, des deux clés de sécurité et du badge, contre signature.',
    'Enregistrement des clés avec l’administrateur, puis ouverture des accès du profil.',
    'Lecture et acceptation de la charte d’usage dans Toron.',
    'Une heure de sensibilisation avec la responsable de la sécurité.',
  ) +
  h('3. Pendant les trois premiers mois') +
  p('Le nouvel arrivant suit le parcours CyberLearn de son métier. Un analyste SOC travaille en binôme pendant six semaines et ne prend de garde seul qu’après validation du responsable du SOC.') +
  h('4. Changement de poste') +
  p('Le responsable d’origine et le nouveau remplissent ensemble la fiche de mobilité. Les anciens droits sont retirés avant l’ouverture des nouveaux.') +
  h('5. Départ') +
  ol(
    'Les ressources humaines indiquent la date et l’heure de fin au responsable infrastructure dès qu’elles sont connues.',
    'Les accès sont coupés à l’heure dite ; les mots de passe partagés connus de la personne sont changés le jour même.',
    'Le matériel, le badge et les clés sont rendus contre un reçu.',
    'L’entretien de départ rappelle les obligations de confidentialité.',
  ) +
  history(['1.0', '10 mars 2026', 'Nadia Belkacem', 'Création.']);

const ARRIVEE_V11 = ARRIVEE_V1.replace(
  '<h2>Historique des révisions</h2>',
  h('6. Prestataires') +
    p('Un prestataire suit le même parcours, avec une date de fin d’accès obligatoire. Le responsable de la mission signale toute fin anticipée le jour même. Les comptes sans activité depuis trente jours sont désactivés automatiquement.') +
    '<h2>Historique des révisions</h2>',
).replace(
  '</tbody></table>',
  '<tr><td>1.1</td><td>En préparation</td><td>Nadia Belkacem</td><td>Ajout des prestataires, à la suite de la revue des accès du deuxième trimestre.</td></tr></tbody></table>',
);

const FOURNISSEURS =
  h('1. Objet') +
  p('Cette procédure s’applique à tout achat d’un service qui accède à nos données, à nos systèmes ou à ceux de nos clients. Elle répond à l’obligation de maîtriser la chaîne d’approvisionnement posée par la directive NIS 2.') +
  h('2. Classer le fournisseur') +
  table(
    ['Niveau', 'Critère', 'Évaluation', 'Exemples'],
    ['T1 — critique', 'Son arrêt ou sa compromission touche nos clients', 'Chaque année, sur pièces', 'Hébergeur, centre de données'],
    ['T2 — important', 'Il accède à des données personnelles ou au système interne', 'Tous les deux ans', 'Paie, téléphonie, renseignement sur les menaces'],
    ['T3 — courant', 'Aucun accès aux données ni aux systèmes', 'À la signature', 'Fournitures, entretien'],
  ) +
  h('3. Avant de signer') +
  ol(
    'Le demandeur remplit la fiche d’achat ; la responsable qualité propose le niveau.',
    'Pour un T1 ou un T2, le fournisseur répond au questionnaire de sécurité par le portail Toron et joint ses attestations.',
    'La responsable de la sécurité rend un avis : favorable, sous réserve ou défavorable.',
    'Le contrat comprend les clauses de l’annexe : notification des incidents sous 24 heures, droit d’audit, localisation dans l’Union européenne, liste des sous-traitants ultérieurs, réversibilité. Un accord de traitement des données est signé si des données personnelles sont concernées.',
  ) +
  h('4. Pendant le contrat') +
  ul(
    'Un point annuel avec chaque fournisseur critique : incidents, niveau de service, évolutions.',
    'Une alerte soixante jours avant l’expiration d’une attestation.',
    'Une réévaluation après tout incident ou changement d’actionnaire.',
  ) +
  h('5. À la fin du contrat') +
  p('Les données sont restituées puis effacées sous trente jours, avec attestation. Les accès sont coupés le dernier jour. La bascule vers un autre hébergeur est décrite dans le plan de réversibilité et testée tous les deux ans.') +
  history(['1.0', 'En approbation', 'Sofia Brandt', 'Création.']);

const FICHE_SOC =
  h('Finalité') +
  p('Détecter, qualifier et traiter les événements de sécurité des clients, 24 heures sur 24, et leur rendre compte.') +
  h('Pilote et moyens') +
  p('Pilote : Yanis Ferrand. Équipe : 24 personnes, dont 13 analystes de niveau 1 en cinq équipes, 6 analystes de niveau 2 et 4 spécialistes de la réponse à incident. Outils : collecteur et moteur de corrélation, plateforme Hune, outil de tickets, bastion.') +
  h('Déroulement') +
  ol(
    'Collecte : les journaux des clients arrivent en continu ; une absence de plus de quinze minutes ouvre une alerte technique.',
    'Tri : le niveau 1 qualifie l’alerte en suivant la fiche réflexe, clôt les faux positifs avec un motif, transmet le reste.',
    'Analyse : le niveau 2 établit la portée, propose une mesure et prévient le client selon la grille de gravité.',
    'Réponse : isolement par Hune avec double validation, ou accompagnement du client.',
    'Compte rendu : note le jour même, rapport mensuel, réunion trimestrielle.',
  ) +
  h('Indicateurs') +
  table(
    ['Indicateur', 'Cible', 'Novembre 2026'],
    ['Alertes critiques prises en compte sous 15 minutes', '95 %', '96,8 %'],
    ['Durée médiane de qualification', '20 minutes', '17 minutes'],
    ['Part de faux positifs', 'moins de 35 %', '41 %'],
    ['Rapports mensuels remis avant le 5', '100 %', '98 %'],
  ) +
  h('Risques principaux') +
  ul(
    'Perte du site de Lyon : bascule sur Lille, éprouvée deux fois par an.',
    'Fatigue des équipes de nuit : trois nuits consécutives au plus, réglage des règles bruyantes chaque semaine.',
    'Départ d’un analyste expérimenté : fiches réflexes à jour, binômes.',
  ) +
  history(
    ['1.0', '19 mai 2026', 'Yanis Ferrand', 'Création.'],
    ['1.1', '3 décembre 2026', 'Yanis Ferrand', 'Indicateurs de novembre, réglage hebdomadaire des règles.'],
  );

const REGLES_PENTEST =
  h('1. Objet') +
  p('Ce document fixe les règles d’engagement de nos tests d’intrusion. Il est annexé à la lettre de mission et signé par le client avant toute action.') +
  h('2. Avant la mission') +
  ul(
    'Autorisation écrite d’une personne habilitée à engager le client, et de l’hébergeur si le système est chez un tiers.',
    'Périmètre exact : adresses, applications, comptes fournis, exclusions.',
    'Fenêtre d’intervention, adresses d’origine des tests, contacts d’urgence des deux côtés.',
    'Désignation d’un responsable de mission et d’un relecteur qui n’y participe pas.',
  ) +
  h('3. Pendant la mission') +
  note('critical', 'Actions interdites', 'Déni de service, destruction ou modification de données, extraction massive de données personnelles, rebond vers un tiers hors périmètre, maintien d’un accès après la mission.') +
  ul(
    'Une preuve d’exploitation se limite au minimum : une capture, un échantillon masqué.',
    'Une faille critique est signalée au client par téléphone dans les deux heures, sans attendre le rapport.',
    'La découverte des traces d’un attaquant réel suspend la mission ; le SOC et le client sont prévenus.',
    'Toutes les actions sont consignées avec leur horodatage et leur origine.',
  ) +
  h('4. Après la mission') +
  ol(
    'Suppression des comptes, fichiers et outils déposés ; la liste est jointe au rapport.',
    'Relecture du rapport, puis remise dans les dix jours ouvrés par le coffre chiffré.',
    'Réunion de restitution, avec une synthèse pour la direction et un détail pour les équipes.',
    'Contre-visite dans les trois mois, incluse pour les failles critiques et élevées.',
    'Conservation du rapport pendant trois ans, puis effacement.',
  ) +
  h('5. Échelle de gravité') +
  p('Les failles sont notées avec CVSS 4.0, puis ajustées selon l’exposition réelle et la valeur du système pour le client. L’ajustement est toujours expliqué.') +
  history(['1.0', '9 juin 2026', 'Inès Carvalho', 'Création.']);

export const DOCUMENTS: readonly DemoDocument[] = [
  {
    key: 'pssi', type: 'pssi', title: 'Politique de sécurité du système d’information', scope: 'smsi', owner: 'ines',
    reviewDue: '2027-02-24', classification: 'interne', acknowledgement: true,
    covers: ['iso27001:5.1', 'iso27001:5.2', 'iso27001:5.3', 'iso27001:6.2', 'iso27001:A.5.1', 'iso27001:A.5.2', 'iso27001:A.5.4', 'recyf:2.B.1-EI/EE', 'recyf:2.B.2-EI/EE'],
    versions: [
      { semver: '1.0', status: 'publie', author: 'ines', createdAt: '2026-01-08', submittedAt: '2026-01-09', approver: 'adrien', approvedAt: '2026-01-12', approvalComment: 'Version d’attente, à compléter après l’analyse de risques.', changeNote: 'Règles minimales au lancement du SMSI.', body: PSSI_V1 },
      { semver: '2.0', status: 'publie', author: 'ines', createdAt: '2026-02-16', submittedAt: '2026-02-20', approver: 'adrien', approvedAt: '2026-02-24', approvalComment: 'Approuvée. Objectifs chiffrés à suivre en comité mensuel.', changeNote: 'Politique complète, objectifs chiffrés, double validation des actions de masse.', body: PSSI_V2 },
    ],
  },
  {
    key: 'acces', type: 'politique', title: 'Politique de gestion des accès et de l’administration', scope: 'smsi', owner: 'hugo',
    reviewDue: '2027-03-17', classification: 'interne',
    covers: ['iso27001:A.5.15', 'iso27001:A.5.16', 'iso27001:A.5.17', 'iso27001:A.5.18', 'iso27001:A.8.2', 'iso27001:A.8.5', 'recyf:10.A.1-EI/EE', 'recyf:11.A.1-EI/EE'],
    versions: [
      { semver: '1.1', status: 'publie', author: 'hugo', createdAt: '2026-10-02', submittedAt: '2026-10-06', approver: 'ines', approvedAt: '2026-10-09', approvalComment: 'Conforme au constat de l’audit interne.', changeNote: 'Élévations limitées à quatre heures.', body: ACCES },
    ],
  },
  {
    key: 'incidents', type: 'procedure', title: 'Procédure de gestion et de notification des incidents', scope: 'smsi', owner: 'yanis',
    reviewDue: '2027-03-31', classification: 'interne', acknowledgement: true, process: 'soc',
    covers: ['iso27001:A.5.24', 'iso27001:A.5.25', 'iso27001:A.5.26', 'iso27001:A.5.27', 'iso27001:A.5.28', 'iso27001:A.6.8', 'recyf:12.3-EI/EE'],
    versions: [
      { semver: '1.1', status: 'publie', author: 'yanis', createdAt: '2026-06-08', submittedAt: '2026-06-10', approver: 'ines', approvedAt: '2026-06-15', approvalComment: 'Délai client ramené à 24 heures, cohérent avec NIS 2.', changeNote: 'Notification des clients sous 24 heures, cas de sous-traitance.', body: INCIDENTS },
    ],
  },
  {
    key: 'sauvegarde', type: 'procedure', title: 'Procédure de sauvegarde et de restauration', scope: 'smsi', owner: 'hugo',
    reviewDue: '2027-04-07', classification: 'interne', process: 'si-interne',
    covers: ['iso27001:A.8.13', 'recyf:13.1-EI/EE', 'recyf:13.2-EI/EE', 'recyf:13.3-EI/EE'],
    versions: [
      { semver: '1.1', status: 'publie', author: 'hugo', createdAt: '2026-07-13', submittedAt: '2026-07-15', approver: 'ines', approvedAt: '2026-07-20', changeNote: 'Fréquence de sauvegarde des dépôts de code.', body: SAUVEGARDE_V1 },
    ],
  },
  {
    key: 'charte', type: 'charte', title: 'Charte d’usage du système d’information', scope: 'smsi', owner: 'ines',
    reviewDue: '2027-04-02', classification: 'interne', acknowledgement: true, process: 'rh',
    covers: ['iso27001:A.5.10', 'iso27001:A.6.4', 'iso27001:A.6.7', 'iso27001:A.7.7', 'recyf:4.1-EI/EE'],
    versions: [
      { semver: '1.0', status: 'publie', author: 'ines', createdAt: '2026-03-05', submittedAt: '2026-03-24', approver: 'adrien', approvedAt: '2026-04-02', approvalComment: 'Avis favorable du CSE du 19 mars.', changeNote: 'Création, après avis du CSE.', body: CHARTE },
    ],
  },
  {
    key: 'pca', type: 'pca_pra', title: 'Plan de continuité et de reprise du SOC et de Hune', scope: 'smsi', owner: 'yanis',
    reviewDue: '2027-05-12', classification: 'confidentiel', process: 'soc',
    covers: ['iso27001:A.5.29', 'iso27001:A.5.30', 'recyf:14.1-EI/EE'],
    versions: [
      { semver: '1.1', status: 'publie', author: 'yanis', createdAt: '2026-10-12', submittedAt: '2026-10-15', approver: 'adrien', approvedAt: '2026-10-20', approvalComment: 'L’automatisation du contrôle des politiques signées est attendue avant mars.', changeNote: 'Résultats de l’exercice du 8 octobre, interrupteur d’urgence.', body: PCA },
    ],
  },
  {
    key: 'dev', type: 'politique', title: 'Politique de développement sécurisé de Hune', scope: 'smsi', owner: 'elodie',
    reviewDue: '2027-04-28', classification: 'interne', process: 'dev-hune',
    covers: ['iso27001:A.8.4', 'iso27001:A.8.25', 'iso27001:A.8.26', 'iso27001:A.8.27', 'iso27001:A.8.28', 'iso27001:A.8.29', 'iso27001:A.8.31', 'iso27001:A.8.33', 'rgpd:Art.25'],
    versions: [
      { semver: '1.1', status: 'publie', author: 'elodie', createdAt: '2026-11-23', submittedAt: '2026-11-25', approver: 'ines', approvedAt: '2026-12-01', changeNote: 'Deux relecteurs pour l’agent, délai avant intégration d’une dépendance.', body: DEV },
    ],
  },
  {
    key: 'vulnerabilites', type: 'procedure', title: 'Procédure de gestion des vulnérabilités et des correctifs', scope: 'smsi', owner: 'hugo',
    reviewDue: '2027-04-14', classification: 'interne', process: 'si-interne',
    covers: ['iso27001:A.8.8', 'iso27001:A.8.19', 'recyf:5.B.3-EI/EE', 'recyf:5.B.4-EI/EE'],
    versions: [
      { semver: '1.0', status: 'publie', author: 'hugo', createdAt: '2026-04-06', submittedAt: '2026-04-09', approver: 'ines', approvedAt: '2026-04-14', changeNote: 'Création.', body: VULNERABILITES },
    ],
  },
  {
    key: 'qualite', type: 'politique', title: 'Politique qualité', scope: 'qms', owner: 'sofia',
    reviewDue: '2027-05-05', classification: 'public', process: 'pilotage',
    covers: ['iso9001:5.1', 'iso9001:5.2', 'iso9001:6.2'],
    versions: [
      { semver: '1.0', status: 'publie', author: 'sofia', createdAt: '2026-04-24', submittedAt: '2026-04-28', approver: 'adrien', approvedAt: '2026-05-05', approvalComment: 'À afficher sur les trois sites.', changeNote: 'Création.', body: QUALITE },
    ],
  },
  {
    key: 'classification', type: 'politique', title: 'Politique de classification et de conservation de l’information', scope: 'smsi', owner: 'ines',
    reviewDue: '2027-04-21', classification: 'interne',
    covers: ['iso27001:A.5.12', 'iso27001:A.5.13', 'iso27001:A.5.14', 'iso27001:A.5.33', 'iso27001:A.7.10', 'iso27001:A.7.14', 'iso27001:A.8.10'],
    versions: [
      { semver: '1.0', status: 'publie', author: 'ines', createdAt: '2026-04-13', submittedAt: '2026-04-16', approver: 'adrien', approvedAt: '2026-04-21', changeNote: 'Création.', body: CLASSIFICATION },
    ],
  },
  {
    key: 'mouvements', type: 'procedure', title: 'Procédure d’arrivée, de mobilité et de départ', scope: 'smsi', owner: 'sofia',
    reviewDue: '2026-12-15', classification: 'interne', process: 'rh',
    covers: ['iso27001:A.5.11', 'iso27001:A.6.1', 'iso27001:A.6.2', 'iso27001:A.6.5', 'recyf:4.4-EI/EE'],
    versions: [
      { semver: '1.0', status: 'publie', author: 'sofia', createdAt: '2026-03-02', submittedAt: '2026-03-05', approver: 'adrien', approvedAt: '2026-03-10', changeNote: 'Création.', body: ARRIVEE_V1 },
      { semver: '1.1', status: 'brouillon', author: 'sofia', createdAt: '2026-12-08', changeNote: 'Ajout des prestataires.', body: ARRIVEE_V11 },
    ],
  },
  {
    key: 'fournisseurs', type: 'procedure', title: 'Procédure de sélection et de suivi des fournisseurs', scope: 'smsi', owner: 'sofia',
    reviewDue: '2027-12-15', classification: 'interne', process: 'achats',
    covers: ['iso27001:A.5.19', 'iso27001:A.5.20', 'iso27001:A.5.21', 'iso27001:A.5.22', 'recyf:3.B.1-EI/EE', 'iso9001:8.4'],
    versions: [
      { semver: '1.0', status: 'en_revue', author: 'sofia', createdAt: '2026-12-09', submittedAt: '2026-12-17', changeNote: 'Création, à approuver avant l’audit de certification.', body: FOURNISSEURS },
    ],
  },
  {
    key: 'fiche-soc', type: 'fiche_processus', title: 'Fiche processus — Supervision de sécurité 24 h/24', scope: 'qms', owner: 'yanis',
    reviewDue: '2027-05-19', classification: 'interne', process: 'soc',
    covers: ['iso9001:4.4', 'iso27001:A.8.15', 'iso27001:A.8.16'],
    versions: [
      { semver: '1.1', status: 'publie', author: 'yanis', createdAt: '2026-12-01', submittedAt: '2026-12-02', approver: 'adrien', approvedAt: '2026-12-03', changeNote: 'Indicateurs de novembre.', body: FICHE_SOC },
    ],
  },
  {
    key: 'regles-pentest', type: 'autre', title: 'Règles d’engagement des tests d’intrusion', scope: 'qms', owner: 'ines',
    reviewDue: '2027-06-09', classification: 'confidentiel', process: 'pentest',
    covers: ['iso27001:A.5.31', 'iso27001:A.8.34', 'iso9001:8.2'],
    versions: [
      { semver: '1.0', status: 'publie', author: 'ines', createdAt: '2026-06-01', submittedAt: '2026-06-04', approver: 'adrien', approvedAt: '2026-06-09', approvalComment: 'Relu par le cabinet juridique.', changeNote: 'Création.', body: REGLES_PENTEST },
    ],
  },
];
