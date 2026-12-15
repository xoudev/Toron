-- ═══════════════════════════════════════════════════════════════════════
-- 0045 · Branding entreprise, Studio documentaire, ACL, SSO OIDC & EBIOS RM 5 ateliers
-- ═══════════════════════════════════════════════════════════════════════

-- 1. Identité visuelle & marque de l'organisation (logo entreprise sur documents & livrables)
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS logo_data_url   text CHECK (logo_data_url IS NULL OR length(logo_data_url) <= 450000),
  ADD COLUMN IF NOT EXISTS brand_color     text CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9a-fA-F]{6}$'),
  ADD COLUMN IF NOT EXISTS doc_footer_text text CHECK (doc_footer_text IS NULL OR length(doc_footer_text) <= 240),
  ADD COLUMN IF NOT EXISTS website         text CHECK (website IS NULL OR length(website) <= 240),
  ADD COLUMN IF NOT EXISTS legal_mention   text CHECK (legal_mention IS NULL OR length(legal_mention) <= 320);

-- 2. Classification documentaire, contrôle d'accès, style personnalisable, archivage & traçabilité
ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS classification   text NOT NULL DEFAULT 'interne'
                                            CHECK (classification IN ('public', 'interne', 'confidentiel', 'restreint')),
  ADD COLUMN IF NOT EXISTS allowed_user_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  ADD COLUMN IF NOT EXISTS style_config     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS archived_at      timestamptz;

CREATE INDEX IF NOT EXISTS documents_tenant_class_idx ON documents (tenant_id, classification, archived_at);

ALTER TABLE document_versions
  ADD COLUMN IF NOT EXISTS change_note  text CHECK (change_note IS NULL OR length(change_note) <= 500),
  ADD COLUMN IF NOT EXISTS style_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS body_sha256  text CHECK (body_sha256 IS NULL OR body_sha256 ~ '^[0-9a-f]{64}$');

-- 3. SSO OIDC configurable par organisation (secret chiffré AES-256-GCM au repos)
CREATE TABLE IF NOT EXISTS tenant_sso_configs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  enabled           boolean NOT NULL DEFAULT false,
  provider_preset   text NOT NULL DEFAULT 'oidc'
                    CHECK (provider_preset IN ('oidc', 'entra', 'google', 'okta', 'keycloak', 'authentik')),
  provider_name     text NOT NULL CHECK (length(btrim(provider_name)) BETWEEN 2 AND 120),
  issuer_url        text NOT NULL CHECK (length(btrim(issuer_url)) BETWEEN 8 AND 500),
  client_id         text NOT NULL CHECK (length(btrim(client_id)) BETWEEN 1 AND 255),
  client_secret_enc text NOT NULL CHECK (length(client_secret_enc) >= 16),
  scopes            text NOT NULL DEFAULT 'openid email profile' CHECK (length(scopes) <= 255),
  email_domains     text[] NOT NULL DEFAULT ARRAY[]::text[],
  jit_provisioning  boolean NOT NULL DEFAULT false,
  default_role      membership_role NOT NULL DEFAULT 'lecteur',
  enforce_sso       boolean NOT NULL DEFAULT false,
  last_tested_at    timestamptz,
  last_test_ok      boolean,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tenant_sso_enabled_idx ON tenant_sso_configs (enabled);

DROP TRIGGER IF EXISTS tenant_sso_configs_set_updated_at ON tenant_sso_configs;
CREATE TRIGGER tenant_sso_configs_set_updated_at
  BEFORE UPDATE ON tenant_sso_configs FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE tenant_sso_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_sso_configs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON tenant_sso_configs;
CREATE POLICY tenant_isolation ON tenant_sso_configs FOR ALL TO toron_app
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_sso_configs TO toron_app;

-- Fonctions SECURITY DEFINER contrôlées pour le flux pré-authentification /api/auth/sso/*
CREATE OR REPLACE FUNCTION list_public_sso_providers()
RETURNS TABLE (
  tenant_slug     text,
  tenant_name     text,
  provider_name   text,
  provider_preset text,
  email_domains   text[]
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.slug, t.name, s.provider_name, s.provider_preset, s.email_domains
    FROM tenant_sso_configs s
    JOIN tenants t ON t.id = s.tenant_id
   WHERE s.enabled = true
   ORDER BY t.name;
$$;

CREATE OR REPLACE FUNCTION resolve_sso_config(p_tenant_slug text DEFAULT NULL, p_email_domain text DEFAULT NULL)
RETURNS TABLE (
  tenant_id         uuid,
  tenant_slug       text,
  provider_preset   text,
  provider_name     text,
  issuer_url        text,
  client_id         text,
  client_secret_enc text,
  scopes            text,
  email_domains     text[],
  jit_provisioning  boolean,
  default_role      membership_role
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_tenant_slug IS NOT NULL AND btrim(p_tenant_slug) <> '' THEN
    RETURN QUERY
    SELECT s.tenant_id, t.slug, s.provider_preset, s.provider_name, s.issuer_url,
           s.client_id, s.client_secret_enc, s.scopes, s.email_domains,
           s.jit_provisioning, s.default_role
      FROM tenant_sso_configs s
      JOIN tenants t ON t.id = s.tenant_id
     WHERE s.enabled = true AND lower(t.slug) = lower(btrim(p_tenant_slug))
     LIMIT 1;
    RETURN;
  END IF;

  IF p_email_domain IS NOT NULL AND btrim(p_email_domain) <> '' THEN
    RETURN QUERY
    SELECT s.tenant_id, t.slug, s.provider_preset, s.provider_name, s.issuer_url,
           s.client_id, s.client_secret_enc, s.scopes, s.email_domains,
           s.jit_provisioning, s.default_role
      FROM tenant_sso_configs s
      JOIN tenants t ON t.id = s.tenant_id
     WHERE s.enabled = true AND lower(btrim(p_email_domain)) = ANY(s.email_domains)
     LIMIT 1;
    RETURN;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION jit_provision_sso_membership(
  p_tenant_id uuid,
  p_user_id   uuid,
  p_role      membership_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO memberships (tenant_id, user_id, role)
  VALUES (p_tenant_id, p_user_id, p_role)
  ON CONFLICT (tenant_id, user_id) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION list_public_sso_providers() FROM PUBLIC;
REVOKE ALL ON FUNCTION resolve_sso_config(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION jit_provision_sso_membership(uuid, uuid, membership_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION list_public_sso_providers() TO toron_app, toron_auth;
GRANT EXECUTE ON FUNCTION resolve_sso_config(text, text) TO toron_app, toron_auth;
GRANT EXECUTE ON FUNCTION jit_provision_sso_membership(uuid, uuid, membership_role) TO toron_app, toron_auth;

-- 4. Ateliers EBIOS RM complets (1 à 5) et 100 % réversibles
ALTER TABLE ebios_studies
  ADD COLUMN IF NOT EXISTS workspace_data jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE ebios_scenarios
  ADD COLUMN IF NOT EXISTS gravity       smallint CHECK (gravity IS NULL OR gravity BETWEEN 1 AND 6),
  ADD COLUMN IF NOT EXISTS strategic_ref text CHECK (strategic_ref IS NULL OR length(strategic_ref) <= 200),
  ADD COLUMN IF NOT EXISTS notes         text CHECK (notes IS NULL OR length(notes) <= 2000);

-- Permettre le déliage propre si un risque généré est supprimé
ALTER TABLE ebios_scenarios
  DROP CONSTRAINT IF EXISTS ebios_scenarios_generated_risk_id_fkey;
ALTER TABLE ebios_scenarios
  ADD CONSTRAINT ebios_scenarios_generated_risk_id_fkey
  FOREIGN KEY (generated_risk_id) REFERENCES risks(id) ON DELETE SET NULL;

-- 5. Réversibilité de l'activation de référentiel sur un périmètre
GRANT DELETE ON scope_frameworks TO toron_app;
