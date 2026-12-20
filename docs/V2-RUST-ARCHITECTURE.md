# Architecture V2 : Backend Rust (Axum + SQLx + Tokio)

Ce document prépare l'évolution **V2** du backend de Toron vers **Rust** afin d'obtenir des temps de réponse sous-milliseconde, une empreinte mémoire réduite (< 30 Mo par conteneur) et une sécurité mémoire garantie à la compilation.

## 1. Principes conservés de la V1 (compatibilité 100 %)

- **Schéma PostgreSQL + RLS inchangé** : toutes les politiques Row-Level Security (`SET LOCAL app.tenant_id = $1`), triggers d'immutabilité (`audit_log`, `document_versions`) et fonctions `SECURITY DEFINER` (`verify_export`, `supplier_portal_lookup`, `get_public_trust_center`, `resolve_scim_token`) restent la source de vérité unique.
- **Contrats HTTP préservés** :
  - `/api/v1/*` (API REST GRC & Vulnérabilités)
  - `/api/scim/v2/*` (Provisionnement SCIM 2.0 RFC 7644)
  - `/api/auth/sso/*` (OIDC PKCE + RS256/ES256 JWKS)
  - `/t/[slug]/documents/[versionId]/export` & `/t/[slug]/exports/[exportId]/pdf`

## 2. Stack Rust retenue pour la V2

| Couche | Crate Rust | Rôle |
| --- | --- | --- |
| Serveur HTTP / Router | `axum` 0.8 + `tower-http` | Routage typé, CORS, compression zstd/gzip, tracing HTTP |
| Runtime asynchrone | `tokio` | Concurrence multi-cœur pour sondes connecteurs & webhooks |
| Accès PostgreSQL | `sqlx` (async, compile-time checked) | Pool `toron_app` avec wrapper `with_tenant(tx, tenant_id)` |
| Cryptographie & SSO | `ring` / `rustls` / `jsonwebtoken` / `argon2` | AES-256-GCM, SHA-256, vérification JWKS, hash de jetons |
| Exports PDF natifs | `typst` (crate embarquée) + `lopdf` | Compilation PDF vectorielle native en < 40 ms sans binaire externe |
| Observabilité | `tracing` + `tracing-subscriber` (JSON) | Logs structurés SIEM / OpenTelemetry avec `request_id` |

## 3. Plan de migration incrémental (Strangler Pattern)

1. **Phase 1 (Workers & Exports)** : remplacer `apps/workers` par un binaire Rust `toron-worker` qui exécute les connecteurs continus (TLS, DNS, GitHub, GitLab, Trivy), les webhooks HMAC et la compilation PDF `typst` native en mémoire.
2. **Phase 2 (API publique & SCIM)** : router `/api/v1/*` et `/api/scim/v2/*` vers `toron-api` (Axum) derrière Caddy/Nginx, en partageant le même pool PostgreSQL et les mêmes tables `api_keys` / `scim_tokens`.
3. **Phase 3 (Cœur métier GRC)** : exposer le moteur de calcul (cross-mapping, scoring risques, EBIOS RM, TF-IDF questionnaires) via `toron-api`, tandis que `apps/web` reste un frontend React léger.

## 4. Objectifs de performance V2

- P99 API REST `/api/v1/status` : **< 8 ms**
- Génération & scellement PDF SHA-256 (SoA / Rapport / EBIOS / PV) : **< 60 ms**
- Consommation RAM au repos (`toron-api` + `toron-worker`) : **< 40 Mo**
- Image Docker distroless finale : **< 25 Mo** (zéro runtime Node côté backend)
