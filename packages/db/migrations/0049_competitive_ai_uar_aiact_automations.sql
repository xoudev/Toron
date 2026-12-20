-- Migration 0049 : Assistant IA local & RAG (Tori), Revues d'accès (UAR), Gouvernance EU AI Act / ISO 42001 & Automatisations GRC

-- 1. Configuration IA locale & RAG par organisation (Ollama / OpenAI-compatible local / Extractif souverain)
CREATE TABLE IF NOT EXISTS ai_configs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  enabled             boolean NOT NULL DEFAULT true,
  provider            text NOT NULL DEFAULT 'ollama' CHECK (provider IN ('ollama', 'openai_compat', 'extractive')),
  endpoint_url        text NOT NULL DEFAULT 'http://127.0.0.1:11434',
  model               text NOT NULL DEFAULT 'qwen2.5:1.5b',
  embedding_model     text NOT NULL DEFAULT '',
  temperature         numeric(3,2) NOT NULL DEFAULT 0.20 CHECK (temperature BETWEEN 0 AND 1),
  max_context_chunks  smallint NOT NULL DEFAULT 6 CHECK (max_context_chunks BETWEEN 2 AND 16),
  system_instructions text NOT NULL DEFAULT '',
  last_tested_at      timestamptz,
  last_test_ok        boolean,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- 2. Conversations persistantes de l'assistant Tori (scopées par tenant + utilisateur)
CREATE TABLE IF NOT EXISTS ai_conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL DEFAULT 'Nouvelle conversation' CHECK (length(btrim(title)) BETWEEN 1 AND 180),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversations_user_idx ON ai_conversations (tenant_id, user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  content         text NOT NULL,
  citations       jsonb NOT NULL DEFAULT '[]'::jsonb,
  engine_used     text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_messages_conv_idx ON ai_messages (tenant_id, conversation_id, created_at ASC);

-- 3. Revues d'accès utilisateurs (UAR : ISO 27001 A.5.18 / A.8.2, SOC 2 CC6.2, NIS 2, DORA)
CREATE TABLE IF NOT EXISTS access_review_campaigns (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title            text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 180),
  target_system    text NOT NULL CHECK (length(btrim(target_system)) BETWEEN 2 AND 140),
  reviewer_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  due_date         date,
  status           text NOT NULL DEFAULT 'ouverte' CHECK (status IN ('ouverte', 'cloturee')),
  sealed_evidence_id uuid REFERENCES evidences(id) ON DELETE SET NULL,
  closed_at        timestamptz,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS access_review_campaigns_idx ON access_review_campaigns (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS access_review_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  campaign_id     uuid NOT NULL REFERENCES access_review_campaigns(id) ON DELETE CASCADE,
  account_name    text NOT NULL CHECK (length(btrim(account_name)) BETWEEN 1 AND 160),
  account_email   text,
  privilege_level text NOT NULL DEFAULT 'Utilisateur',
  is_privileged   boolean NOT NULL DEFAULT false,
  last_login_at   text,
  decision        text NOT NULL DEFAULT 'en_attente' CHECK (decision IN ('en_attente', 'maintenu', 'reduire', 'revoquer')),
  justification   text,
  decided_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at      timestamptz,
  linked_action_id uuid REFERENCES actions(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS access_review_items_camp_idx ON access_review_items (tenant_id, campaign_id, is_privileged DESC, account_name);

-- 4. Registre des systèmes d'IA (EU AI Act Règlement UE 2024/1689 & ISO/IEC 42001)
CREATE TABLE IF NOT EXISTS ai_systems (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name                  text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 180),
  provider              text NOT NULL DEFAULT 'Interne',
  purpose               text NOT NULL DEFAULT '',
  domain                text NOT NULL DEFAULT 'autre',
  deployment_role       text NOT NULL DEFAULT 'deployer' CHECK (deployment_role IN ('deployer', 'provider', 'importer', 'distributor')),
  risk_level            text NOT NULL DEFAULT 'limite' CHECK (risk_level IN ('interdit', 'haut_risque', 'limite', 'minimal', 'gpai')),
  uses_personal_data    boolean NOT NULL DEFAULT false,
  human_oversight       text,
  transparency_notice   boolean NOT NULL DEFAULT false,
  fria_done             boolean NOT NULL DEFAULT false,
  technical_doc_ready   boolean NOT NULL DEFAULT false,
  status                text NOT NULL DEFAULT 'en_evaluation' CHECK (status IN ('en_evaluation', 'approuve', 'surveillance', 'suspendu')),
  owner_user_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  supplier_id           uuid REFERENCES suppliers(id) ON DELETE SET NULL,
  processing_id         uuid REFERENCES processing_activities(id) ON DELETE SET NULL,
  next_review_at        date,
  created_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_systems_tenant_idx ON ai_systems (tenant_id, created_at DESC);

-- 5. Moteur de règles d'automatisation GRC (Quand -> Alors) & historique d'exécutions
CREATE TABLE IF NOT EXISTS automation_rules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  trigger_kind    text NOT NULL CHECK (trigger_kind IN (
    'vuln_critical_open',
    'evidence_expiring_15d',
    'connector_drift',
    'nis2_incident_open',
    'supplier_insufficient',
    'access_review_revoke'
  )),
  action_kind     text NOT NULL CHECK (action_kind IN (
    'create_action_p1',
    'create_action_p2',
    'notify_managers',
    'send_webhook'
  )),
  webhook_format  text NOT NULL DEFAULT 'generic' CHECK (webhook_format IN ('generic', 'slack', 'teams', 'mattermost')),
  webhook_url     text,
  enabled         boolean NOT NULL DEFAULT true,
  last_run_at     timestamptz,
  run_count       integer NOT NULL DEFAULT 0,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_rules_tenant_idx ON automation_rules (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule_id       uuid NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  matched_count integer NOT NULL DEFAULT 0,
  actions_taken integer NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'noop', 'erreur')),
  summary       text NOT NULL DEFAULT '',
  executed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_runs_rule_idx ON automation_runs (tenant_id, executed_at DESC);

-- Triggers updated_at
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'ai_configs', 'ai_conversations',
    'access_review_campaigns', 'access_review_items',
    'ai_systems', 'automation_rules'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I_set_updated_at ON %I', tbl, tbl);
    EXECUTE format('CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', tbl, tbl);
  END LOOP;
END $$;

-- RLS stricte
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ai_configs', 'ai_conversations', 'ai_messages',
    'access_review_campaigns', 'access_review_items',
    'ai_systems', 'automation_rules', 'automation_runs'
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
  ai_configs, ai_conversations, ai_messages,
  access_review_campaigns, access_review_items,
  ai_systems, automation_rules, automation_runs
TO toron_app;
