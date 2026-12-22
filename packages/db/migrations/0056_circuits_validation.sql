-- ═══════════════════════════════════════════════════════════════════════
-- 0056 · Circuits de validation des documents et des fiches processus
-- ═══════════════════════════════════════════════════════════════════════
-- Un circuit dit qui valide, étape par étape : pour un processus, pour un
-- type de document, ou par défaut. À la demande, les valideurs sont figés
-- dans approval_requests ; chaque décision est une preuve, en insertion
-- seule. Sans circuit, la règle par rôle d'avant continue de s'appliquer.

ALTER TABLE processes ADD CONSTRAINT processes_tenant_id_id_unique UNIQUE (tenant_id, id);
ALTER TABLE document_versions ADD CONSTRAINT document_versions_tenant_id_id_unique UNIQUE (tenant_id, id);

CREATE TABLE approval_circuits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  process_id         uuid,
  document_type      document_type,
  -- [{ label, rule, approvers: [{ kind: membre | pilote | role, … }] }], validé par packages/core.
  steps              jsonb NOT NULL,
  author_may_approve boolean NOT NULL DEFAULT false,
  updated_by         uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approval_circuits_target CHECK (process_id IS NULL OR document_type IS NULL),
  CONSTRAINT approval_circuits_steps CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) BETWEEN 1 AND 5),
  CONSTRAINT approval_circuits_process_fk FOREIGN KEY (tenant_id, process_id) REFERENCES processes (tenant_id, id) ON DELETE CASCADE,
  -- Un seul circuit par cible, y compris le circuit par défaut (deux NULL).
  CONSTRAINT approval_circuits_target_unique UNIQUE NULLS NOT DISTINCT (tenant_id, process_id, document_type)
);
CREATE TRIGGER approval_circuits_set_updated_at
  BEFORE UPDATE ON approval_circuits FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE approval_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  version_id    uuid,
  process_id    uuid,
  -- [{ label, rule, approverIds: [uuid] }] : les personnes, figées à la demande.
  steps         jsonb NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) BETWEEN 1 AND 5),
  status        text NOT NULL DEFAULT 'en_cours' CHECK (status IN ('en_cours', 'approuvee', 'refusee', 'retiree')),
  requested_by  uuid NOT NULL REFERENCES users(id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  CONSTRAINT approval_requests_object CHECK (num_nonnulls(version_id, process_id) = 1),
  CONSTRAINT approval_requests_closed CHECK ((status = 'en_cours') = (closed_at IS NULL)),
  CONSTRAINT approval_requests_tenant_id_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT approval_requests_version_fk FOREIGN KEY (tenant_id, version_id) REFERENCES document_versions (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT approval_requests_process_fk FOREIGN KEY (tenant_id, process_id) REFERENCES processes (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX approval_requests_open_version ON approval_requests (version_id) WHERE status = 'en_cours' AND version_id IS NOT NULL;
CREATE UNIQUE INDEX approval_requests_open_process ON approval_requests (process_id) WHERE status = 'en_cours' AND process_id IS NOT NULL;
CREATE INDEX approval_requests_version_idx ON approval_requests (version_id, requested_at DESC) WHERE version_id IS NOT NULL;
CREATE INDEX approval_requests_process_idx ON approval_requests (process_id, requested_at DESC) WHERE process_id IS NOT NULL;
CREATE INDEX approval_requests_open_idx ON approval_requests (tenant_id) WHERE status = 'en_cours';

CREATE TABLE approval_decisions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  request_id  uuid NOT NULL,
  step_index  smallint NOT NULL CHECK (step_index BETWEEN 0 AND 4),
  user_id     uuid NOT NULL REFERENCES users(id),
  decision    text NOT NULL CHECK (decision IN ('approuve', 'refuse')),
  comment     text CHECK (length(comment) <= 2000),
  decided_at  timestamptz NOT NULL DEFAULT now(),
  -- Un refus se motive : sans raison, l'auteur ne sait pas quoi reprendre.
  CONSTRAINT approval_decisions_reason CHECK (decision = 'approuve' OR length(btrim(coalesce(comment, ''))) > 0),
  CONSTRAINT approval_decisions_once UNIQUE (request_id, step_index, user_id),
  CONSTRAINT approval_decisions_request_fk FOREIGN KEY (tenant_id, request_id) REFERENCES approval_requests (tenant_id, id) ON DELETE CASCADE
);

-- ── Garde-fous en base ──────────────────────────────────────────────────

-- Seule une personne désignée à cette étape tranche, tant que la demande est ouverte.
CREATE FUNCTION approval_decisions_designated_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.approval_requests r
    WHERE r.id = NEW.request_id AND r.tenant_id = NEW.tenant_id AND r.status = 'en_cours'
      AND r.steps -> NEW.step_index::int -> 'approverIds' ? NEW.user_id::text
  ) THEN
    RAISE EXCEPTION 'valideur_non_designe'
      USING HINT = 'Seul un valideur désigné à cette étape peut se prononcer sur une demande ouverte.';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER approval_decisions_check
  BEFORE INSERT ON approval_decisions FOR EACH ROW EXECUTE FUNCTION approval_decisions_designated_only();

-- Une demande tranchée ne se rouvre pas : on en fait une nouvelle.
CREATE FUNCTION approval_requests_freeze_closed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'en_cours' THEN
    RAISE EXCEPTION 'demande_validation_close' USING HINT = 'Soumettez à nouveau : une demande tranchée ne se modifie pas.';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER approval_requests_freeze
  BEFORE UPDATE ON approval_requests FOR EACH ROW EXECUTE FUNCTION approval_requests_freeze_closed();

-- Ce qui est validé est ce qui est publié : contenu figé, publication impossible pendant la demande.
CREATE FUNCTION document_versions_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.status = 'publie' OR NEW.body IS DISTINCT FROM OLD.body OR NEW.content IS DISTINCT FROM OLD.content
      OR NEW.file_ref IS DISTINCT FROM OLD.file_ref)
     AND EXISTS (SELECT 1 FROM public.approval_requests r WHERE r.version_id = NEW.id AND r.status = 'en_cours') THEN
    RAISE EXCEPTION 'validation_en_cours' USING HINT = 'Cette version est en cours de validation : retirez la demande pour la modifier.';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_versions_approval
  BEFORE UPDATE ON document_versions FOR EACH ROW EXECUTE FUNCTION document_versions_approval_guard();

-- Les indicateurs (kpis) restent modifiables : ce sont des mesures, pas la définition du processus.
CREATE FUNCTION processes_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.workflow IN ('approuve', 'publie')
      OR (NEW.name, NEW.family, NEW.version, NEW.pilot_user_id, NEW.sipoc, NEW.covered_requirements, NEW.interactions)
         IS DISTINCT FROM (OLD.name, OLD.family, OLD.version, OLD.pilot_user_id, OLD.sipoc, OLD.covered_requirements, OLD.interactions))
     AND EXISTS (SELECT 1 FROM public.approval_requests r WHERE r.process_id = NEW.id AND r.status = 'en_cours') THEN
    RAISE EXCEPTION 'validation_en_cours' USING HINT = 'Cette fiche est en cours de validation : retirez la demande pour la modifier.';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER processes_approval
  BEFORE UPDATE ON processes FOR EACH ROW EXECUTE FUNCTION processes_approval_guard();

-- ── RLS et droits ───────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_circuits', 'approval_requests', 'approval_decisions']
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
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON approval_circuits TO toron_app;
GRANT SELECT, INSERT ON approval_requests TO toron_app;
GRANT UPDATE (status, closed_at) ON approval_requests TO toron_app;
GRANT SELECT, INSERT ON approval_decisions TO toron_app;

-- ── Notifications : une validation attendue, une décision rendue ────────
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('assignation', 'decision', 'reponse', 'validation'));
ALTER TABLE notifications DROP CONSTRAINT notifications_subject_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_subject_check
  CHECK (subject IN ('action', 'risque', 'obligation', 'fournisseur', 'traitement', 'derogation', 'controle', 'activite', 'exercice', 'document', 'processus'));

-- Retour arrière manuel (les versions en cours de validation restent « en_revue ») :
-- DELETE FROM notifications WHERE kind = 'validation' OR subject IN ('document', 'processus');
-- ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check,
--   ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('assignation', 'decision', 'reponse'));
-- ALTER TABLE notifications DROP CONSTRAINT notifications_subject_check, ADD CONSTRAINT notifications_subject_check
--   CHECK (subject IN ('action', 'risque', 'obligation', 'fournisseur', 'traitement', 'derogation', 'controle', 'activite', 'exercice'));
-- DROP TRIGGER processes_approval ON processes;
-- DROP TRIGGER document_versions_approval ON document_versions;
-- DROP TABLE approval_decisions, approval_requests, approval_circuits;
-- DROP FUNCTION approval_decisions_designated_only(), approval_requests_freeze_closed(), document_versions_approval_guard(), processes_approval_guard();
-- ALTER TABLE document_versions DROP CONSTRAINT document_versions_tenant_id_id_unique;
-- ALTER TABLE processes DROP CONSTRAINT processes_tenant_id_id_unique;
