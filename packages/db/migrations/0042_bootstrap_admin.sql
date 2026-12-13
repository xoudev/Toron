-- 0042 · Compte administrateur temporaire d'installation (auto-hébergement)
-- Aucun compte par défaut n'est inséré ici : l'installateur crée un compte
-- bootstrap à mot de passe aléatoire unique, voué à être révoqué dès qu'un
-- premier vrai Propriétaire est configuré.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_bootstrap boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bootstrap_revoked_at timestamptz;

-- Révoque définitivement les comptes bootstrap actifs :
--   - refuse si aucun vrai Propriétaire (non bootstrap) n'existe (sauf allow_force) ;
--   - supprime sessions, comptes (mots de passe), 2FA, vérifications et appartenances ;
--   - supprime la ligne users si aucune trace historique (audit_log/invitations) ne la
--     référence, sinon la neutralise définitivement pour préserver la chaîne d'audit.
CREATE OR REPLACE FUNCTION revoke_bootstrap_admins(allow_force boolean DEFAULT false)
RETURNS TABLE(outcome text, revoked_count integer, real_owner_count integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_real_owners integer;
  v_count       integer := 0;
  v_uid         uuid;
BEGIN
  SELECT count(DISTINCT m.user_id)::integer
    INTO v_real_owners
    FROM memberships m
    JOIN users u ON u.id = m.user_id
   WHERE m.role = 'owner'
     AND u.is_bootstrap = false
     AND u.bootstrap_revoked_at IS NULL;

  IF NOT EXISTS (SELECT 1 FROM users WHERE is_bootstrap = true) THEN
    RETURN QUERY SELECT 'aucun'::text, 0, v_real_owners;
    RETURN;
  END IF;

  IF NOT allow_force AND v_real_owners = 0 THEN
    RETURN QUERY SELECT 'proprietaire_requis'::text, 0, v_real_owners;
    RETURN;
  END IF;

  FOR v_uid IN SELECT id FROM users WHERE is_bootstrap = true LOOP
    DELETE FROM sessions      WHERE user_id = v_uid;
    DELETE FROM accounts      WHERE user_id = v_uid;
    DELETE FROM two_factors   WHERE user_id = v_uid;
    DELETE FROM memberships   WHERE user_id = v_uid;

    BEGIN
      DELETE FROM users WHERE id = v_uid;
    EXCEPTION WHEN foreign_key_violation THEN
      UPDATE users
         SET is_bootstrap         = false,
             bootstrap_revoked_at = now(),
             email                = 'revoked-bootstrap-' || v_uid::text || '@revoked.invalid',
             name                 = 'Admin temporaire (révoqué)',
             email_verified       = false,
             two_factor_enabled   = false,
             updated_at           = now()
       WHERE id = v_uid;
    END;

    v_count := v_count + 1;
  END LOOP;

  RETURN QUERY SELECT 'revoque'::text, v_count, v_real_owners;
END;
$$;

REVOKE ALL ON FUNCTION revoke_bootstrap_admins(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION revoke_bootstrap_admins(boolean) TO toron_auth;
