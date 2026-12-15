# Contribuer à Toron

Merci de votre intérêt pour **Toron**, la plateforme open-source de gouvernance, risques, conformité (GRC), SMSI et QMS auto-hébergée.

## Démarrage rapide en local

```bash
# 1. Démarrer PostgreSQL 18 via Docker Compose
docker compose -f infra/compose.yaml up -d db

# 2. Installer les dépendances
pnpm install

# 3. Appliquer les migrations (dont RLS et triggers d'immuabilité)
DATABASE_URL_MIGRATIONS="postgres://toron_local:toron_local_dev_only@127.0.0.1:5432/toron" pnpm --filter @toron/db migrate

# 4. Lancer les tests & le serveur
pnpm --filter @toron/core test
pnpm --filter @toron/web dev
```

## Architecture du monorepo

- `packages/core` : règles métier pures (0 dépendance DB/HTTP), 100 % testées unitairement.
- `packages/db` : schéma Drizzle, requêtes SQL scopées par `withTenant()` (PostgreSQL RLS stricte) et migrations SQL numérotées.
- `packages/frameworks` : catalogues de référentiels intégrés (ISO 27001, NIS 2 / ReCyF, DORA, SecNumCloud, RGPD, SOC 2, HDS, ISO 9001, ISO 22301, ISO 27701).
- `packages/ui` : design system et feuilles de style (`Nocturnal Ink` / `Alabaster`).
- `apps/web` : application Next.js App Router, Studio documentaire TipTap, exports DOCX/PDF, SSO OIDC et API REST `/api/v1/*`.

## Règles de qualité et sécurité

1. **Isolation multi-tenant** : toute requête métier passe par `withTenant()` avec Row-Level Security PostgreSQL forcée (`FORCE ROW LEVEL SECURITY`).
2. **Contrôle d'accès serveur** : toute Server Action et route HTTP vérifie le rôle (`authorizeRole` / `authorizeManager`) et la classification documentaire (`canReadDocument`).
3. **Immuabilité & audit** : les versions publiées et le journal d'audit chaîné (`audit_log`) sont protégés par triggers PostgreSQL.
4. **Tests obligatoires** : `pnpm --filter @toron/core test`, `pnpm --filter @toron/web exec tsc --noEmit` et `pnpm --filter @toron/web build` doivent passer sans erreur avant toute Pull Request.
