-- ═══════════════════════════════════════════════════════════════════════
-- 0046 · Plateforme GRC Entreprise 100 % complète
-- ═══════════════════════════════════════════════════════════════════════
-- Ajoute en une migration isolée par RLS :
--   1. Trust Center public brandé & demandes d'accès sous NDA
--   2. Base de connaissances & Questionnaires de sécurité clients (RFP/SIG)
--   3. Connecteurs de conformité continue & journal d'exécution
--   4. Salle de données Auditeur (PBC) & expiration temporaire des accès
--   5. SCIM 2.0 (tokens SHA-256) & Rôles personnalisés
--   6. Commentaires collaboratifs @mention sur tout objet GRC
--   7. Instantanés historiques de conformité (tendances 12 mois & multi-entités)
--   8. Préférences langue (FR/EN) & digest hebdomadaire

-- 1. Langue & digest sur tenants + expiration d'accès sur memberships
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS default_locale        text NOT NULL DEFAULT 'fr' CHECK (default_locale IN ('fr', 'en')),
  ADD COLUMN IF NOT EXISTS weekly_digest_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS last_digest_at        timestamptz;

ALTER TABLE memberships
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

-- 2. Trust Center public & Demandes d'accès sous NDA
CREATE TABLE IF NOT EXISTS trust_center_configs (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  enabled                boolean NOT NULL DEFAULT false,
  headline               text NOT NULL DEFAULT 'Centre de confiance & sécurité' CHECK (length(headline) <= 200),
  intro                  text NOT NULL DEFAULT 'Consultez notre posture de conformité, nos certifications et nos engagements de sécurité.' CHECK (length(intro) <= 2000),
  security_email         text CHECK (security_email IS NULL OR length(security_email) <= 180),
  nda_text               text NOT NULL DEFAULT 'En accédant au dossier de sécurité confidentiel, vous vous engagez à ne pas divulguer les documents transmis à des tiers et à les utiliser exclusivement pour l’évaluation de sécurité de notre organisation.' CHECK (length(nda_text) <= 4000),
  certifications         jsonb NOT NULL DEFAULT '[]'::jsonb,
  subprocessors_visible  boolean NOT NULL DEFAULT true,
  controls_visible       boolean NOT NULL DEFAULT true,
  faq                    jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trust_access_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requester_name    text NOT NULL CHECK (length(btrim(requester_name)) BETWEEN 2 AND 140),
  requester_email   text NOT NULL CHECK (length(btrim(requester_email)) BETWEEN 5 AND 180),
  company           text NOT NULL CHECK (length(btrim(company)) BETWEEN 2 AND 160),
  reason            text CHECK (reason IS NULL OR length(reason) <= 1000),
  nda_accepted_at   timestamptz NOT NULL DEFAULT now(),
  nda_sha256        text NOT NULL CHECK (nda_sha256 ~ '^[0-9a-f]{64}$'),
  status            text NOT NULL DEFAULT 'en_attente' CHECK (status IN ('en_attente', 'approuvee', 'refusee', 'revoquee')),
  access_token_hash text UNIQUE CHECK (access_token_hash IS NULL OR access_token_hash ~ '^[0-9a-f]{64}$'),
  expires_at        timestamptz,
  reviewed_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trust_access_req_tenant_idx ON trust_access_requests (tenant_id, status, created_at DESC);

-- 3. Base de connaissances & Questionnaires de sécurité (RFP / SIG / CAIQ)
CREATE TABLE IF NOT EXISTS knowledge_qa (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category          text NOT NULL DEFAULT 'Général' CHECK (length(category) <= 80),
  question          text NOT NULL CHECK (length(btrim(question)) BETWEEN 4 AND 600),
  answer            text NOT NULL CHECK (length(btrim(answer)) BETWEEN 2 AND 4000),
  tags              text[] NOT NULL DEFAULT ARRAY[]::text[],
  linked_control_id uuid REFERENCES controls(id) ON DELETE SET NULL,
  owner_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  verified_at       date,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knowledge_qa_tenant_idx ON knowledge_qa (tenant_id, category);

CREATE TABLE IF NOT EXISTS security_questionnaires (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 200),
  client_name text NOT NULL CHECK (length(btrim(client_name)) BETWEEN 2 AND 160),
  due_date    date,
  status      text NOT NULL DEFAULT 'en_cours' CHECK (status IN ('en_cours', 'en_revue', 'termine')),
  owner_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sec_quest_tenant_idx ON security_questionnaires (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS questionnaire_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  questionnaire_id uuid NOT NULL REFERENCES security_questionnaires(id) ON DELETE CASCADE,
  position         integer NOT NULL DEFAULT 0,
  section          text CHECK (section IS NULL OR length(section) <= 120),
  question         text NOT NULL CHECK (length(btrim(question)) BETWEEN 2 AND 1000),
  answer           text,
  source_label     text CHECK (source_label IS NULL OR length(source_label) <= 200),
  confidence       smallint CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 100),
  status           text NOT NULL DEFAULT 'a_repondre' CHECK (status IN ('a_repondre', 'suggere', 'valide')),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quest_items_parent_idx ON questionnaire_items (questionnaire_id, position);

-- 4. Connecteurs de conformité continue & historique d'exécution
CREATE TABLE IF NOT EXISTS compliance_connectors (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('http_tls', 'dns_mail', 'github', 'gitlab', 'entra_id', 'aws_iam', 'trivy_api')),
  name              text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 140),
  target            text NOT NULL CHECK (length(btrim(target)) BETWEEN 2 AND 300),
  secret_enc        text,
  schedule          text NOT NULL DEFAULT 'weekly' CHECK (schedule IN ('manual', 'daily', 'weekly')),
  linked_control_id uuid REFERENCES controls(id) ON DELETE SET NULL,
  auto_evidence     boolean NOT NULL DEFAULT true,
  active            boolean NOT NULL DEFAULT true,
  last_run_at       timestamptz,
  last_status       text CHECK (last_status IS NULL OR last_status IN ('conforme', 'derive', 'erreur')),
  last_summary      text CHECK (last_summary IS NULL OR length(last_summary) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connectors_tenant_idx ON compliance_connectors (tenant_id, active);

CREATE TABLE IF NOT EXISTS connector_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connector_id uuid NOT NULL REFERENCES compliance_connectors(id) ON DELETE CASCADE,
  status       text NOT NULL CHECK (status IN ('conforme', 'derive', 'erreur')),
  summary      text NOT NULL CHECK (length(summary) <= 500),
  checks       jsonb NOT NULL DEFAULT '[]'::jsonb,
  drift_count  integer NOT NULL DEFAULT 0,
  evidence_id  uuid REFERENCES evidences(id) ON DELETE SET NULL,
  executed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connector_runs_conn_idx ON connector_runs (connector_id, executed_at DESC);

-- 5. Demandes de preuves Auditeur (PBC / Data Room)
CREATE TABLE IF NOT EXISTS pbc_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  audit_id        uuid REFERENCES audits(id) ON DELETE CASCADE,
  code            text NOT NULL CHECK (length(btrim(code)) BETWEEN 2 AND 30),
  title           text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 240),
  description     text CHECK (description IS NULL OR length(description) <= 2000),
  assignee_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  requested_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  due_date        date,
  status          text NOT NULL DEFAULT 'demandee' CHECK (status IN ('demandee', 'en_cours', 'fournie', 'validee', 'rejetee')),
  evidence_id     uuid REFERENCES evidences(id) ON DELETE SET NULL,
  document_id     uuid REFERENCES documents(id) ON DELETE SET NULL,
  response_note   text CHECK (response_note IS NULL OR length(response_note) <= 2000),
  auditor_comment text CHECK (auditor_comment IS NULL OR length(auditor_comment) <= 2000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pbc_tenant_idx ON pbc_requests (tenant_id, status, due_date);

-- 6. SCIM 2.0 Tokens & Rôles personnalisés
CREATE TABLE IF NOT EXISTS scim_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  token_prefix text NOT NULL CHECK (length(token_prefix) BETWEEN 8 AND 24),
  token_hash   text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS custom_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  description text CHECK (description IS NULL OR length(description) <= 400),
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- 7. Commentaires collaboratifs universels (@mention)
CREATE TABLE IF NOT EXISTS object_comments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  object_type text NOT NULL CHECK (object_type IN ('risk', 'control', 'document', 'nc', 'incident', 'vulnerability', 'action', 'audit', 'process', 'supplier')),
  object_id   uuid NOT NULL,
  author_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  body        text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 3000),
  mentioned_user_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS object_comments_obj_idx ON object_comments (tenant_id, object_type, object_id, created_at);

-- 8. Instantanés historiques de conformité (tendances 12 mois)
CREATE TABLE IF NOT EXISTS compliance_snapshots (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  captured_on         date NOT NULL DEFAULT CURRENT_DATE,
  compliance_pct      smallint NOT NULL DEFAULT 0 CHECK (compliance_pct BETWEEN 0 AND 100),
  controls_active     integer NOT NULL DEFAULT 0,
  risks_critical      integer NOT NULL DEFAULT 0,
  risks_high          integer NOT NULL DEFAULT 0,
  vulns_open          integer NOT NULL DEFAULT 0,
  actions_overdue     integer NOT NULL DEFAULT 0,
  evidences_fresh_pct smallint NOT NULL DEFAULT 0 CHECK (evidences_fresh_pct BETWEEN 0 AND 100),
  entity_breakdown    jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT compliance_snapshots_tenant_day_unique UNIQUE (tenant_id, captured_on)
);
CREATE INDEX IF NOT EXISTS compliance_snapshots_idx ON compliance_snapshots (tenant_id, captured_on DESC);

-- Triggers updated_at
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'trust_center_configs', 'knowledge_qa', 'security_questionnaires', 'questionnaire_items',
    'compliance_connectors', 'pbc_requests', 'custom_roles'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I_set_updated_at ON %I', tbl, tbl);
    EXECUTE format('CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', tbl, tbl);
  END LOOP;
END $$;

-- RLS stricte sur toutes les nouvelles tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'trust_center_configs', 'trust_access_requests',
    'knowledge_qa', 'security_questionnaires', 'questionnaire_items',
    'compliance_connectors', 'connector_runs',
    'pbc_requests', 'scim_tokens', 'custom_roles',
    'object_comments', 'compliance_snapshots'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO toron_app
         USING (tenant_id = current_setting(''app.tenant_id'')::uuid)
         WITH CHECK (tenant_id = current_setting(''app.tenant_id'')::uuid)',
      t
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  trust_center_configs, trust_access_requests,
  knowledge_qa, security_questionnaires, questionnaire_items,
  compliance_connectors, connector_runs,
  pbc_requests, scim_tokens, custom_roles,
  object_comments, compliance_snapshots
TO toron_app;

-- Fonctions SECURITY DEFINER contrôlées pour le Trust Center public & SCIM 2.0

CREATE OR REPLACE FUNCTION get_public_trust_center(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant record;
  v_cfg    record;
  v_docs   jsonb;
  v_ctrls  jsonb;
  v_subs   jsonb;
  v_fw     jsonb;
BEGIN
  SELECT id, name, slug, sector, logo_data_url, brand_color, website, legal_mention
    INTO v_tenant
    FROM tenants WHERE lower(slug) = lower(btrim(p_slug)) LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT * INTO v_cfg FROM trust_center_configs WHERE tenant_id = v_tenant.id AND enabled = true LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', d.id, 'title', d.title, 'type', d.type, 'classification', d.classification,
    'versionId', pv.id, 'semver', pv.semver, 'publishedAt', pv.published_at
  ) ORDER BY d.title), '[]'::jsonb)
    INTO v_docs
    FROM documents d
    JOIN LATERAL (
      SELECT id, semver, published_at FROM document_versions
       WHERE document_id = d.id AND status = 'publie'
       ORDER BY published_at DESC NULLS LAST LIMIT 1
    ) pv ON true
   WHERE d.tenant_id = v_tenant.id
     AND d.archived_at IS NULL
     AND d.classification IN ('public', 'confidentiel');

  IF v_cfg.controls_visible THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'status', c.status) ORDER BY c.title), '[]'::jsonb)
      INTO v_ctrls
      FROM controls c WHERE c.tenant_id = v_tenant.id AND c.status = 'actif';
  ELSE
    v_ctrls := '[]'::jsonb;
  END IF;

  IF v_cfg.subprocessors_visible THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('name', s.name, 'tier', s.tier, 'service', s.services) ORDER BY s.tier, s.name), '[]'::jsonb)
      INTO v_subs
      FROM suppliers s WHERE s.tenant_id = v_tenant.id AND s.tier IN ('t1', 't2');
  ELSE
    v_subs := '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('code', f.code, 'name', f.name, 'version', f.version)), '[]'::jsonb)
    INTO v_fw
    FROM scope_frameworks sf
    JOIN scopes sc ON sc.id = sf.scope_id
    JOIN frameworks f ON f.id = sf.framework_id
   WHERE sc.tenant_id = v_tenant.id;

  RETURN jsonb_build_object(
    'tenantId', v_tenant.id,
    'tenantName', v_tenant.name,
    'slug', v_tenant.slug,
    'sector', v_tenant.sector,
    'logoDataUrl', v_tenant.logo_data_url,
    'brandColor', v_tenant.brand_color,
    'website', v_tenant.website,
    'legalMention', v_tenant.legal_mention,
    'headline', v_cfg.headline,
    'intro', v_cfg.intro,
    'securityEmail', v_cfg.security_email,
    'ndaText', v_cfg.nda_text,
    'certifications', v_cfg.certifications,
    'faq', v_cfg.faq,
    'frameworks', v_fw,
    'controls', v_ctrls,
    'subprocessors', v_subs,
    'documents', v_docs
  );
END;
$$;

CREATE OR REPLACE FUNCTION submit_trust_access_request(
  p_slug text, p_name text, p_email text, p_company text, p_reason text, p_nda_sha256 text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tid uuid;
  v_id  uuid;
BEGIN
  SELECT t.id INTO v_tid
    FROM tenants t
    JOIN trust_center_configs c ON c.tenant_id = t.id AND c.enabled = true
   WHERE lower(t.slug) = lower(btrim(p_slug))
   LIMIT 1;
  IF v_tid IS NULL THEN RETURN NULL; END IF;

  INSERT INTO trust_access_requests (tenant_id, requester_name, requester_email, company, reason, nda_sha256)
  VALUES (v_tid, btrim(p_name), lower(btrim(p_email)), btrim(p_company), NULLIF(btrim(p_reason), ''), p_nda_sha256)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION resolve_trust_access_token(p_slug text, p_token_hash text)
RETURNS TABLE (
  request_id uuid, tenant_id uuid, requester_name text, company text, expires_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT r.id, r.tenant_id, r.requester_name, r.company, r.expires_at
    FROM trust_access_requests r
    JOIN tenants t ON t.id = r.tenant_id
   WHERE lower(t.slug) = lower(btrim(p_slug))
     AND r.access_token_hash = p_token_hash
     AND r.status = 'approuvee'
     AND (r.expires_at IS NULL OR r.expires_at > now())
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION get_trust_document_body(p_slug text, p_version_id uuid, p_token_hash text DEFAULT NULL)
RETURNS TABLE (
  title text, doc_type text, classification text, semver text, body text,
  tenant_name text, logo_data_url text, brand_color text, doc_footer_text text, legal_mention text, style_config jsonb, body_sha256 text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_has_nda boolean := false;
BEGIN
  IF p_token_hash IS NOT NULL THEN
    SELECT EXISTS(
      SELECT 1 FROM resolve_trust_access_token(p_slug, p_token_hash)
    ) INTO v_has_nda;
  END IF;

  RETURN QUERY
  SELECT d.title, d.type::text, d.classification, v.semver, v.body,
         t.name, t.logo_data_url, t.brand_color, t.doc_footer_text, t.legal_mention,
         COALESCE(NULLIF(v.style_config, '{}'::jsonb), d.style_config), v.body_sha256
    FROM document_versions v
    JOIN documents d ON d.id = v.document_id
    JOIN tenants t ON t.id = d.tenant_id
    JOIN trust_center_configs tc ON tc.tenant_id = t.id AND tc.enabled = true
   WHERE lower(t.slug) = lower(btrim(p_slug))
     AND v.id = p_version_id
     AND v.status = 'publie'
     AND d.archived_at IS NULL
     AND (d.classification = 'public' OR (d.classification = 'confidentiel' AND v_has_nda))
   LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION resolve_scim_token(p_token_hash text)
RETURNS TABLE (token_id uuid, tenant_id uuid, token_name text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
  RETURN QUERY
  UPDATE scim_tokens st
     SET last_used_at = now()
   WHERE st.token_hash = p_token_hash AND st.revoked_at IS NULL
  RETURNING st.id, st.tenant_id, st.name;
END;
$$;

REVOKE ALL ON FUNCTION get_public_trust_center(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION submit_trust_access_request(text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION resolve_trust_access_token(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION get_trust_document_body(text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION resolve_scim_token(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION get_public_trust_center(text) TO toron_app, toron_auth;
GRANT EXECUTE ON FUNCTION submit_trust_access_request(text, text, text, text, text, text) TO toron_app, toron_auth;
GRANT EXECUTE ON FUNCTION resolve_trust_access_token(text, text) TO toron_app, toron_auth;
GRANT EXECUTE ON FUNCTION get_trust_document_body(text, uuid, text) TO toron_app, toron_auth;
GRANT EXECUTE ON FUNCTION resolve_scim_token(text) TO toron_app, toron_auth;
