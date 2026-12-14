-- ═══════════════════════════════════════════════════════════════════════
-- 0044 · Correctifs : search_path des fonctions DEFINER, module « vulnerabilites »
-- ═══════════════════════════════════════════════════════════════════════
-- - revoke_bootstrap_admins (0042) et resolve_api_key (0043) fixaient un
--   search_path sans pg_temp en dernier : règle de 0040 rétablie.
-- - Le module « vulnerabilites » existe côté application (packages/core)
--   mais la contrainte tenants_disabled_modules_known ne l'acceptait pas :
--   le désactiver échouait en base.

ALTER FUNCTION revoke_bootstrap_admins(boolean) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION resolve_api_key(text) SET search_path = pg_catalog, public, pg_temp;

ALTER TABLE tenants DROP CONSTRAINT tenants_disabled_modules_known;
ALTER TABLE tenants ADD CONSTRAINT tenants_disabled_modules_known CHECK (disabled_modules <@ ARRAY[
  'risques', 'ebios', 'vulnerabilites', 'incidents', 'actifs', 'audits', 'fournisseurs',
  'revue_direction', 'processus', 'non_conformites', 'derogations', 'sensibilisation', 'continuite', 'satisfaction'
]::text[]);

-- Retour arrière manuel :
-- ALTER TABLE tenants DROP CONSTRAINT tenants_disabled_modules_known, ADD CONSTRAINT tenants_disabled_modules_known
--   CHECK (disabled_modules <@ ARRAY['risques', 'ebios', 'incidents', 'actifs', 'audits', 'fournisseurs',
--          'revue_direction', 'processus', 'non_conformites', 'derogations', 'sensibilisation', 'continuite', 'satisfaction']::text[]);
-- ALTER FUNCTION revoke_bootstrap_admins(boolean) SET search_path = public, pg_temp;
-- ALTER FUNCTION resolve_api_key(text) SET search_path = pg_catalog, public;
