'use client';

import { MEMBERSHIP_ROLE_LABEL, accessLabel, totpRequired } from '@toron/core';
import type { CustomRoleRow, OrganisationProfile, TenantMemberDetail } from '@toron/db';

import { memberAccess } from '@/lib/member-access';

import type { Viewer } from './parametres-client';
import type { InfraIntegrationsStatus } from './section-integrations';

export function SectionSecurite({
  slug,
  viewer,
  members,
  customRoles,
  profile,
  infra,
}: {
  slug: string;
  viewer: Viewer;
  members: TenantMemberDetail[];
  customRoles: CustomRoleRow[];
  profile: OrganisationProfile;
  infra: InfraIntegrationsStatus;
}) {
  const requiredWithout = members.filter((m) => totpRequired(memberAccess(m, customRoles)) && !m.twoFactorEnabled);
  const withTotp = members.filter((m) => m.twoFactorEnabled).length;

  return (
    <>
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Double authentification (TOTP)</h2>
            <p className="hint">
              Obligatoire pour les rôles Propriétaire, Direction et RSSI, et pour tout rôle personnalisé
              qui configure l’organisation ; recommandée pour tous. Un membre concerné sans TOTP voit son accès à l’organisation bloqué jusqu’à l’activation.
            </p>
          </div>
          {viewer.twoFactorEnabled ? <span className="pill pill--ok">Activée sur votre compte</span> : viewer.viaSso ? null : <a className="btn btn-primary btn-sm" href="/securite/2fa">Activer sur mon compte</a>}
        </div>
        <dl className="settings-kv">
          <dt>Membres protégés</dt><dd className="mono">{withTotp} / {members.length}</dd>
          <dt>Rôles à TOTP obligatoire</dt><dd>{MEMBERSHIP_ROLE_LABEL.owner}, {MEMBERSHIP_ROLE_LABEL.direction}, {MEMBERSHIP_ROLE_LABEL.rssi}{customRoles.filter((r) => totpRequired({ role: 'lecteur', custom: r })).map((r) => `, ${r.name}`)}</dd>
          <dt>Accès bloqués faute de TOTP</dt>
          <dd>{requiredWithout.length === 0 ? <span className="pill pill--ok">Aucun</span> : requiredWithout.map((m) => `${m.name || m.email} (${accessLabel(memberAccess(m, customRoles))})`).join(', ')}</dd>
        </dl>
      </article>

      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Mots de passe et sessions</h2>
            <p className="hint">Règles appliquées à tous les comptes de la plateforme.</p>
          </div>
        </div>
        <dl className="settings-kv">
          <dt>Longueur minimale</dt><dd>12 caractères</dd>
          <dt>Stockage</dt><dd>Hachage Argon2id, jamais en clair ni réversible</dd>
          <dt>Réinitialisation</dt><dd>Lien par e-mail à usage unique, valable 30 minutes ; sessions fermées ; double authentification maintenue</dd>
          <dt>Cookies de session</dt><dd>HttpOnly, Secure, SameSite : invalidés à la déconnexion</dd>
          <dt>Limitation de débit</dt><dd>Tentatives de connexion plafonnées par adresse IP</dd>
          <dt>En-têtes web</dt><dd>CSP stricte à nonce, HSTS, protection contre le cadrage et le reniflage de type</dd>
        </dl>
      </article>

      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Isolation et hébergement</h2>
            <p className="hint">Ce que l’architecture garantit à votre organisation, indépendamment de la configuration.</p>
          </div>
        </div>
        <dl className="settings-kv">
          <dt>Isolation des données</dt><dd>Politiques de sécurité au niveau des lignes (RLS) PostgreSQL : chaque requête est confinée à votre organisation</dd>
          <dt>Région</dt><dd>{profile.region === 'eu-fr' ? 'Union européenne · France' : profile.region}</dd>
          <dt>Sous-traitants hors UE</dt><dd>Aucun</dd>
          <dt>Journal d’audit</dt><dd>Écriture seule, horodaté, sans aucune fonction d’effacement : chaque entrée chaînée à la précédente par empreinte SHA-256, vérifiable depuis le journal</dd>
          <dt>Identifiants</dt><dd>UUID partout : aucun identifiant séquentiel exposé</dd>
        </dl>
      </article>

      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Authentification unique (SSO · OIDC)</h2>
            <p className="hint">
              {infra.oidcEnabled
                ? `La fédération OpenID Connect est active avec ${infra.oidcProviderName ?? 'votre fournisseur d’identité'}. Les utilisateurs peuvent se connecter depuis la page de connexion via le bouton SSO.`
                : 'Fédérez votre annuaire d’entreprise (Entra ID, Keycloak, Okta, Authentik, Google Workspace) via OpenID Connect en renseignant les variables OIDC de votre déploiement.'}
            </p>
          </div>
          <div className="row-actions">
            {infra.oidcEnabled ? (
              <span className="pill pill--ok">Actif · {infra.oidcProviderName ?? 'OIDC'}</span>
            ) : (
              <span className="pill pill--muted">Non configuré</span>
            )}
            <a className="btn btn-ghost btn-sm" href={`/t/${slug}/parametres?section=integrations`}>
              Intégrations & API
            </a>
          </div>
        </div>
      </article>
    </>
  );
}
