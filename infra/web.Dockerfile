# Toron — image de l'application web (Next.js standalone), ADR-9.
# Multi-stage, versions épinglées, utilisateur non-root.
# Contexte de build : la racine du monorepo (docker build -f infra/web.Dockerfile .)

FROM docker.io/library/node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS base

# ── Dépendances + build ──────────────────────────────────────────────
FROM base AS build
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
COPY apps/web apps/web
COPY packages packages
COPY workers workers
# Next fige cette liste dans l'image : elle se règle à la construction.
ARG SERVER_ACTION_ALLOWED_ORIGINS=""
RUN SERVER_ACTION_ALLOWED_ORIGINS="$SERVER_ACTION_ALLOWED_ORIGINS" pnpm --filter @toron/web build

# ── Image d'exécution minimale ───────────────────────────────────────
FROM docker.io/library/node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS run
ENV NODE_ENV=production
WORKDIR /app
# Gestionnaires de paquets inutiles à l'exécution (CMD lance node seul) : npm
# embarque ses propres dépendances, souvent en retard sur les correctifs, et
# chaque outil retiré réduit la surface d'attaque de l'image livrée.
# Les correctifs de sécurité Alpine parus depuis la construction de l'image de
# base (épinglée par digest) sont appliqués : l'image livrée n'attend pas sa
# reconstruction pour corriger une bibliothèque système (zlib, openssl…).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-v* \
 && addgroup -S -g 10001 toron && adduser -S -u 10001 -G toron toron
COPY --from=build --chown=10001:10001 /repo/apps/web/.next/standalone ./
COPY --from=build --chown=10001:10001 /repo/apps/web/.next/static ./apps/web/.next/static
USER 10001:10001
EXPOSE 3000
ENV PORT=3000 HOSTNAME=0.0.0.0
CMD ["node", "apps/web/server.js"]
