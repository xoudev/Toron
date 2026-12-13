#!/usr/bin/env bash
# ============================================================================
# Toron — Installateur & assistant de déploiement auto-hébergé
# ============================================================================
# Déploie Toron sur votre propre infrastructure (Docker Compose, Podman ou
# Kubernetes) en mode automatique OU manuel guidé, sans aucun compte par défaut.
# Vérifie les prérequis système et propose de les installer s'ils manquent.
#
# Usage :
#   ./install.sh                       Assistant interactif (auto ou manuel)
#   ./install.sh --manual              Mode manuel guidé (génère configs + guide)
#   ./install.sh --create-bootstrap    Crée le compte admin temporaire (mot de passe unique)
#   ./install.sh --revoke-bootstrap    Révoque/supprime l'admin temporaire
#   ./install.sh --status              Vérifie l'état de l'instance et des comptes
#   ./install.sh --help                Affiche cette aide
# ============================================================================

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/infra/.env.selfhost"
COMPOSE_FILE="${SCRIPT_DIR}/infra/compose.selfhost.yaml"
MANUAL_GUIDE="${SCRIPT_DIR}/DEPLOY_MANUAL.md"
K8S_SECRET_LOCAL="${SCRIPT_DIR}/infra/k8s/02-secret.local.yaml"

# Couleurs ANSI (désactivées si pas de TTY)
if [ -t 1 ]; then
  C_BOLD='\033[1m'
  C_VOLT='\033[38;5;190m'
  C_OK='\033[32m'
  C_WARN='\033[33m'
  C_ERR='\033[31m'
  C_DIM='\033[2m'
  C_RESET='\033[0m'
else
  C_BOLD='' C_VOLT='' C_OK='' C_WARN='' C_ERR='' C_DIM='' C_RESET=''
fi

info()    { printf "%b[toron]%b %s\n" "${C_VOLT}${C_BOLD}" "${C_RESET}" "$*"; }
ok()      { printf "%b[  OK ]%b %s\n" "${C_OK}${C_BOLD}" "${C_RESET}" "$*"; }
warn()    { printf "%b[ALERT]%b %s\n" "${C_WARN}${C_BOLD}" "${C_RESET}" "$*" >&2; }
err()     { printf "%b[ ERR ]%b %s\n" "${C_ERR}${C_BOLD}" "${C_RESET}" "$*" >&2; }
section() { printf "\n%b── %s ────────────────────────────────────────────────%b\n" "${C_BOLD}" "$*" "${C_RESET}"; }

usage() {
  cat <<'EOF'
Toron — Installateur auto-hébergé (Docker Compose / Podman / Kubernetes)

Usage :
  ./install.sh                              Assistant interactif complet
  ./install.sh --manual                     Mode manuel guidé (génère configs + DEPLOY_MANUAL.md)
  ./install.sh --create-bootstrap [--email <addr>] [--force]
                                            Crée un compte administrateur temporaire
  ./install.sh --revoke-bootstrap [--force] Révoque et supprime le compte admin temporaire
  ./install.sh --status                     Affiche l'état de l'instance et des comptes
  ./install.sh --help                       Affiche cette aide
EOF
}

gen_hex() {
  local bytes="${1:-32}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  else
    od -An -N "$bytes" -tx1 /dev/urandom | tr -d ' \n'
  fi
}

gen_db_pw() {
  # Alphanumérique hexadécimal (32 car., 128 bits d'entropie) : sûr dans les URLs PostgreSQL.
  gen_hex 16
}

# ── Helpers de saisie interactive (sans sous-shell : le prompt s'affiche toujours) ──

ask() {
  local _var="$1"
  local _prompt="$2"
  local _default="${3:-}"
  local _reply=""

  if [ -n "$_default" ]; then
    printf "%b>%b %s %b[défaut : %s]%b : " "${C_VOLT}${C_BOLD}" "${C_RESET}" "$_prompt" "${C_DIM}" "$_default" "${C_RESET}"
  else
    printf "%b>%b %s : " "${C_VOLT}${C_BOLD}" "${C_RESET}" "$_prompt"
  fi
  if ! IFS= read -r _reply; then
    _reply=""
  fi
  _reply="${_reply%$'\r'}"
  _reply="${_reply#"${_reply%%[![:space:]]*}"}"
  _reply="${_reply%"${_reply##*[![:space:]]}"}"

  if [ -z "$_reply" ]; then
    printf -v "$_var" '%s' "$_default"
  else
    printf -v "$_var" '%s' "$_reply"
  fi
}

ask_choice() {
  local _var="$1"
  local _prompt="$2"
  local _default="$3"
  local _min="$4"
  local _max="$5"
  local _val=""

  while true; do
    ask _val "$_prompt" "$_default"
    if [[ "$_val" =~ ^[0-9]+$ ]] && [ "$_val" -ge "$_min" ] && [ "$_val" -le "$_max" ]; then
      printf -v "$_var" '%s' "$_val"
      return 0
    fi
    warn "Choix invalide (« ${_val} »). Entrez un chiffre entre ${_min} et ${_max}."
  done
}

ask_port() {
  local _var="$1"
  local _prompt="$2"
  local _default="$3"
  local _val=""

  while true; do
    ask _val "$_prompt" "$_default"
    if [[ "$_val" =~ ^[0-9]+$ ]] && [ "$_val" -ge 1 ] && [ "$_val" -le 65535 ]; then
      printf -v "$_var" '%s' "$_val"
      return 0
    fi
    warn "Port invalide (« ${_val} »). Entrez un nombre entre 1 et 65535."
  done
}

ask_secret() {
  local _var="$1"
  local _prompt="$2"
  local _reply=""
  printf "%b>%b %s %b(saisie masquée, Entrée si vide)%b : " "${C_VOLT}${C_BOLD}" "${C_RESET}" "$_prompt" "${C_DIM}" "${C_RESET}"
  if ! IFS= read -rs _reply; then
    _reply=""
  fi
  printf "\n"
  _reply="${_reply%$'\r'}"
  printf -v "$_var" '%s' "$_reply"
}

ask_yes_no() {
  local _prompt="$1"
  local _default="${2:-n}"
  local _hint="o/N"
  [ "$_default" = "o" ] && _hint="O/n"
  local _reply=""

  while true; do
    printf "%b>%b %s %b(%s)%b : " "${C_VOLT}${C_BOLD}" "${C_RESET}" "$_prompt" "${C_DIM}" "$_hint" "${C_RESET}"
    if ! IFS= read -r _reply; then
      _reply=""
    fi
    _reply="${_reply%$'\r'}"
    _reply="${_reply:-$_default}"
    case "${_reply,,}" in
      o|oui|y|yes) return 0 ;;
      n|non|no)    return 1 ;;
      *) warn "Répondez par o (oui) ou n (non)." ;;
    esac
  done
}

# ── Détection et installation interactive des prérequis système ────────────

run_as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    err "Droits administrateur (root ou sudo) requis pour installer des paquets."
    return 1
  fi
}

detect_pkg_manager() {
  if command -v apt-get >/dev/null 2>&1; then printf "apt"
  elif command -v dnf >/dev/null 2>&1; then printf "dnf"
  elif command -v yum >/dev/null 2>&1; then printf "yum"
  elif command -v apk >/dev/null 2>&1; then printf "apk"
  else printf "none"
  fi
}

install_system_packages() {
  local pm="$1"
  shift
  case "$pm" in
    apt)
      run_as_root apt-get update
      run_as_root apt-get install -y "$@"
      ;;
    dnf)
      run_as_root dnf install -y "$@"
      ;;
    yum)
      run_as_root yum install -y "$@"
      ;;
    apk)
      run_as_root apk add --no-cache "$@"
      ;;
    *)
      err "Gestionnaire de paquets non reconnu (apt/dnf/yum/apk). Installez manuellement : $*"
      return 1
      ;;
  esac
}

ensure_docker_installed() {
  if command -v docker >/dev/null 2>&1 && (docker compose version >/dev/null 2>&1 || run_as_root docker compose version >/dev/null 2>&1); then
    ok "Docker et Docker Compose sont déjà installés."
    return 0
  fi

  warn "Docker et/ou Docker Compose ne sont pas installés sur cette machine."
  if ! ask_yes_no "Voulez-vous installer Docker et Docker Compose automatiquement maintenant ?" "o"; then
    info "Installation de Docker ignorée."
    return 1
  fi

  local pm
  pm="$(detect_pkg_manager)"
  case "$pm" in
    apt)
      info "Installation de Docker et Docker Compose via apt..."
      run_as_root apt-get update
      # Ubuntu 24.04+ / Debian 12+ fournissent docker.io + docker-compose-v2
      if apt-cache show docker-compose-v2 >/dev/null 2>&1; then
        run_as_root apt-get install -y docker.io docker-compose-v2
      else
        run_as_root apt-get install -y docker.io docker-compose-plugin
      fi
      ;;
    dnf|yum)
      info "Installation de Docker et Docker Compose via ${pm}..."
      install_system_packages "$pm" docker docker-compose-plugin || install_system_packages "$pm" docker docker-compose
      ;;
    apk)
      info "Installation de Docker et Docker Compose via apk..."
      install_system_packages apk docker docker-cli-compose
      ;;
    *)
      err "Impossible d'installer Docker automatiquement sur ce système. Suivez https://docs.docker.com/engine/install/"
      return 1
      ;;
  esac

  if command -v systemctl >/dev/null 2>&1; then
    run_as_root systemctl enable --now docker || true
  fi
  if [ "$(id -u)" -ne 0 ] && [ -n "${USER:-}" ] && getent group docker >/dev/null 2>&1; then
    run_as_root usermod -aG docker "$USER" || true
    info "Utilisateur '${USER}' ajouté au groupe docker (effectif à la prochaine session ; sudo sera utilisé automatiquement pour cette installation)."
  fi
  ok "Docker et Docker Compose installés."
  return 0
}

ensure_podman_installed() {
  local need_compose="${1:-yes}"
  local has_podman=0 has_compose=0
  command -v podman >/dev/null 2>&1 && has_podman=1
  if [ "$need_compose" = "no" ]; then
    has_compose=1
  elif podman compose version >/dev/null 2>&1 || command -v podman-compose >/dev/null 2>&1; then
    has_compose=1
  fi

  if [ "$has_podman" -eq 1 ] && [ "$has_compose" -eq 1 ]; then
    ok "Podman est déjà installé."
    return 0
  fi

  warn "Podman (et/ou podman-compose) n'est pas installé sur cette machine."
  if ! ask_yes_no "Voulez-vous installer Podman maintenant ?" "o"; then
    info "Installation de Podman ignorée."
    return 1
  fi

  local pm
  pm="$(detect_pkg_manager)"
  case "$pm" in
    apt)
      if [ "$need_compose" = "yes" ]; then
        install_system_packages apt podman podman-compose
      else
        install_system_packages apt podman
      fi
      ;;
    dnf|yum)
      if [ "$need_compose" = "yes" ]; then
        install_system_packages "$pm" podman podman-compose
      else
        install_system_packages "$pm" podman
      fi
      ;;
    apk)
      if [ "$need_compose" = "yes" ]; then
        install_system_packages apk podman podman-compose
      else
        install_system_packages apk podman
      fi
      ;;
    *)
      err "Impossible d'installer Podman automatiquement sur ce système."
      return 1
      ;;
  esac
  ok "Podman installé."
  return 0
}

ensure_kubectl_installed() {
  if command -v kubectl >/dev/null 2>&1; then
    ok "kubectl est déjà installé."
    return 0
  fi

  warn "kubectl n'est pas installé sur cette machine (nécessaire pour appliquer infra/k8s/ sur votre cluster)."
  if ! ask_yes_no "Voulez-vous installer kubectl maintenant ?" "n"; then
    info "Installation de kubectl ignorée (vous pourrez appliquer les manifests générés depuis un autre poste)."
    return 0
  fi

  if command -v snap >/dev/null 2>&1; then
    run_as_root snap install kubectl --classic
    ok "kubectl installé via snap."
    return 0
  fi
  local pm
  pm="$(detect_pkg_manager)"
  if [ "$pm" = "apk" ]; then
    install_system_packages apk kubectl
    ok "kubectl installé."
    return 0
  fi
  warn "Installez kubectl depuis https://kubernetes.io/docs/tasks/tools/ (non disponible directement dans les dépôts par défaut)."
  return 0
}

ensure_prerequisites() {
  local target="$1"

  # Vérification d'openssl (pour des secrets 256 bits)
  if ! command -v openssl >/dev/null 2>&1; then
    warn "openssl n'est pas installé (recommandé pour générer les clés cryptographiques)."
    if ask_yes_no "Voulez-vous installer openssl maintenant ?" "o"; then
      install_system_packages "$(detect_pkg_manager)" openssl || warn "Fallback /dev/urandom utilisé."
    fi
  fi

  case "$target" in
    docker)
      ensure_docker_installed || return 1
      ;;
    podman)
      ensure_podman_installed "yes" || return 1
      ;;
    podman-pod)
      ensure_podman_installed "no" || return 1
      ;;
    k8s)
      ensure_kubectl_installed || true
      ;;
  esac
  return 0
}

detect_compose_cmd() {
  local target="${1:-auto}"
  if [ "$target" = "docker" ]; then
    if docker compose version >/dev/null 2>&1; then
      if docker info >/dev/null 2>&1; then
        printf "docker compose"
      else
        printf "sudo docker compose"
      fi
      return 0
    fi
    return 1
  fi
  if [ "$target" = "podman" ]; then
    if podman compose version >/dev/null 2>&1; then
      printf "podman compose"
      return 0
    elif command -v podman-compose >/dev/null 2>&1; then
      printf "podman-compose"
      return 0
    fi
    return 1
  fi
  if docker compose version >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      printf "docker compose"
    else
      printf "sudo docker compose"
    fi
    return 0
  elif podman compose version >/dev/null 2>&1; then
    printf "podman compose"
    return 0
  elif command -v podman-compose >/dev/null 2>&1; then
    printf "podman-compose"
    return 0
  fi
  return 1
}

load_env_file() {
  if [ ! -f "$ENV_FILE" ]; then
    err "Fichier de configuration introuvable : $ENV_FILE"
    err "Lancez d'abord ./install.sh pour configurer votre instance."
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
}

run_admin_cli() {
  local subcmd="$1"
  shift
  load_env_file

  local compose_cmd=""
  if compose_cmd="$(detect_compose_cmd auto)"; then
    # shellcheck disable=SC2086
    $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" run --rm \
      -e DATABASE_URL_ADMIN="${DATABASE_URL_ADMIN:-}" \
      -e DATABASE_URL_AUTH="${DATABASE_URL_AUTH:-}" \
      -e PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-}" \
      -e TORON_BOOTSTRAP_EMAIL="${TORON_BOOTSTRAP_EMAIL:-}" \
      worker node packages/db/src/admin-cli.ts "$subcmd" "$@"
    return $?
  fi

  if command -v kubectl >/dev/null 2>&1 && kubectl -n toron get deploy toron-worker >/dev/null 2>&1; then
    kubectl -n toron exec deploy/toron-worker -- node packages/db/src/admin-cli.ts "$subcmd" "$@"
    return $?
  fi

  if command -v node >/dev/null 2>&1; then
    (cd "$SCRIPT_DIR" && node packages/db/src/admin-cli.ts "$subcmd" "$@")
    return $?
  fi

  err "Aucun moteur (docker compose, podman compose, kubectl ou node) disponible pour exécuter admin-cli.ts."
  exit 1
}

write_env_file() {
  local toron_env="$1"
  local domain="$2"
  local bind_host="$3"
  local port="$4"
  local public_url="$5"
  local allow_signup="$6"
  local smtp_enabled="$7"
  local smtp_host="$8"
  local smtp_port="$9"
  local smtp_tls="${10}"
  local smtp_user="${11}"
  local smtp_pass="${12}"
  local mail_from="${13}"
  local bootstrap_email="${14}"
  local db_host="${15:-db}"

  local pg_admin_pw app_pw auth_pw mail_pw auth_secret outbox_key
  pg_admin_pw="$(gen_db_pw)"
  app_pw="$(gen_db_pw)"
  auth_pw="$(gen_db_pw)"
  mail_pw="$(gen_db_pw)"
  auth_secret="$(gen_hex 32)"
  outbox_key="$(gen_hex 32)"

  cat > "$ENV_FILE" <<EOF
# Généré par ./install.sh le $(date -u '+%Y-%m-%dT%H:%M:%SZ')
# NE JAMAIS COMMITER CE FICHIER (droits 600, ignoré par .gitignore).

TORON_ENV=${toron_env}
TORON_DOMAIN=${domain}
TORON_BIND_HOST=${bind_host}
TORON_PORT=${port}
PUBLIC_BASE_URL=${public_url}
ALLOW_PUBLIC_SIGNUP=${allow_signup}

# Base PostgreSQL 18 (rôles séparés sans BYPASSRLS)
POSTGRES_USER=toron_admin
POSTGRES_PASSWORD=${pg_admin_pw}
TORON_APP_DB_PASSWORD=${app_pw}
TORON_AUTH_DB_PASSWORD=${auth_pw}
TORON_MAIL_DB_PASSWORD=${mail_pw}

DATABASE_URL_ADMIN=postgres://toron_admin:${pg_admin_pw}@${db_host}:5432/toron
DATABASE_URL_APP=postgres://toron_app_login:${app_pw}@${db_host}:5432/toron
DATABASE_URL_AUTH=postgres://toron_auth_login:${auth_pw}@${db_host}:5432/toron
DATABASE_URL_MAIL=postgres://toron_mail_login:${mail_pw}@${db_host}:5432/toron

# Secrets cryptographiques (256 bits)
BETTER_AUTH_SECRET=${auth_secret}
MAIL_OUTBOX_KEY=${outbox_key}

# Relais SMTP d'entreprise (auto-hébergé — optionnel, activé via --profile smtp)
TORON_SMTP_ENABLED=${smtp_enabled}
MAIL_TRANSPORT=smtp
SMTP_HOST=${smtp_host}
SMTP_PORT=${smtp_port}
SMTP_TLS=${smtp_tls}
SMTP_USER=${smtp_user}
SMTP_PASS=${smtp_pass}
MAIL_FROM=${mail_from}

# Antivirus ClamAV
CLAMAV_URL=tcp://clamav:3310

# Compte administrateur temporaire (à révoquer après création du vrai Propriétaire)
TORON_BOOTSTRAP_EMAIL=${bootstrap_email}
EOF
  chmod 600 "$ENV_FILE"
  ok "Configuration sécurisée écrite dans ${ENV_FILE} (chmod 600)."
}

write_k8s_local_files() {
  load_env_file
  local k8s_db="toron-db"
  cat > "$K8S_SECRET_LOCAL" <<EOF
# Secret Kubernetes généré localement par ./install.sh — NE JAMAIS COMMITER (ignoré par .gitignore).
apiVersion: v1
kind: Secret
metadata:
  name: toron-secrets
  namespace: toron
type: Opaque
stringData:
  POSTGRES_USER: "${POSTGRES_USER}"
  POSTGRES_PASSWORD: "${POSTGRES_PASSWORD}"
  TORON_APP_DB_PASSWORD: "${TORON_APP_DB_PASSWORD}"
  TORON_AUTH_DB_PASSWORD: "${TORON_AUTH_DB_PASSWORD}"
  TORON_MAIL_DB_PASSWORD: "${TORON_MAIL_DB_PASSWORD}"
  DATABASE_URL_ADMIN: "postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${k8s_db}:5432/toron"
  DATABASE_URL_APP: "postgres://toron_app_login:${TORON_APP_DB_PASSWORD}@${k8s_db}:5432/toron"
  DATABASE_URL_AUTH: "postgres://toron_auth_login:${TORON_AUTH_DB_PASSWORD}@${k8s_db}:5432/toron"
  DATABASE_URL_MAIL: "postgres://toron_mail_login:${TORON_MAIL_DB_PASSWORD}@${k8s_db}:5432/toron"
  BETTER_AUTH_SECRET: "${BETTER_AUTH_SECRET}"
  MAIL_OUTBOX_KEY: "${MAIL_OUTBOX_KEY}"
  SMTP_USER: "${SMTP_USER}"
  SMTP_PASS: "${SMTP_PASS}"
EOF
  chmod 600 "$K8S_SECRET_LOCAL"
  ok "Secret Kubernetes local généré : ${K8S_SECRET_LOCAL} (chmod 600)."
}

write_proxy_snippet() {
  local proxy_kind="$1"
  local domain="$2"
  local port="$3"
  if [ "$proxy_kind" = "existing" ]; then
    local nginx_out="${SCRIPT_DIR}/infra/selfhost/proxies/nginx.local.conf"
    local traefik_out="${SCRIPT_DIR}/infra/selfhost/proxies/traefik.local.yaml"
    sed -e "s/__TORON_DOMAIN__/${domain}/g" -e "s/__TORON_PORT__/${port}/g" \
      "${SCRIPT_DIR}/infra/selfhost/proxies/nginx.conf.template" > "$nginx_out"
    sed -e "s/__TORON_DOMAIN__/${domain}/g" -e "s/__TORON_PORT__/${port}/g" \
      "${SCRIPT_DIR}/infra/selfhost/proxies/traefik-dynamic.yaml.template" > "$traefik_out"
    ok "Configurations reverse proxy prêtes : ${nginx_out} et ${traefik_out}"
  fi
}

write_manual_runbook() {
  local target="$1"
  local proxy_mode="$2"
  local smtp_enabled="$3"
  local domain="$4"
  local port="$5"
  local public_url="$6"
  local bootstrap_email="$7"

  local engine_cmd="docker compose"
  local profile_flags=""
  [ "$target" = "podman" ] && engine_cmd="podman compose"
  [ "$proxy_mode" = "caddy" ] && profile_flags="${profile_flags}--profile caddy "
  [ "$smtp_enabled" = "true" ] && profile_flags="${profile_flags}--profile smtp "

  cat > "$MANUAL_GUIDE" <<EOF
# Guide de déploiement manuel Toron (généré par ./install.sh)

- **Cible choisie** : \`${target}\`
- **Reverse proxy / HTTPS** : \`${proxy_mode}\`
- **SMTP** : \`$([ "$smtp_enabled" = "true" ] && echo "Activé (--profile smtp)" || echo "Désactivé (invitations par lien direct)")\`
- **URL publique** : \`${public_url}\`
- **Fichier d'environnement** : \`infra/.env.selfhost\` (déjà généré avec secrets uniques, droits 600)

---

## Étape 1 : Vérifier votre configuration

Relisez \`infra/.env.selfhost\` (domaine, port, SMTP éventuel). Aucun mot de passe par défaut n'est utilisé.

EOF

  if [ "$target" = "k8s" ]; then
    cat >> "$MANUAL_GUIDE" <<EOF
## Étape 2 : Construire et pousser les images sur votre registre privé

\`\`\`bash
docker build -f infra/web.Dockerfile    -t registry.votre-entreprise.fr/toron-web:latest .
docker build -f infra/worker.Dockerfile -t registry.votre-entreprise.fr/toron-worker:latest .
docker push registry.votre-entreprise.fr/toron-web:latest
docker push registry.votre-entreprise.fr/toron-worker:latest
\`\`\`

Mettez à jour \`image:\` dans \`infra/k8s/05-migrations-job.yaml\`, \`07-web-deployment.yaml\` et \`08-workers-deployment.yaml\`, ainsi que le domaine \`${domain}\` dans \`01-configmap.yaml\` et \`09-ingress.yaml\`.

## Étape 3 : Déployer dans Kubernetes

\`\`\`bash
kubectl apply -f infra/k8s/00-namespace.yaml
kubectl apply -f infra/k8s/02-secret.local.yaml
kubectl apply -k infra/k8s/
kubectl -n toron rollout status statefulset/toron-db
\`\`\`

## Étape 4 : Appliquer les migrations et créer l'admin temporaire

\`\`\`bash
kubectl apply -f infra/k8s/05-migrations-job.yaml
kubectl -n toron wait --for=condition=complete job/toron-init-db --timeout=180s
kubectl -n toron exec deploy/toron-worker -- node packages/db/src/admin-cli.ts create-bootstrap --email "${bootstrap_email}"
\`\`\`

## Étape 5 : Supprimer l'admin temporaire après création de votre vrai Propriétaire

\`\`\`bash
kubectl -n toron exec deploy/toron-worker -- node packages/db/src/admin-cli.ts revoke-bootstrap
\`\`\`
EOF
  elif [ "$target" = "podman-pod" ]; then
    cat >> "$MANUAL_GUIDE" <<EOF
## Étape 2 : Construire les images localement avec Podman

\`\`\`bash
podman build -f infra/web.Dockerfile    -t localhost/toron-web:local .
podman build -f infra/worker.Dockerfile -t localhost/toron-worker:local .
\`\`\`

## Étape 3 : Lancer le Pod Podman natif

\`\`\`bash
podman kube play infra/podman/toron-pod.yaml
\`\`\`

## Étape 4 : Initialiser la base et créer l'admin temporaire

\`\`\`bash
podman exec toron-worker node packages/db/src/admin-cli.ts init
podman exec toron-worker node packages/db/src/admin-cli.ts create-bootstrap --email "${bootstrap_email}"
\`\`\`

## Étape 5 : Révoquer l'admin temporaire

\`\`\`bash
podman exec toron-worker node packages/db/src/admin-cli.ts revoke-bootstrap
\`\`\`
EOF
  else
    cat >> "$MANUAL_GUIDE" <<EOF
## Étape 2 : Construire et démarrer les conteneurs (${target})

\`\`\`bash
${engine_cmd} -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost ${profile_flags}up -d --build
\`\`\`

## Étape 3 : Initialiser la base (migrations SQL + référentiels ISO 27001 / NIS 2 / RGPD / ISO 9001)

\`\`\`bash
set -a; . infra/.env.selfhost; set +a
${engine_cmd} -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost run --rm \\
  -e DATABASE_URL_ADMIN="\$DATABASE_URL_ADMIN" \\
  worker node packages/db/src/admin-cli.ts init
\`\`\`

## Étape 4 : Créer le compte administrateur temporaire (mot de passe aléatoire unique)

\`\`\`bash
set -a; . infra/.env.selfhost; set +a
${engine_cmd} -f infra/compose.selfhost.yaml --env-file infra/.env.selfhost run --rm \\
  -e DATABASE_URL_AUTH="\$DATABASE_URL_AUTH" \\
  -e PUBLIC_BASE_URL="\$PUBLIC_BASE_URL" \\
  worker node packages/db/src/admin-cli.ts create-bootstrap --email "${bootstrap_email}"
\`\`\`

## Étape 5 : Configurer votre vrai Propriétaire puis supprimer l'admin temporaire

1. Ouvrez \`${public_url}/connexion\` avec le mot de passe unique affiché à l'étape 4.
2. Créez votre organisation et invitez votre vrai compte **Propriétaire** dans **Paramètres > Membres**.
3. Connectez-vous avec votre vrai compte **Propriétaire**.
4. Cliquez sur **Supprimer l'admin temporaire** dans le bandeau d'alerte ou exécutez :

\`\`\`bash
./install.sh --revoke-bootstrap
\`\`\`
EOF
  fi

  if [ "$proxy_mode" = "existing" ]; then
    cat >> "$MANUAL_GUIDE" <<EOF

---

## Reverse proxy existant (Nginx ou Traefik)

Toron écoute uniquement sur \`127.0.0.1:${port}\`. Des fichiers prêts à l'emploi ont été générés :
- \`infra/selfhost/proxies/nginx.local.conf\`
- \`infra/selfhost/proxies/traefik.local.yaml\`
EOF
  fi

  ok "Guide manuel personnalisé écrit dans ${MANUAL_GUIDE}."
}

wizard() {
  local forced_mode="${1:-}"

  printf "\n%b====================================================================%b\n" "${C_VOLT}${C_BOLD}" "${C_RESET}"
  printf "%b  TORON — Assistant d'installation auto-hébergée (GRC / SMSI)      %b\n" "${C_BOLD}" "${C_RESET}"
  printf "%b====================================================================%b\n" "${C_VOLT}${C_BOLD}" "${C_RESET}"
  printf "%b  Zéro dépendance SaaS · Zéro compte par défaut · PostgreSQL RLS   %b\n" "${C_DIM}" "${C_RESET}"
  printf "%b  Astuce : appuyez sur Entrée pour accepter la valeur entre [ ].   %b\n" "${C_DIM}" "${C_RESET}"

  # 1. Mode Automatique vs Manuel guidé
  local mode="auto"
  if [ "$forced_mode" = "manual" ]; then
    mode="manual"
    printf "\n"
    info "Mode sélectionné : Manuel guidé (aucun conteneur ne sera démarré automatiquement)."
  else
    section "1/5 · Mode de déploiement"
    printf "  1) Automatique  (vérifie/installe les prérequis, déploie les conteneurs, migre la base et crée l'admin temporaire)\n"
    printf "  2) Manuel guidé (génère la config sécurisée + manifests + guide pas-à-pas DEPLOY_MANUAL.md)\n\n"
    local m_choice=""
    ask_choice m_choice "Votre choix (1 ou 2)" "1" 1 2
    [ "$m_choice" = "2" ] && mode="manual"
  fi

  # 2. Cible d'orchestration
  section "2/5 · Moteur de conteneurs / orchestration"
  printf "  1) Docker Compose (recommandé pour un serveur dédié / VM)\n"
  printf "  2) Podman Compose (rootless Podman)\n"
  printf "  3) Podman Pod natif (infra/podman/toron-pod.yaml)\n"
  printf "  4) Kubernetes (manifests infra/k8s/ + Kustomize)\n\n"
  local t_choice="" target="docker"
  ask_choice t_choice "Votre choix (1 à 4)" "1" 1 4
  case "$t_choice" in
    2) target="podman" ;;
    3) target="podman-pod" ;;
    4) target="k8s" ;;
    *) target="docker" ;;
  esac

  # Vérification des prérequis système dès le choix de la cible (propose l'installation si manquants)
  section "Vérification des prérequis (${target})"
  if ! ensure_prerequisites "$target"; then
    if [ "$mode" = "auto" ]; then
      warn "Prérequis non installés : bascule en mode manuel guidé (vos fichiers seront tout de même générés)."
      mode="manual"
    fi
  fi

  # 3. Reverse proxy & HTTPS
  local proxy_mode="existing"
  local toron_env="production"
  local domain="grc.mon-entreprise.fr"
  local bind_host="127.0.0.1"
  local port="3000"
  local public_url=""

  section "3/5 · Exposition réseau et HTTPS"
  if [ "$target" = "k8s" ]; then
    proxy_mode="k8s-ingress"
    ask domain "Nom de domaine public de votre instance Toron (Ingress TLS)" "grc.mon-entreprise.fr"
    public_url="https://${domain}"
  else
    printf "  1) Caddy HTTPS automatique (nécessite un vrai domaine DNS pointé sur ce serveur)\n"
    printf "  2) Reverse proxy existant (Nginx/Traefik déjà installé -> Toron écoute sur 127.0.0.1)\n"
    printf "  3) HTTP local / VM / intranet sans domaine (idéal pour tester ou réseau privé)\n\n"
    local p_choice=""
    ask_choice p_choice "Votre choix (1 à 3)" "3" 1 3
    case "$p_choice" in
      1)
        proxy_mode="caddy"
        ask domain "Nom de domaine pointant vers l'IP publique de ce serveur (DNS A/AAAA)" "grc.mon-entreprise.fr"
        public_url="https://${domain}"
        ;;
      3)
        proxy_mode="http"
        toron_env="local"
        ask domain "Hôte ou IP de cette machine (ex. 127.0.0.1 ou IP de la VM)" "127.0.0.1"
        ask_port port "Port HTTP d'écoute" "3000"
        ask bind_host "Adresse d'écoute (127.0.0.1 en local, 0.0.0.0 pour accéder depuis le réseau)" "0.0.0.0"
        public_url="http://${domain}:${port}"
        ;;
      *)
        proxy_mode="existing"
        ask domain "Nom de domaine configuré sur votre reverse proxy" "grc.mon-entreprise.fr"
        ask_port port "Port local d'écoute sur 127.0.0.1" "3000"
        public_url="https://${domain}"
        ;;
    esac
  fi

  # 4. Messagerie SMTP auto-hébergée (optionnelle !)
  section "4/5 · Messagerie SMTP (optionnelle)"
  printf "  1) Sans serveur SMTP pour l'instant (Toron fonctionne entièrement ; invitations par lien direct)\n"
  printf "  2) Configurer un serveur SMTP maintenant (relais d'entreprise, OVH, Infomaniak, Brevo, Postfix...)\n\n"
  local smtp_choice="" smtp_enabled="false"
  local smtp_host="" smtp_port="587" smtp_tls="starttls" smtp_user="" smtp_pass="" mail_from=""
  local default_mail_domain="$domain"
  [[ "$default_mail_domain" =~ ^[0-9.]+$ ]] && default_mail_domain="toron.local"

  ask_choice smtp_choice "Votre choix (1 ou 2)" "1" 1 2
  if [ "$smtp_choice" = "2" ]; then
    smtp_enabled="true"
    ask smtp_host "Hôte SMTP (ex. smtp.mon-entreprise.fr ou ssl0.ovh.net)" "smtp.${default_mail_domain}"
    ask_port smtp_port "Port SMTP (587 STARTTLS, 465 SMTPS, 25 relais interne)" "587"
    while true; do
      ask smtp_tls "Chiffrement SMTP (starttls / smtps / none)" "starttls"
      case "${smtp_tls,,}" in
        starttls|smtps|none) smtp_tls="${smtp_tls,,}"; break ;;
        *) warn "Valeur attendue : starttls, smtps ou none." ;;
      esac
    done
    ask smtp_user "Utilisateur SMTP (Entrée si relais interne sans authentification)" ""
    if [ -n "$smtp_user" ]; then
      ask_secret smtp_pass "Mot de passe SMTP"
    fi
    ask mail_from "Adresse d'expédition (MAIL_FROM)" "ne-pas-repondre@${default_mail_domain}"
  else
    info "Service SMTP désactivé (activable plus tard en renseignant SMTP_HOST dans infra/.env.selfhost et --profile smtp)."
  fi

  # 5. Politique de comptes & admin temporaire
  section "5/5 · Comptes, inscriptions et administrateur temporaire"
  local allow_signup="false"
  if ask_yes_no "Autoriser l'inscription libre sur /inscription ? (Non recommandé en auto-hébergement)" "n"; then
    allow_signup="true"
  fi
  local bootstrap_email=""
  ask bootstrap_email "Adresse du compte administrateur temporaire (à supprimer après config)" "bootstrap@${default_mail_domain}"

  # Récapitulatif clair avant toute écriture ou exécution
  section "Récapitulatif de votre configuration"
  printf "  Mode               : %s\n" "$mode"
  printf "  Orchestrateur      : %s\n" "$target"
  printf "  Exposition / HTTPS : %s (%s)\n" "$proxy_mode" "$public_url"
  if [ "$smtp_enabled" = "true" ]; then
    printf "  Relais SMTP        : %s:%s (%s) · de %s\n" "$smtp_host" "$smtp_port" "$smtp_tls" "$mail_from"
  else
    printf "  Relais SMTP        : Désactivé (invitations par lien direct dans l'interface)\n"
  fi
  printf "  Inscriptions /reg  : %s\n" "$([ "$allow_signup" = "true" ] && echo "Ouvertes" || echo "Fermées (invitations uniquement)")"
  printf "  Admin temporaire   : %s (mot de passe aléatoire unique)\n\n" "$bootstrap_email"

  if ! ask_yes_no "Valider et générer la configuration ?" "o"; then
    warn "Installation annulée. Aucun fichier n'a été modifié."
    exit 0
  fi

  local db_host="db"
  [ "$target" = "podman-pod" ] && db_host="127.0.0.1"
  [ "$target" = "k8s" ] && db_host="toron-db"

  if [ -f "$ENV_FILE" ]; then
    warn "Un fichier ${ENV_FILE} existe déjà."
    if ask_yes_no "Écraser ${ENV_FILE} et régénérer les secrets ?" "n"; then
      write_env_file "$toron_env" "$domain" "$bind_host" "$port" "$public_url" "$allow_signup" \
        "$smtp_enabled" "$smtp_host" "$smtp_port" "$smtp_tls" "$smtp_user" "$smtp_pass" "$mail_from" "$bootstrap_email" "$db_host"
    else
      info "Conservation du fichier ${ENV_FILE} existant."
    fi
  else
    write_env_file "$toron_env" "$domain" "$bind_host" "$port" "$public_url" "$allow_signup" \
      "$smtp_enabled" "$smtp_host" "$smtp_port" "$smtp_tls" "$smtp_user" "$smtp_pass" "$mail_from" "$bootstrap_email" "$db_host"
  fi

  write_proxy_snippet "$proxy_mode" "$domain" "$port"
  [ "$target" = "k8s" ] && write_k8s_local_files
  write_manual_runbook "$target" "$proxy_mode" "$smtp_enabled" "$domain" "$port" "$public_url" "$bootstrap_email"

  if [ "$mode" = "manual" ] || [ "$target" = "k8s" ] || [ "$target" = "podman-pod" ]; then
    section "Configuration terminée (mode manuel guidé)"
    info "Tous vos fichiers sont prêts. Suivez le guide personnalisé : ${MANUAL_GUIDE}"
    if [ "$mode" = "auto" ] && { [ "$target" = "k8s" ] || [ "$target" = "podman-pod" ]; }; then
      info "Pour ${target}, lancez les commandes exactes listées dans ${MANUAL_GUIDE}."
    fi
    return 0
  fi

  # Mode Automatique (Docker Compose ou Podman Compose)
  section "Déploiement automatique (${target})"
  local compose_cmd=""
  if ! compose_cmd="$(detect_compose_cmd "$target")"; then
    err "Impossible de trouver '${target} compose' sur ce serveur."
    err "Suivez les étapes manuelles générées dans ${MANUAL_GUIDE}."
    exit 1
  fi

  local extra_args=()
  [ "$proxy_mode" = "caddy" ] && extra_args+=(--profile caddy)
  [ "$smtp_enabled" = "true" ] && extra_args+=(--profile smtp)

  info "Construction et démarrage des services via '${compose_cmd}'..."
  # shellcheck disable=SC2086
  $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${extra_args[@]}" up -d --build

  info "Initialisation du schéma PostgreSQL et chargement des référentiels intégrés..."
  run_admin_cli init

  info "Création du compte administrateur temporaire (mot de passe aléatoire unique)..."
  run_admin_cli create-bootstrap --email "$bootstrap_email"

  ok "Toron est déployé et accessible sur : ${public_url}"
  info "Rappel : une fois votre vrai Propriétaire créé, supprimez le compte temporaire via :"
  printf "  ./install.sh --revoke-bootstrap\n\n"
}

main() {
  local arg="${1:-}"
  case "$arg" in
    "")
      wizard ""
      ;;
    --manual)
      wizard "manual"
      ;;
    --create-bootstrap)
      shift
      run_admin_cli create-bootstrap "$@"
      ;;
    --revoke-bootstrap)
      shift
      run_admin_cli revoke-bootstrap "$@"
      ;;
    --status)
      run_admin_cli status
      ;;
    -h|--help)
      usage
      ;;
    *)
      err "Option inconnue : $arg"
      usage
      exit 1
      ;;
  esac
}

main "$@"
