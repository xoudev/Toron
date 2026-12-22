# Politique de sécurité — Toron

## Architecture de sécurité intégrée

Toron est conçu pour le déploiement souverain (on-premise, cloud privé, Docker, Podman, Kubernetes) d'équipes RSSI, GRC, DPO et Qualité :

- **Isolation multi-tenant stricte** : PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY`) sur toutes les tables métier, rôle applicatif dédié (`toron_app`) séparé du rôle d'authentification (`toron_auth`) et du rôle migrations.
- **Authentification robuste** : hachage Argon2id, 2FA TOTP obligatoire pour les rôles à privilèges, verrouillage anti-bruteforce, SSO OpenID Connect par organisation avec PKCE S256, vérification cryptographique JWKS des jetons ID, nonce anti-rejeu et chiffrement AES-256-GCM des secrets client en base.
- **Contrôle d'accès documentaire** : classification réelle appliquée côté serveur (`public`, `interne`, `confidentiel`, `restreint`) + liste nominative, sur les listes, le Studio, les exports, la recherche globale et le Pack d'audit ZIP.
- **Intégrité et traçabilité** : journal d'audit `INSERT`-only chaîné par empreintes SHA-256, versions documentaires publiées immuables par trigger PostgreSQL, livrables et Packs d'audit scellés SHA-256.
- **Défense en profondeur web** : assainissement HTML double couche (serveur `hardenDocumentHtml` + client DOM allowlist), protection anti-SSRF sur les webhooks et la découverte OIDC, scan antivirus ClamAV optionnel à l'upload, clés API hachées SHA-256 et webhooks signés HMAC-SHA256.

- **Déploiement au moindre privilège** : conteneurs sans capacités superflues ni élévation, système de fichiers en lecture seule pour les services de fond, base sur un réseau sans accès à Internet, secrets distribués service par service. Les identifiants d'administration de la base ne sont donnés qu'aux commandes ponctuelles d'installation et de mise à jour.

## Ce qui dépend de votre installation

- Un reverse proxy HTTPS devant Toron, qui remplace l'en-tête `X-Real-IP`.
- Des sauvegardes chiffrées et stockées hors du serveur : `backups/` contient toute la base.
- Les fichiers `infra/.env.selfhost`, `infra/k8s/02-secret.local.yaml` et `infra/podman/toron-pod.local.yaml`, lisibles par le seul compte d'exploitation.
- Des mises à jour régulières (`./upgrade.sh`).

Détails : [`docs/DEPLOIEMENT_AUTO_HEBERGE.md`](docs/DEPLOIEMENT_AUTO_HEBERGE.md).

## Signaler une vulnérabilité

Si vous découvrez une faille de sécurité dans Toron, ne créez pas d'issue publique :

1. Utilisez l'onglet **Security Advisories** du dépôt GitHub (`https://github.com/xoudev/Toron/security/advisories/new`).
2. Fournissez une description claire, les étapes de reproduction et l'impact estimé.
3. Nous accusons réception sous 48 heures ouvrées et publions un correctif coordonné avec crédit au chercheur s'il le souhaite.
