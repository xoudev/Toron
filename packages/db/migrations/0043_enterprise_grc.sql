-- ═══════════════════════════════════════════════════════════════════════
-- 0043 · Socle Entreprise SMSI / GRC / RSSI complet
-- ═══════════════════════════════════════════════════════════════════════
-- Ajoute en une migration cohérente et isolée par RLS :
--   1. Workflow d'approbation documentaire (brouillon -> en_revue -> publie)
--   2. Module Vulnérabilités, Pentests & Remédiation (CVSS + SLA)
--   3. RGPD opérationnel : AIPD / DPIA (Art. 35) & DSAR (Art. 15-22)
--   4. Intégrations entreprise : Clés API REST (hachées SHA-256) & Webhooks HMAC

-- 1. Extensions d'énumérations
ALTER TYPE document_version_status ADD VALUE IF NOT EXISTS 'en_revue';
ALTER TYPE action_origin ADD VALUE IF NOT EXISTS 'vulnerability';

-- 2. Workflow d'approbation sur document_versions (ISO 27001 §7.5)
ALTER TABLE document_versions
  ADD COLUMN IF NOT EXISTS submitted_by     uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS submitted_at     timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by      uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS approved_at      timestamptz,
  ADD COLUMN IF NOT EXISTS approval_comment text CHECK (approval_comment IS NULL OR length(approval_comment) <= 2000);

-- 3. Vulnérabilités, tests d'intrusion et remédiation
CREATE TABLE vulnerabilities (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  title             text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 240),
  source            text NOT NULL DEFAULT 'pentest'
                    CHECK (source IN ('pentest', 'scan', 'audit_code', 'bug_bounty', 'cti', 'fournisseur')),
  campaign_name     text CHECK (campaign_name IS NULL OR length(campaign_name) <= 160),
  cve_id            text CHECK (cve_id IS NULL OR length(cve_id) <= 40),
  cvss_score        numeric(3,1) CHECK (cvss_score IS NULL OR (cvss_score >= 0 AND cvss_score <= 10)),
  severity          text NOT NULL DEFAULT 'moyenne'
                    CHECK (severity IN ('critique', 'elevee', 'moyenne', 'faible', 'info')),
  status            text NOT NULL DEFAULT 'ouverte'
                    CHECK (status IN ('ouverte', 'en_cours', 'retest', 'corrigee', 'acceptee', 'faux_positif')),
  detected_at       date NOT NULL DEFAULT CURRENT_DATE,
  due_date          date,
  remediated_at     date,
  affected_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  linked_risk_id    uuid REFERENCES risks(id) ON DELETE SET NULL,
  linked_action_id  uuid REFERENCES actions(id) ON DELETE SET NULL,
  owner_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  description       text CHECK (description IS NULL OR length(description) <= 4000),
  remediation_notes text CHECK (remediation_notes IS NULL OR length(remediation_notes) <= 4000),
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vulnerabilities_tenant_idx ON vulnerabilities (tenant_id, status, severity, due_date);
CREATE TRIGGER vulnerabilities_set_updated_at
  BEFORE UPDATE ON vulnerabilities FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 4. AIPD / DPIA (Art. 35 RGPD)
CREATE TABLE dpia_assessments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  processing_id       uuid REFERENCES processing_activities(id) ON DELETE SET NULL,
  title               text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 240),
  status              text NOT NULL DEFAULT 'brouillon'
                      CHECK (status IN ('brouillon', 'en_revue_dpo', 'validee', 'a_revoir')),
  necessity_summary   text CHECK (necessity_summary IS NULL OR length(necessity_summary) <= 4000),
  risks_summary       text CHECK (risks_summary IS NULL OR length(risks_summary) <= 4000),
  mitigation_measures text CHECK (mitigation_measures IS NULL OR length(mitigation_measures) <= 4000),
  residual_risk       text NOT NULL DEFAULT 'modere'
                      CHECK (residual_risk IN ('faible', 'modere', 'eleve', 'inacceptable')),
  dpo_opinion         text CHECK (dpo_opinion IS NULL OR length(dpo_opinion) <= 2000),
  reviewer_user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  validated_at        date,
  next_review_at      date,
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dpia_assessments_tenant_idx ON dpia_assessments (tenant_id, status, updated_at DESC);
CREATE TRIGGER dpia_assessments_set_updated_at
  BEFORE UPDATE ON dpia_assessments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Demandes d'exercice de droits RGPD (DSAR Art. 15-22, délai 30 jours)
CREATE TABLE dsar_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  reference         text NOT NULL CHECK (length(btrim(reference)) BETWEEN 2 AND 60),
  requester_label   text NOT NULL CHECK (length(btrim(requester_label)) BETWEEN 2 AND 180),
  right_type        text NOT NULL
                    CHECK (right_type IN ('acces', 'rectification', 'effacement', 'limitation', 'portabilite', 'opposition')),
  received_at       date NOT NULL DEFAULT CURRENT_DATE,
  due_at            date NOT NULL,
  extended_due_at   date,
  status            text NOT NULL DEFAULT 'recue'
                    CHECK (status IN ('recue', 'en_cours', 'cloturee', 'refusee')),
  identity_verified boolean NOT NULL DEFAULT false,
  owner_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  response_summary  text CHECK (response_summary IS NULL OR length(response_summary) <= 4000),
  closed_at         date,
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dsar_requests_tenant_idx ON dsar_requests (tenant_id, status, due_at);
CREATE TRIGGER dsar_requests_set_updated_at
  BEFORE UPDATE ON dsar_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 6. Clés API REST (empreinte SHA-256 uniquement — jamais stockée en clair)
CREATE TABLE api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  key_prefix   text NOT NULL CHECK (length(key_prefix) BETWEEN 8 AND 24),
  key_hash     text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  scopes       text[] NOT NULL DEFAULT ARRAY['read:all'],
  last_used_at timestamptz,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_keys_tenant_idx ON api_keys (tenant_id, created_at DESC);

-- 7. Webhooks sortants signés HMAC-SHA256 & journal de livraison
CREATE TABLE webhooks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  url        text NOT NULL CHECK (length(btrim(url)) BETWEEN 8 AND 1000),
  secret     text NOT NULL CHECK (length(secret) >= 24),
  events     text[] NOT NULL DEFAULT ARRAY['incident.created', 'vulnerability.critical'],
  active     boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhooks_tenant_idx ON webhooks (tenant_id, active);
CREATE TRIGGER webhooks_set_updated_at
  BEFORE UPDATE ON webhooks FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE webhook_deliveries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  webhook_id    uuid NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event         text NOT NULL,
  status_code   integer,
  ok            boolean NOT NULL DEFAULT false,
  error_message text CHECK (error_message IS NULL OR length(error_message) <= 500),
  delivered_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_deliveries_hook_idx ON webhook_deliveries (tenant_id, webhook_id, delivered_at DESC);

-- ── RLS stricte sur toutes les nouvelles tables ─────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'vulnerabilities',
    'dpia_assessments',
    'dsar_requests',
    'api_keys',
    'webhooks',
    'webhook_deliveries'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO toron_app
         USING (tenant_id = current_setting(''app.tenant_id'')::uuid)
         WITH CHECK (tenant_id = current_setting(''app.tenant_id'')::uuid)',
      t
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON vulnerabilities, dpia_assessments, dsar_requests, api_keys, webhooks TO toron_app;
GRANT SELECT, INSERT, DELETE ON webhook_deliveries TO toron_app;

-- Résolution sécurisée d'une clé API Bearer par empreinte SHA-256 exacte.
-- Permet au routeur /api/v1/* d'identifier le tenant autorisé avant d'ouvrir
-- une transaction RLS classique withTenant(), sans jamais exposer api_keys
-- entre tenants.
CREATE OR REPLACE FUNCTION resolve_api_key(p_key_hash text)
RETURNS TABLE (
  key_id     uuid,
  tenant_id  uuid,
  key_name   text,
  scopes     text[],
  created_by uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_key_hash IS NULL OR p_key_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE api_keys k
     SET last_used_at = now()
   WHERE k.key_hash = p_key_hash
     AND k.revoked_at IS NULL
     AND (k.expires_at IS NULL OR k.expires_at > now())
  RETURNING k.id, k.tenant_id, k.name, k.scopes, k.created_by;
END;
$$;

REVOKE ALL ON FUNCTION resolve_api_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_api_key(text) TO toron_app;
