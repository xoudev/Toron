#!/usr/bin/env bash
# ============================================================================
# Toron — Installateur & assistant de déploiement auto-hébergé
# ============================================================================
# Déploie Toron de bout en bout sur votre propre infrastructure :
#   - Mode Automatique : installe les prérequis manquants (avec confirmation),
#     génère les secrets, déploie Docker Compose / Podman / Kubernetes,
#     initialise la base + référentiels et crée le compte admin temporaire.
#   - Mode Manuel guidé : génère les fichiers et le guide pas-à-pas sans rien lancer.
#
# Usage :
#   ./install.sh                       Assistant interactif (auto ou manuel)
#   ./install.sh --manual              Mode manuel guidé
#   ./install.sh --init                Crée ou met à jour le schéma de la base et les référentiels
#   ./install.sh --upgrade             Met à jour Toron sans redéployer (backup + pull + build + migrations)
#   ./install.sh --backup              Sauvegarde PostgreSQL compressée dans backups/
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
K8S_LOCAL_DIR="${SCRIPT_DIR}/infra/k8s/.local"
PODMAN_POD_LOCAL="${SCRIPT_DIR}/infra/podman/toron-pod.local.yaml"
BACKUP_DIR="${SCRIPT_DIR}/backups"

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
  ./install.sh --upgrade [--target <moteur>] [--no-pull] [--no-backup]
                                            Met à jour Toron sans redéployer (raccourci : ./upgrade.sh)
  ./install.sh --backup  [--target <moteur>] [--output <fichier.sql.gz>]
                                            Sauvegarde PostgreSQL compressée (chmod 600)
  ./install.sh --init    [--target <moteur>] Crée ou met à jour le schéma de la base et les référentiels
  ./install.sh --create-bootstrap [--target <moteur>] [--email <addr>] [--force]
                                            Crée un compte administrateur temporaire
  ./install.sh --revoke-bootstrap [--target <moteur>] [--force]
                                            Révoque et supprime le compte admin temporaire
  ./install.sh --status  [--target <moteur>] Affiche l'état de l'instance et des comptes
  ./install.sh --help                       Affiche cette aide

Moteurs acceptés pour --target : docker, podman, podman-pod, k8s (auto-détecté par défaut).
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
  gen_hex 16
}

# Valeur saisie → infra/.env.selfhost. Entre apostrophes, bash et Compose la
# lisent telle quelle ($, espace, #, ; compris) ; ask et ask_secret refusent
# l'apostrophe, seul caractère qui fermerait la chaîne.
env_quote() {
  printf "'%s'" "${1:-}"
}

# Valeur → chaîne YAML entre guillemets.
yaml_quote() {
  local value="${1:-}"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  printf '"%s"' "$value"
}

has_quote() {
  case "$1" in
    *\'*) warn "L'apostrophe (') n'est pas prise en charge ici : choisissez une autre valeur."; return 0 ;;
    *) return 1 ;;
  esac
}

# ── Helpers de saisie interactive (sans sous-shell) ────────────────────────

ask() {
  local _var="$1"
  local _prompt="$2"
  local _default="${3:-}"
  local _reply=""

  while true; do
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
    has_quote "$_reply" || break
  done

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
  while true; do
    printf "%b>%b %s %b(saisie masquée, Entrée si vide)%b : " "${C_VOLT}${C_BOLD}" "${C_RESET}" "$_prompt" "${C_DIM}" "${C_RESET}"
    if ! IFS= read -rs _reply; then
      _reply=""
    fi
    printf "\n"
    _reply="${_reply%$'\r'}"
    has_quote "$_reply" || break
  done
  printf -v "$_var" '%s' "$_reply"
}

# Nom d'hôte ou adresse IP, seul : « https://grc.exemple.fr/ » devient « grc.exemple.fr ».
ask_host() {
  local _var="$1"
  local _prompt="$2"
  local _default="$3"
  local _val=""

  while true; do
    ask _val "$_prompt" "$_default"
    _val="${_val#http://}"
    _val="${_val#https://}"
    _val="${_val%%/*}"
    if [[ "$_val" =~ ^[A-Za-z0-9.-]+$ ]]; then
      printf -v "$_var" '%s' "$_val"
      return 0
    fi
    warn "Hôte invalide (« ${_val} »). Entrez un nom de domaine ou une adresse IP, sans port ni chemin."
  done
}

ask_email() {
  local _var="$1"
  local _prompt="$2"
  local _default="$3"
  local _val=""

  while true; do
    ask _val "$_prompt" "$_default"
    if [[ "$_val" =~ ^[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$ ]]; then
      printf -v "$_var" '%s' "$_val"
      return 0
    fi
    warn "Adresse invalide (« ${_val} »). Entrez l'adresse seule, sans nom ni chevrons (ex. toron@mon-entreprise.fr)."
  done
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
    if [ -n "${SUDO_ASKPASS:-}" ]; then
      sudo -A "$@"
    else
      sudo "$@"
    fi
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
      run_as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"
      ;;
    dnf) run_as_root dnf install -y "$@" ;;
    yum) run_as_root yum install -y "$@" ;;
    apk) run_as_root apk add --no-cache "$@" ;;
    *)
      err "Gestionnaire de paquets non reconnu (apt/dnf/yum/apk). Installez manuellement : $*"
      return 1
      ;;
  esac
}

docker_bin() {
  if docker info >/dev/null 2>&1; then
    printf "docker"
  else
    printf "sudo docker"
  fi
}

kubectl_bin() {
  if command -v kubectl >/dev/null 2>&1 && kubectl cluster-info >/dev/null 2>&1; then
    printf "kubectl"
    return 0
  fi
  if command -v k3s >/dev/null 2>&1; then
    if [ "$(id -u)" -eq 0 ]; then
      printf "k3s kubectl"
    else
      printf "sudo k3s kubectl"
    fi
    return 0
  fi
  if command -v kubectl >/dev/null 2>&1; then
    printf "kubectl"
    return 0
  fi
  return 1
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
      err "Impossible d'installer Docker automatiquement. Suivez https://docs.docker.com/engine/install/"
      return 1
      ;;
  esac

  if command -v systemctl >/dev/null 2>&1; then
    run_as_root systemctl enable --now docker || true
  fi
  if [ "$(id -u)" -ne 0 ] && [ -n "${USER:-}" ] && getent group docker >/dev/null 2>&1; then
    run_as_root usermod -aG docker "$USER" || true
  fi
  ok "Docker et Docker Compose installés."
  return 0
}

ensure_podman_socket() {
  if [ "$(id -u)" -eq 0 ]; then
    [ -S /run/podman/podman.sock ] && return 0
    if command -v systemctl >/dev/null 2>&1; then
      systemctl enable --now podman.socket >/dev/null 2>&1 || true
    fi
    [ -S /run/podman/podman.sock ]
  else
    local sock="/run/user/$(id -u)/podman/podman.sock"
    [ -S "$sock" ] && return 0
    if command -v systemctl >/dev/null 2>&1; then
      systemctl --user enable --now podman.socket >/dev/null 2>&1 || true
    fi
    [ -S "$sock" ]
  fi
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
    [ "$need_compose" = "yes" ] && ensure_podman_socket || true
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
    apt|dnf|yum|apk)
      if [ "$need_compose" = "yes" ]; then
        install_system_packages "$pm" podman podman-compose
      else
        install_system_packages "$pm" podman
      fi
      ;;
    *)
      err "Impossible d'installer Podman automatiquement sur ce système."
      return 1
      ;;
  esac
  [ "$need_compose" = "yes" ] && ensure_podman_socket || true
  ok "Podman installé."
  return 0
}

ensure_k8s_ready() {
  local mode="$1"
  local kcmd=""

  # Si k3s est déjà présent mais que l'utilisateur n'a pas encore ~/.kube/config, le synchroniser d'abord.
  if command -v k3s >/dev/null 2>&1 && [ "$(id -u)" -ne 0 ] && [ -n "${HOME:-}" ] && [ ! -f "${HOME}/.kube/config" ]; then
    if run_as_root test -f /etc/rancher/k3s/k3s.yaml; then
      mkdir -p "${HOME}/.kube"
      run_as_root cp /etc/rancher/k3s/k3s.yaml "${HOME}/.kube/config"
      run_as_root chown "$(id -u):$(id -g)" "${HOME}/.kube/config"
      chmod 600 "${HOME}/.kube/config"
      ok "Kubeconfig k3s synchronisé dans ${HOME}/.kube/config."
    fi
  fi

  if kcmd="$(kubectl_bin 2>/dev/null)" && $kcmd cluster-info >/dev/null 2>&1; then
    ok "Cluster Kubernetes détecté et joignable (${kcmd})."
  else
    if [ "$mode" = "manual" ]; then
      info "Aucun cluster Kubernetes local détecté (mode manuel : les manifests seront générés prêts à appliquer)."
      return 0
    fi
    warn "Aucun cluster Kubernetes joignable n'est détecté sur cette machine."
    if ask_yes_no "Voulez-vous installer un cluster Kubernetes léger local (k3s) automatiquement ?" "o"; then
      if ! command -v curl >/dev/null 2>&1; then
        install_system_packages "$(detect_pkg_manager)" curl
      fi
      info "Installation de k3s (cluster Kubernetes léger avec Traefik intégré)..."
      curl -sfL https://get.k3s.io | run_as_root sh -
      info "Attente du démarrage du nœud k3s..."
      for _ in $(seq 1 30); do
        if run_as_root k3s kubectl get nodes >/dev/null 2>&1; then
          break
        fi
        sleep 2
      done
      # Copie sécurisée du kubeconfig pour l'utilisateur courant (chmod 600) : évite 'permission denied'.
      if [ "$(id -u)" -ne 0 ] && [ -n "${HOME:-}" ] && [ -f /etc/rancher/k3s/k3s.yaml ]; then
        mkdir -p "${HOME}/.kube"
        run_as_root cp /etc/rancher/k3s/k3s.yaml "${HOME}/.kube/config"
        run_as_root chown "$(id -u):$(id -g)" "${HOME}/.kube/config"
        chmod 600 "${HOME}/.kube/config"
        info "Kubeconfig copié dans ${HOME}/.kube/config (vous pouvez utiliser 'kubectl' sans sudo)."
      fi
      ok "Cluster k3s prêt."
    else
      warn "Aucun cluster Kubernetes disponible : passage en mode manuel guidé."
      return 1
    fi
  fi

  # En mode automatique, il faut docker ou podman pour construire les images Toron
  if [ "$mode" = "auto" ]; then
    if ! command -v docker >/dev/null 2>&1 && ! command -v podman >/dev/null 2>&1; then
      warn "Un moteur de build (Docker ou Podman) est nécessaire pour construire les images Toron."
      ensure_docker_installed || return 1
    fi
  fi
  return 0
}

ensure_prerequisites() {
  local target="$1"
  local mode="$2"

  if ! command -v openssl >/dev/null 2>&1; then
    warn "openssl n'est pas installé (recommandé pour générer les clés cryptographiques)."
    if ask_yes_no "Voulez-vous installer openssl maintenant ?" "o"; then
      install_system_packages "$(detect_pkg_manager)" openssl || warn "Fallback /dev/urandom utilisé."
    fi
  fi

  case "$target" in
    docker)     ensure_docker_installed || return 1 ;;
    podman)     ensure_podman_installed "yes" || return 1 ;;
    podman-pod) ensure_podman_installed "no" || return 1 ;;
    k8s)        ensure_k8s_ready "$mode" || return 1 ;;
  esac
  return 0
}

detect_compose_cmd() {
  local target="${1:-auto}"
  if [ "$target" = "docker" ]; then
    if docker compose version >/dev/null 2>&1 || run_as_root docker compose version >/dev/null 2>&1; then
      printf "%s compose" "$(docker_bin)"
      return 0
    fi
    return 1
  fi
  if [ "$target" = "podman" ]; then
    if podman compose version >/dev/null 2>&1 && ensure_podman_socket; then
      printf "podman compose"
      return 0
    elif command -v podman-compose >/dev/null 2>&1; then
      printf "podman-compose"
      return 0
    elif podman compose version >/dev/null 2>&1; then
      printf "podman compose"
      return 0
    fi
    return 1
  fi
  if docker compose version >/dev/null 2>&1 || run_as_root docker compose version >/dev/null 2>&1; then
    printf "%s compose" "$(docker_bin)"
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

COMPOSE_PROFILES=()

# Affiche où se trouve la base d'une installation précédente, s'il y en a une.
# Une base n'accepte que les mots de passe avec lesquels elle a été créée.
existing_database() {
  local target="$1"
  local engine="" volume="" project="" kcmd=""
  case "$target" in
    docker|podman)
      command -v "$target" >/dev/null 2>&1 || return 1
      if [ -f "$ENV_FILE" ]; then
        # Avant l'ajout de COMPOSE_PROJECT_NAME, Compose prenait le nom du dossier.
        project="$(awk -F= '/^COMPOSE_PROJECT_NAME=/ {print $2; exit}' "$ENV_FILE" | tr -d '\r"'"'"' ')"
        project="${project:-infra}"
      else
        project="${COMPOSE_PROJECT_NAME:-toron}"
      fi
      engine="$target"
      [ "$target" = "docker" ] && engine="$(docker_bin)"
      volume="${project}_pgdata"
      ;;
    podman-pod)
      command -v podman >/dev/null 2>&1 || return 1
      engine="podman"
      volume="toron-pgdata"
      ;;
    k8s)
      kcmd="$(kubectl_bin 2>/dev/null)" || return 1
      $kcmd -n toron get pvc pgdata-toron-db-0 >/dev/null 2>&1 || return 1
      printf "volume pgdata-toron-db-0 du cluster"
      return 0
      ;;
    *) return 1 ;;
  esac
  $engine volume inspect "$volume" >/dev/null 2>&1 || return 1
  printf "volume %s" "$volume"
}

build_compose_profiles() {
  COMPOSE_PROFILES=()
  if [ "${TORON_PROXY_MODE:-}" = "caddy" ]; then COMPOSE_PROFILES+=(--profile caddy); fi
  if [ "${TORON_SMTP_ENABLED:-false}" = "true" ]; then COMPOSE_PROFILES+=(--profile smtp); fi
  if [ "${TORON_CLAMAV_ENABLED:-true}" = "true" ]; then COMPOSE_PROFILES+=(--profile clamav); fi
  if [ "${TORON_AI_ENABLED:-false}" = "true" ]; then COMPOSE_PROFILES+=(--profile ai); fi
}

# Attend que chaque service activé tourne et réponde à son contrôle de santé.
# Sinon, montre ses derniers messages et échoue.
wait_compose_services() {
  local compose_cmd="$1"
  local engine="${compose_cmd% compose}"
  [ "$engine" = "podman-compose" ] && engine="podman"
  local services=(db web worker)
  if [ "${TORON_SMTP_ENABLED:-false}" = "true" ]; then services+=(mail); fi
  if [ "${TORON_CLAMAV_ENABLED:-true}" = "true" ]; then services+=(clamav); fi
  if [ "${TORON_PROXY_MODE:-}" = "caddy" ]; then services+=(caddy); fi
  if [ "${TORON_AI_ENABLED:-false}" = "true" ]; then services+=(ollama); fi

  info "Vérification des services : ${services[*]}..."
  local service="" id="" state="" previous="" ready="" failed=()
  for service in "${services[@]}"; do
    ready="" previous="" state="absent"
    for _ in $(seq 1 45); do
      # shellcheck disable=SC2086
      id="$($compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${COMPOSE_PROFILES[@]}" ps -q "$service" 2>/dev/null | head -n 1)" || id=""
      if [ -n "$id" ]; then
        # shellcheck disable=SC2086
        state="$($engine inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}} {{.RestartCount}}' "$id" 2>/dev/null)" || state="absent"
      fi
      case "$state" in
        "running healthy "*) ready="oui" ;;
        # Sans contrôle de santé : en marche deux fois de suite, sans redémarrage entre les deux.
        "running  "*) [ "$state" = "$previous" ] && ready="oui" ;;
      esac
      [ -n "$ready" ] && break
      previous="$state"
      sleep 2
    done
    if [ -n "$ready" ]; then
      continue
    elif [ "$service" = "clamav" ] && [[ "$state" == "running starting"* ]]; then
      warn "L'antivirus charge encore ses signatures : les dépôts de fichiers seront acceptés dans quelques minutes."
    else
      failed+=("$service")
      err "Le service « ${service} » ne démarre pas. Ses derniers messages :"
      # shellcheck disable=SC2086
      $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${COMPOSE_PROFILES[@]}" logs --tail 8 "$service" >&2 || true
    fi
  done

  if [ "${#failed[@]}" -gt 0 ]; then
    err "À corriger : ${failed[*]}. Modifiez ${ENV_FILE}, puis relancez ./upgrade.sh --no-pull."
    return 1
  fi
  ok "Tous les services répondent."
}

# Télécharge le modèle de l'assistant s'il manque. Un échec ne bloque pas
# l'installation : l'assistant répond alors sans modèle, par extraits.
pull_ai_model() {
  local compose_cmd="$1"
  local model="${TORON_OLLAMA_MODEL:-qwen2.5:3b}"
  [ "${TORON_AI_ENABLED:-false}" = "true" ] || return 0
  info "Téléchargement du modèle de l'assistant IA (${model}, environ 2 Go la première fois)..."
  for _ in $(seq 1 15); do
    # shellcheck disable=SC2086
    if $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T ollama ollama list >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done
  # shellcheck disable=SC2086
  if ! $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T ollama ollama pull "$model"; then
    warn "Modèle non téléchargé. Vérifiez l'accès à registry.ollama.ai, puis relancez ./upgrade.sh --no-pull."
  fi
}

detect_active_deployment() {
  local requested="${1:-${TORON_CLI_TARGET:-}}"
  if [ -n "$requested" ]; then
    case "$requested" in
      docker|podman|podman-pod|k8s)
        printf "%s" "$requested"
        return 0
        ;;
      *)
        err "Moteur invalide : ${requested} (valeurs attendues : docker, podman, podman-pod, k8s)."
        return 1
        ;;
    esac
  fi

  if [ -f "$ENV_FILE" ]; then
    local saved_target=""
    saved_target="$(awk -F= '/^TORON_TARGET=/ {print $2; exit}' "$ENV_FILE" | tr -d '\r"'"'"' ')"
    case "$saved_target" in
      docker|podman|podman-pod|k8s)
        printf "%s" "$saved_target"
        return 0
        ;;
    esac
  fi

  local kcmd=""
  if kcmd="$(kubectl_bin 2>/dev/null)" && $kcmd -n toron get deploy toron-worker >/dev/null 2>&1; then
    printf "k8s"
    return 0
  fi

  if command -v podman >/dev/null 2>&1 && podman pod exists toron >/dev/null 2>&1; then
    printf "podman-pod"
    return 0
  fi

  local ccmd=""
  if ccmd="$(detect_compose_cmd docker 2>/dev/null)" && $ccmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" ps -q db 2>/dev/null | grep -q .; then
    printf "docker"
    return 0
  fi

  if ccmd="$(detect_compose_cmd podman 2>/dev/null)" && $ccmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" ps -q db 2>/dev/null | grep -q .; then
    printf "podman"
    return 0
  fi

  return 1
}

# Les identifiants d'administration passent par l'entrée standard : ils ne
# figurent ni dans la liste des processus, ni dans la configuration du
# conteneur, et « sudo docker » (qui efface l'environnement) les reçoit aussi.
# shellcheck disable=SC2016
ADMIN_CLI_LAUNCHER='while IFS= read -r ligne; do export "$ligne"; done; exec node packages/db/src/admin-cli.ts "$@"'

admin_cli_env() {
  local name=""
  for name in DATABASE_URL_ADMIN DATABASE_URL_AUTH PUBLIC_BASE_URL TORON_BOOTSTRAP_EMAIL; do
    printf '%s=%s\n' "$name" "${!name:-}"
  done
}

podman_admin_cli() {
  load_env_file
  admin_cli_env | podman exec -i toron-worker sh -c "$ADMIN_CLI_LAUNCHER" toron-admin "$@"
}

# Pod éphémère (infra/k8s/11-admin-cli.yaml) : les identifiants d'administration
# ne restent dans aucun service permanent.
k8s_admin_cli() {
  local kcmd="$1"
  shift
  local image="" code=0
  # shellcheck disable=SC2086
  image="$($kcmd -n toron get deploy toron-worker -o jsonpath='{.spec.template.spec.containers[0].image}')" || return 1
  # shellcheck disable=SC2086
  $kcmd -n toron delete pod toron-admin-cli --ignore-not-found >/dev/null 2>&1 || true
  # shellcheck disable=SC2086
  sed "s#^\( *\)image: .*#\1image: ${image}#" "${SCRIPT_DIR}/infra/k8s/11-admin-cli.yaml" | $kcmd apply -f - >/dev/null || return 1
  # shellcheck disable=SC2086
  if $kcmd -n toron wait --for=condition=Ready pod/toron-admin-cli --timeout=120s >/dev/null; then
    # shellcheck disable=SC2086
    $kcmd -n toron exec toron-admin-cli -- node packages/db/src/admin-cli.ts "$@" || code=$?
  else
    err "Le pod d'administration n'a pas démarré : vérifiez l'image ${image} et le Secret toron-secrets."
    code=1
  fi
  # shellcheck disable=SC2086
  $kcmd -n toron delete pod toron-admin-cli --wait=false >/dev/null 2>&1 || true
  return "$code"
}

run_compose_admin_cli() {
  local compose_cmd="$1"
  local subcmd="$2"
  shift 2

  if $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" ps -q worker 2>/dev/null | grep -q .; then
    # shellcheck disable=SC2086
    admin_cli_env | $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T \
      worker sh -c "$ADMIN_CLI_LAUNCHER" toron-admin "$subcmd" "$@"
    return $?
  fi

  # shellcheck disable=SC2086
  admin_cli_env | $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" run --rm -T \
    worker sh -c "$ADMIN_CLI_LAUNCHER" toron-admin "$subcmd" "$@"
}

run_admin_cli() {
  local subcmd="$1"
  shift
  local target_opt="${TORON_CLI_TARGET:-}"
  local passthrough=()
  while [ "$#" -gt 0 ]; do
    if [ "$1" = "--target" ] && [ "$#" -ge 2 ]; then
      target_opt="$2"
      shift 2
    else
      passthrough+=("$1")
      shift
    fi
  done

  load_env_file

  local active_target=""
  if active_target="$(detect_active_deployment "$target_opt" 2>/dev/null)"; then
    case "$active_target" in
      k8s)
        local kcmd=""
        if kcmd="$(kubectl_bin 2>/dev/null)" && $kcmd -n toron get deploy toron-worker >/dev/null 2>&1; then
          k8s_admin_cli "$kcmd" "$subcmd" "${passthrough[@]}"
          return $?
        fi
        err "Moteur cible 'k8s' mais le déploiement toron-worker est introuvable dans le namespace 'toron'."
        return 1
        ;;
      podman-pod)
        if command -v podman >/dev/null 2>&1 && podman pod exists toron >/dev/null 2>&1; then
          podman_admin_cli "$subcmd" "${passthrough[@]}"
          return $?
        fi
        err "Moteur cible 'podman-pod' mais le pod 'toron' n'est pas actif."
        return 1
        ;;
      docker|podman)
        local compose_cmd=""
        if compose_cmd="$(detect_compose_cmd "$active_target")"; then
          run_compose_admin_cli "$compose_cmd" "$subcmd" "${passthrough[@]}"
          return $?
        fi
        err "Commande '${active_target} compose' introuvable."
        return 1
        ;;
    esac
  fi

  # Fallback Node local si aucun orchestrateur actif
  if command -v node >/dev/null 2>&1; then
    (cd "$SCRIPT_DIR" && node packages/db/src/admin-cli.ts "$subcmd" "${passthrough[@]}")
    return $?
  fi

  err "Aucun moteur actif (docker compose, podman, kubectl ou node) détecté pour exécuter admin-cli.ts."
  exit 1
}

cmd_backup() {
  local target_opt=""
  local out_file=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --target)
        [ "$#" -ge 2 ] || { err "Option --target requiert une valeur."; exit 1; }
        target_opt="$2"
        shift 2
        ;;
      --output|-o)
        [ "$#" -ge 2 ] || { err "Option $1 requiert un chemin de fichier."; exit 1; }
        out_file="$2"
        shift 2
        ;;
      *)
        err "Option inconnue pour --backup : $1"
        exit 1
        ;;
    esac
  done

  load_env_file
  local active_target=""
  if ! active_target="$(detect_active_deployment "$target_opt")"; then
    err "Impossible de détecter le moteur déployé. Précisez --target <docker|podman|podman-pod|k8s>."
    exit 1
  fi

  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  if [ -z "$out_file" ]; then
    out_file="${BACKUP_DIR}/toron-${active_target}-$(date -u '+%Y%m%d-%H%M%S').sql.gz"
  fi

  local pg_user="${POSTGRES_USER:-toron_admin}"
  info "Sauvegarde PostgreSQL (${active_target}) vers ${out_file}..."

  case "$active_target" in
    k8s)
      local kcmd=""
      kcmd="$(kubectl_bin)" || { err "kubectl introuvable."; exit 1; }
      # shellcheck disable=SC2086
      $kcmd -n toron exec statefulset/toron-db -- pg_dump -U "$pg_user" -d toron --clean --if-exists | gzip -c > "$out_file"
      ;;
    podman-pod)
      podman exec toron-db pg_dump -U "$pg_user" -d toron --clean --if-exists | gzip -c > "$out_file"
      ;;
    docker|podman)
      local compose_cmd=""
      compose_cmd="$(detect_compose_cmd "$active_target")" || { err "'${active_target} compose' introuvable."; exit 1; }
      # shellcheck disable=SC2086
      $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T db pg_dump -U "$pg_user" -d toron --clean --if-exists | gzip -c > "$out_file"
      ;;
  esac

  chmod 600 "$out_file"
  if [ ! -s "$out_file" ] || ! gzip -t "$out_file" >/dev/null 2>&1; then
    err "La sauvegarde générée semble vide ou corrompue : ${out_file}"
    rm -f "$out_file"
    exit 1
  fi

  local size_h
  size_h="$(du -h "$out_file" | awk '{print $1}')"
  ok "Sauvegarde vérifiée : ${out_file} (${size_h}, chmod 600)."
}

cmd_upgrade() {
  local target_opt=""
  local do_pull="true"
  local do_backup="true"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --target)
        [ "$#" -ge 2 ] || { err "Option --target requiert une valeur."; exit 1; }
        target_opt="$2"
        shift 2
        ;;
      --no-pull)
        do_pull="false"
        shift
        ;;
      --no-backup)
        do_backup="false"
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        err "Option inconnue pour --upgrade : $1"
        exit 1
        ;;
    esac
  done

  load_env_file
  local active_target=""
  if ! active_target="$(detect_active_deployment "$target_opt")"; then
    err "Aucune instance Toron active détectée. Précisez --target <docker|podman|podman-pod|k8s>."
    exit 1
  fi

  section "Mise à jour Toron sans redéploiement (${active_target})"
  info "Instance : ${PUBLIC_BASE_URL:-inconnue} · Moteur : ${active_target}"
  info "Vos volumes PostgreSQL, secrets (infra/.env.selfhost) et comptes sont conservés."

  # 1/4 : Sauvegarde automatique avant mise à jour
  if [ "$do_backup" = "true" ]; then
    info "1/4 · Sauvegarde préventive de la base PostgreSQL..."
    cmd_backup --target "$active_target"
  else
    info "1/4 · Sauvegarde ignorée (--no-backup)."
  fi

  # 2/4 : Mise à jour des sources Git
  if [ "$do_pull" = "true" ]; then
    if command -v git >/dev/null 2>&1 && git -C "$SCRIPT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
      if [ -n "$(git -C "$SCRIPT_DIR" status --porcelain --untracked-files=no)" ]; then
        warn "2/4 · Modifications locales non commitées détectées : 'git pull' ignoré (mise à jour depuis le code local)."
      else
        local old_rev new_rev
        old_rev="$(git -C "$SCRIPT_DIR" rev-parse --short HEAD)"
        info "2/4 · Récupération des dernières mises à jour (git pull --ff-only)..."
        # Rétablit umask 022 pour git checkout : sinon les fichiers mis à jour en 0600
        # deviennent illisibles par l'utilisateur non-root (UID 10001) dans les images Docker.
        (umask 022 && git -C "$SCRIPT_DIR" pull --ff-only)
        new_rev="$(git -C "$SCRIPT_DIR" rev-parse --short HEAD)"
        if [ "$old_rev" = "$new_rev" ]; then
          ok "Code déjà à jour (${new_rev})."
        else
          ok "Code mis à jour : ${old_rev} -> ${new_rev}."
        fi
      fi
    else
      info "2/4 · Dépôt Git non détecté : reconstruction depuis les fichiers locaux."
    fi
  else
    info "2/4 · Mise à jour Git ignorée (--no-pull)."
  fi

  # 3/4 : Reconstruction des images, migrations idempotentes et redémarrage
  info "3/4 · Reconstruction des images applicatives et application des migrations..."
  case "$active_target" in
    k8s)
      local kcmd=""
      kcmd="$(kubectl_bin)" || { err "kubectl introuvable."; exit 1; }

      local build_engine=""
      if command -v docker >/dev/null 2>&1; then
        build_engine="$(docker_bin)"
      elif command -v podman >/dev/null 2>&1; then
        build_engine="podman"
      else
        err "Ni docker ni podman n'est installé pour reconstruire les images."
        exit 1
      fi

      local web_img="toron-web:local"
      local worker_img="toron-worker:local"
      local pull_policy="Never"

      # shellcheck disable=SC2086
      (cd "$SCRIPT_DIR" && $build_engine build -f infra/web.Dockerfile -t "$web_img" .)
      # shellcheck disable=SC2086
      (cd "$SCRIPT_DIR" && $build_engine build -f infra/worker.Dockerfile -t "$worker_img" .)

      if command -v k3s >/dev/null 2>&1; then
        info "Import des nouvelles images dans containerd (k3s)..."
        run_as_root true
        # shellcheck disable=SC2086
        $build_engine save "$web_img" | run_as_root k3s ctr images import -
        # shellcheck disable=SC2086
        $build_engine save "$worker_img" | run_as_root k3s ctr images import -
      else
        pull_policy="IfNotPresent"
      fi

      # Manifestes régénérés à chaque mise à jour, pour recevoir les correctifs
      # de sécurité ; les précédents restent consultables.
      if [ -d "$K8S_LOCAL_DIR" ]; then
        rm -rf "${K8S_LOCAL_DIR}.precedent"
        cp -a "$K8S_LOCAL_DIR" "${K8S_LOCAL_DIR}.precedent"
        info "Manifestes précédents conservés dans ${K8S_LOCAL_DIR}.precedent/ (vos adaptations sont à reporter)."
      fi
      write_k8s_local_files "$web_img" "$worker_img" "$pull_policy"

      info "Application des migrations SQL et référentiels (idempotent)..."
      # shellcheck disable=SC2086
      $kcmd -n toron delete job toron-init-db --ignore-not-found >/dev/null 2>&1 || true
      # shellcheck disable=SC2086
      $kcmd apply -f "${K8S_LOCAL_DIR}/init-job.yaml"
      # shellcheck disable=SC2086
      if ! $kcmd -n toron wait --for=condition=complete job/toron-init-db --timeout=180s; then
        err "Les migrations ont échoué. Logs :"
        # shellcheck disable=SC2086
        $kcmd -n toron logs job/toron-init-db --tail=60 || true
        exit 1
      fi
      # shellcheck disable=SC2086
      $kcmd -n toron logs job/toron-init-db || true

      # shellcheck disable=SC2086
      $kcmd apply -f "${SCRIPT_DIR}/infra/k8s/10-network-policies.yaml"
      # shellcheck disable=SC2086
      $kcmd apply -f "${K8S_LOCAL_DIR}/web.yaml" -f "${K8S_LOCAL_DIR}/worker.yaml"

      info "Redémarrage progressif de toron-worker et toron-web (base PostgreSQL non interrompue)..."
      # shellcheck disable=SC2086
      $kcmd -n toron rollout restart deploy/toron-worker deploy/toron-web
      if $kcmd -n toron get deploy toron-mail >/dev/null 2>&1; then
        # shellcheck disable=SC2086
        $kcmd -n toron rollout restart deploy/toron-mail
      fi
      # shellcheck disable=SC2086
      $kcmd -n toron rollout status deploy/toron-worker --timeout=180s
      # shellcheck disable=SC2086
      $kcmd -n toron rollout status deploy/toron-web --timeout=180s
      if [ "${TORON_SMTP_ENABLED:-false}" = "true" ]; then
        # shellcheck disable=SC2086
        $kcmd -n toron rollout status deploy/toron-mail --timeout=180s
      fi
      ;;

    docker|podman)
      local compose_cmd=""
      compose_cmd="$(detect_compose_cmd "$active_target")" || { err "'${active_target} compose' introuvable."; exit 1; }
      build_compose_profiles
      local app_services=(web worker)
      if [ "${TORON_SMTP_ENABLED:-false}" = "true" ]; then app_services+=(mail); fi

      # shellcheck disable=SC2086
      $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${COMPOSE_PROFILES[@]}" build "${app_services[@]}"

      # La base n'est recréée que si sa configuration a changé (données conservées).
      info "Vérification du conteneur PostgreSQL..."
      # shellcheck disable=SC2086
      $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${COMPOSE_PROFILES[@]}" up -d --no-deps db
      for _ in $(seq 1 30); do
        # shellcheck disable=SC2086
        if $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T db pg_isready -U "${POSTGRES_USER:-toron_admin}" -d toron >/dev/null 2>&1; then
          break
        fi
        sleep 2
      done

      info "Redémarrage du worker et exécution des migrations SQL..."
      # shellcheck disable=SC2086
      $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${COMPOSE_PROFILES[@]}" up -d --no-deps worker
      sleep 2
      TORON_CLI_TARGET="$active_target" run_admin_cli init

      info "Redémarrage de l'application web..."
      local web_services=(web)
      if [ "${TORON_SMTP_ENABLED:-false}" = "true" ]; then web_services+=(mail); fi
      if [ "${TORON_CLAMAV_ENABLED:-true}" = "true" ]; then web_services+=(clamav); fi
      if [ "${TORON_PROXY_MODE:-}" = "caddy" ]; then web_services+=(caddy); fi
      if [ "${TORON_AI_ENABLED:-false}" = "true" ]; then web_services+=(ollama); fi
      # shellcheck disable=SC2086
      $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${COMPOSE_PROFILES[@]}" up -d --no-deps "${web_services[@]}"
      pull_ai_model "$compose_cmd"
      wait_compose_services "$compose_cmd" || exit 1
      ;;

    podman-pod)
      (cd "$SCRIPT_DIR" && podman build -f infra/web.Dockerfile -t localhost/toron-web:local .)
      (cd "$SCRIPT_DIR" && podman build -f infra/worker.Dockerfile -t localhost/toron-worker:local .)
      write_podman_local_pod
      info "Mise à jour du pod Podman (volume PostgreSQL toron-pgdata conservé)..."
      podman kube play --replace "$PODMAN_POD_LOCAL"

      info "Attente de PostgreSQL..."
      for _ in $(seq 1 30); do
        if podman exec toron-db pg_isready -U "${POSTGRES_USER:-toron_admin}" -d toron >/dev/null 2>&1; then
          break
        fi
        sleep 2
      done
      podman_admin_cli init
      ;;
  esac

  # 4/4 : Vérification finale
  info "4/4 · Vérification de l'état de l'instance..."
  TORON_CLI_TARGET="$active_target" run_admin_cli status
  ok "Mise à jour terminée avec succès (${active_target}) !"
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
  local clamav_enabled="${16:-true}"
  local clamav_host="${17:-clamav}"
  local target_engine="${18:-docker}"
  local proxy_mode_val="${19:-http}"
  local ai_enabled="${20:-false}"

  if [ -f "$ENV_FILE" ]; then
    local previous
    previous="${ENV_FILE}.avant-$(date -u '+%Y%m%d-%H%M%S')"
    cp -p "$ENV_FILE" "$previous"
    info "Ancienne configuration conservée dans ${previous}."
  fi

  local pg_admin_pw app_pw auth_pw mail_pw auth_secret outbox_key
  pg_admin_pw="$(gen_db_pw)"
  app_pw="$(gen_db_pw)"
  auth_pw="$(gen_db_pw)"
  mail_pw="$(gen_db_pw)"
  auth_secret="$(gen_hex 32)"
  outbox_key="$(gen_hex 32)"

  # Sans antivirus, CLAMAV_URL reste vide : l'application refuse alors les fichiers.
  local clamav_url=""
  if [ "$clamav_enabled" = "true" ]; then
    clamav_url="tcp://${clamav_host}:3310"
  fi

  cat > "$ENV_FILE" <<EOF
# Généré par ./install.sh le $(date -u '+%Y-%m-%dT%H:%M:%SZ')
# NE JAMAIS COMMITER CE FICHIER (droits 600, ignoré par .gitignore).

TORON_TARGET=${target_engine}
# Nom du projet Compose, préfixe des volumes : le changer ferait démarrer une base vide.
COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-toron}
TORON_PROXY_MODE=${proxy_mode_val}
TORON_ENV=${toron_env}
TORON_DOMAIN=$(env_quote "$domain")
TORON_BIND_HOST=$(env_quote "$bind_host")
TORON_PORT=${port}
PUBLIC_BASE_URL=$(env_quote "$public_url")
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

# Hôtes de votre réseau interne que Toron peut appeler (connecteurs, tickets,
# webhooks, SSO), séparés par des virgules. Vide : adresses publiques seulement.
OUTBOUND_PRIVATE_HOSTS=

# Lecture des métriques Prometheus sur /api/metrics (openssl rand -hex 32).
# Vide : la page répond 404.
METRICS_TOKEN=

# Relais SMTP d'entreprise (auto-hébergé — optionnel, activé via --profile smtp)
TORON_SMTP_ENABLED=${smtp_enabled}
MAIL_TRANSPORT=smtp
SMTP_HOST=$(env_quote "$smtp_host")
SMTP_PORT=${smtp_port}
SMTP_TLS=${smtp_tls}
SMTP_USER=$(env_quote "$smtp_user")
SMTP_PASS=$(env_quote "$smtp_pass")
MAIL_FROM=$(env_quote "$mail_from")

# Antivirus ClamAV (~1,5 Go RAM — activé via --profile clamav). Sans lui, tout
# dépôt de fichier est refusé. ANTIVIRUS_DESACTIVE=1 accepte des fichiers non
# analysés : réservé aux essais.
TORON_CLAMAV_ENABLED=${clamav_enabled}
CLAMAV_URL=${clamav_url}
ANTIVIRUS_DESACTIVE=

# Assistant IA local (~4 Go RAM — activé via --profile ai avec Docker ou Podman
# Compose). Pour un serveur Ollama existant, indiquez plutôt son adresse.
TORON_AI_ENABLED=${ai_enabled}
TORON_OLLAMA_MODEL=qwen2.5:3b
# TORON_OLLAMA_URL='http://ollama.interne.fr:11434'

# SSO OpenID Connect pour toute l'instance (Entra ID, Keycloak, Okta, Authentik)
# OIDC_PROVIDER_NAME='Microsoft Entra ID'
# OIDC_ISSUER_URL='https://login.microsoftonline.com/<tenant-id>/v2.0'
# OIDC_CLIENT_ID=''
# OIDC_CLIENT_SECRET=''
# OIDC_SCOPES='openid email profile'

# Preuves dans un stockage objet S3 / MinIO plutôt que dans PostgreSQL
# S3_ENDPOINT='https://s3.interne.fr'
# S3_BUCKET='toron-preuves'
# S3_REGION='fr-par'
# S3_ACCESS_KEY_ID=''
# S3_SECRET_ACCESS_KEY=''

# Compte administrateur temporaire (à révoquer après création du vrai Propriétaire)
TORON_BOOTSTRAP_EMAIL=$(env_quote "$bootstrap_email")
EOF
  chmod 600 "$ENV_FILE"
  ok "Configuration sécurisée écrite dans ${ENV_FILE} (chmod 600)."
}

write_k8s_local_files() {
  local web_image="${1:-toron-web:local}"
  local worker_image="${2:-toron-worker:local}"
  local pull_policy="${3:-IfNotPresent}"
  load_env_file

  mkdir -p "$K8S_LOCAL_DIR"
  local k8s_db="toron-db"

  # Contourne le bug d'empilement AppArmor 4.x + k3s containerd sur Ubuntu 26.04+
  # (cri-containerd.apparmor.d//&unconfined bloque SIGUSR1 entre processus Postgres).
  # On conserve seccomp RuntimeDefault, non-root et drop ALL capabilities.
  local apparmor_pod_yaml=""
  if command -v k3s >/dev/null 2>&1 && run_as_root grep -q 'cri-containerd\.apparmor\.d' /sys/kernel/security/apparmor/profiles 2>/dev/null; then
    apparmor_pod_yaml="        appArmorProfile: { type: Unconfined }"
  fi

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
  METRICS_TOKEN: $(yaml_quote "${METRICS_TOKEN:-}")
  OIDC_CLIENT_SECRET: $(yaml_quote "${OIDC_CLIENT_SECRET:-}")
  S3_ACCESS_KEY_ID: $(yaml_quote "${S3_ACCESS_KEY_ID:-}")
  S3_SECRET_ACCESS_KEY: $(yaml_quote "${S3_SECRET_ACCESS_KEY:-}")
  SMTP_USER: $(yaml_quote "${SMTP_USER:-}")
  SMTP_PASS: $(yaml_quote "${SMTP_PASS:-}")
EOF
  chmod 600 "$K8S_SECRET_LOCAL"

  cat > "${K8S_LOCAL_DIR}/configmap.yaml" <<EOF
apiVersion: v1
kind: ConfigMap
metadata:
  name: toron-config
  namespace: toron
data:
  TORON_ENV: "${TORON_ENV}"
  ALLOW_PUBLIC_SIGNUP: "${ALLOW_PUBLIC_SIGNUP}"
  OUTBOUND_PRIVATE_HOSTS: $(yaml_quote "${OUTBOUND_PRIVATE_HOSTS:-}")
  TORON_OLLAMA_URL: $(yaml_quote "${TORON_OLLAMA_URL:-}")
  TORON_OLLAMA_MODEL: $(yaml_quote "${TORON_OLLAMA_MODEL:-qwen2.5:3b}")
  OIDC_PROVIDER_NAME: $(yaml_quote "${OIDC_PROVIDER_NAME:-}")
  OIDC_ISSUER_URL: $(yaml_quote "${OIDC_ISSUER_URL:-}")
  OIDC_CLIENT_ID: $(yaml_quote "${OIDC_CLIENT_ID:-}")
  OIDC_SCOPES: $(yaml_quote "${OIDC_SCOPES:-}")
  S3_ENDPOINT: $(yaml_quote "${S3_ENDPOINT:-}")
  S3_BUCKET: $(yaml_quote "${S3_BUCKET:-}")
  S3_REGION: $(yaml_quote "${S3_REGION:-}")
  NEXT_TELEMETRY_DISABLED: "1"
  PUBLIC_BASE_URL: $(yaml_quote "$PUBLIC_BASE_URL")
  BETTER_AUTH_URL: $(yaml_quote "$PUBLIC_BASE_URL")
  CLAMAV_URL: "${CLAMAV_URL}"
  MAIL_TRANSPORT: "smtp"
  SMTP_HOST: $(yaml_quote "${SMTP_HOST:-}")
  SMTP_PORT: "${SMTP_PORT}"
  SMTP_TLS: "${SMTP_TLS}"
  MAIL_FROM: $(yaml_quote "${MAIL_FROM:-}")
  TORON_BOOTSTRAP_EMAIL: $(yaml_quote "${TORON_BOOTSTRAP_EMAIL:-}")
EOF

  cat > "${K8S_LOCAL_DIR}/postgres.yaml" <<EOF
apiVersion: v1
kind: Service
metadata:
  name: toron-db
  namespace: toron
spec:
  clusterIP: None
  selector: { app: toron-db }
  ports: [{ port: 5432, targetPort: 5432 }]
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: toron-db
  namespace: toron
spec:
  serviceName: toron-db
  replicas: 1
  selector:
    matchLabels: { app: toron-db }
  template:
    metadata:
      labels: { app: toron-db }
    spec:
      automountServiceAccountToken: false
      securityContext:
        fsGroup: 70
        seccompProfile: { type: RuntimeDefault }
${apparmor_pod_yaml}
      containers:
        - name: postgres
          image: postgres:18.6-alpine3.23@sha256:885cf05d376c7cf27afef02073e6bdac3841252537f16e244fd1c1e6a7c99fb1
          ports: [{ containerPort: 5432 }]
          env:
            - { name: POSTGRES_DB, value: toron }
            - { name: PGDATA, value: /var/lib/postgresql/data/pgdata }
            - { name: POSTGRES_USER, valueFrom: { secretKeyRef: { name: toron-secrets, key: POSTGRES_USER } } }
            - { name: POSTGRES_PASSWORD, valueFrom: { secretKeyRef: { name: toron-secrets, key: POSTGRES_PASSWORD } } }
            - { name: TORON_APP_DB_PASSWORD, valueFrom: { secretKeyRef: { name: toron-secrets, key: TORON_APP_DB_PASSWORD } } }
            - { name: TORON_AUTH_DB_PASSWORD, valueFrom: { secretKeyRef: { name: toron-secrets, key: TORON_AUTH_DB_PASSWORD } } }
            - { name: TORON_MAIL_DB_PASSWORD, valueFrom: { secretKeyRef: { name: toron-secrets, key: TORON_MAIL_DB_PASSWORD } } }
          readinessProbe:
            exec: { command: ["sh", "-c", "pg_isready -h 127.0.0.1 -U \"\$POSTGRES_USER\" -d toron"] }
            initialDelaySeconds: 5
            periodSeconds: 5
          volumeMounts:
            - { name: pgdata, mountPath: /var/lib/postgresql/data }
            - { name: initdb, mountPath: /docker-entrypoint-initdb.d, readOnly: true }
            - { name: run, mountPath: /var/run/postgresql }
            - { name: tmp, mountPath: /tmp }
          securityContext:
            readOnlyRootFilesystem: true
            runAsNonRoot: true
            runAsUser: 70
            runAsGroup: 70
            allowPrivilegeEscalation: false
            capabilities: { drop: ["ALL"] }
      volumes:
        - name: initdb
          configMap: { name: toron-postgres-init, defaultMode: 0555 }
        - { name: run, emptyDir: {} }
        - { name: tmp, emptyDir: {} }
  volumeClaimTemplates:
    - metadata: { name: pgdata }
      spec:
        accessModes: ["ReadWriteOnce"]
        resources: { requests: { storage: 5Gi } }
EOF

  cat > "${K8S_LOCAL_DIR}/web.yaml" <<EOF
apiVersion: v1
kind: Service
metadata:
  name: toron-web
  namespace: toron
spec:
  type: NodePort
  selector:
    app: toron-web
  ports:
    - port: 80
      targetPort: 3000
      nodePort: 30080
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: toron-web
  namespace: toron
spec:
  replicas: 1
  selector:
    matchLabels:
      app: toron-web
  template:
    metadata:
      labels:
        app: toron-web
    spec:
      automountServiceAccountToken: false
      securityContext:
        seccompProfile: { type: RuntimeDefault }
${apparmor_pod_yaml}
      containers:
        - name: web
          image: ${web_image}
          imagePullPolicy: ${pull_policy}
          ports:
            - containerPort: 3000
          envFrom:
            - configMapRef:
                name: toron-config
          env:
            - name: DATABASE_URL_APP
              valueFrom: { secretKeyRef: { name: toron-secrets, key: DATABASE_URL_APP } }
            - name: DATABASE_URL_AUTH
              valueFrom: { secretKeyRef: { name: toron-secrets, key: DATABASE_URL_AUTH } }
            - name: BETTER_AUTH_SECRET
              valueFrom: { secretKeyRef: { name: toron-secrets, key: BETTER_AUTH_SECRET } }
            - name: MAIL_OUTBOX_KEY
              valueFrom: { secretKeyRef: { name: toron-secrets, key: MAIL_OUTBOX_KEY } }
            - name: METRICS_TOKEN
              valueFrom: { secretKeyRef: { name: toron-secrets, key: METRICS_TOKEN, optional: true } }
            - name: OIDC_CLIENT_SECRET
              valueFrom: { secretKeyRef: { name: toron-secrets, key: OIDC_CLIENT_SECRET, optional: true } }
            - name: S3_ACCESS_KEY_ID
              valueFrom: { secretKeyRef: { name: toron-secrets, key: S3_ACCESS_KEY_ID, optional: true } }
            - name: S3_SECRET_ACCESS_KEY
              valueFrom: { secretKeyRef: { name: toron-secrets, key: S3_SECRET_ACCESS_KEY, optional: true } }
          readinessProbe:
            httpGet: { path: /connexion, port: 3000 }
            initialDelaySeconds: 10
            periodSeconds: 5
          securityContext:
            runAsNonRoot: true
            runAsUser: 10001
            runAsGroup: 10001
            readOnlyRootFilesystem: true
            allowPrivilegeEscalation: false
            capabilities: { drop: ["ALL"] }
          volumeMounts:
            - { name: tmp, mountPath: /tmp }
            - { name: next-cache, mountPath: /app/apps/web/.next/cache }
      volumes:
        - { name: tmp, emptyDir: {} }
        - { name: next-cache, emptyDir: {} }
EOF

  cat > "${K8S_LOCAL_DIR}/worker.yaml" <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: toron-worker
  namespace: toron
spec:
  replicas: 1
  selector:
    matchLabels:
      app: toron-worker
  template:
    metadata:
      labels:
        app: toron-worker
    spec:
      automountServiceAccountToken: false
      securityContext:
        seccompProfile: { type: RuntimeDefault }
${apparmor_pod_yaml}
      containers:
        - name: worker
          image: ${worker_image}
          imagePullPolicy: ${pull_policy}
          envFrom:
            - configMapRef:
                name: toron-config
          env:
            - name: DATABASE_URL_APP
              valueFrom: { secretKeyRef: { name: toron-secrets, key: DATABASE_URL_APP } }
            - name: BETTER_AUTH_SECRET
              valueFrom: { secretKeyRef: { name: toron-secrets, key: BETTER_AUTH_SECRET } }
          securityContext:
            runAsNonRoot: true
            runAsUser: 10001
            runAsGroup: 10001
            readOnlyRootFilesystem: true
            allowPrivilegeEscalation: false
            capabilities: { drop: ["ALL"] }
          volumeMounts:
            - { name: tmp, mountPath: /tmp }
      volumes:
        - { name: tmp, emptyDir: {} }
EOF

  if [ "${TORON_SMTP_ENABLED:-false}" = "true" ]; then
    cat >> "${K8S_LOCAL_DIR}/worker.yaml" <<EOF
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: toron-mail
  namespace: toron
spec:
  replicas: 1
  selector:
    matchLabels:
      app: toron-mail
  template:
    metadata:
      labels:
        app: toron-mail
    spec:
      automountServiceAccountToken: false
      securityContext:
        seccompProfile: { type: RuntimeDefault }
${apparmor_pod_yaml}
      containers:
        - name: mail
          image: ${worker_image}
          imagePullPolicy: ${pull_policy}
          command: ["node", "workers/src/mail.ts"]
          envFrom:
            - configMapRef:
                name: toron-config
          env:
            - name: DATABASE_URL_MAIL
              valueFrom: { secretKeyRef: { name: toron-secrets, key: DATABASE_URL_MAIL } }
            - name: MAIL_OUTBOX_KEY
              valueFrom: { secretKeyRef: { name: toron-secrets, key: MAIL_OUTBOX_KEY } }
            - name: SMTP_USER
              valueFrom: { secretKeyRef: { name: toron-secrets, key: SMTP_USER } }
            - name: SMTP_PASS
              valueFrom: { secretKeyRef: { name: toron-secrets, key: SMTP_PASS } }
          securityContext:
            runAsNonRoot: true
            runAsUser: 10001
            runAsGroup: 10001
            readOnlyRootFilesystem: true
            allowPrivilegeEscalation: false
            capabilities: { drop: ["ALL"] }
          volumeMounts:
            - { name: tmp, mountPath: /tmp }
      volumes:
        - { name: tmp, emptyDir: {} }
EOF
  fi

  rm -f "${K8S_LOCAL_DIR}/ingress.yaml"
  if [ "${TORON_ENV:-local}" = "production" ] && [ "${TORON_PROXY_MODE:-}" != "k8s-existing" ]; then
    cat > "${K8S_LOCAL_DIR}/ingress.yaml" <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: toron
  namespace: toron
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
    nginx.ingress.kubernetes.io/proxy-body-size: "12m"
spec:
  tls:
    - hosts: ["${TORON_DOMAIN}"]
      secretName: toron-tls
  rules:
    - host: "${TORON_DOMAIN}"
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: toron-web
                port: { number: 80 }
EOF
  fi

  cat > "${K8S_LOCAL_DIR}/init-job.yaml" <<EOF
apiVersion: batch/v1
kind: Job
metadata:
  name: toron-init-db
  namespace: toron
spec:
  backoffLimit: 3
  template:
    metadata:
      labels: { app: toron-init-db }
    spec:
      restartPolicy: OnFailure
      automountServiceAccountToken: false
      securityContext:
        seccompProfile: { type: RuntimeDefault }
${apparmor_pod_yaml}
      containers:
        - name: migrate
          image: ${worker_image}
          imagePullPolicy: ${pull_policy}
          command: ["node", "packages/db/src/admin-cli.ts", "init"]
          env:
            - name: DATABASE_URL_ADMIN
              valueFrom: { secretKeyRef: { name: toron-secrets, key: DATABASE_URL_ADMIN } }
          securityContext:
            runAsNonRoot: true
            runAsUser: 10001
            runAsGroup: 10001
            readOnlyRootFilesystem: true
            allowPrivilegeEscalation: false
            capabilities: { drop: ["ALL"] }
          volumeMounts:
            - { name: tmp, mountPath: /tmp }
      volumes:
        - { name: tmp, emptyDir: {} }
EOF

  ok "Manifests Kubernetes locaux générés (${K8S_SECRET_LOCAL} et ${K8S_LOCAL_DIR}/)."
}

write_podman_local_pod() {
  load_env_file
  local mail_block=""
  if [ "${TORON_SMTP_ENABLED:-false}" = "true" ]; then
    mail_block=$(cat <<EOF
    - name: mail
      image: localhost/toron-worker:local
      command: ["node", "workers/src/mail.ts"]
      env:
        - { name: TORON_ENV, value: "${TORON_ENV}" }
        - { name: DATABASE_URL_MAIL, value: "${DATABASE_URL_MAIL}" }
        - { name: MAIL_OUTBOX_KEY, value: "${MAIL_OUTBOX_KEY}" }
        - { name: MAIL_TRANSPORT, value: "smtp" }
        - { name: SMTP_HOST, value: $(yaml_quote "${SMTP_HOST:-}") }
        - { name: SMTP_PORT, value: "${SMTP_PORT}" }
        - { name: SMTP_TLS, value: "${SMTP_TLS}" }
        - { name: SMTP_USER, value: $(yaml_quote "${SMTP_USER:-}") }
        - { name: SMTP_PASS, value: $(yaml_quote "${SMTP_PASS:-}") }
        - { name: MAIL_FROM, value: $(yaml_quote "${MAIL_FROM:-}") }
        - { name: PUBLIC_BASE_URL, value: "${PUBLIC_BASE_URL}" }
      securityContext:
        allowPrivilegeEscalation: false
        readOnlyRootFilesystem: true
        capabilities: { drop: ["ALL"] }
      volumeMounts:
        - { name: mail-tmp, mountPath: /tmp }
EOF
)
  fi

  local clamav_block=""
  local clamav_vol_block=""
  if [ "${TORON_CLAMAV_ENABLED:-true}" = "true" ]; then
    clamav_block=$(cat <<'EOF'
    - name: clamav
      image: docker.io/clamav/clamav:1.5.4@sha256:ebec5bc138401b36ae987caa1a3fa3c3b2a21ed3d51f0bfa5852825e663e67b0
      volumeMounts:
        - { name: clamav-db, mountPath: /var/lib/clamav }
      securityContext:
        allowPrivilegeEscalation: false
        capabilities: { drop: ["ALL"], add: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"] }
EOF
)
    clamav_vol_block='    - { name: clamav-db, persistentVolumeClaim: { claimName: toron-clamav } }'
  fi

  cat > "$PODMAN_POD_LOCAL" <<EOF
# Pod Podman local généré par ./install.sh — NE JAMAIS COMMITER (chmod 600).
apiVersion: v1
kind: Pod
metadata:
  name: toron
spec:
  restartPolicy: Always
  containers:
    - name: db
      image: docker.io/library/postgres:18.6-alpine3.23@sha256:885cf05d376c7cf27afef02073e6bdac3841252537f16e244fd1c1e6a7c99fb1
      env:
        - { name: POSTGRES_DB, value: "toron" }
        - { name: POSTGRES_USER, value: "${POSTGRES_USER}" }
        - { name: POSTGRES_PASSWORD, value: "${POSTGRES_PASSWORD}" }
        - { name: TORON_APP_DB_PASSWORD, value: "${TORON_APP_DB_PASSWORD}" }
        - { name: TORON_AUTH_DB_PASSWORD, value: "${TORON_AUTH_DB_PASSWORD}" }
        - { name: TORON_MAIL_DB_PASSWORD, value: "${TORON_MAIL_DB_PASSWORD}" }
      volumeMounts:
        - { name: pgdata, mountPath: /var/lib/postgresql }
        - { name: initdb, mountPath: /docker-entrypoint-initdb.d, readOnly: true }
        - { name: db-run, mountPath: /var/run/postgresql }
        - { name: db-tmp, mountPath: /tmp }
      securityContext:
        readOnlyRootFilesystem: true
        allowPrivilegeEscalation: false
        capabilities: { drop: ["ALL"], add: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"] }
${clamav_block}
    - name: web
      image: localhost/toron-web:local
      ports:
        - containerPort: 3000
          hostIP: "${TORON_BIND_HOST}"
          hostPort: ${TORON_PORT}
      env:
        - { name: TORON_ENV, value: "${TORON_ENV}" }
        - { name: ALLOW_PUBLIC_SIGNUP, value: "${ALLOW_PUBLIC_SIGNUP}" }
        - { name: NEXT_TELEMETRY_DISABLED, value: "1" }
        - { name: DATABASE_URL_APP, value: "${DATABASE_URL_APP}" }
        - { name: DATABASE_URL_AUTH, value: "${DATABASE_URL_AUTH}" }
        - { name: BETTER_AUTH_SECRET, value: "${BETTER_AUTH_SECRET}" }
        - { name: BETTER_AUTH_URL, value: "${PUBLIC_BASE_URL}" }
        - { name: MAIL_OUTBOX_KEY, value: "${MAIL_OUTBOX_KEY}" }
        - { name: CLAMAV_URL, value: "${CLAMAV_URL:-}" }
        - { name: TORON_OLLAMA_URL, value: $(yaml_quote "${TORON_OLLAMA_URL:-}") }
        - { name: TORON_OLLAMA_MODEL, value: $(yaml_quote "${TORON_OLLAMA_MODEL:-qwen2.5:3b}") }
        - { name: METRICS_TOKEN, value: $(yaml_quote "${METRICS_TOKEN:-}") }
        - { name: OIDC_PROVIDER_NAME, value: $(yaml_quote "${OIDC_PROVIDER_NAME:-}") }
        - { name: OIDC_ISSUER_URL, value: $(yaml_quote "${OIDC_ISSUER_URL:-}") }
        - { name: OIDC_CLIENT_ID, value: $(yaml_quote "${OIDC_CLIENT_ID:-}") }
        - { name: OIDC_CLIENT_SECRET, value: $(yaml_quote "${OIDC_CLIENT_SECRET:-}") }
        - { name: OIDC_SCOPES, value: $(yaml_quote "${OIDC_SCOPES:-}") }
        - { name: S3_ENDPOINT, value: $(yaml_quote "${S3_ENDPOINT:-}") }
        - { name: S3_BUCKET, value: $(yaml_quote "${S3_BUCKET:-}") }
        - { name: S3_REGION, value: $(yaml_quote "${S3_REGION:-}") }
        - { name: S3_ACCESS_KEY_ID, value: $(yaml_quote "${S3_ACCESS_KEY_ID:-}") }
        - { name: S3_SECRET_ACCESS_KEY, value: $(yaml_quote "${S3_SECRET_ACCESS_KEY:-}") }
        - { name: OUTBOUND_PRIVATE_HOSTS, value: "${OUTBOUND_PRIVATE_HOSTS:-}" }
      securityContext:
        allowPrivilegeEscalation: false
        readOnlyRootFilesystem: true
        capabilities: { drop: ["ALL"] }
      volumeMounts:
        - { name: web-tmp, mountPath: /tmp }
        - { name: web-cache, mountPath: /app/apps/web/.next/cache }

    - name: worker
      image: localhost/toron-worker:local
      env:
        - { name: TORON_ENV, value: "${TORON_ENV}" }
        - { name: BETTER_AUTH_SECRET, value: "${BETTER_AUTH_SECRET}" }
        - { name: OUTBOUND_PRIVATE_HOSTS, value: "${OUTBOUND_PRIVATE_HOSTS:-}" }
        - { name: DATABASE_URL_APP, value: "${DATABASE_URL_APP}" }
        - { name: PUBLIC_BASE_URL, value: "${PUBLIC_BASE_URL}" }
      securityContext:
        allowPrivilegeEscalation: false
        readOnlyRootFilesystem: true
        capabilities: { drop: ["ALL"] }
      volumeMounts:
        - { name: worker-tmp, mountPath: /tmp }
${mail_block}
  volumes:
    - { name: pgdata, persistentVolumeClaim: { claimName: toron-pgdata } }
${clamav_vol_block}
    - { name: initdb, hostPath: { path: "${SCRIPT_DIR}/infra/selfhost/initdb", type: Directory } }
    - { name: db-run, emptyDir: {} }
    - { name: db-tmp, emptyDir: {} }
    - { name: web-tmp, emptyDir: {} }
    - { name: worker-tmp, emptyDir: {} }
    - { name: mail-tmp, emptyDir: {} }
    - { name: web-cache, emptyDir: {} }
EOF
  chmod 600 "$PODMAN_POD_LOCAL"
  ok "Manifest Podman Pod local généré : ${PODMAN_POD_LOCAL} (chmod 600)."
}

# Retourne (stdout) le nom du processus qui écoute déjà sur le port 80 ou 443
# (caddy, nginx, apache2, traefik, haproxy...) ; vide si les deux sont libres.
detect_edge_proxy() {
  command -v ss >/dev/null 2>&1 || return 0
  local out=""
  out="$(run_as_root ss -ltnpH '( sport = :80 or sport = :443 )' 2>/dev/null || ss -ltnpH '( sport = :80 or sport = :443 )' 2>/dev/null || true)"
  [ -n "$out" ] || return 0
  local name=""
  name="$(printf '%s\n' "$out" | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | head -n1)"
  printf '%s' "${name:-inconnu}"
}

# Avertit (sans bloquer) si le domaine ne résout pas vers cette machine.
hint_dns() {
  local domain="$1"
  [[ "$domain" =~ ^[0-9.]+$ ]] && return 0
  # Comparaison avec les adresses locales : aucun service tiers n'apprend
  # l'adresse de ce serveur.
  local resolved=""
  resolved="$(getent ahostsv4 "$domain" 2>/dev/null | awk 'NR==1{print $1}')"
  if [ -z "$resolved" ]; then
    warn "Le domaine ${domain} ne résout pas encore en DNS : le certificat HTTPS ne pourra pas être émis."
  elif ! hostname -I 2>/dev/null | tr ' ' '\n' | grep -qxF "$resolved"; then
    info "${domain} pointe vers ${resolved}, qui n'est pas une adresse de cette machine : normal derrière un routeur ou un pare-feu, sinon vérifiez votre enregistrement DNS A."
  fi
}

write_proxy_snippet() {
  local proxy_kind="$1"
  local domain="$2"
  local port="$3"
  if [ "$proxy_kind" = "existing" ] || [ "$proxy_kind" = "k8s-existing" ]; then
    local pdir="${SCRIPT_DIR}/infra/selfhost/proxies"
    local tpl out
    for tpl in nginx.conf caddy.conf traefik-dynamic.yaml; do
      [ -f "${pdir}/${tpl}.template" ] || continue
      case "$tpl" in
        nginx.conf)             out="${pdir}/nginx.local.conf" ;;
        caddy.conf)             out="${pdir}/caddy.local.conf" ;;
        traefik-dynamic.yaml)   out="${pdir}/traefik.local.yaml" ;;
      esac
      sed -e "s/__TORON_DOMAIN__/${domain}/g" -e "s/__TORON_PORT__/${port}/g" \
        "${pdir}/${tpl}.template" > "$out"
    done
    ok "Configurations reverse proxy prêtes dans ${pdir}/ (caddy.local.conf, nginx.local.conf, traefik.local.yaml)"
    info "Caddy existant : ajoutez le contenu de caddy.local.conf à votre Caddyfile, puis 'caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy'."
    if [ "$proxy_kind" = "k8s-existing" ]; then
      warn "Le NodePort ${port} écoute sur toutes les interfaces en HTTP clair : bloquez-le depuis l'extérieur (ex. 'sudo ufw deny ${port}/tcp'), seul le reverse proxy doit y accéder."
    fi
  fi
}

write_manual_runbook() {
  local target="$1"
  local bootstrap_email="$2"

  load_env_file
  build_compose_profiles
  local proxy_mode="${TORON_PROXY_MODE:-http}"
  local smtp_enabled="${TORON_SMTP_ENABLED:-false}"
  local public_url="$PUBLIC_BASE_URL"
  local engine_cmd="docker compose"
  [ "$target" = "podman" ] && engine_cmd="podman compose"
  local compose_args="-f infra/compose.selfhost.yaml --env-file infra/.env.selfhost"

  cat > "$MANUAL_GUIDE" <<EOF
# Guide de déploiement manuel Toron (généré par ./install.sh)

- **Cible choisie** : \`${target}\`
- **Reverse proxy / HTTPS** : \`${proxy_mode}\`
- **SMTP** : \`$([ "$smtp_enabled" = "true" ] && echo "Activé (--profile smtp)" || echo "Désactivé (invitations par lien direct)")\`
- **URL publique** : \`${public_url}\`
- **Fichier d'environnement** : \`infra/.env.selfhost\` (déjà généré avec secrets uniques, droits 600)

---

## Commandes de déploiement manuel

EOF

  if [ "$target" = "k8s" ]; then
    cat >> "$MANUAL_GUIDE" <<EOF
\`\`\`bash
# 1. Construire les images
docker build -f infra/web.Dockerfile    -t toron-web:local .
docker build -f infra/worker.Dockerfile -t toron-worker:local .
# (Si cluster k3s local : importer dans containerd)
docker save toron-web:local    | sudo k3s ctr images import -
docker save toron-worker:local | sudo k3s ctr images import -

# 2. Déployer dans Kubernetes
kubectl apply -f infra/k8s/00-namespace.yaml
kubectl apply -f infra/k8s/02-secret.local.yaml
kubectl apply -f infra/k8s/.local/configmap.yaml
kubectl apply -f infra/k8s/03-postgres-init-configmap.yaml
kubectl apply -f infra/k8s/10-network-policies.yaml
kubectl apply -f infra/k8s/.local/postgres.yaml
$([ "${TORON_CLAMAV_ENABLED:-true}" = "true" ] && echo "kubectl apply -f infra/k8s/06-clamav-deployment.yaml" || echo "# Antivirus désactivé : tout dépôt de fichier sera refusé.")

# 3. Initialiser la base
kubectl -n toron rollout status statefulset/toron-db
kubectl apply -f infra/k8s/.local/init-job.yaml
kubectl -n toron wait --for=condition=complete job/toron-init-db --timeout=180s

# 4. Démarrer l'application et créer l'admin temporaire
kubectl apply -f infra/k8s/.local/web.yaml
kubectl apply -f infra/k8s/.local/worker.yaml
$([ -f "${K8S_LOCAL_DIR}/ingress.yaml" ] && echo "kubectl apply -f infra/k8s/.local/ingress.yaml" || echo "# Accès par NodePort 30080 (pas d'Ingress dans cette configuration).")
kubectl -n toron rollout status deploy/toron-worker
kubectl -n toron rollout status deploy/toron-web
./install.sh --create-bootstrap --target k8s --email "${bootstrap_email}"
\`\`\`
EOF
  elif [ "$target" = "podman-pod" ]; then
    cat >> "$MANUAL_GUIDE" <<EOF
\`\`\`bash
podman build -f infra/web.Dockerfile    -t localhost/toron-web:local .
podman build -f infra/worker.Dockerfile -t localhost/toron-worker:local .
podman kube play infra/podman/toron-pod.local.yaml
until podman exec toron-db pg_isready -U toron_admin -d toron; do sleep 2; done
./install.sh --init --target podman-pod
./install.sh --create-bootstrap --target podman-pod --email "${bootstrap_email}"
\`\`\`
EOF
  else
    cat >> "$MANUAL_GUIDE" <<EOF
\`\`\`bash
${engine_cmd} ${compose_args} ${COMPOSE_PROFILES[*]} up -d --build
./install.sh --init --target ${target}
./install.sh --create-bootstrap --target ${target} --email "${bootstrap_email}"
\`\`\`
EOF
    if [ "${TORON_AI_ENABLED:-false}" = "true" ]; then
      cat >> "$MANUAL_GUIDE" <<EOF

Modèle de l'assistant IA local (environ 2 Go) :

\`\`\`bash
${engine_cmd} ${compose_args} exec ollama ollama pull ${TORON_OLLAMA_MODEL:-qwen2.5:3b}
\`\`\`
EOF
    fi
  fi

  ok "Guide manuel personnalisé écrit dans ${MANUAL_GUIDE}."
}

# ── Déploiements automatiques de bout en bout (0 commande manuelle) ────────

deploy_compose_auto() {
  local target="$1"
  local bootstrap_email="$2"
  local public_url="$3"

  section "Déploiement automatique (${target})"
  load_env_file
  local compose_cmd=""
  if ! compose_cmd="$(detect_compose_cmd "$target")"; then
    err "Impossible de trouver '${target} compose' sur ce serveur."
    exit 1
  fi

  build_compose_profiles

  info "Construction et démarrage des conteneurs via '${compose_cmd}'..."
  # shellcheck disable=SC2086
  $compose_cmd -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${COMPOSE_PROFILES[@]}" up -d --build

  info "Initialisation du schéma PostgreSQL et des référentiels intégrés..."
  TORON_CLI_TARGET="$target" run_admin_cli init

  info "Création du compte administrateur temporaire..."
  TORON_CLI_TARGET="$target" run_admin_cli create-bootstrap --email "$bootstrap_email"

  pull_ai_model "$compose_cmd"
  wait_compose_services "$compose_cmd" || exit 1

  ok "Toron est déployé et prêt sur : ${public_url}"
  info "Après avoir invité votre vrai Propriétaire, supprimez l'admin temporaire via le bandeau UI ou : ./install.sh --revoke-bootstrap"
}

deploy_podman_pod_auto() {
  local bootstrap_email="$1"
  local public_url="$2"

  section "Déploiement automatique (Podman Pod natif)"
  info "Construction des images locales toron-web:local et toron-worker:local..."
  (cd "$SCRIPT_DIR" && podman build -f infra/web.Dockerfile -t localhost/toron-web:local .)
  (cd "$SCRIPT_DIR" && podman build -f infra/worker.Dockerfile -t localhost/toron-worker:local .)

  write_podman_local_pod

  if podman pod exists toron >/dev/null 2>&1; then
    info "Redémarrage du pod toron existant..."
    podman pod rm -f toron >/dev/null
  fi

  info "Lancement du pod Podman..."
  podman kube play "$PODMAN_POD_LOCAL"

  info "Attente de PostgreSQL..."
  for _ in $(seq 1 30); do
    if podman exec toron-db pg_isready -U toron_admin -d toron >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done

  info "Initialisation du schéma PostgreSQL et des référentiels intégrés..."
  podman_admin_cli init

  info "Création du compte administrateur temporaire..."
  podman_admin_cli create-bootstrap --email "$bootstrap_email"

  ok "Toron est déployé (Pod Podman) et prêt sur : ${public_url}"
  info "Après avoir invité votre vrai Propriétaire, supprimez l'admin temporaire via le bandeau UI ou : ./install.sh --revoke-bootstrap"
}

deploy_k8s_auto() {
  local bootstrap_email="$1"
  local public_url="$2"

  section "Déploiement automatique (Kubernetes)"
  local kcmd=""
  if ! kcmd="$(kubectl_bin)"; then
    err "kubectl introuvable."
    exit 1
  fi

  local build_engine=""
  if command -v docker >/dev/null 2>&1; then
    build_engine="$(docker_bin)"
  elif command -v podman >/dev/null 2>&1; then
    build_engine="podman"
  else
    err "Ni docker ni podman n'est installé pour construire les images."
    exit 1
  fi

  local web_img="toron-web:local"
  local worker_img="toron-worker:local"
  local pull_policy="Never"

  info "Construction des images Toron (${build_engine})..."
  # shellcheck disable=SC2086
  (cd "$SCRIPT_DIR" && $build_engine build -f infra/web.Dockerfile -t "$web_img" .)
  # shellcheck disable=SC2086
  (cd "$SCRIPT_DIR" && $build_engine build -f infra/worker.Dockerfile -t "$worker_img" .)

  if command -v k3s >/dev/null 2>&1; then
    info "Import direct des images dans le containerd local de k3s..."
    run_as_root true
    # shellcheck disable=SC2086
    $build_engine save "$web_img" | run_as_root k3s ctr images import -
    # shellcheck disable=SC2086
    $build_engine save "$worker_img" | run_as_root k3s ctr images import -
  else
    pull_policy="IfNotPresent"
    warn "Cluster Kubernetes non-k3s détecté : si vos nœuds sont distants, poussez les images sur votre registre privé."
  fi

  write_k8s_local_files "$web_img" "$worker_img" "$pull_policy"

  info "1/3 · Déploiement de la base PostgreSQL dans le namespace 'toron'..."
  # shellcheck disable=SC2086
  $kcmd apply -f "${SCRIPT_DIR}/infra/k8s/00-namespace.yaml"
  # shellcheck disable=SC2086
  $kcmd apply -f "$K8S_SECRET_LOCAL"
  # shellcheck disable=SC2086
  $kcmd apply -f "${K8S_LOCAL_DIR}/configmap.yaml"
  # shellcheck disable=SC2086
  $kcmd apply -f "${SCRIPT_DIR}/infra/k8s/03-postgres-init-configmap.yaml"
  # shellcheck disable=SC2086
  $kcmd apply -f "${SCRIPT_DIR}/infra/k8s/10-network-policies.yaml"
  # shellcheck disable=SC2086
  $kcmd apply -f "${K8S_LOCAL_DIR}/postgres.yaml"
  if [ "${TORON_CLAMAV_ENABLED:-true}" = "true" ]; then
    info "Déploiement de ClamAV (antivirus des fichiers déposés)..."
    # shellcheck disable=SC2086
    $kcmd apply -f "${SCRIPT_DIR}/infra/k8s/06-clamav-deployment.yaml"
  else
    info "ClamAV ignoré (mode VM légère ; réactivable plus tard avec infra/k8s/06-clamav-deployment.yaml)."
  fi

  info "Attente du démarrage de PostgreSQL (peut prendre 1 à 2 min au premier téléchargement d'image)..."
  # shellcheck disable=SC2086
  if ! $kcmd -n toron rollout status statefulset/toron-db --timeout=300s; then
    err "PostgreSQL n'est pas devenu prêt dans le délai imparti. Diagnostic :"
    # shellcheck disable=SC2086
    $kcmd -n toron get pods -o wide || true
    # shellcheck disable=SC2086
    $kcmd -n toron describe pod toron-db-0 | tail -n 30 || true
    # shellcheck disable=SC2086
    $kcmd -n toron logs toron-db-0 --tail=40 || true
    exit 1
  fi

  info "2/3 · Initialisation du schéma PostgreSQL et des référentiels intégrés..."
  # shellcheck disable=SC2086
  $kcmd -n toron delete job toron-init-db --ignore-not-found >/dev/null 2>&1 || true
  # shellcheck disable=SC2086
  $kcmd apply -f "${K8S_LOCAL_DIR}/init-job.yaml"
  # shellcheck disable=SC2086
  if ! $kcmd -n toron wait --for=condition=complete job/toron-init-db --timeout=180s; then
    err "Le Job d'initialisation de la base a échoué. Logs :"
    # shellcheck disable=SC2086
    $kcmd -n toron logs job/toron-init-db --tail=60 || true
    exit 1
  fi
  # shellcheck disable=SC2086
  $kcmd -n toron logs job/toron-init-db || true

  info "3/3 · Déploiement de l'application web et des workers..."
  # shellcheck disable=SC2086
  $kcmd apply -f "${K8S_LOCAL_DIR}/web.yaml"
  # shellcheck disable=SC2086
  $kcmd apply -f "${K8S_LOCAL_DIR}/worker.yaml"
  if [ -f "${K8S_LOCAL_DIR}/ingress.yaml" ]; then
    # shellcheck disable=SC2086
    $kcmd apply -f "${K8S_LOCAL_DIR}/ingress.yaml"
  fi

  # shellcheck disable=SC2086
  if ! $kcmd -n toron rollout status deploy/toron-worker --timeout=180s; then
    err "toron-worker n'est pas prêt. Logs :"
    # shellcheck disable=SC2086
    $kcmd -n toron logs deploy/toron-worker --tail=50 || true
    exit 1
  fi
  # shellcheck disable=SC2086
  if ! $kcmd -n toron rollout status deploy/toron-web --timeout=180s; then
    err "toron-web n'est pas prêt. Logs :"
    # shellcheck disable=SC2086
    $kcmd -n toron logs deploy/toron-web --tail=50 || true
    exit 1
  fi
  # shellcheck disable=SC2086
  if [ "${TORON_SMTP_ENABLED:-false}" = "true" ] && ! $kcmd -n toron rollout status deploy/toron-mail --timeout=180s; then
    err "toron-mail n'est pas prêt. Logs :"
    # shellcheck disable=SC2086
    $kcmd -n toron logs deploy/toron-mail --tail=50 || true
    exit 1
  fi

  info "Création du compte administrateur temporaire..."
  k8s_admin_cli "$kcmd" create-bootstrap --email "$bootstrap_email"

  ok "Toron est déployé sur Kubernetes !"
  if [ "${TORON_PROXY_MODE:-}" = "k8s-existing" ]; then
    info "Reverse proxy existant : ajoutez infra/selfhost/proxies/caddy.local.conf (ou nginx/traefik) à votre proxy pour exposer ${public_url} vers 127.0.0.1:30080."
  else
    info "Accès direct (NodePort) : http://127.0.0.1:30080 (ou ${public_url} si votre Ingress DNS est configuré)."
  fi
  info "Après avoir invité votre vrai Propriétaire, supprimez l'admin temporaire via le bandeau UI ou : ./install.sh --revoke-bootstrap"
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
    printf "  1) Automatique  (installe tout de A à Z : prérequis, conteneurs/pods, base et admin temporaire)\n"
    printf "  2) Manuel guidé (génère uniquement les fichiers + guide pas-à-pas DEPLOY_MANUAL.md)\n\n"
    local m_choice=""
    ask_choice m_choice "Votre choix (1 ou 2)" "1" 1 2
    [ "$m_choice" = "2" ] && mode="manual"
  fi

  # 2. Cible d'orchestration
  section "2/5 · Moteur de conteneurs / orchestration"
  printf "  1) Docker Compose (le plus simple pour une VM / serveur dédié)\n"
  printf "  2) Podman Compose (rootless Podman)\n"
  printf "  3) Podman Pod natif (pod unique via podman kube play)\n"
  printf "  4) Kubernetes (cluster existant ou installation auto de k3s)\n\n"
  local t_choice="" target="docker"
  ask_choice t_choice "Votre choix (1 à 4)" "1" 1 4
  case "$t_choice" in
    2) target="podman" ;;
    3) target="podman-pod" ;;
    4) target="k8s" ;;
    *) target="docker" ;;
  esac

  # Vérification / installation interactive des prérequis
  section "Vérification des prérequis (${target})"
  if ! ensure_prerequisites "$target" "$mode"; then
    if [ "$mode" = "auto" ]; then
      warn "Prérequis non installés : bascule en mode manuel guidé (vos fichiers seront tout de même générés)."
      mode="manual"
    fi
  fi

  # 3. Reverse proxy & HTTPS
  local proxy_mode="http"
  local toron_env="production"
  local domain="127.0.0.1"
  local bind_host="127.0.0.1"
  local port="3000"
  local public_url=""

  section "3/5 · Exposition réseau et HTTPS"
  if [ "$target" = "k8s" ]; then
    local edge="" kcmd=""
    edge="$(detect_edge_proxy)"
    printf "  1) Accès local / VM sans domaine (http://127.0.0.1:30080 via NodePort, idéal pour tester)\n"
    printf "  2) Domaine public HTTPS via l'Ingress du cluster (nécessite les ports 80/443 libres + un contrôleur Ingress)\n"
    printf "  3) Domaine public HTTPS derrière un reverse proxy déjà installé sur cet hôte (Caddy/Nginx/Traefik -> NodePort 30080)\n"
    if [ -n "$edge" ]; then
      warn "Les ports 80/443 sont déjà utilisés par '${edge}' : l'option 2 entrerait en conflit, l'option 3 est recommandée."
    fi
    printf "\n"
    local kp_choice="" kp_default="1"
    [ -n "$edge" ] && kp_default="3"
    ask_choice kp_choice "Votre choix (1 à 3)" "$kp_default" 1 3
    if [ "$kp_choice" = "2" ] && [ -n "$edge" ]; then
      warn "Choix 2 refusé tant que '${edge}' occupe les ports 80/443 : bascule sur l'option 3 (reverse proxy existant)."
      kp_choice="3"
    fi
    case "$kp_choice" in
      2)
        proxy_mode="k8s-ingress"
        toron_env="production"
        ask_host domain "Nom de domaine public de votre instance Toron" "grc.mon-entreprise.fr"
        public_url="https://${domain}"
        hint_dns "$domain"
        if ! { kcmd="$(kubectl_bin 2>/dev/null)" && $kcmd get ingressclass 2>/dev/null | grep -q .; }; then
          warn "Aucun contrôleur Ingress détecté dans le cluster : l'Ingress restera sans adresse. Installez-en un (Traefik/ingress-nginx) ou choisissez l'option 3."
        fi
        ;;
      3)
        proxy_mode="k8s-existing"
        toron_env="production"
        ask_host domain "Nom de domaine configuré sur votre reverse proxy" "grc.mon-entreprise.fr"
        port="30080"
        public_url="https://${domain}"
        hint_dns "$domain"
        ;;
      *)
        proxy_mode="k8s-nodeport"
        toron_env="local"
        ask_host domain "IP ou hôte de cette machine (ex. 127.0.0.1 ou IP de la VM)" "127.0.0.1"
        port="30080"
        public_url="http://${domain}:30080"
        ;;
    esac
  else
    local edge=""
    edge="$(detect_edge_proxy)"
    printf "  1) Caddy HTTPS automatique (nécessite un vrai domaine DNS pointé sur ce serveur + ports 80/443 libres)\n"
    printf "  2) Reverse proxy existant (Caddy/Nginx/Traefik déjà installé -> Toron écoute sur 127.0.0.1)\n"
    printf "  3) HTTP local / VM / intranet sans domaine (idéal pour tester ou réseau privé)\n"
    if [ -n "$edge" ]; then
      warn "Les ports 80/443 sont déjà utilisés par '${edge}' : l'option 1 (Caddy intégré) est impossible, l'option 2 est recommandée."
    fi
    printf "\n"
    local p_choice="" p_default="3"
    [ -n "$edge" ] && p_default="2"
    ask_choice p_choice "Votre choix (1 à 3)" "$p_default" 1 3
    if [ "$p_choice" = "1" ] && [ -n "$edge" ]; then
      warn "Choix 1 refusé tant que '${edge}' occupe les ports 80/443 : bascule sur l'option 2 (reverse proxy existant)."
      p_choice="2"
    fi
    case "$p_choice" in
      1)
        proxy_mode="caddy"
        toron_env="production"
        bind_host="127.0.0.1"
        ask_host domain "Nom de domaine pointant vers l'IP publique de ce serveur (DNS A/AAAA)" "grc.mon-entreprise.fr"
        public_url="https://${domain}"
        hint_dns "$domain"
        ;;
      3)
        proxy_mode="http"
        toron_env="local"
        ask_host domain "Hôte ou IP de cette machine (ex. 127.0.0.1 ou IP de la VM)" "127.0.0.1"
        ask_port port "Port HTTP d'écoute" "3000"
        case "$domain" in
          127.0.0.1|localhost) ;;
          *) bind_host="0.0.0.0" ;;
        esac
        ask_host bind_host "Adresse d'écoute (127.0.0.1 en local, 0.0.0.0 pour accéder depuis le réseau)" "$bind_host"
        if [ "$bind_host" != "127.0.0.1" ]; then
          warn "HTTP en clair sur le réseau : mots de passe et sessions y circulent lisibles. Réservez ce mode aux essais ; pour un usage réel, choisissez l'option 1 ou 2 (HTTPS)."
        fi
        public_url="http://${domain}:${port}"
        ;;
      *)
        proxy_mode="existing"
        toron_env="production"
        bind_host="127.0.0.1"
        ask_host domain "Nom de domaine configuré sur votre reverse proxy" "grc.mon-entreprise.fr"
        ask_port port "Port local d'écoute sur 127.0.0.1" "3000"
        public_url="https://${domain}"
        hint_dns "$domain"
        ;;
    esac
  fi

  # 4. Messagerie SMTP (optionnelle)
  section "4/5 · Messagerie SMTP (optionnelle)"
  printf "  1) Sans serveur SMTP pour l'instant (Toron fonctionne entièrement ; invitations par lien direct)\n"
  printf "  2) Configurer un serveur SMTP maintenant (relais d'entreprise, OVH, Infomaniak, Brevo, Postfix...)\n\n"
  local smtp_choice="" smtp_enabled="false"
  local smtp_host="" smtp_port="587" smtp_tls="starttls" smtp_user="" smtp_pass="" mail_from=""
  local default_mail_domain="$domain"
  [[ "$default_mail_domain" =~ \.[A-Za-z]{2,}$ ]] || default_mail_domain="toron.local"

  ask_choice smtp_choice "Votre choix (1 ou 2)" "1" 1 2
  if [ "$smtp_choice" = "2" ]; then
    smtp_enabled="true"
    ask_host smtp_host "Hôte SMTP (ex. smtp.mon-entreprise.fr ou ssl0.ovh.net)" "smtp.${default_mail_domain}"
    ask_port smtp_port "Port SMTP (587 STARTTLS, 465 SMTPS, 25 relais interne)" "587"
    while true; do
      ask smtp_tls "Chiffrement SMTP (starttls / smtps / none)" "starttls"
      case "${smtp_tls,,}" in
        starttls|smtps|none) smtp_tls="${smtp_tls,,}"; break ;;
        *) warn "Valeur attendue : starttls, smtps ou none." ;;
      esac
    done
    if [ "$smtp_tls" = "none" ] && [ "$toron_env" = "production" ]; then
      info "Sans chiffrement, Toron n'envoie jamais de mot de passe SMTP : le relais doit accepter les envois sans authentification."
    else
      ask smtp_user "Utilisateur SMTP (Entrée si relais interne sans authentification)" ""
    fi
    if [ -n "$smtp_user" ]; then
      ask_secret smtp_pass "Mot de passe SMTP"
      if [ -z "$smtp_pass" ]; then
        warn "Mot de passe vide : le relais sera utilisé sans authentification."
        smtp_user=""
      fi
    fi
    ask_email mail_from "Adresse d'expédition, seule (MAIL_FROM)" "ne-pas-repondre@${default_mail_domain}"
  else
    info "Service SMTP désactivé (activable plus tard en renseignant SMTP_HOST dans infra/.env.selfhost)."
  fi

  # 5. Comptes, antivirus & admin temporaire
  section "5/5 · Sécurité, antivirus et administrateur temporaire"
  local allow_signup="false"
  if ask_yes_no "Autoriser l'inscription libre sur /inscription ? (Non recommandé en auto-hébergement)" "n"; then
    allow_signup="true"
  fi

  local clamav_enabled="true"
  local mem_gb=8
  if [ -r /proc/meminfo ]; then
    local mem_kb
    mem_kb="$(awk '/MemTotal:/ {print $2}' /proc/meminfo)"
    mem_gb=$(( (mem_kb + 524288) / 1048576 ))
  fi
  if [ "$toron_env" = "local" ] && [ "$mem_gb" -lt 8 ]; then
    warn "RAM détectée : ~${mem_gb} Go. ClamAV (antivirus des uploads) consomme ~1,5 Go de RAM et peut saturer une petite VM."
    if ! ask_yes_no "Activer quand même ClamAV maintenant ? (Non recommandé sous 8 Go RAM en test)" "n"; then
      clamav_enabled="false"
    fi
  else
    if ! ask_yes_no "Activer l'antivirus ClamAV pour les fichiers déposés ? (~1,5 Go RAM)" "o"; then
      clamav_enabled="false"
    fi
  fi
  if [ "$clamav_enabled" = "false" ]; then
    warn "Sans antivirus, Toron refuse tout dépôt de fichier (preuves, documents). Pour l'activer plus tard : TORON_CLAMAV_ENABLED=true et CLAMAV_URL dans infra/.env.selfhost, puis ./upgrade.sh --no-pull."
  fi

  local ai_enabled="false"
  if [ "$target" = "docker" ] || [ "$target" = "podman" ]; then
    if ask_yes_no "Installer l'assistant IA local Tori ? (~4 Go RAM, 2 Go à télécharger ; vos données restent sur ce serveur)" "n"; then
      ai_enabled="true"
    fi
  else
    info "Assistant IA : pour l'utiliser avec un serveur Ollama existant, renseignez TORON_OLLAMA_URL dans infra/.env.selfhost."
  fi

  local bootstrap_email=""
  ask_email bootstrap_email "Adresse du compte administrateur temporaire (à supprimer après config)" "bootstrap@${default_mail_domain}"

  # Récapitulatif clair
  section "Récapitulatif de votre configuration"
  printf "  Mode               : %s\n" "$([ "$mode" = "auto" ] && echo "Automatique (tout-en-un)" || echo "Manuel guidé")"
  printf "  Orchestrateur      : %s\n" "$target"
  printf "  Exposition / HTTPS : %s (%s)\n" "$proxy_mode" "$public_url"
  if [ "$smtp_enabled" = "true" ]; then
    printf "  Relais SMTP        : %s:%s (%s) · de %s\n" "$smtp_host" "$smtp_port" "$smtp_tls" "$mail_from"
  else
    printf "  Relais SMTP        : Désactivé (invitations par lien direct dans l'interface)\n"
  fi
  printf "  Antivirus ClamAV   : %s\n" "$([ "$clamav_enabled" = "true" ] && echo "Activé" || echo "Désactivé (dépôt de fichiers refusé)")"
  printf "  Assistant IA local : %s\n" "$([ "$ai_enabled" = "true" ] && echo "Activé" || echo "Désactivé")"
  printf "  Inscriptions /reg  : %s\n" "$([ "$allow_signup" = "true" ] && echo "Ouvertes" || echo "Fermées (invitations uniquement)")"
  printf "  Admin temporaire   : %s (mot de passe aléatoire unique)\n\n" "$bootstrap_email"

  if ! ask_yes_no "Valider et lancer ?" "o"; then
    warn "Installation annulée. Aucun fichier n'a été modifié."
    exit 0
  fi

  local db_host="db" clamav_host="clamav"
  [ "$target" = "podman-pod" ] && db_host="127.0.0.1" && clamav_host="127.0.0.1"
  [ "$target" = "k8s" ] && db_host="toron-db" && clamav_host="toron-clamav"

  local database=""
  database="$(existing_database "$target")" || database=""
  if [ ! -f "$ENV_FILE" ] && [ -n "$database" ]; then
    err "Une base Toron existe déjà (${database}), mais sa configuration ${ENV_FILE} est absente."
    err "Restaurez ce fichier : de nouveaux mots de passe rendraient la base inaccessible. Pour une seconde instance, relancez avec COMPOSE_PROJECT_NAME=autre-nom ./install.sh (Docker ou Podman Compose)."
    exit 1
  fi

  if [ -f "$ENV_FILE" ] && [ -n "$database" ]; then
    warn "Une base Toron existe déjà (${database}) : la configuration ${ENV_FILE} est conservée, vos réponses ne la modifient pas."
    info "Pour changer un réglage, modifiez ce fichier puis lancez ./upgrade.sh --no-pull."
  elif [ -f "$ENV_FILE" ]; then
    warn "Un fichier ${ENV_FILE} existe déjà."
    if ask_yes_no "Écraser ${ENV_FILE} et régénérer les secrets ?" "n"; then
      write_env_file "$toron_env" "$domain" "$bind_host" "$port" "$public_url" "$allow_signup" \
        "$smtp_enabled" "$smtp_host" "$smtp_port" "$smtp_tls" "$smtp_user" "$smtp_pass" "$mail_from" "$bootstrap_email" "$db_host" "$clamav_enabled" "$clamav_host" "$target" "$proxy_mode" "$ai_enabled"
    else
      info "Conservation du fichier ${ENV_FILE} existant."
    fi
  else
    write_env_file "$toron_env" "$domain" "$bind_host" "$port" "$public_url" "$allow_signup" \
      "$smtp_enabled" "$smtp_host" "$smtp_port" "$smtp_tls" "$smtp_user" "$smtp_pass" "$mail_from" "$bootstrap_email" "$db_host" "$clamav_enabled" "$clamav_host" "$target" "$proxy_mode" "$ai_enabled"
  fi

  write_proxy_snippet "$proxy_mode" "$domain" "$port"

  if [ "$mode" = "manual" ]; then
    [ "$target" = "k8s" ] && write_k8s_local_files
    [ "$target" = "podman-pod" ] && write_podman_local_pod
    write_manual_runbook "$target" "$bootstrap_email"
    section "Configuration terminée (mode manuel guidé)"
    info "Vos fichiers sont prêts. Suivez le guide généré : ${MANUAL_GUIDE}"
    return 0
  fi

  # Mode Automatique : exécute TOUT de bout en bout selon la cible choisie !
  case "$target" in
    docker|podman) deploy_compose_auto "$target" "$bootstrap_email" "$public_url" ;;
    podman-pod)    deploy_podman_pod_auto "$bootstrap_email" "$public_url" ;;
    k8s)           deploy_k8s_auto "$bootstrap_email" "$public_url" ;;
  esac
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
    --upgrade)
      shift
      cmd_upgrade "$@"
      ;;
    --backup)
      shift
      cmd_backup "$@"
      ;;
    --init)
      shift
      run_admin_cli init "$@"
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
      shift
      run_admin_cli status "$@"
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

# Chargé par « source » (tests) : définit les fonctions sans rien lancer.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
