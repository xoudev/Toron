-- ═══════════════════════════════════════════════════════════════════════
-- 0054 · Rôles personnalisés attribuables, portée des sessions SSO
-- ═══════════════════════════════════════════════════════════════════════

-- 1. Attribution d'un rôle personnalisé à un membre ou à une invitation.
--    La clé étrangère porte sur (tenant_id, id) : un rôle d'une autre
--    organisation ne peut pas être attribué, même avec un identifiant deviné.
--    Le rôle système d'un membre à rôle personnalisé vaut toujours
--    « lecteur » : un contrôle qui l'ignorerait refuse au lieu d'accorder.
ALTER TABLE custom_roles
  ADD CONSTRAINT custom_roles_tenant_id_id_unique UNIQUE (tenant_id, id);

ALTER TABLE memberships
  ADD COLUMN custom_role_id uuid,
  ADD CONSTRAINT memberships_custom_role_fk
    FOREIGN KEY (tenant_id, custom_role_id) REFERENCES custom_roles (tenant_id, id),
  ADD CONSTRAINT memberships_custom_role_base
    CHECK (custom_role_id IS NULL OR role = 'lecteur');
CREATE INDEX memberships_custom_role_idx ON memberships (custom_role_id) WHERE custom_role_id IS NOT NULL;

-- Une invitation en attente ne retient pas un rôle supprimé : elle retombe
-- sur « lecteur », le moins de droits.
ALTER TABLE invitations
  ADD COLUMN custom_role_id uuid,
  ADD CONSTRAINT invitations_custom_role_fk
    FOREIGN KEY (tenant_id, custom_role_id) REFERENCES custom_roles (tenant_id, id)
    ON DELETE SET NULL (custom_role_id),
  ADD CONSTRAINT invitations_custom_role_base
    CHECK (custom_role_id IS NULL OR role = 'lecteur');
CREATE INDEX invitations_custom_role_idx ON invitations (custom_role_id) WHERE custom_role_id IS NOT NULL;

-- Le rôle d'identité résout les droits d'un membre à chaque requête, avant
-- tout contexte tenant : lecture seule des droits, sans la description.
GRANT SELECT (id, tenant_id, name, permissions) ON custom_roles TO toron_auth;
CREATE POLICY custom_roles_auth_select ON custom_roles FOR SELECT TO toron_auth USING (true);

-- 2. Portée d'une session ouverte par le SSO d'une organisation : elle ne
--    vaut que pour cette organisation. NULL : session du compte entier.
ALTER TABLE sessions
  ADD COLUMN sso_tenant_id uuid REFERENCES tenants (id) ON DELETE CASCADE;
CREATE INDEX sessions_sso_tenant_idx ON sessions (sso_tenant_id) WHERE sso_tenant_id IS NOT NULL;

-- Les sessions SSO ouvertes avant cette migration n'ont pas de portée
-- connue : leurs titulaires se reconnectent.
DELETE FROM sessions WHERE user_agent = 'oidc-sso';

-- Retour arrière (manuel) :
--   ALTER TABLE sessions DROP COLUMN sso_tenant_id;
--   DROP POLICY custom_roles_auth_select ON custom_roles;
--   REVOKE SELECT (id, tenant_id, name, permissions) ON custom_roles FROM toron_auth;
--   ALTER TABLE invitations DROP COLUMN custom_role_id;
--   ALTER TABLE memberships DROP COLUMN custom_role_id;
--   ALTER TABLE custom_roles DROP CONSTRAINT custom_roles_tenant_id_id_unique;
-- Les membres à rôle personnalisé redeviennent « lecteur ».
