-- Migration 0048 : Charte documentaire unifiée par organisation + modèles de questionnaires réutilisables

-- 1. Charte documentaire par défaut sur l'organisation (police, mise en page, marges, logo, couleurs)
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS doc_style_config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Templates personnalisés sur les demandes fournisseurs envoyées par lien public
ALTER TABLE supplier_requests
  ADD COLUMN IF NOT EXISTS template_title text,
  ADD COLUMN IF NOT EXISTS custom_questions jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 3. Bibliothèque de modèles de questionnaires créables par l'entreprise (RLS stricte)
CREATE TABLE IF NOT EXISTS questionnaire_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  category    text NOT NULL DEFAULT 'Sécurité',
  description text NOT NULL DEFAULT '',
  questions   jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS questionnaire_templates_tenant_idx
  ON questionnaire_templates (tenant_id, created_at DESC);

DROP TRIGGER IF EXISTS questionnaire_templates_set_updated_at ON questionnaire_templates;
CREATE TRIGGER questionnaire_templates_set_updated_at
  BEFORE UPDATE ON questionnaire_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE questionnaire_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE questionnaire_templates FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON questionnaire_templates;
CREATE POLICY tenant_isolation ON questionnaire_templates FOR ALL TO toron_app
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON questionnaire_templates TO toron_app;
