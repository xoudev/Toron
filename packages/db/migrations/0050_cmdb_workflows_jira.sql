-- Migration 0050 : CMDB / Asset Sync, Visual Workflows, Ticketing Jira/GitHub/Linear & Ollama qwen2.5:3b

-- 1. Sources de synchronisation automatique des actifs (CMDB, GitHub, GitLab, Entra ID, Cloudflare, CT, IaC)
CREATE TABLE IF NOT EXISTS asset_sync_sources (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN (
    'github_repos',
    'gitlab_projects',
    'entra_apps',
    'cloudflare_dns',
    'cmdb_rest',
    'ct_subdomains',
    'iac_import'
  )),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  target         text NOT NULL,
  secret_enc     text,
  config_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled        boolean NOT NULL DEFAULT true,
  last_synced_at timestamptz,
  last_status    text,
  last_summary   text,
  assets_synced  integer NOT NULL DEFAULT 0,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS asset_sync_sources_tenant_idx ON asset_sync_sources (tenant_id, created_at DESC);

-- 2. Colonnes de provenance externe sur le registre des actifs
ALTER TABLE assets
  ADD COLUMN IF NOT EXISTS external_source text,
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS assets_tenant_external_uidx
  ON assets (tenant_id, external_source, external_id)
  WHERE external_source IS NOT NULL AND external_id IS NOT NULL;

-- 3. Graphes visuels de workflows sur automation_rules + nouveaux declencheurs & actions
ALTER TABLE automation_rules
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS workflow_definition jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'automation_rules'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%trigger_kind%'
        OR pg_get_constraintdef(oid) ILIKE '%action_kind%'
      )
  LOOP
    EXECUTE format('ALTER TABLE automation_rules DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE automation_rules
  ADD CONSTRAINT automation_rules_trigger_kind_check CHECK (trigger_kind IN (
    'vuln_critical_open',
    'evidence_expiring_15d',
    'connector_drift',
    'nis2_incident_open',
    'supplier_insufficient',
    'access_review_revoke',
    'ai_system_high_risk_gap',
    'document_review_overdue'
  )),
  ADD CONSTRAINT automation_rules_action_kind_check CHECK (action_kind IN (
    'create_action_p1',
    'create_action_p2',
    'create_jira_ticket',
    'notify_managers',
    'send_webhook',
    'workflow'
  ));

-- 4. Integrations de ticketing externe (Jira Cloud/Server, GitHub Issues, Linear)
CREATE TABLE IF NOT EXISTS ticket_integrations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider       text NOT NULL CHECK (provider IN ('jira', 'github_issues', 'linear')),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  base_url       text NOT NULL,
  account_email  text,
  secret_enc     text,
  project_key    text NOT NULL,
  issue_type     text NOT NULL DEFAULT 'Task',
  default_labels text NOT NULL DEFAULT 'toron,grc',
  enabled        boolean NOT NULL DEFAULT true,
  last_tested_at timestamptz,
  last_test_ok   boolean,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ticket_integrations_tenant_idx ON ticket_integrations (tenant_id, provider, created_at DESC);

-- 5. Lien bidirectionnel de ticket externe sur le Plan d'action
ALTER TABLE actions
  ADD COLUMN IF NOT EXISTS external_ticket_provider text,
  ADD COLUMN IF NOT EXISTS external_ticket_key text,
  ADD COLUMN IF NOT EXISTS external_ticket_url text,
  ADD COLUMN IF NOT EXISTS external_ticket_status text,
  ADD COLUMN IF NOT EXISTS external_ticket_synced_at timestamptz;

-- 6. Mise a niveau du modele Ollama par defaut vers qwen2.5:3b
ALTER TABLE ai_configs
  ALTER COLUMN model SET DEFAULT 'qwen2.5:3b';

UPDATE ai_configs
  SET model = 'qwen2.5:3b'
  WHERE model = 'qwen2.5:1.5b';

-- 7. Triggers updated_at
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['asset_sync_sources', 'ticket_integrations']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I_set_updated_at ON %I', tbl, tbl);
    EXECUTE format('CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', tbl, tbl);
  END LOOP;
END $$;

-- 8. Isolation RLS stricte
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_sync_sources', 'ticket_integrations']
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
  asset_sync_sources,
  ticket_integrations
TO toron_app;
