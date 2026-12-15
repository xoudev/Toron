'use client';

import { BrandMark } from '@toron/ui';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

import { authClient } from '@/lib/auth-client';
import { safeInternalPath } from '@/lib/safe-path';

export default function ConnexionPage() {
  return (
    <Suspense fallback={null}>
      <ConnexionForm />
    </Suspense>
  );
}

function ConnexionForm() {
  const params = useSearchParams();
  const suite = safeInternalPath(params.get('suite'));
  const ssoErr = params.get('sso_err');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [erreur, setErreur] = useState<string | null>(
    ssoErr === 'unknown_user'
      ? 'Votre compte SSO n’est pas encore invité sur cette instance Toron. Demandez une invitation à votre administrateur.'
      : ssoErr
        ? 'La connexion SSO a échoué. Réessayez ou utilisez vos identifiants habituels.'
        : null,
  );
  const [enCours, setEnCours] = useState(false);
  const [ssoProvider, setSsoProvider] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/sso/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { enabled?: boolean; providerName?: string } | null) => {
        if (d?.enabled && d.providerName) setSsoProvider(d.providerName);
      })
      .catch(() => {});
  }, []);

  async function seConnecter(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEnCours(true);
    const { data, error } = await authClient.signIn
      .email({
        email,
        password,
        callbackURL: suite,
      })
      .catch(() => ({ data: null, error: { status: 0, code: undefined } }));
    if (error) {
      setEnCours(false);
      setErreur(
        error.status === 429
          ? 'Trop de tentatives. Patientez une minute puis réessayez.'
          : error.code?.startsWith('FAILED_TO_')
            ? 'Connexion impossible pour le moment. Réessayez dans quelques instants.'
            : error.status === 400 || error.status === 401
              ? 'Identifiants incorrects. Vérifiez l’adresse e-mail et le mot de passe, puis réessayez.'
              : 'Connexion impossible pour le moment. Réessayez dans quelques instants.',
      );
      return;
    }
    if (data && 'twoFactorRedirect' in data) {
      window.location.assign(`/connexion/2fa?suite=${encodeURIComponent(suite)}`);
      return;
    }
    window.location.assign(suite);
  }

  return (
    <main className="auth-page">
      <div className="auth-split">
        <aside className="auth-aside" aria-label="Présentation de Toron">
          <div>
            <span className="org-brand">
              <BrandMark size={26} />
              <b>TORON</b>
            </span>
            <p className="auth-aside-kicker" style={{ marginTop: 28 }}>
              SOCLE GRC AUTO-HÉBERGÉ
            </p>
            <h2>Prouvez une fois. Couvrez chaque référentiel.</h2>
            <p>
              Pilotez ISO/IEC 27001:2022, NIS 2 (ReCyF), DORA, SecNumCloud, SOC 2, HDS et RGPD depuis un registre
              unifié de contrôles, risques EBIOS RM, vulnérabilités et preuves scellées.
            </p>
          </div>
          <ul className="auth-pillars">
            <li>
              <span className="mono">01</span>
              <span>Cross-mapping natif des contrôles et preuves</span>
            </li>
            <li>
              <span className="mono">02</span>
              <span>Déploiement souverain (on-premise / cloud privé) et PostgreSQL RLS</span>
            </li>
            <li>
              <span className="mono">03</span>
              <span>Livrables PDF scellés SHA-256 et chronologie NIS 2</span>
            </li>
          </ul>
        </aside>

        <div className="auth-card">
          <div>
            <span className="org-brand" style={{ marginBottom: 14 }}>
              <BrandMark size={22} />
              <b>TORON</b>
            </span>
            <h1>Connexion</h1>
            <p style={{ marginTop: 4 }}>Accédez à votre espace organisationnel.</p>
          </div>

          {ssoProvider ? (
            <div style={{ display: 'grid', gap: 10 }}>
              <a
                className="btn btn-ghost"
                style={{ justifyContent: 'center', width: '100%' }}
                href={`/api/auth/sso/login?suite=${encodeURIComponent(suite)}`}
              >
                Se connecter avec {ssoProvider}
              </a>
              <div style={{ textAlign: 'center', fontSize: 12, opacity: 0.6 }}>ou par identifiants locaux</div>
            </div>
          ) : null}

          <form onSubmit={seConnecter}>
            <label>
              Adresse e-mail
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                placeholder="prenom.nom@organisation.fr"
                required
              />
            </label>
            <label>
              Mot de passe
              <div className="auth-pwd-wrap">
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="auth-pwd-toggle"
                  onClick={() => setShowPwd((v) => !v)}
                  aria-pressed={showPwd}
                >
                  {showPwd ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </label>
            <p className="auth-alt">
              <a href="/mot-de-passe/oublie">Mot de passe oublié ?</a>
            </p>
            {erreur ? <p role="alert">{erreur}</p> : null}
            <button className="btn btn-primary" type="submit" disabled={enCours}>
              {enCours ? 'Connexion…' : 'Se connecter'}
            </button>
          </form>

          <p className="auth-alt">
            Pas encore de compte ?{' '}
            <a href={suite === '/organisations' ? '/inscription' : `/inscription?suite=${encodeURIComponent(suite)}`}>
              Créer un compte
            </a>
          </p>
        </div>
      </div>
    </main>
  );
}
