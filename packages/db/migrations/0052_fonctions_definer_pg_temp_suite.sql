-- ═══════════════════════════════════════════════════════════════════════
-- 0052 · Fonctions SECURITY DEFINER des migrations 0045 à 0047 :
--        pg_temp en dernier (même règle que 0040)
-- ═══════════════════════════════════════════════════════════════════════
-- Ces fonctions fixaient search_path = pg_catalog, public. Sans pg_temp
-- explicite, Postgres le parcourt en premier pour les tables, les vues et
-- les types. Aucun rôle runtime n'a le droit TEMPORARY (0040) : cette
-- seconde protection rétablit la défense en profondeur.
-- Droits d'exécution inchangés : déjà retirés à PUBLIC par 0045 et 0046.

ALTER FUNCTION list_public_sso_providers() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION resolve_sso_config(text, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION jit_provision_sso_membership(uuid, uuid, membership_role) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION get_public_trust_center(text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION submit_trust_access_request(text, text, text, text, text, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION resolve_trust_access_token(text, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION get_trust_document_body(text, uuid, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION resolve_scim_token(text) SET search_path = pg_catalog, public, pg_temp;

-- Retour arrière manuel :
-- ALTER FUNCTION list_public_sso_providers() SET search_path = pg_catalog, public;
-- ALTER FUNCTION resolve_sso_config(text, text) SET search_path = pg_catalog, public;
-- ALTER FUNCTION jit_provision_sso_membership(uuid, uuid, membership_role) SET search_path = pg_catalog, public;
-- ALTER FUNCTION get_public_trust_center(text) SET search_path = pg_catalog, public;
-- ALTER FUNCTION submit_trust_access_request(text, text, text, text, text, text) SET search_path = pg_catalog, public;
-- ALTER FUNCTION resolve_trust_access_token(text, text) SET search_path = pg_catalog, public;
-- ALTER FUNCTION get_trust_document_body(text, uuid, text) SET search_path = pg_catalog, public;
-- ALTER FUNCTION resolve_scim_token(text) SET search_path = pg_catalog, public;
