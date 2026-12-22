# Toron — image du worker de livrables scellés (ADR-5/7), reprise par le
# service mail isolé (node workers/src/mail.ts, ADR-8).
# Node + binaire Typst (musl). Le worker exécute le TypeScript directement
# (type stripping natif de Node) ; pas d'étape de build.
# Contexte de build : la racine du monorepo.
#
# Multi-stage : pnpm et son cache restent dans l'étage « deps » ; l'image
# livrée ne contient ni pnpm ni npm.

FROM docker.io/library/node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS base

# ── Dépendances et sources ───────────────────────────────────────────────
FROM base AS deps
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/site/package.json apps/site/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/ui/package.json packages/ui/
COPY packages/frameworks/package.json packages/frameworks/
COPY packages/typst/package.json packages/typst/
COPY packages/mail/package.json packages/mail/
COPY packages/integrations/package.json packages/integrations/
COPY workers/package.json workers/
# Corepack n'est plus livré avec Node 26 : pnpm est installé par npm ci, qui
# vérifie l'empreinte figée dans infra/pnpm/package-lock.json, sans exécuter de
# script d'installation. Version identique au champ packageManager (testé).
COPY infra/pnpm/package.json infra/pnpm/package-lock.json /opt/pnpm/
RUN npm ci --prefix /opt/pnpm --ignore-scripts --no-audit --no-fund \
 && ln -s /opt/pnpm/node_modules/.bin/pnpm /usr/local/bin/pnpm
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages packages
COPY workers workers

# ── Image d'exécution ────────────────────────────────────────────────────
FROM base AS run

# Gestionnaires de paquets inutiles à l'exécution (CMD lance node seul) : npm
# embarque ses propres dépendances, souvent en retard sur les correctifs.
# Les correctifs de sécurité Alpine parus depuis la construction de l'image de
# base (épinglée par digest) sont appliqués à l'image livrée.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-v*

# ── Binaire Typst (build statique musl, épinglé) ─────────────────────────
# Version ET empreinte figées : une archive republiée ou altérée fait échouer
# le build. Empreinte relevée sur l'archive officielle de la release, dont le
# binaire déclare le commit 737895d7 du tag v0.12.0. Changer les deux ensemble.
ARG TYPST_VERSION=0.12.0
ARG TYPST_SHA256=605130a770ebd59a4a579673079cb913a13e75985231657a71d6239a57539ec3
SHELL ["/bin/ash", "-eo", "pipefail", "-c"]
RUN apk add --no-cache xz \
 && wget -qO /tmp/typst.tar.xz "https://github.com/typst/typst/releases/download/v${TYPST_VERSION}/typst-x86_64-unknown-linux-musl.tar.xz" \
 && echo "${TYPST_SHA256}  /tmp/typst.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/typst.tar.xz -C /tmp \
 && mv /tmp/typst-x86_64-unknown-linux-musl/typst /usr/local/bin/typst \
 && rm -rf /tmp/typst* \
 && typst --version

# Code et dépendances appartenant à root : le processus du worker (toron)
# les lit sans pouvoir les modifier.
COPY --from=deps /repo /repo
WORKDIR /repo
# Dépôt du transport fichier du service mail (hors production) : les e-mails
# portent des liens à jeton, lisibles par toron seul.
RUN addgroup -S -g 10001 toron && adduser -S -u 10001 -G toron toron \
 && chmod -R a+rX /repo \
 && install -d -o 10001 -g 10001 -m 700 /var/toron/courriels
USER 10001:10001
CMD ["node", "workers/src/index.ts"]
