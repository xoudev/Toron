-- ═══════════════════════════════════════════════════════════════════════
-- 0053 · Planificateur : travaux périodiques par organisation
-- ═══════════════════════════════════════════════════════════════════════
-- Le worker lisait la liste des organisations avec le rôle applicatif, hors
-- contexte : la RLS la refuse, donc aucun travail périodique n'était
-- exécuté. claim_due_tenant réclame à la place une organisation à la fois,
-- sur le modèle de claim_next_export (0005) : elle ne rend qu'un
-- identifiant, et le worker poursuit dans withTenant.

CREATE TABLE scheduler_claims (
  job        text NOT NULL CHECK (job IN ('instantane', 'connecteurs', 'automatisations', 'rappels')),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job, tenant_id)
);
-- Aucun droit de table : seule la fonction ci-dessous y accède.
ALTER TABLE scheduler_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON scheduler_claims FOR ALL TO toron_app
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- Rend l'organisation la plus en retard pour ce travail, ou NULL. Les
-- périodes sont fixées ici : l'appelant ne peut pas les raccourcir. Un
-- travail réclamé puis interrompu est repris à la période suivante.
CREATE FUNCTION claim_due_tenant(p_job text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  period interval;
  due    uuid;
BEGIN
  period := CASE p_job
    WHEN 'instantane'      THEN interval '6 hours'
    WHEN 'connecteurs'     THEN interval '15 minutes'
    WHEN 'automatisations' THEN interval '1 hour'
    WHEN 'rappels'         THEN interval '1 hour'
  END;
  IF period IS NULL THEN
    RAISE EXCEPTION 'travail_inconnu' USING ERRCODE = '22023',
      HINT = 'Travaux admis : instantane, connecteurs, automatisations, rappels.';
  END IF;

  -- Deux workers ne réclament pas la même organisation.
  PERFORM pg_advisory_xact_lock(hashtextextended('scheduler:' || p_job, 0));

  SELECT t.id INTO due
  FROM public.tenants t
  LEFT JOIN public.scheduler_claims c ON c.job = p_job AND c.tenant_id = t.id
  WHERE c.claimed_at IS NULL OR c.claimed_at <= now() - period
  ORDER BY c.claimed_at NULLS FIRST, t.id
  LIMIT 1;

  IF due IS NOT NULL THEN
    INSERT INTO public.scheduler_claims (job, tenant_id) VALUES (p_job, due)
    ON CONFLICT (job, tenant_id) DO UPDATE SET claimed_at = now();
  END IF;
  RETURN due;
END
$$;
REVOKE ALL ON FUNCTION claim_due_tenant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_due_tenant(text) TO toron_app;

-- ── Automatisations : ce qui a déjà été traité ──────────────────────────
-- Une règle planifiée repasse toutes les heures sur les mêmes éléments.
-- Chaque étape réussie est notée par élément ; la ligne disparaît quand
-- l'élément sort du déclencheur, ce qui réarme la règle.
CREATE TABLE automation_deliveries (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule_id      uuid NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  step_key     text NOT NULL CHECK (length(step_key) <= 100),
  item_id      uuid NOT NULL,
  -- Action créée pour cet élément : une étape « ticket » suivante s'y rattache.
  action_id    uuid REFERENCES actions(id) ON DELETE SET NULL,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, step_key, item_id)
);
ALTER TABLE automation_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON automation_deliveries FOR ALL TO toron_app
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON automation_deliveries TO toron_app;

-- Retour arrière manuel :
-- DROP TABLE automation_deliveries;
-- DROP FUNCTION claim_due_tenant(text);
-- DROP TABLE scheduler_claims;
