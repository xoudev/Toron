#!/bin/sh
# Initialisation des rôles PostgreSQL Toron (auto-hébergement).
# Exécuté au premier démarrage du volume de données via docker-entrypoint-initdb.d.
# Les mots de passe proviennent uniquement des variables d'environnement générées
# par install.sh (jamais stockés dans le dépôt).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_pw="$TORON_APP_DB_PASSWORD" \
  -v auth_pw="$TORON_AUTH_DB_PASSWORD" \
  -v mail_pw="$TORON_MAIL_DB_PASSWORD" <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'toron_app') THEN
    CREATE ROLE toron_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'toron_auth') THEN
    CREATE ROLE toron_auth NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'toron_mail') THEN
    CREATE ROLE toron_mail NOLOGIN;
  END IF;
END
$$;

-- Rôles d'exécution strictement non superutilisateurs et sans BYPASSRLS (ADR-3).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'toron_app_login') THEN
    CREATE ROLE toron_app_login LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE toron_app;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'toron_auth_login') THEN
    CREATE ROLE toron_auth_login LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE toron_auth;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'toron_mail_login') THEN
    CREATE ROLE toron_mail_login LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE toron_mail;
  END IF;
END
$$;

ALTER ROLE toron_app_login  WITH PASSWORD :'app_pw';
ALTER ROLE toron_auth_login WITH PASSWORD :'auth_pw';
ALTER ROLE toron_mail_login WITH PASSWORD :'mail_pw';
SQL
