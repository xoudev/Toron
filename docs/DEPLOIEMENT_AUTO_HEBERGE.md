# Déploiement auto-hébergé de Toron (On-Premise / Cloud privé)

Toron est conçu pour être **auto-hébergé sur votre propre infrastructure**, sans aucune dépendance SaaS externe : base PostgreSQL 18 isolée par Row Level Security (RLS), antivirus ClamAV local, génération PDF Typst locale et envoi d'e-mails via votre relais SMTP d'entreprise.

Aucun compte par défaut ni aucune donnée de démonstration n'est installé en production.

---

## 1. Installation rapide via l'assistant interactif (`./install.sh`)

Sur votre serveur Linux (avec Docker, Podman ou Kubernetes) :

```bash
git clone https://github.com/xoudev/Toron.git
cd Toron
chmod +x install.sh
./install.sh
```

L'assistant vous laisse choisir :
1. **Mode d'installation** :
   - **Automatique** : génère les secrets cryptographiques (`infra/.env.selfhost` en `chmod 600`), construit et lance les conteneurs, applique les migrations SQL + référentiels intégrés (ISO 27001, NIS 2 / ReCyF, RGPD, ISO 9001), puis crée un compte administrateur temporaire à mot de passe aléatoire unique.
   - **Manuel guidé** (`./install.sh --manual`) : génère tous les fichiers de configuration et un guide personnalisé `DEPLOY_MANUAL.md` sans lancer aucun conteneur.
2. **Cible d'orchestration** :
   - **Docker Compose** (`infra/compose.selfhost.yaml`)
   - **Podman Compose** ou **Podman Pod natif** (`infra/podman/toron-pod.yaml`)
   - **Kubernetes** (`infra/k8s/` + `kustomization.yaml`)
3. **Reverse proxy et HTTPS** :
   - **Caddy HTTPS automatique** (Let's Encrypt via `--profile caddy`)
   - **Reverse proxy existant** (Toron écoute sur `127.0.0.1:3000` ; modèles prêts à l'emploi générés pour Nginx et Traefik)
   - **HTTP interne / intranet** (`TORON_ENV=local`) : réservé aux essais, les mots de passe y circulent en clair
4. **Relais SMTP d'entreprise** (`STARTTLS` / `SMTPS` / relais interne) et **politique d'inscription** (fermée par défaut sur `/inscription`, invitations uniquement).
5. **Services facultatifs** :
   - **Antivirus ClamAV** (environ 1,5 Go de RAM). Sans lui, Toron refuse tout dépôt de fichier.
   - **Assistant IA local Tori** (environ 4 Go de RAM et 2 Go à télécharger), avec Docker ou Podman Compose. Vos données restent sur le serveur.

Si une base Toron existe déjà sur le serveur, l'assistant conserve `infra/.env.selfhost` : ses mots de passe sont les seuls que la base accepte. Pour installer une seconde instance avec Docker ou Podman Compose, travaillez dans un autre dossier, choisissez un autre port et lancez `COMPOSE_PROJECT_NAME=autre-nom ./install.sh`.

---

## 2. Cycle de vie du compte administrateur temporaire

Par sécurité, aucune base de production ne contient d'identifiant par défaut.

1. **Création (lors de l'installation ou à la demande)** :
   ```bash
   ./install.sh --create-bootstrap --email bootstrap@mon-entreprise.fr
   ```
   Un mot de passe aléatoire unique (144 bits d'entropie, haché Argon2id) s'affiche une seule fois dans le terminal.
2. **Amorce de l'organisation** :
   - Connectez-vous sur `https://votre-domaine/connexion` avec ce compte temporaire.
   - Créez votre organisation.
   - Dans **Paramètres > Membres**, invitez votre véritable compte **Propriétaire** (et votre équipe RSSI/Qualité).
   - Connectez-vous avec votre véritable compte **Propriétaire** via le lien d'invitation.
3. **Suppression définitive de l'admin temporaire** :
   - Depuis l'interface web : cliquez sur **Supprimer l'admin temporaire** dans le bandeau d'alerte jaune affiché en haut de l'écran.
   - Ou depuis le serveur :
     ```bash
     ./install.sh --revoke-bootstrap
     ```
   La révocation est refusée tant qu'au moins un vrai compte **Propriétaire** n'existe pas (anti-verrouillage, contournable uniquement avec `--force`). Elle supprime toutes ses sessions, mots de passe, secrets 2FA et appartenances tout en préservant l'intégrité de la chaîne d'audit `audit_log`.
4. **Vérifier l'état des comptes à tout moment** :
   ```bash
   ./install.sh --status
   ```

---

## 3. Mise à jour sans redéploiement (`./upgrade.sh`) et sauvegardes

Pour appliquer une nouvelle version de Toron sans toucher à vos données, volumes PostgreSQL ni secrets :

```bash
./upgrade.sh
```

Ce raccourci exécute `./install.sh --upgrade` qui détecte automatiquement votre moteur actif (`docker`, `podman`, `podman-pod` ou `k8s`) et réalise les 4 étapes suivantes :
1. **Sauvegarde préventive** : dump compressé (`pg_dump | gzip`) dans `backups/toron-<moteur>-YYYYMMDD-HHMMSS.sql.gz` (`chmod 600`), vérifié avec `gzip -t`.
2. **Mise à jour du code** : `git pull --ff-only` (ignoré proprement si vous passez `--no-pull` ou avez des modifications locales).
3. **Reconstruction et migrations idempotentes** : reconstruit `web` et `worker`, exécute uniquement les nouvelles migrations SQL (`admin-cli.ts init`) et redémarre les conteneurs applicatifs. Avec Docker ou Podman Compose, le conteneur PostgreSQL n'est recréé que si sa configuration a changé (quelques secondes d'interruption, volume conservé). Avec Kubernetes, les manifestes de `infra/k8s/.local/` sont régénérés ; les précédents restent dans `infra/k8s/.local.precedent/`.
4. **Contrôle final** : avec Docker ou Podman Compose, attend que chaque service activé réponde ; sinon, affiche ses derniers messages et s'arrête en erreur. Affiche ensuite l'état des comptes et organisations (`./install.sh --status`).

Pour déclencher une sauvegarde manuelle à tout moment (ou l'automatiser dans un cron) :

```bash
./install.sh --backup
```

Conservez aussi une copie de `infra/.env.selfhost` en lieu sûr, hors du serveur : sans ce fichier, une sauvegarde restaurée ne permet plus de lire les secrets chiffrés (connecteurs, courriels en attente).

Pour appliquer un réglage modifié dans `infra/.env.selfhost`, lancez `./upgrade.sh --no-pull`. Options utiles : `--target <docker|podman|podman-pod|k8s>`, `--no-pull`, `--no-backup`.

---

## 4. Déploiement manuel (sans lancer l'assistant automatique)

### A. Docker Compose ou Podman Compose

```bash
cp infra/.env.selfhost.example infra/.env.selfhost
chmod 600 infra/.env.selfhost
# Éditez infra/.env.selfhost avec vos mots de passe, secrets (openssl rand -hex 32) et SMTP

# Sans Caddy (reverse proxy Nginx/Traefik existant) :
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost --profile clamav up -d --build
# Avec Caddy HTTPS automatique :
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost --profile clamav --profile caddy up -d --build
# Ajoutez --profile smtp pour l'envoi des courriels, --profile ai pour l'assistant IA local.

# Initialiser la base (migrations + référentiels intégrés, zéro compte par défaut) :
# « -e NOM » sans valeur : le mot de passe reste hors de la liste des processus.
# Si votre compte passe par sudo, utilisez « sudo -E docker compose … ».
set -a; . infra/.env.selfhost; set +a
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost run --rm \
  -e DATABASE_URL_ADMIN \
  worker node packages/db/src/admin-cli.ts init

# Créer l'admin temporaire :
docker compose -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost run --rm \
  -e DATABASE_URL_AUTH \
  -e PUBLIC_BASE_URL \
  worker node packages/db/src/admin-cli.ts create-bootstrap
```

*(Pour Podman, remplacez simplement `docker compose` par `podman compose`.)*

### B. Kubernetes (`infra/k8s/`)

1. Construisez et poussez `infra/web.Dockerfile` et `infra/worker.Dockerfile` vers votre registre privé.
2. Adaptez le domaine dans `infra/k8s/01-configmap.yaml` et `infra/k8s/09-ingress.yaml`, et les images dans `05-migrations-job.yaml`, `07-web-deployment.yaml`, `08-workers-deployment.yaml` et `11-admin-cli.yaml` : par version ou, mieux, par empreinte (`@sha256:…`) plutôt que `latest`.
3. Créez le Secret à partir de `infra/k8s/02-secret.example.yaml` (ou générez `02-secret.local.yaml` via `./install.sh --manual`), puis appliquez :
   ```bash
   kubectl apply -f infra/k8s/00-namespace.yaml
   kubectl apply -f infra/k8s/02-secret.local.yaml
   kubectl apply -k infra/k8s/
   kubectl apply -f infra/k8s/05-migrations-job.yaml
   kubectl -n toron wait --for=condition=complete job/toron-init-db --timeout=180s
   # Commandes d'administration : un pod éphémère, supprimé ensuite
   kubectl apply -f infra/k8s/11-admin-cli.yaml
   kubectl -n toron wait --for=condition=Ready pod/toron-admin-cli --timeout=120s
   kubectl -n toron exec toron-admin-cli -- node packages/db/src/admin-cli.ts create-bootstrap
   kubectl -n toron delete pod toron-admin-cli
   ```
4. `10-network-policies.yaml` ferme la base et l'antivirus à tout ce qui n'est pas Toron. Votre réseau de cluster doit appliquer les `NetworkPolicy` (k3s, Calico et Cilium le font) : vérifiez-le avant d'y compter.
5. Avec le chart Helm (`infra/helm/toron`), fournissez un Secret qui contient au moins `DATABASE_URL_APP`, `DATABASE_URL_AUTH`, `BETTER_AUTH_SECRET` et `MAIL_OUTBOX_KEY`, ainsi que `env.CLAMAV_URL`. Le chart ne déploie ni PostgreSQL, ni ClamAV, ni le service d'envoi d'e-mails.

### C. Reverse proxy existant

Toron écoute par défaut uniquement sur `127.0.0.1:3000`. Des modèles prêts à l'emploi sont fournis dans :
- [infra/selfhost/proxies/nginx.conf.template](../infra/selfhost/proxies/nginx.conf.template)
- [infra/selfhost/proxies/traefik-dynamic.yaml.template](../infra/selfhost/proxies/traefik-dynamic.yaml.template)

**Adresse des visiteurs.** Toron s'en sert pour limiter les tentatives de connexion et l'inscrire au journal d'audit. Il lit `X-Real-IP`, sinon la dernière adresse de `X-Forwarded-For`. Votre proxy doit donc remplacer `X-Real-IP` par l'adresse qu'il constate (les modèles fournis le font). Trois conséquences :
- N'exposez pas le port de Toron directement : sans proxy, un visiteur choisirait l'adresse enregistrée.
- Si plusieurs proxys se suivent (répartiteur, WAF), configurez le dernier pour ne croire que les précédents (`set_real_ip_from` avec Nginx, `trusted_proxies` avec Caddy, `forwardedHeaders.trustedIPs` avec Traefik). Sinon, tous les visiteurs partagent l'adresse du répartiteur, et ses limites.
- Bloquez `/api/metrics` depuis Internet si votre supervision est interne.

---

## 5. Options entreprise : SSO OIDC & stockage objet S3 / MinIO

Ces options se règlent dans `infra/.env.selfhost`, quel que soit le moteur installé par `./install.sh`. Mettez entre apostrophes toute valeur qui contient un espace ou un caractère spécial (`$`, `#`, `;`…).

### SSO d'entreprise (Microsoft Entra ID, Keycloak, Okta, Authentik)

Ajoutez ces variables dans `infra/.env.selfhost` puis relancez `./upgrade.sh --no-pull` :

```bash
OIDC_PROVIDER_NAME="Microsoft Entra ID"
OIDC_ISSUER_URL="https://login.microsoftonline.com/<tenant-id>/v2.0"
OIDC_CLIENT_ID="<client-id>"
OIDC_CLIENT_SECRET="<client-secret>"
```

URL de redirection (Callback URL) à déclarer côté fournisseur d'identité :
`https://votre-domaine/api/auth/sso/callback`

### Services de votre réseau interne (connecteurs, tickets, webhooks, SSO)

Par défaut, Toron n'appelle que des adresses publiques en HTTPS : une
organisation ne peut pas lui faire interroger votre réseau interne. Si votre
Jira, votre GitLab ou votre fournisseur d'identité est interne, déclarez son
nom d'hôte, puis relancez `./upgrade.sh --no-pull` :

```bash
OUTBOUND_PRIVATE_HOSTS="jira.interne.fr,gitlab.interne.fr"
```

La même valeur doit être donnée à `web` et à `worker` (les fichiers fournis le
font déjà). Les adresses de métadonnées des hébergeurs (169.254.0.0/16) restent
refusées dans tous les cas.

### Supervision

| Page | Accès | Contenu |
| --- | --- | --- |
| `/api/health` | ouvert | l'application répond |
| `/api/ready` | ouvert | la base répond (détail de l'erreur dans les journaux seulement) |
| `/api/metrics` | `METRICS_TOKEN` | mesures au format Prometheus |

Sans `METRICS_TOKEN`, `/api/metrics` répond 404. Pour l'ouvrir à Prometheus, définissez un jeton d'au moins 16 caractères (`openssl rand -hex 32`), relancez `./upgrade.sh --no-pull`, puis déclarez-le dans la collecte :

```yaml
authorization:
  type: Bearer
  credentials_file: /etc/prometheus/toron-metrics-token
```

### Assistant IA local

L'adresse du serveur Ollama est fixée par l'administrateur du serveur, pas par les organisations. Avec Docker ou Podman Compose, `./install.sh` propose de l'installer ; sur une instance existante, passez `TORON_AI_ENABLED=true` puis relancez `./upgrade.sh --no-pull`. Pour un serveur Ollama existant, donnez son adresse exacte :

```bash
TORON_OLLAMA_URL="http://ollama.interne.fr:11434"
```

Une organisation ne peut choisir un autre serveur interne que si son nom figure dans `OUTBOUND_PRIVATE_HOSTS`.

### Exécutions planifiées

Le worker exécute les connecteurs programmés, les règles d'automatisation (une
fois par heure) et l'instantané de conformité quotidien. Il lui faut
`BETTER_AUTH_SECRET`, identique à celui de `web`, pour déchiffrer les jetons
enregistrés.

### Stockage objet S3 / MinIO (optionnel)

Par défaut, les preuves sont stockées dans PostgreSQL (`bytea`). Pour externaliser de gros volumes vers MinIO, AWS S3, Scaleway ou OVH :

```bash
S3_ENDPOINT="https://s3.fr-par.scw.cloud"
S3_BUCKET="toron-preuves"
S3_REGION="fr-par"
S3_ACCESS_KEY_ID="<access-key>"
S3_SECRET_ACCESS_KEY="<secret-key>"
```
