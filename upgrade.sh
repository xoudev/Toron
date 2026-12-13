#!/usr/bin/env bash
# Toron — Mise à jour sans redéploiement (sauvegarde DB, pull, build, migrations, redémarrage)
set -euo pipefail
exec "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/install.sh" --upgrade "$@"
