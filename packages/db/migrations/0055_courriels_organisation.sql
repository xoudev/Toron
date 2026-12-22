-- ═══════════════════════════════════════════════════════════════════════
-- 0055 · E-mails d'organisation : invitations et récapitulatif hebdomadaire
-- ═══════════════════════════════════════════════════════════════════════
-- L'application ne choisit jamais le destinataire : la base le lit dans
-- l'invitation ou sur le compte du membre, dans l'organisation courante.

ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_kind_check,
  DROP CONSTRAINT email_outbox_scope,
  ADD COLUMN invitation_id uuid REFERENCES invitations(id) ON DELETE CASCADE,
  ADD CONSTRAINT email_outbox_kind_check
    CHECK (kind IN ('mot_de_passe_reinitialisation', 'mot_de_passe_modifie', 'invitation', 'rappel_echeances')),
  ADD CONSTRAINT email_outbox_scope
    CHECK ((tenant_id IS NULL) = (kind IN ('mot_de_passe_reinitialisation', 'mot_de_passe_modifie'))),
  ADD CONSTRAINT email_outbox_invitation
    CHECK ((invitation_id IS NOT NULL) = (kind = 'invitation'));
CREATE INDEX email_outbox_invitation_idx ON email_outbox (invitation_id, created_at DESC) WHERE invitation_id IS NOT NULL;
CREATE INDEX email_outbox_invite_quota_idx ON email_outbox (recipient, created_at DESC) WHERE kind = 'invitation';

-- L'écran des invitations montre si l'e-mail est parti : ces colonnes
-- seulement, sous la politique tenant_isolation. Ni adresse ni secret.
GRANT SELECT (tenant_id, invitation_id, status, created_at) ON email_outbox TO toron_app;

-- ── Invitation (toron_app, dans withTenant) ─────────────────────────────
-- Quotas reflétés par TENANT_EMAIL_QUOTAS dans packages/core.
CREATE FUNCTION enqueue_invitation_email(
  p_id uuid, p_invitation_id uuid, p_params jsonb, p_secret_box bytea, p_secret_key_id text, p_correlation_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  tenant  uuid := current_setting('app.tenant_id')::uuid;
  address text;
BEGIN
  SELECT lower(i.email) INTO address FROM public.invitations i
  WHERE i.id = p_invitation_id AND i.tenant_id = tenant
    AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now();
  IF address IS NULL THEN
    RAISE EXCEPTION 'invitation_introuvable' USING ERRCODE = '22023',
      HINT = 'Seule une invitation en attente de l''organisation courante peut être envoyée.';
  END IF;
  IF p_secret_box IS NULL OR p_secret_key_id IS NULL THEN
    RAISE EXCEPTION 'courriel_secret_requis' USING ERRCODE = '22023',
      HINT = 'L''e-mail d''invitation porte le jeton scellé de son lien.';
  END IF;

  -- Toujours dans cet ordre : organisation, puis adresse.
  PERFORM pg_advisory_xact_lock(hashtextextended('email_outbox:organisation:' || tenant::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('email_outbox:adresse:' || address, 0));

  IF (SELECT count(*) FROM public.email_outbox o
      WHERE o.kind = 'invitation' AND o.tenant_id = tenant AND o.recipient = address
        AND o.created_at > now() - interval '24 hours') >= 3
     -- Une même adresse ne se fait pas harceler depuis plusieurs organisations.
     OR (SELECT count(*) FROM public.email_outbox o
         WHERE o.kind = 'invitation' AND o.recipient = address AND o.created_at > now() - interval '24 hours') >= 6 THEN
    RETURN 'quota_destinataire';
  END IF;
  IF (SELECT count(*) FROM public.email_outbox o
      WHERE o.kind = 'invitation' AND o.tenant_id = tenant AND o.created_at > now() - interval '24 hours') >= 100 THEN
    RETURN 'quota_organisation';
  END IF;
  IF (SELECT count(*) FROM public.email_outbox o
      WHERE o.kind = 'invitation' AND o.created_at > now() - interval '1 hour') >= 300 THEN
    RETURN 'quota_global';
  END IF;

  INSERT INTO public.email_outbox (id, tenant_id, kind, invitation_id, recipient, params, secret_box, secret_key_id, expires_at, correlation_id)
  VALUES (p_id, tenant, 'invitation', p_invitation_id, address, coalesce(p_params, '{}'), p_secret_box, p_secret_key_id,
          now() + interval '24 hours', p_correlation_id);
  RETURN 'mis_en_file';
END
$$;

-- ── Récapitulatif hebdomadaire (toron_app, planificateur) ───────────────
CREATE FUNCTION enqueue_digest_email(p_id uuid, p_user_id uuid, p_params jsonb, p_correlation_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  tenant  uuid := current_setting('app.tenant_id')::uuid;
  address text;
BEGIN
  SELECT lower(u.email) INTO address
  FROM public.memberships m
  JOIN public.users u ON u.id = m.user_id
  JOIN public.tenants t ON t.id = m.tenant_id
  WHERE m.tenant_id = tenant AND m.user_id = p_user_id AND t.weekly_digest_enabled
    AND (m.expires_at IS NULL OR m.expires_at > now()) AND u.bootstrap_revoked_at IS NULL;
  IF address IS NULL THEN
    RETURN 'destinataire_absent';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('email_outbox:rappel:' || tenant::text || p_user_id::text, 0));
  -- Un seul par semaine, même si le planificateur repasse toutes les heures.
  IF EXISTS (SELECT 1 FROM public.email_outbox o
             WHERE o.kind = 'rappel_echeances' AND o.tenant_id = tenant AND o.user_id = p_user_id
               AND o.created_at > now() - interval '5 days') THEN
    RETURN 'deja_envoye';
  END IF;

  -- Sans service mail en marche (auto-hébergement sans relais), rien ne clôt les
  -- anciens récapitulatifs : le nouveau remplace celui qui a expiré.
  DELETE FROM public.email_outbox o
  WHERE o.kind = 'rappel_echeances' AND o.tenant_id = tenant AND o.user_id = p_user_id
    AND o.status = 'a_envoyer' AND o.expires_at < now();

  INSERT INTO public.email_outbox (id, tenant_id, kind, user_id, recipient, params, expires_at, correlation_id)
  VALUES (p_id, tenant, 'rappel_echeances', p_user_id, address, coalesce(p_params, '{}'), now() + interval '24 hours', p_correlation_id);
  RETURN 'mis_en_file';
END
$$;

REVOKE ALL ON FUNCTION enqueue_invitation_email(uuid, uuid, jsonb, bytea, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION enqueue_digest_email(uuid, uuid, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_invitation_email(uuid, uuid, jsonb, bytea, text, uuid) TO toron_app;
GRANT EXECUTE ON FUNCTION enqueue_digest_email(uuid, uuid, jsonb, uuid) TO toron_app;

-- Retour arrière manuel :
-- DROP FUNCTION enqueue_digest_email(uuid, uuid, jsonb, uuid);
-- DROP FUNCTION enqueue_invitation_email(uuid, uuid, jsonb, bytea, text, uuid);
-- REVOKE SELECT (tenant_id, invitation_id, status, created_at) ON email_outbox FROM toron_app;
-- DELETE FROM email_outbox WHERE tenant_id IS NOT NULL;
-- ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_invitation, DROP COLUMN invitation_id,
--   DROP CONSTRAINT email_outbox_kind_check,
--   ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN ('mot_de_passe_reinitialisation', 'mot_de_passe_modifie'));
