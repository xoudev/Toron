-- 0047 : Correction du nom de colonne suppliers.services dans get_public_trust_center()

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

REVOKE ALL ON FUNCTION get_public_trust_center(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_trust_center(text) TO toron_app, toron_auth;
