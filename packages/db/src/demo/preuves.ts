import { ACCESS_CAMPAIGNS, ASSETS } from './securite.ts';
import { PEOPLE, employees, type Person } from './entreprise.ts';
import { demoPdf } from './pdf.ts';

// Coffre de preuves : les fichiers sont réellement produits (exports CSV,
// journaux, comptes rendus PDF), avec des contenus cohérents entre eux.

export interface DemoEvidence {
  key: string;
  title: string;
  type: 'capture' | 'export' | 'attestation' | 'rapport' | 'pv';
  file: string;
  content: Buffer;
  collected: string;
  validUntil: string | null;
  recurrence: 'ponctuelle' | 'trimestrielle' | 'semestrielle' | 'annuelle';
  collector: Person;
  controls: readonly string[];
  requirements?: readonly string[];
  /** Preuve qui remplace celle-ci, et date du remplacement. */
  supersededBy?: readonly [string, string];
}

/** CSV lisible par un tableur français : séparateur « ; » et marque d'ordre UTF-8. */
function csv(head: readonly string[], rows: readonly (readonly (string | number)[])[]): Buffer {
  const cell = (v: string | number) => (/[;"\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
  return Buffer.from(`\ufeff${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`, 'utf8');
}
const day = (n: number, month: string) => `${String(n).padStart(2, '0')}/${month}/2026`;

function mfaExport(spareMissing: readonly number[], month: string): Buffer {
  return csv(
    ['matricule', 'identifiant', 'service', 'site', 'cle_principale', 'cle_secours', 'methode', 'derniere_connexion'],
    employees().map((e, i) => [
      e.matricule, e.login, e.service, e.site, `FK-${4100 + i * 3}`, spareMissing.includes(i) ? 'à remettre' : `FK-${4101 + i * 3}`, 'FIDO2', day(1 + ((i * 7) % 14), month),
    ]),
  );
}

function workstations(): Buffer {
  const models = ['ThinkPad T14', 'Latitude 7450', 'ThinkPad X1'];
  const staff = employees().map((e, i) => [e.poste, e.login, e.site, models[i % 3]!, i % 5 === 0 ? 'Debian 13' : 'Windows 11 24H2', 'oui', 'oui', 'oui', day(24 + (i % 6), '11')]);
  const spare = Array.from({ length: 12 }, (_, i) => [`NS-RES-${String(i + 1).padStart(3, '0')}`, 'réserve', i < 7 ? 'lyon' : 'lille', models[i % 3]!, 'Windows 11 24H2', 'oui', 'oui', 'oui', day(24 + (i % 6), '11')]);
  return csv(['poste', 'utilisateur', 'site', 'modele', 'systeme', 'disque_chiffre', 'cle_au_coffre', 'agent_de_detection', 'dernier_contact'], [...staff, ...spare]);
}

/** Vingt-trois failles moyennes ouvertes ou corrigées, dont quatre hors délai, toutes à Nantes. */
function weeklyScan(): Buffer {
  const subjects = ['Bibliothèque TLS à mettre à jour', 'En-tête de sécurité absent', 'Service exposé sans nécessité', 'Module de serveur web obsolète', 'Certificat interne proche de l’expiration'];
  const hosts = ['srv-tickets-01', 'srv-hune-02', 'srv-siem-03', 'srv-portail-01', 'srv-git-01', 'srv-ldap-02'];
  const late = [['nan-sw-01', 'Négociation SSH affaiblie', '08/09/2026'], ['nan-sw-02', 'Négociation SSH affaiblie', '08/09/2026'], ['nan-labo-07', 'Interface d’administration sans chiffrement', '01/09/2026'], ['nan-labo-11', 'Version de noyau ancienne', '01/09/2026']] as const;
  const overdue = late.map(([host, subject, seen], i) => [`VUL-2026-${201 + i}`, host, subject, 'moyenne', seen, seen.startsWith('08') ? '07/12/2026' : '30/11/2026', 'ouverte', 'oui']);
  const others = Array.from({ length: 19 }, (_, i) => {
    const fixed = i % 3 !== 0;
    return [`VUL-2026-${210 + i}`, hosts[i % hosts.length]!, subjects[i % subjects.length]!, 'moyenne', day(3 + i, '11'), `${String(1 + i).padStart(2, '0')}/02/2027`, fixed ? 'corrigée' : 'ouverte', 'non'];
  });
  return csv(['reference', 'machine', 'constat', 'gravite', 'detectee_le', 'echeance', 'etat', 'hors_delai'], [...overdue, ...others]);
}

function attendance(): Buffer {
  // Quatre congés longs, répartis sur les trois sites.
  const absent = new Set([19, 47, 70, 85]);
  return csv(
    ['matricule', 'nom', 'service', 'site', 'seance', 'presence', 'score_au_questionnaire'],
    employees().map((e, i) => [e.matricule, e.name, e.service, e.site, i % 2 ? '18/11/2026 14:00' : '18/11/2026 10:00', absent.has(i) ? 'absent (congé long)' : 'présent', absent.has(i) ? '' : `${70 + ((i * 11) % 31)} %`]),
  );
}

const p = (text: string) => ({ p: text });
const h = (text: string) => ({ h: text });
const li = (...items: string[]) => ({ li: items });
const table = (widths: readonly number[], head: readonly string[], ...rows: readonly (readonly string[])[]) => ({ table: { widths, head, rows } });
const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');

export function evidences(): DemoEvidence[] {
  return [
    {
      key: 'mfa-t3', title: 'Clés FIDO2 par salarié — troisième trimestre 2026', type: 'export', file: 'cles-fido2-2026-t3.csv', content: mfaExport([33, 61], '09'),
      collected: '2026-09-15', validUntil: '2026-12-15', recurrence: 'trimestrielle', collector: 'hugo', controls: ['acces.authentification'], supersededBy: ['mfa', '2026-12-01T10:15:00+01:00'],
    },
    {
      key: 'mfa', title: 'Clés FIDO2 par salarié — quatrième trimestre 2026', type: 'export', file: 'cles-fido2-2026-t4.csv', content: mfaExport([], '11'),
      collected: '2026-12-01', validUntil: '2027-03-01', recurrence: 'trimestrielle', collector: 'hugo', controls: ['acces.authentification', 'acces.comptes'],
    },
    {
      key: 'postes', title: 'État du parc : chiffrement et agent de détection', type: 'export', file: 'parc-postes-2026-12-01.csv', content: workstations(),
      collected: '2026-12-01', validUntil: '2027-03-01', recurrence: 'trimestrielle', collector: 'yanis', controls: ['postes.chiffrement', 'postes.terminaux', 'postes.malveillants'],
    },
    {
      key: 'scan-hebdo', title: 'Analyse hebdomadaire des vulnérabilités — semaine 49', type: 'export', file: 'analyse-vulnerabilites-2026-s49.csv', content: weeklyScan(),
      collected: '2026-12-03', validUntil: '2027-03-03', recurrence: 'trimestrielle', collector: 'hugo', controls: ['exploitation.vulnerabilites'],
    },
    {
      key: 'pipeline', title: 'Livraison de Hune 4.7.2 : contrôles et signature', type: 'export', file: 'livraison-hune-4.7.2.json',
      content: json({
        version: '4.7.2', date: '2026-11-26', branche: 'main', demandeDeFusion: 1187,
        relecture: { auteur: 'clara.benali', relecteurs: ['elodie.marchetti', 'dimitri.renaud'], composantSensible: true },
        controles: [
          { nom: 'Recherche de secrets', resultat: 'réussi', constats: 0 },
          { nom: 'Analyse statique', resultat: 'réussi', constats: 2, detail: 'Deux remarques mineures acceptées et commentées.' },
          { nom: 'Tests unitaires', resultat: 'réussi', tests: 2416, echecs: 0 },
          { nom: 'Tests d’isolation entre clients', resultat: 'réussi', tests: 184, echecs: 0 },
          { nom: 'Analyse des dépendances', resultat: 'réussi', critiques: 0, elevees: 0 },
          { nom: 'Analyse de l’image', resultat: 'réussi', critiques: 0, elevees: 0 },
        ],
        signature: { algorithme: 'Ed25519', module: 'matériel', operateur: 'elodie.marchetti' },
        deploiement: [
          { palier: '1 %', debut: '2026-11-26T21:00:00+01:00', agentsPerdus: '0,1 %' },
          { palier: '10 %', debut: '2026-11-27T21:00:00+01:00', agentsPerdus: '0,2 %' },
          { palier: '100 %', debut: '2026-11-30T21:00:00+01:00', agentsPerdus: '0,1 %' },
        ],
      }),
      collected: '2026-11-30', validUntil: '2027-05-31', recurrence: 'semestrielle', collector: 'elodie', controls: ['developpement.cycle', 'developpement.environnements', 'gouvernance.changements'],
    },
    {
      key: 'restauration-t3', title: 'Procès-verbal de restauration — dépôts de code', type: 'pv', file: 'pv-restauration-2026-07-08.pdf',
      content: demoPdf({
        title: 'Procès-verbal de test de restauration', subtitle: 'Dépôts de code — 8 juillet 2026 — rédigé par Hugo Lenoir',
        blocks: [
          h('Objectif'), p('Vérifier que les dépôts de code et la chaîne de construction peuvent être reconstruits à partir de la copie hors site, en moins de huit heures et avec quatre heures de travail perdues au plus.'),
          h('Déroulement'),
          table([20, 80], ['Heure', 'Étape'], ['09 h 00', 'Création d’un réseau isolé et d’un serveur vierge à Lille.'], ['09 h 40', 'Récupération de la copie du 7 juillet, 22 h (418 Go).'], ['12 h 25', 'Restauration de la base et des 163 dépôts.'], ['13 h 30', 'Première construction de Hune réussie, tests verts.'], ['14 h 10', 'Contrôle par Élodie Marchetti : dix dépôts comparés à la production.']),
          h('Résultat'),
          table([40, 30, 30], ['Mesure', 'Objectif', 'Constat'], ['Durée de reprise', '8 heures', '5 h 10'], ['Travail perdu', '4 heures', '11 heures']),
          p('Le délai de reprise est tenu. La perte de données ne l’est pas : la sauvegarde ne tourne qu’une fois par nuit. Douze demandes de fusion de la matinée auraient été perdues.'),
          h('Suites'), li('Sauvegarder les dépôts toutes les quatre heures à partir du 20 juillet (Hugo Lenoir).', 'Comparer chaque nuit la liste des bases et celle des sauvegardes (Hugo Lenoir, 31 août).'),
          p('Participants : Hugo Lenoir, Élodie Marchetti, Sarah Moreau. Contrôle : Inès Carvalho.'),
        ],
      }),
      collected: '2026-07-08', validUntil: '2026-10-08', recurrence: 'trimestrielle', collector: 'hugo', controls: ['exploitation.sauvegardes'], supersededBy: ['restauration-t4', '2026-10-21T18:00:00+02:00'],
    },
    {
      key: 'restauration-t4', title: 'Procès-verbal de restauration — base Hune', type: 'pv', file: 'pv-restauration-2026-10-21.pdf',
      content: demoPdf({
        title: 'Procès-verbal de test de restauration', subtitle: 'Base de données Hune — 21 octobre 2026 — rédigé par Hugo Lenoir',
        blocks: [
          h('Objectif'), p('Restaurer la base de production de Hune depuis la copie hors site verrouillée, en moins de quatre heures, avec quinze minutes de données perdues au plus.'),
          h('Déroulement'),
          table([20, 80], ['Heure', 'Étape'], ['14 h 00', 'Demande d’accès à la copie verrouillée, validée par Inès Carvalho.'], ['14 h 20', 'Début du transfert vers Lille (1,2 To chiffrés).'], ['15 h 52', 'Restauration de la sauvegarde complète de la nuit.'], ['16 h 31', 'Rejeu des journaux jusqu’à 13 h 54.'], ['16 h 48', 'Service rétabli dans le réseau isolé, 400 agents simulés reconnectés.']),
          h('Vérification'), p('Yanis Ferrand a comparé vingt fiches de parc et les cinquante dernières interventions avec la production : aucune différence en dehors des six dernières minutes. Les politiques signées sont valides.'),
          h('Résultat'),
          table([40, 30, 30], ['Mesure', 'Objectif', 'Constat'], ['Durée de reprise', '4 heures', '2 h 48'], ['Données perdues', '15 minutes', '6 minutes']),
          p('Test réussi. Prochain test : coffre des rapports de tests d’intrusion, le 27 janvier 2027.'),
          p('Participants : Hugo Lenoir, Sarah Moreau, Yanis Ferrand. Contrôle : Inès Carvalho.'),
        ],
      }),
      collected: '2026-10-21', validUntil: '2027-01-21', recurrence: 'trimestrielle', collector: 'hugo', controls: ['exploitation.sauvegardes'], requirements: ['iso27001:A.8.13'],
    },
    {
      key: 'bascule', title: 'Compte rendu de l’exercice de bascule Lyon – Lille', type: 'rapport', file: 'exercice-bascule-2026-10-08.pdf',
      content: demoPdf({
        title: 'Exercice de bascule du SOC et de Hune', subtitle: '8 octobre 2026 — conduit par Yanis Ferrand — observé par Inès Carvalho',
        blocks: [
          h('Scénario'), p('À 20 h 30, le site de Lyon est déclaré inaccessible à la suite d’un départ de feu dans l’immeuble voisin. L’hébergeur de production est considéré comme indisponible à partir de 20 h 45. Les clients avaient été prévenus de l’exercice, pas de l’heure.'),
          h('Chronologie'),
          table([16, 84], ['Heure', 'Fait'], ['20 h 30', 'Alerte donnée par l’observatrice. L’astreinte de Lille est appelée.'], ['20 h 41', 'Pont de conférence ouvert, neuf personnes présentes.'], ['21 h 22', 'Supervision reprise à Lille : toutes les sources des clients prioritaires remontent.'], ['21 h 50', 'Décision de basculer Hune.'], ['23 h 35', 'Base et serveurs actifs à Lille.'], ['00 h 25', 'Fin de la vérification manuelle des 212 politiques signées.'], ['01 h 20', 'Opérateurs reconnectés, exercice terminé.']),
          h('Résultats'),
          table([40, 30, 30], ['Activité', 'Objectif', 'Constat'], ['Supervision', '1 heure', '52 minutes'], ['Plateforme Hune', '4 heures', '4 h 35']),
          h('Ce qui a bien fonctionné'), li('Le canal de secours et l’annuaire imprimé.', 'La reprise de la supervision, sans perte de journaux.'),
          h('Ce qui doit être amélioré'), li('La vérification des politiques signées, manuelle, a pris 50 minutes. Elle sera automatisée avant mars 2027.', 'La capacité de Lille limite Hune à 60 % du parc.', 'Le message aux clients est parti avec vingt minutes de retard, faute de modèle.'),
        ],
      }),
      collected: '2026-10-12', validUntil: '2027-10-12', recurrence: 'annuelle', collector: 'yanis', controls: ['continuite.exercices', 'continuite.plans', 'continuite.crise'],
    },
    {
      key: 'audit-interne', title: 'Rapport d’audit interne du SMSI 2026', type: 'rapport', file: 'audit-interne-smsi-2026.pdf',
      content: demoPdf({
        title: 'Audit interne du système de management', subtitle: '14 au 17 septembre 2026 — Thomas Okafor, auditeur interne',
        blocks: [
          h('Périmètre et méthode'), p('Exigences de la norme ISO/IEC 27001:2022 sur les trois sites. Douze entretiens, cent dix pièces examinées, trois échantillons (comptes, élévations, départs). L’auditeur n’exerce aucune des activités examinées.'),
          h('Conclusion'), p('Le système de management est en place et compris. Les pratiques de développement sont solides. Les écarts portent sur des règles sans limite de temps : élévations, règles de pare-feu, comptes externes. L’entreprise peut se présenter à l’audit de certification à condition de les corriger avant la fin de l’année.'),
          h('Constats'),
          table([16, 18, 66], ['Exigence', 'Nature', 'Constat'],
            ['A.8.22', 'Majeur', 'Une règle oubliée permettait au laboratoire de Nantes de joindre le serveur de fichiers interne.'],
            ['A.8.2', 'Mineur', 'Trois élévations sur trente au-delà de huit heures, deux sans ticket.'],
            ['A.6.5', 'Mineur', 'Un compte de prestataire actif dix-neuf jours après la fin de mission.'],
            ['A.5.19', 'Observation', 'Le suivi des fournisseurs critiques fonctionne mais n’est pas écrit.'],
            ['A.8.15', 'Observation', 'Deux commutateurs de Nantes n’envoient pas leurs journaux.'],
            ['A.8.25', 'Conforme', 'Dix livraisons suivies de bout en bout, sans défaut.'],
            ['A.8.5', 'Conforme', 'Vingt-cinq comptes contrôlés, tous protégés par une clé matérielle.']),
          h('Suites'), p('Chaque écart est inscrit au registre avec une cause, une action et une date de vérification. Le constat majeur a été corrigé le 18 septembre et sera revérifié en décembre.'),
        ],
      }),
      collected: '2026-09-25', validUntil: '2027-09-25', recurrence: 'annuelle', collector: 'thomas', controls: ['conformite.audit'], requirements: ['iso27001:9.2'],
    },
    {
      key: 'revue-decembre', title: 'Compte rendu de la revue de direction du 18 décembre 2026', type: 'pv', file: 'revue-direction-2026-12-18.pdf',
      content: demoPdf({
        title: 'Revue de direction', subtitle: '18 décembre 2026 — Lyon, salle Ampère — présidée par Adrien Valmont',
        blocks: [
          p('Présents : Adrien Valmont, Inès Carvalho, Sofia Brandt, Yanis Ferrand, Élodie Marchetti, Hugo Lenoir, Thomas Okafor.'),
          h('Suites de la revue de juin'), p('Effectif du SOC porté à 24 personnes le 1er octobre. Test d’intrusion externe réalisé en novembre. Audit d’étape 1 fixé au 9 février 2027.'),
          h('Résultats'),
          table([46, 27, 27], ['Indicateur', 'Cible', 'Constat à fin novembre'], ['Alertes critiques sous 15 minutes', '95 %', '96,8 %'], ['Vulnérabilités critiques sous 7 jours', '95 %', '100 %'], ['Tests de restauration', '1 par trimestre', '3 sur 3'], ['Salariés sensibilisés', '95 %', '95,7 %'], ['Rapports remis dans les délais', '95 %', '87 %'], ['Actions correctives dans les délais', '90 %', '82 %'], ['Recommandation des clients', '+45', '+46']),
          h('Incident du 11 décembre'), p('312 postes de quatre clients ont redémarré en boucle après un pilote envoyé par petits lots. La faille avait été signalée en novembre par le test d’intrusion et son correctif était en cours. Le comité retient que la règle de double validation était trop lente pour être suivie. Le délai du second valideur sera mesuré chaque semaine.'),
          h('Risques'), p('Trois risques restent élevés : propagation par Hune, script défectueux et dépendance envers une personne. Aucun n’est accepté en l’état ; les trois ont un plan daté.'),
          h('Décisions'),
          { li: ['Maintenir l’audit de certification le 9 février et présenter l’incident à l’auditeur.', 'Réduire les faux positifs avant de raccorder de nouveaux clients au premier trimestre.', 'Recruter un adjoint à la responsable de la sécurité.', 'Reporter à juin la décision sur le quatrième serveur de Lille, dans l’attente d’un second devis.'] },
          p('Prochaine revue : 24 juin 2027.'),
        ],
      }),
      collected: '2026-12-21', validUntil: '2027-06-30', recurrence: 'semestrielle', collector: 'sofia', controls: ['gouvernance.revue_direction'], requirements: ['iso27001:9.3'],
    },
    {
      key: 'emargement', title: 'Émargement de la sensibilisation annuelle 2026', type: 'export', file: 'emargement-sensibilisation-2026.csv', content: attendance(),
      collected: '2026-11-20', validUntil: '2027-11-20', recurrence: 'annuelle', collector: 'nadia', controls: ['personnes.sensibilisation'],
    },
    {
      key: 'hameconnage', title: 'Résultats de l’exercice d’hameçonnage d’octobre', type: 'export', file: 'exercice-hameconnage-2026-10.csv',
      content: csv(['service', 'messages_envoyes', 'clics', 'identifiants_saisis', 'signalements'], [['SOC', 24, 0, 0, 22], ['Services managés', 16, 1, 0, 9], ['Développement Hune', 15, 0, 0, 12], ['Tests d’intrusion', 8, 0, 0, 6], ['Commerce et relation client', 9, 3, 0, 2], ['Conseil', 6, 0, 0, 3], ['Fonctions support', 13, 1, 0, 4], ['Total', 91, 5, 0, 58]]),
      collected: '2026-10-16', validUntil: '2027-04-16', recurrence: 'semestrielle', collector: 'ines', controls: ['personnes.sensibilisation', 'incidents.signalement'],
    },
    {
      key: 'enquete', title: 'Synthèse de l’enquête de recommandation — second semestre', type: 'rapport', file: 'enquete-clients-2026-s2.pdf',
      content: demoPdf({
        title: 'Enquête de recommandation client', subtitle: 'Second semestre 2026 — close le 4 décembre — Sofia Brandt',
        blocks: [
          p('118 clients interrogés, 74 réponses, soit 63 % de participation.'),
          table([40, 30, 30], ['Réponse', 'Nombre', 'Part'], ['Promoteurs (9 et 10)', '41', '55 %'], ['Neutres (7 et 8)', '26', '35 %'], ['Détracteurs (0 à 6)', '7', '9 %']),
          p('Score de recommandation : +46, contre +38 en juin.'),
          h('Ce que disent les clients'), li('« On sait qui appeler et il répond. » Vingt-neuf commentaires citent la disponibilité des analystes.', 'Le rapport mensuel d’une page, lancé en septembre, est cité vingt-deux fois en bien.', 'Onze clients demandent une prévision de charge avant les campagnes de correctifs.'),
          h('Suites'), li('Rappeler les sept détracteurs avant Noël (fait le 17 décembre).', 'Publier le calendrier des correctifs dans le portail au premier trimestre.', 'Interroger en février les quatre clients touchés par l’incident du 11 décembre.'),
        ],
      }),
      collected: '2026-12-17', validUntil: '2027-06-17', recurrence: 'semestrielle', collector: 'sofia', controls: ['gouvernance.objectifs'], requirements: ['iso9001:9.1'],
    },
    {
      key: 'cloisonnement', title: 'Contrôle du cloisonnement du laboratoire — décembre', type: 'export', file: 'cloisonnement-labo-2026-12-16.txt',
      content: Buffer.from([
        'Contrôle du cloisonnement — laboratoire de Nantes', 'Lancé le 16/12/2026 à 07:30 par la tâche planifiée « cloisonnement-trimestriel »', '',
        'source        destination                port(s)        attendu   obtenu', 'nan-labo-02   lyon / fichiers            445, 139       refusé    refusé', 'nan-labo-02   lyon / annuaire            389, 636, 88   refusé    refusé',
        'nan-labo-02   lyon / bastion             22, 443        refusé    refusé', 'nan-labo-02   lille / hyperviseurs       8006, 22       refusé    refusé', 'nan-labo-02   soc / collecteurs          514, 6514      refusé    refusé',
        'nan-labo-02   production / hune          443, 8443      refusé    refusé', 'nan-labo-02   internet / liste ouverte   443            autorisé  autorisé', '', '7 règles contrôlées, 7 conformes, 0 écart.', '',
      ].join('\r\n'), 'utf8'),
      collected: '2026-12-16', validUntil: '2027-03-16', recurrence: 'trimestrielle', collector: 'hugo', controls: ['reseau.cloisonnement', 'reseau.filtrage'],
    },
    {
      key: 'journaux', title: 'Réglage de la conservation des journaux', type: 'capture', file: 'conservation-journaux.json',
      content: json({ exporteLe: '2026-10-05', conservationJours: 365, verrouillageEcriture: true, sources: { clients: 118, serveursInternes: 61, pareFeu: 4, bastion: 1, annuaire: 2 }, volumeQuotidienGo: 312, synchronisationHorloges: { serveurs: ['ntp1.nullsec.example', 'ntp2.nullsec.example'], ecartMaximalMs: 8 }, alerteSourceMuette: '15 minutes' }),
      collected: '2026-10-05', validUntil: '2027-04-05', recurrence: 'semestrielle', collector: 'yanis', controls: ['exploitation.journalisation'],
    },
    {
      key: 'pentest', title: 'Synthèse du test d’intrusion externe de Hune', type: 'rapport', file: 'synthese-test-intrusion-hune-2026.pdf',
      content: demoPdf({
        title: 'Test d’intrusion de Hune — synthèse', subtitle: '2 au 13 novembre 2026 — réalisé par Fructidor Sécurité — synthèse rédigée pour les clients',
        blocks: [
          h('Périmètre'), p('Serveurs Hune, portail client, agent Windows et Linux, chaîne de signature. Vingt jours-auditeur, avec et sans compte. Le déni de service était exclu.'),
          h('Appréciation'), p('Le niveau est bon. Les auditeurs n’ont pas pu exécuter de commande non signée ni accéder aux données d’un autre client. La faiblesse principale tient à une règle métier : la double validation peut être contournée par un opérateur légitime.'),
          h('Résultats'),
          table([54, 18, 28], ['Constat', 'Gravité', 'État au 21 décembre'], ['Double validation contournable par découpage', 'Élevée', 'En recette, 15 janvier'], ['Lien de partage valide après révocation', 'Moyenne', 'Corrigé, à revérifier'], ['Politique de contenu trop permissive', 'Moyenne', 'Corrigé'], ['Messages d’erreur trop détaillés', 'Moyenne', 'Corrigé']),
          h('Points forts relevés'), li('Commandes signées hors ligne, vérifiées par l’agent avant toute exécution.', 'Isolation des clients appliquée par la base de données elle-même.', 'Aucun port ouvert chez les clients.'),
        ],
      }),
      collected: '2026-11-20', validUntil: '2027-11-20', recurrence: 'annuelle', collector: 'elodie', controls: ['exploitation.vulnerabilites', 'developpement.cycle'],
    },
    {
      key: 'revue-acces', title: 'Revue des comptes à privilèges — troisième trimestre 2026', type: 'export', file: 'revue-acces-2026-t3.csv',
      content: csv(['compte', 'droits', 'privilegie', 'derniere_connexion', 'decision', 'motif'], ACCESS_CAMPAIGNS.find((c) => c.key === 't3')!.items.map(([name, , level, privileged, last, decision, why]) => [name, level, privileged ? 'oui' : 'non', last, decision, why ?? ''])),
      collected: '2026-10-08', validUntil: '2027-01-08', recurrence: 'trimestrielle', collector: 'hugo', controls: ['acces.revue', 'administration.comptes'],
    },
    {
      key: 'inventaire', title: 'Inventaire des actifs rapproché de la comptabilité', type: 'export', file: 'inventaire-actifs-2026-t3.csv',
      content: csv(['actif', 'categorie', 'responsable', 'disponibilite', 'integrite', 'confidentialite', 'preuve'], ASSETS.map(([, name, category, , owner, d, i, c, pr]) => [name, category, PEOPLE[owner].name, d, i, c, pr])),
      collected: '2026-09-18', validUntil: '2026-12-18', recurrence: 'trimestrielle', collector: 'hugo', controls: ['actifs.inventaire', 'actifs.recensement'],
    },
    {
      key: 'onduleurs', title: 'Contrôle annuel des onduleurs et de la détection incendie', type: 'attestation', file: 'controle-onduleurs-incendie-2026.pdf',
      content: demoPdf({
        title: 'Contrôle annuel des installations', subtitle: 'Locaux techniques de Lyon et de Lille — 8 janvier 2026 — relevé de Hugo Lenoir',
        blocks: [
          table([44, 28, 28], ['Installation', 'Constat', 'Remarque'], ['Onduleurs de Lyon (2)', 'Conforme', 'Autonomie mesurée : 27 minutes'], ['Onduleurs de Lille (2)', 'Conforme', 'Autonomie mesurée : 41 minutes'], ['Détection de fumée', 'Conforme', 'Six détecteurs essayés'], ['Détection d’eau', 'Conforme', 'Sonde de Lyon remplacée'], ['Climatisation', 'Conforme', 'Filtres changés']),
          p('Prochain contrôle à planifier avant le 8 janvier 2027.'),
        ],
      }),
      collected: '2026-01-08', validUntil: '2027-01-08', recurrence: 'annuelle', collector: 'hugo', controls: ['physique.protection'],
    },
    {
      key: 'notification-mai', title: 'Copie de la notification du 20 mai 2026', type: 'pv', file: 'notification-incident-2026-05-20.pdf',
      content: demoPdf({
        title: 'Notification d’incident — copie conservée', subtitle: 'Incident du 18 mai 2026 — envoyée le 20 mai à 15 h 10 par Inès Carvalho',
        blocks: [
          h('Nature'), p('Lecture non autorisée de 214 tickets de support par un jeton d’accès exposé dans un fichier de test. Aucune modification, aucun mot de passe concerné.'),
          h('Étendue'), p('Six clients. Noms et adresses électroniques professionnelles de 173 personnes. Accès constaté de 6 h 12 à 8 h 47, depuis une seule adresse.'),
          h('Mesures prises'), li('Jeton révoqué 23 minutes après la détection.', 'Clients appelés le jour même, puis informés par écrit.', 'Recherche des secrets étendue à toutes les branches.'),
          h('Suites prévues'), p('Jetons limités à une heure avant le 30 juin. Rapport final sous un mois.'),
        ],
      }),
      collected: '2026-05-20', validUntil: null, recurrence: 'ponctuelle', collector: 'ines', controls: ['incidents.notification'],
    },
    {
      key: 'formation-dirigeants', title: 'Attestation de formation des dirigeants à NIS 2', type: 'attestation', file: 'formation-dirigeants-2026-03-04.pdf',
      content: demoPdf({
        title: 'Attestation de formation', subtitle: 'Responsabilités des dirigeants au titre de NIS 2 — 4 mars 2026 — trois heures',
        blocks: [
          p('Formation suivie par les six membres du comité de direction : Adrien Valmont, Inès Carvalho, Sofia Brandt, Élodie Marchetti, Yanis Ferrand et Hugo Lenoir.'),
          h('Programme'), li('Champ d’application et qualification de l’entreprise.', 'Approbation et suivi des mesures par la direction.', 'Délais de notification et relations avec l’autorité.', 'Étude de cas : compromission d’un infogérant.'),
          p('Prochaine session à prévoir avant mars 2027.'),
        ],
      }),
      collected: '2026-03-04', validUntil: '2027-03-04', recurrence: 'annuelle', collector: 'nadia', controls: ['gouvernance.organisation', 'personnes.sensibilisation'],
    },
  ];
}
