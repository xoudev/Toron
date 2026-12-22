# Feuille de route Toron (`ROADMAP.md`)

Ce document présente de manière transparente **ce qui manque aujourd'hui dans Toron** et les évolutions prévues. Pour l'inventaire complet des modules déjà livrés et utilisables en production, consultez le [`README.md`](README.md).

---

## 1. QMS & Diffusion documentaire v2

Le Document Studio v2 couvre déjà la rédaction A4 (AST, menu Slash `/`, 4 presets éditoriaux, exports PDF vectoriels et `.docx` à parité 1:1, versioning, diff visuel et RBAC par classification). Les évolutions suivantes visent les organisations à grand effectif et les usages Qualité (ISO 9001) exigeants :

- **Responsables et pilotes externes sans compte Toron** : pouvoir désigner un pilote de processus, un responsable d'action ou un relecteur identifié par nom/e-mail sans devoir lui provisionner un compte applicatif complet.
- **Lien de lecture public révocable sans compte (`/lire/[jeton]`)** : diffuser une politique, une charte ou une procédure publiée via un lien signé à durée limitée ou révocable à tout moment (consultation en lecture seule, traçabilité des accès).
- **Quiz de compréhension QCM sur les politiques** : associer un questionnaire à choix multiples à un document publié (score minimum paramétrable, tentatives, délivrance d'une attestation horodatée exploitable en audit ISO 27001 / NIS 2).
- **Métadonnées personnalisées extensibles** : ajouter des champs structurés libres par document (paires clé/valeur, référence métier interne, département/entité, tags filtrables) réutilisés dans le cartouche documentaire et la recherche.
- **Chaîne d'approbation nominative multi-étapes** : workflow séquentiel configurable (`Rédacteur -> Relecteur -> Approbateur`) avec signature nominative à chaque jalon et historique de validation dans le cartouche.
- **Campagnes d'attestation employés à grande échelle** : envoi groupé de campagnes de prise de connaissance (PSSI, charte informatique, politiques RH/Qualité), relances automatiques, suivi du taux de lecture par équipe et export des preuves d'émargement.

---

## 2. RGPD Avancé

Toron dispose aujourd'hui du registre des traitements (Art. 30), des analyses d'impact (DPIA / AIPD) et du suivi des demandes de droits (DSAR). Il reste à construire :

- **Registre dédié aux violations de données personnelles (CNIL 72 h / Art. 33-34 RGPD)** : module distinct du flux incidents NIS 2 (ANSSI), avec grille d'évaluation du risque pour les droits et libertés des personnes, calcul dédié du délai réglementaire de 72 heures, justification en cas de non-notification, suivi de la communication aux personnes concernées (Art. 34) et export structuré prêt pour dépôt CNIL.

---

## 3. Gestion des risques quantitative

Le registre des risques actuel (grilles 3x3 / 4x4 / 5x5) et les 5 ateliers EBIOS RM couvrent l'analyse qualitative et semi-quantitative. L'étape suivante adresse les arbitrages budgétaires en COMEX :

- **Analyse financière des risques (méthode FAIR / impact en euros / ALE)** : modélisation de la fréquence d'occurrence et de la magnitude de perte (directe et indirecte), calcul de l'espérance de perte annuelle (**ALE**), comparaison coût des mesures vs réduction de risque (ROSI) et restitution financière dédiée dans le rapport direction.

---

## 4. Productivité & Planification

- **Export calendrier iCal (`.ics`)** : abonnement et export standard des échéances SMSI/QMS (revues documentaires, audits, tests PCA/PRA, expiration de preuves, échéances d'actions) vers Outlook, Thunderbird, Nextcloud ou Google Calendar.
- **Fréquence des workflows** : les règles `QUAND -> SI -> ALORS` actives s'exécutent toutes les heures ; permettre de choisir un rythme quotidien, hebdomadaire ou mensuel.
- **Rappels avant échéance** : le récapitulatif du lundi donne à chacun ses retards et ses échéances sous 7 jours ; ajouter des rappels par échéance (J-30, J-7), le choix du rythme par personne et l'envoi vers Slack / Teams.
- **Traduction anglaise complète** : l'interface n'est traduite qu'en partie.

---

## 5. Validation production des connecteurs tiers sur comptes externes

Les connecteurs et intégrations ci-dessous sont implémentés dans la base de code et couverts par des tests unitaires/simulés, mais nécessitent une **validation bout-en-bout sur des environnements tiers réels** avant d'être déclarés certifiés en production sur tous les cas limites (pagination, quotas, renouvellement de jetons, permissions fines) :

- **Microsoft Entra ID** (synchronisation d'actifs/identités et sondes continues)
- **GitLab privé / auto-hébergé** (synchronisation dépôts/actifs et sondes sécurité)
- **Cloudflare API** (découverte et inventaire DNS/zones)
- **Linear** (synchronisation bidirectionnelle du plan d'action)
- **Relais SMTP d'entreprise réel** (validation multi-fournisseurs STARTTLS / SMTPS / authentification)
- **Stockage objet S3 externe** (Scaleway Object Storage, MinIO, AWS S3, chiffrement et URLs signées)

Les retours terrain et rapports de test de la communauté sur ces environnements sont particulièrement bienvenus.

---

## 6. Architecture V2 (Exploration Rust)

Pour les déploiements à très grands volumes multi-entités (dizaines de milliers d'actifs, sondes continues massives, pics d'exports PDF et API haute fréquence), une piste **V2** vise l'introduction progressive d'un backend / moteur de calcul en **Rust** (`Axum` + `SQLx` + `Tokio` + crate `typst` embarquée) en conservant 100 % du schéma PostgreSQL RLS et des contrats HTTP existants.

La note technique de cadrage est disponible dans [`docs/V2-RUST-ARCHITECTURE.md`](docs/V2-RUST-ARCHITECTURE.md).

---

## Contribuer

Les issues, retours terrain d'auto-hébergement et pull requests sur ces chantiers sont ouverts : consultez [`CONTRIBUTING.md`](CONTRIBUTING.md) pour les règles du projet (migrations SQL -> RLS -> tests cross-tenant -> logique pure dans `packages/core` -> UI) et [`SECURITY.md`](SECURITY.md) pour tout signalement de sécurité.
