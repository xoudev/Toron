<p align="center">
  <img src="docs/design/toron-marque-strates.svg" alt="Toron" width="180" />
</p>

<h1 align="center">TORON</h1>

<p align="center">
  <strong>La plateforme GRC, SMSI, QMS & gouvernance IA 100 % auto-hébergée.</strong><br />
  <sub>Un socle unique · Plusieurs référentiels · PostgreSQL RLS · Zéro fuite cloud</sub>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache--2.0-171717?style=for-the-badge" alt="Licence Apache 2.0" /></a>
  <a href="docs/DEPLOIEMENT_AUTO_HEBERGE.md"><img src="https://img.shields.io/badge/auto--hébergé-Docker%20%7C%20Podman%20%7C%20K8s-0F766E?style=for-the-badge" alt="Auto-hébergé" /></a>
  <a href="ROADMAP.md"><img src="https://img.shields.io/badge/feuille%20de%20route-ROADMAP.md-F97316?style=for-the-badge" alt="Feuille de route" /></a>
  <a href="SECURITY.md"><img src="https://img.shields.io/badge/sécurité-RLS%20%2B%20ClamAV-1E293B?style=for-the-badge" alt="Sécurité" /></a>
</p>

<p align="center">
  <a href="#pourquoi-toron">Pourquoi Toron</a> ·
  <a href="#fonctionnalités-livrées">Fonctionnalités</a> ·
  <a href="#déploiement-auto-hébergé">Déploiement</a> ·
  <a href="#développement-local">Développement</a> ·
  <a href="#architecture-technique">Architecture</a> ·
  <a href="#ce-qui-reste-à-construire-feuille-de-route">Feuille de route</a>
</p>

---

## Pourquoi Toron

Toron est une plateforme **open-source (Apache-2.0)** de gouvernance, risque et conformité (GRC / SMSI / QMS) conçue pour les RSSI, DPO, responsables qualité, dirigeants et équipes DevOps qui refusent d'externaliser leur cartographie de risques, leurs preuves d'audit et leurs politiques de sécurité dans un SaaS tiers.

- **100 % auto-hébergé et souverain** : tourne sur votre propre infrastructure (Docker Compose, Podman ou Kubernetes), sans télémétrie ni dépendance cloud obligatoire. Même l'assistant IA intégré (**Tori**) fonctionne localement sur **Ollama**.
- **Isolation PostgreSQL 18 par RLS** : chaque table métier impose `tenant_id` avec Row-Level Security (`SET LOCAL app.tenant_id`) via `withTenant()`, avec des rôles base séparés sans `BYPASSRLS`.
- **Mutualisation native** : un contrôle et une preuve alimentent simultanément plusieurs référentiels (ISO 27001, NIS 2 / ReCyF, ISO 9001, RGPD, DORA, SOC 2, HDS, SecNumCloud ou vos grilles sur-mesure).
- **Livrables auditables et vérifiables** : exports PDF vectoriels et rapports scellés par empreinte SHA-256, contrôlables publiquement sur `/verifier/[slug]`.

```text
                    1 contrôle interne
                            |
          +-----------------+-----------------+
          v                 v                 v
      ISO 27001       NIS 2 / ReCyF         RGPD
          |
          v
  1 preuve SHA-256 · 1 plan d'action · 1 livrable vérifiable
```

---

## Fonctionnalités livrées

Toutes les fonctionnalités ci-dessous sont implémentées et disponibles dans le dépôt.

### 1. Pilotage

| Module | Capacités livrées |
|---|---|
| **Tableau de bord** | Vue exécutive consolidée : taux de conformité par référentiel, risques critiques, actions en retard, échéances et alertes. |
| **Mon travail** | File personnelle filtrée par périmètre et modules actifs (actions, revues, approbations, contrôles à échéance). |
| **Analytique 12 mois** | Tendances historiques sur 12 mois glissants (conformité, risques, vulnérabilités, incidents, actions). |
| **Calendrier** | Vue consolidée des échéances SMSI/QMS (revues documentaires, audits, exercices PCA/PRA, formations, renouvellements de preuves). |
| **Rapport direction PDF** | Synthèse COMEX générée côté serveur, scellée SHA-256 et vérifiable publiquement sans compte sur `/verifier/[slug]`. |
| **Plan d'action** | Suivi complet des actions correctives et préventives avec synchronisation vers **Jira**, **GitHub Issues** et **Linear**. |

### 2. Conformité & Preuves

| Module | Capacités livrées |
|---|---|
| **Référentiels & SoA PDF** | Catalogues intégrés (**ISO/IEC 27001:2022**, **NIS 2 / ReCyF**, **ISO 9001:2015**, **RGPD**, **ISO/IEC 27701**, **ISO 22301**, **DORA**, **SecNumCloud 3.2**, **SOC 2**, **HDS v2**) + création de référentiels sur-mesure (ex. UNECE R155), import Excel/CSV et export **Déclaration d'applicabilité (SoA) PDF**. |
| **Contrôles mutualisés** | Socle unique de contrôles mappés sur N exigences de plusieurs référentiels, avec revues périodiques et modèles prêts à l'emploi. |
| **Document Studio v2** | Éditeur riche structuré sur **AST** et **Design System A4 unifié** : menu Slash (`/`), callouts sémantiques, **4 presets éditoriaux** (Classique ISO, Moderne, Minimaliste, Officiel), **exports vectoriels PDF** (polices IBM Plex embarquées) et **Word `.docx` à parité 1:1**, gestion de versions traçables (`brouillon` -> `en_revue` -> `publie` immuable), diff visuel entre versions et contrôle d'accès (RBAC) par classification (`public`, `interne`, `confidentiel`, `restreint`). |
| **Coffre de preuves** | Ingestion hachée **SHA-256**, analyse antivirus **ClamAV en mode fail-closed** (dépôt refusé si `clamd` ne répond pas), suivi de validité/expiration et visionneuse intégrée. |
| **Audits & Data Room PBC** | Programme d'audits internes/externes, constats convertibles en actions, portail de demandes de preuves (**PBC**), accès auditeur temporaires à expiration automatique et export **Pack ZIP** d'audit. |
| **Revues d'accès (UAR)** | Campagnes périodiques de recertification des droits et comptes à privilèges, décisions tracées et procès-verbal scellé **SHA-256**. |
| **Obligations NIS 2** | Suivi dédié des obligations réglementaires Entité Essentielle / Importante (gouvernance, déclaration, formation dirigeants, notification). |
| **RGPD** | Registre des activités de traitement (**Art. 30**), analyses d'impact (**DPIA / AIPD**) et suivi des demandes d'exercice de droits (**DSAR**) avec délai légal. |
| **Systèmes IA** | Inventaire et gouvernance des systèmes d'IA alignés **EU AI Act (Règlement UE 2024/1689)** et **ISO/IEC 42001** (niveaux de risque, transparence, supervision humaine). |

### 3. Risques & Cyber

| Module | Capacités livrées |
|---|---|
| **Matrice des risques** | Registre des risques (cotation brute et résiduelle, traitement, acceptation formelle) sur grille personnalisable **3x3**, **4x4** ou **5x5**. |
| **EBIOS RM complet** | Les **5 ateliers ANSSI** guidés (socle, sources de risque, scénarios stratégiques, scénarios opérationnels enrichis **MITRE ATT&CK**, traitement), lien natif vers le registre des risques et export **PDF** scellé. |
| **Vulnérabilités** | Suivi des CVE et constats de pentests avec criticité **CVSS**, délais de remédiation (SLA), re-tests et ingestion API / Trivy. |
| **Incidents NIS 2** | Qualification et chronologie réglementaire **24 h / 72 h / J+30 (ANSSI)** avec jalons calculés automatiquement et suivi post-incident. |
| **Continuité PCA / PRA** | Bilans d'impact (BIA), objectifs **RPO / RTO** (y compris infra-heure), procédures de reprise et suivi des exercices de bascule / RETEX. |
| **Actifs & Sync CMDB / IaC** | Inventaire DICP avec synchronisation automatique depuis **GitHub**, **GitLab**, **Microsoft Entra ID**, **Cloudflare**, connecteurs API REST **GLPI / iTop / ServiceNow**, **découverte DNS / Certificate Transparency** et import **Docker Compose / Kubernetes / Terraform**. |
| **Dérogations** | Gestion formelle des exceptions de sécurité avec **séparation des tâches** (le demandeur ne peut pas s'auto-approuver), mesures compensatoires et date d'expiration. |

### 4. Tiers & Confiance

| Module | Capacités livrées |
|---|---|
| **Fournisseurs** | Registre des tiers classés **Tier-1 / Tier-2 / Tier-3**, criticité, données confiées, localisation, clauses contractuelles et revues annuelles. |
| **Questionnaires fournisseurs** | Portail public sans création de compte (`/fournisseur/[jeton]`) avec grilles prêtes à l'emploi (**ISO 27001**, **RGPD**, **ESG**, **NIS 2**) et éditeur de grilles sur-mesure. |
| **Questionnaires clients (RFP)** | Base de réponses validées + pré-remplissage local déterministe **TF-IDF** (sans envoi externe) et export CSV pour répondre aux appels d'offres et grilles SIG/CAIQ. |
| **Trust Center public + NDA** | Portail de confiance personnalisable (`/confiance/[slug]`) présentant vos certifications, votre posture sécurité, votre FAQ et le téléchargement contrôlé de documents après validation **NDA**. |

### 5. Qualité, Automatisation & IA locale

| Module | Capacités livrées |
|---|---|
| **Processus ISO 9001** | Cartographie **SIPOC**, pilotes, interactions, indicateurs de performance (KPI) et fiches processus liées au Document Studio. |
| **Non-conformités & CAPA** | Enregistrement des écarts, analyse des causes racines, actions correctives/préventives et vérification d'efficacité. |
| **Satisfaction client** | Suivi des enquêtes **NPS / CSAT**, objectifs qualité, tendances et traitement des réclamations clients. |
| **Sensibilisation & COMEX NIS 2** | Gestion des campagnes, sessions, taux de complétion et suivi dédié de la formation obligatoire des dirigeants (COMEX / NIS 2). |
| **Revue de direction** | Préparation automatisée de l'ordre du jour depuis les indicateurs réels, consignation des décisions et export **PV PDF scellé**. |
| **Connecteurs continus** | Sondes automatisées **HTTPS/TLS**, **DNS (SPF / DMARC)**, **GitHub**, **GitLab**, **Entra ID** et **Trivy**, quotidiennes ou hebdomadaires. Un résultat conforme est archivé comme preuve SHA-256 ; une dérive ne l'est jamais. |
| **Automatisations visuelles** | Moteur de règles no-code **`QUAND -> SI -> ALORS`** avec **simulateur Dry-run**, notifications webhooks **Slack / Microsoft Teams / Mattermost** et création automatique de tickets **Jira / GitHub / Linear**. Les règles actives s'exécutent toutes les heures, sans retraiter un élément déjà traité. |
| **Tori (Assistant IA local)** | Copilote **RAG souverain** sur **Ollama (`qwen2.5:3b` par défaut)** interrogeant les données de votre tenant en respectant strictement l'isolation **RLS** et le niveau de **classification** documentaire de l'utilisateur. |

### 6. Sécurité & Entreprise

- **Authentification & IAM** : Better Auth auto-hébergé (Argon2id), **SSO OIDC** (PKCE S256, vérification JWKS RS256/ES256, provisionnement JIT), **SCIM 2.0** (`/api/scim/v2/*`).
- **MFA TOTP obligatoire** : imposée pour les rôles à privilèges (`Propriétaire`, `Direction`, `RSSI`).
- **Rôles personnalisés** : droits par module (**21 modules**) en plus des 8 rôles natifs, attribuables aux membres et aux invitations, évalués côté serveur.
- **E-mails** : invitations et récapitulatif hebdomadaire des échéances (désactivable), envoyés par votre relais SMTP.
- **Journal d'audit chaîné SHA-256** : table `audit_log` append-only sans API d'effacement, vérifiable pour détecter toute altération.
- **API REST v1 & OpenAPI 3.1** : endpoints `/api/v1/*` (`status`, `risks`, `actions`, `evidences`, `incidents`, `vulnerabilities`), spécification sur `/api/openapi.json` et documentation interactive sur `/api/docs`.
- **Sécurité des fichiers & ergonomie** : antivirus **ClamAV fail-closed**, stockage local ou S3 compatible, interface en **français**, traduite en partie en anglais, thèmes **Sombre & Clair**.

---

## Déploiement auto-hébergé

Toron est pensé pour tourner sur un serveur Linux (VM, bare-metal ou cluster Kubernetes) sans aucune dépendance SaaS. Aucun compte par défaut ni jeu de démonstration n'est injecté en production.

### Installation rapide via `./install.sh` (recommandé)

```bash
git clone https://github.com/xoudev/Toron.git
cd Toron
chmod +x install.sh upgrade.sh
./install.sh
```

L'assistant interactif prend en charge **Docker Compose**, **Podman Compose**, **Podman Pod** et **Kubernetes** (`infra/k8s/` + Helm Chart `infra/helm/toron`), génère tous les secrets cryptographiques dans `infra/.env.selfhost` (`chmod 600`), initialise PostgreSQL + les référentiels et crée un compte administrateur temporaire à usage unique.

Commandes d'exploitation intégrées :

```bash
./install.sh --manual            # Génère les fichiers et DEPLOY_MANUAL.md sans rien lancer
./upgrade.sh                     # Mise à jour sans perte (backup DB + git pull + build + migrations)
./install.sh --backup            # Sauvegarde PostgreSQL compressée (chmod 600 dans backups/)
./install.sh --create-bootstrap  # Crée un compte admin temporaire (mot de passe unique)
./install.sh --revoke-bootstrap  # Supprime l'admin temporaire après création d'un Propriétaire
./install.sh --status            # Affiche l'état de l'instance et des comptes
```

### Déploiement manuel avec `infra/compose.selfhost.yaml`

```bash
cp infra/.env.selfhost.example infra/.env.selfhost
chmod 600 infra/.env.selfhost
# Renseignez vos mots de passe, BETTER_AUTH_SECRET, MAIL_OUTBOX_KEY et PUBLIC_BASE_URL
```

Activez les profils Docker Compose selon votre infrastructure :

| Profil | Service | Usage |
|---|---|---|
| `--profile clamav` | `clamav` | Analyse antivirus locale des preuves (recommandé en production, ~1,5 Go RAM). |
| `--profile caddy` | `caddy` | Reverse proxy HTTPS automatique (Let's Encrypt sur ports 80/443). |
| `--profile smtp` | `mail` | Envoi des e-mails (réinitialisation, invitations, récapitulatif) via votre relais SMTP. Sans lui, le lien d'invitation se transmet à la main. |
| `--profile ai` | `ollama` | Serveur LLM local pour l'assistant **Tori** (`TORON_OLLAMA_MODEL=qwen2.5:3b`). |

Exemple complet avec HTTPS Caddy, ClamAV, SMTP et IA locale Tori :

```bash
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost \
  --profile caddy --profile clamav --profile smtp --profile ai up -d --build

# 1. Initialiser le schéma PostgreSQL et les référentiels intégrés
set -a; . infra/.env.selfhost; set +a
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost run --rm \
  -e DATABASE_URL_ADMIN="$DATABASE_URL_ADMIN" \
  worker node packages/db/src/admin-cli.ts init

# 2. Créer le compte administrateur temporaire (à révoquer après amorce)
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost run --rm \
  -e DATABASE_URL_AUTH="$DATABASE_URL_AUTH" \
  -e PUBLIC_BASE_URL="$PUBLIC_BASE_URL" \
  worker node packages/db/src/admin-cli.ts create-bootstrap

# 3. Télécharger le modèle local pour Tori (si --profile ai est activé)
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost \
  exec ollama ollama pull qwen2.5:3b
```

Guide complet (Nginx, Traefik, Podman, Kubernetes, sauvegardes et cycle de vie du compte bootstrap) : [`docs/DEPLOIEMENT_AUTO_HEBERGE.md`](docs/DEPLOIEMENT_AUTO_HEBERGE.md).

---

## Développement local

### Prérequis

- **Node.js >= 22**
- **pnpm 11** (`packageManager: pnpm@11.27.1`)
- **Docker** et **Docker Compose**

### Démarrer la stack locale

```bash
# Installer les dépendances du monorepo
pnpm install

# Lancer la stack locale complète (PostgreSQL 18, web, worker, mail fichier, ClamAV)
docker compose -f infra/compose.yaml up --build

# Optionnel : activer l'assistant IA local Tori en dev
docker compose -f infra/compose.yaml --profile ai up -d ollama
docker compose -f infra/compose.yaml --profile ai exec ollama ollama pull qwen2.5:3b
```

Pour développer directement sur l'hôte avec rechargement à chaud (`apps/web`) :

```bash
# Appliquer les migrations et charger le tenant de démonstration (Meridiane Logistics)
DATABASE_URL_MIGRATIONS="postgres://toron_local:toron_local_dev_only@localhost:5432/toron" pnpm --filter @toron/db migrate
DATABASE_URL_MIGRATIONS="postgres://toron_local:toron_local_dev_only@localhost:5432/toron" pnpm --filter @toron/db seed

# Lancer l'application métier Next.js
pnpm dev

# Lancer la vitrine statique (optionnel)
pnpm --filter @toron/site dev
```

### Vérifications et tests

```bash
pnpm lint       # ESLint sur l'ensemble du monorepo
pnpm typecheck  # TypeScript strict (tsc --noEmit) sur tous les workspaces
pnpm test       # Suites unitaires et intégration Vitest
pnpm build      # Build complet de production
```

---

## Architecture technique

### Stack et monorepo

Toron est structuré en monorepo **pnpm** TypeScript strict autour d'un monolithe modulaire **Next.js 16 (App Router)** / **React 19** adossé à **PostgreSQL 18** + **Drizzle ORM** :

```text
Toron/
├── apps/
│   ├── web/                 # Application GRC/SMSI/QMS (Next.js 16, React 19, TipTap v3)
│   │   └── assets/fonts/    # Polices IBM Plex embarquées (Sans, Serif, Mono) pour exports PDF vectoriels
│   └── site/                # Vitrine statique
├── packages/
│   ├── core/                # Règles métier pures (scoring, EBIOS RM, AST documentaire, RAG, RBAC, workflows)
│   ├── db/                  # Schéma Drizzle, migrations SQL, politiques RLS, seeds, admin-cli
│   ├── ui/                  # Design system, tokens sémantiques et composants partagés
│   ├── frameworks/          # Référentiels intégrés (ISO 27001, ReCyF, ISO 9001, RGPD, DORA, SOC 2, HDS...)
│   ├── integrations/        # Appels sortants filtrés, connecteurs, automatisations, ticketing
│   ├── typst/               # Gabarits PDF Typst (SoA, rapport direction, EBIOS RM, PV revue)
│   └── mail/                # Gabarits e-mails et chiffrement/scellement de la file email_outbox
├── workers/                 # Traitements asynchrones (exports PDF scellés, envoi SMTP, planificateur)
├── infra/                   # Dockerfiles, compose.yaml, compose.selfhost.yaml, Caddy, Podman, K8s, Helm
└── docs/                    # Architecture (PLAN.md), auto-hébergement, DevSecOps, maquettes, V2 Rust
```

```mermaid
flowchart TB
    User["Utilisateurs<br/>RSSI · DPO · Qualité · Auditeur"]
    Web["apps/web<br/>Next.js 16 · React 19 · Studio A4"]
    Core["@toron/core<br/>Règles métier · AST · RAG · RBAC"]
    UI["@toron/ui<br/>Design System"]
    Ref["@toron/frameworks<br/>Référentiels & cross-mapping"]
    DB["@toron/db<br/>Drizzle ORM · withTenant()"]
    Worker["workers<br/>Exports Typst · Mail SMTP · Scheduler"]
    PG[("PostgreSQL 18<br/>Row-Level Security")]
    Clam["ClamAV<br/>Antivirus fail-closed"]
    Ollama["Ollama (optionnel)<br/>Tori IA · qwen2.5:3b"]
    Obj[("Stockage local / S3<br/>Preuves SHA-256")]

    User --> Web
    Web --> UI
    Web --> Core
    Web --> DB
    Core --> Ref
    DB --> PG
    Web --> Clam
    Web --> Ollama
    Web --> Obj
    Worker --> PG
    Worker --> Obj
```

### Invariants de sécurité et d'ingénierie

| Domaine | Règle appliquée |
|---|---|
| **Isolation multi-tenant** | Aucune requête applicative hors `withTenant(tenantId, fn)`. Le rôle DB applicatif (`toron_app_login`) ne possède jamais `BYPASSRLS`. |
| **Traçabilité** | `audit_log` est append-only et chaîné SHA-256 ; les versions documentaires publiées sont immuables. |
| **Antivirus** | Analyse ClamAV fail-closed à l'ingestion des preuves ; rejet systématique en cas d'indisponibilité de `clamd`. |
| **Exports documentaires** | Génération PDF vectorielle côté serveur (`pdf-lib` + polices IBM Plex embarquées pour le Studio v2, `typst` pour les rapports/SoA/EBIOS/PV) et Word `.docx` natif. |
| **Validation & erreurs** | Validation Zod à chaque frontière (API, Server Actions, imports, webhooks) ; erreurs standardisées sans stack trace exposée. |
| **Contenu normatif** | Identifiants de clauses et reformulations opérationnelles maison uniquement ; aucun texte intégral AFNOR/ISO protégé par droit d'auteur. |

---

## Ce qui reste à construire (Feuille de route)

Toron couvre déjà un périmètre SMSI, QMS, EBIOS RM, tiers, automatisations et IA locale complet, mais plusieurs chantiers structurants restent à construire ou à valider en conditions réelles :

- **QMS & Diffusion documentaire v2** : pilotes externes sans compte, liens de lecture publics révocables (`/lire/[jeton]`), quiz QCM de compréhension, métadonnées personnalisées extensibles, circuit d'approbation multi-étapes et campagnes d'attestation à grande échelle.
- **RGPD Avancé** : registre dédié aux violations de données personnelles (**CNIL 72 h / Art. 33-34**) distinct des incidents NIS 2 ANSSI.
- **Analyse de risques quantitative** : quantification financière (**méthode FAIR / ALE en euros**) pour les arbitrages COMEX.
- **Productivité & Planification** : export calendrier iCal (`.ics`), choix de la fréquence des workflows, rappels avant échéance par Slack / Teams.
- **Validation terrain de connecteurs tiers** : tests bout-en-bout sur comptes externes réels (Entra ID, GitLab privé, Cloudflare, Linear, SMTP réel, S3 externe).
- **Architecture V2 (Rust)** : exploration d'un moteur backend en Rust (`Axum` + `SQLx` + `Tokio`) pour les très grands volumes multi-entités.

Le détail complet des fonctionnalités manquantes et priorisées est tenu à jour dans **[`ROADMAP.md`](ROADMAP.md)**.

---

## Documentation complémentaire

| Document | Contenu |
|---|---|
| [`ROADMAP.md`](ROADMAP.md) | Ce qui manque aujourd'hui et priorités des prochaines versions |
| [`docs/DEPLOIEMENT_AUTO_HEBERGE.md`](docs/DEPLOIEMENT_AUTO_HEBERGE.md) | Guide complet d'auto-hébergement (Docker, Podman, Kubernetes, HTTPS, backups) |
| [`docs/PLAN.md`](docs/PLAN.md) | Dossier d'Architecture Technique (ADR, modèle de données, spécifications) |
| [`docs/V2-RUST-ARCHITECTURE.md`](docs/V2-RUST-ARCHITECTURE.md) | Exploration et plan de migration incrémental vers un backend Rust |
| [`docs/devsecops.md`](docs/devsecops.md) | Chaîne CI/CD, SBOM, signature et contrôles DevSecOps |
| [`docs/exploitation-courriel.md`](docs/exploitation-courriel.md) | Architecture et exploitation du service mail (`email_outbox`) |
| [`SECURITY.md`](SECURITY.md) | Politique de sécurité et signalement de vulnérabilités |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Règles de contribution et conventions du projet |

---

## Licence

Distribué sous licence **[Apache-2.0](LICENSE)**.
