'use client';

import { BrandMark } from '@toron/ui';
import { useState } from 'react';

import { authClient } from '@/lib/auth-client';

export function InscriptionForm({
  suite,
  invitationContext,
}: {
  suite: string;
  invitationContext: { tenantName: string; maskedEmail: string } | null;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function creerCompte(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    if (password.length < 12) {
      setErreur('Mot de passe trop court : 12 caractères minimum.');
      return;
    }
    setEnCours(true);
    const { error } = await authClient.signUp
      .email({
        name,
        email,
        password,
        callbackURL: suite,
      })
      .catch(() => ({ error: { status: 0, code: undefined } }));
    if (error) {
      setEnCours(false);
      setErreur(
        error.status === 403
          ? 'Inscriptions publiques fermées : utilisez exactement l’adresse e-mail de votre invitation.'
          : error.code?.startsWith('USER_ALREADY_EXISTS')
            ? 'Un compte existe déjà avec cette adresse. Connectez-vous plutôt.'
            : error.status === 429
              ? 'Trop de tentatives. Patientez une minute puis réessayez.'
              : error.code?.startsWith('FAILED_TO_')
                ? 'Création impossible pour le moment. Réessayez dans quelques instants.'
                : error.status === 400 || error.status === 422
                  ? 'Création impossible. Vérifiez les champs saisis puis réessayez.'
                  : 'Création impossible pour le moment. Réessayez dans quelques instants.',
      );
      return;
    }
    window.location.assign(suite);
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="org-brand" style={{ marginBottom: 12 }}>
          <BrandMark size={22} />
          <b>toron</b>
        </span>
        <h1>Créer un compte Toron</h1>
        {invitationContext ? (
          <p>
            Invitation de <b>{invitationContext.tenantName}</b> pour <b>{invitationContext.maskedEmail}</b>.
          </p>
        ) : null}
        <form onSubmit={creerCompte}>
          <label>
            Nom complet
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          </label>
          <label>
            Adresse e-mail professionnelle
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label>
            Mot de passe (12 caractères minimum)
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={12}
              required
            />
          </label>
          {erreur ? <p role="alert">{erreur}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={enCours}>
            {enCours ? 'Création…' : 'Créer le compte'}
          </button>
        </form>
        <p className="auth-alt">
          Déjà un compte ?{' '}
          <a href={suite === '/organisations' ? '/connexion' : `/connexion?suite=${encodeURIComponent(suite)}`}>
            Se connecter
          </a>
        </p>
      </div>
    </main>
  );
}
