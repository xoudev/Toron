import { BrandMark } from '@toron/ui';

import { SignOutButton } from './sign-out-button';

/**
 * Page du compte ouverte depuis une session SSO : cette session ne vaut que
 * pour l'organisation qui l'a émise, il faut se reconnecter par e-mail.
 */
export function AccountSessionRequired({ title, suite }: { title: string; suite: string }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="org-brand"><BrandMark size={22} /><b>toron</b></span>
        <h1>{title}</h1>
        <p>
          Vous êtes connecté par le SSO de votre organisation, qui donne accès à cette organisation
          seulement. Reconnectez-vous par e-mail et mot de passe pour continuer. Vous n’avez pas de
          mot de passe ? « Mot de passe oublié » permet d’en choisir un.
        </p>
        <SignOutButton
          className="btn btn-primary"
          label="Se reconnecter par e-mail"
          redirectTo={`/connexion?suite=${encodeURIComponent(suite)}`}
        />
        <p className="auth-alt"><a href="/organisations">Revenir à votre organisation</a></p>
      </div>
    </main>
  );
}
