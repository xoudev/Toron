import { INVITATION_STATE_LABEL, MEMBERSHIP_ROLE_PURPOSE, accessLabel, totpRequired } from '@toron/core';
import { acceptInvitation, previewInvitation } from '@toron/db';
import { BrandMark } from '@toron/ui';
import { redirect } from 'next/navigation';

import { AccountSessionRequired } from '@/components/account-session-required';
import { SignOutButton } from '@/components/sign-out-button';
import { authDb } from '@/lib/db';
import { getSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

/**
 * Lien d'invitation. Sans session, l'utilisateur se connecte ou crée son
 * compte puis revient ici ; avec session, l'appartenance est créée si
 * l'adresse correspond, et l'organisation s'ouvre.
 */
export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const suite = `/invitations/${encodeURIComponent(token)}`;
  const session = await getSession();
  // Accepter engage le compte : une session limitée à une organisation ne suffit pas.
  if (session?.session.ssoTenantId) return <AccountSessionRequired title="Rejoindre une organisation" suite={suite} />;

  if (!session) {
    const preview = TOKEN_RE.test(token) ? await previewInvitation(authDb().db, token) : null;
    if (!preview || preview.state !== 'en_attente') {
      return (
        <main className="auth-page">
          <div className="auth-card">
            <span className="org-brand"><BrandMark size={22} /><b>toron</b></span>
            <h1>Invitation inutilisable</h1>
            <p role="alert">
              {!preview
                ? 'Lien d’invitation inconnu ou incomplet : ouvrez le lien tel qu’il vous a été transmis, ou demandez-en un nouveau.'
                : preview.state === 'acceptee'
                  ? `Cette invitation a déjà été utilisée : connectez-vous pour ouvrir ${preview.tenantName}.`
                  : `Cette invitation est ${INVITATION_STATE_LABEL[preview.state].toLowerCase()} : demandez un nouveau lien à ${preview.tenantName}.`}
            </p>
            <p className="auth-alt"><a href="/connexion">Se connecter</a></p>
          </div>
        </main>
      );
    }
    const access = { role: preview.role, custom: preview.customRole };
    return (
      <main className="auth-page">
        <div className="auth-card">
          <span className="org-brand"><BrandMark size={22} /><b>toron</b></span>
          <h1>{preview.tenantName} vous invite sur Toron</h1>
          <p>
            Rôle proposé : <b>{accessLabel(access)}</b>
            {preview.customRole ? ', un rôle défini par cette organisation.' : <> : {MEMBERSHIP_ROLE_PURPOSE[preview.role]}</>}
          </p>
          {totpRequired(access) ? (
            <p>
              Ce rôle exige la double authentification : gardez à portée de main une application
              d’authentification sur votre téléphone, elle vous sera demandée à la première ouverture.
            </p>
          ) : null}
          <p>
            L’invitation est réservée à l’adresse <b>{preview.maskedEmail}</b> : connectez-vous avec
            ce compte, ou créez-le avec cette adresse. Vous reviendrez ensuite automatiquement ici.
          </p>
          <a className="btn btn-primary" href={`/connexion?suite=${encodeURIComponent(suite)}`}>Se connecter</a>
          <p className="auth-alt">
            Pas encore de compte ? <a href={`/inscription?suite=${encodeURIComponent(suite)}`}>Créer un compte</a>
          </p>
        </div>
      </main>
    );
  }

  const result = TOKEN_RE.test(token)
    ? await acceptInvitation(authDb().db, { token, userId: session.user.id, sessionEmail: session.user.email })
    : { ok: false as const, reason: 'Lien d’invitation incomplet : ouvrez le lien tel qu’il vous a été transmis.' };

  if (result.ok) redirect(`/t/${result.tenantSlug}`);

  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="org-brand"><BrandMark size={22} /><b>toron</b></span>
        <h1>Invitation inutilisable</h1>
        <p role="alert">{result.reason}</p>
        <p className="auth-alt">
          Vous êtes connecté en tant que <b>{session.user.email}</b>.
        </p>
        <SignOutButton
          className="btn btn-primary"
          label="Changer de compte"
          redirectTo={`/connexion?suite=${encodeURIComponent(suite)}`}
        />
        <p className="auth-alt">
          <a href="/organisations">Voir vos organisations</a>
        </p>
      </div>
    </main>
  );
}
