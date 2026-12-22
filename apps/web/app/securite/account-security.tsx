'use client';

import { useState } from 'react';

import { authClient } from '@/lib/auth-client';
import { copyToClipboard } from '@/lib/clipboard';

const MIN_PWD_LEN = 12;

export function AccountSecurityClient({
  twoFactorEnabled,
  retour,
}: {
  twoFactorEnabled: boolean;
  retour: string;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [revokeOthers, setRevokeOthers] = useState(true);
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const [backupPwd, setBackupPwd] = useState('');
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  async function onChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (newPassword.length < MIN_PWD_LEN) {
      setPwdError(`Le nouveau mot de passe doit contenir au moins ${MIN_PWD_LEN} caractères.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('La confirmation ne correspond pas au nouveau mot de passe.');
      return;
    }

    setPwdLoading(true);
    const { error } = await authClient
      .changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: revokeOthers,
      })
      .catch(() => ({ error: { message: 'Erreur réseau.' } }));
    setPwdLoading(false);

    if (error) {
      setPwdError('Mot de passe actuel incorrect ou changement refusé. Vérifiez votre saisie.');
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPwdSuccess(
      revokeOthers
        ? 'Mot de passe mis à jour. Toutes les autres sessions actives ont été fermées.'
        : 'Mot de passe mis à jour.',
    );
  }

  async function onRegenerateBackupCodes(e: React.FormEvent) {
    e.preventDefault();
    setBackupError(null);
    setBackupCodes(null);
    setCopied(false);
    setBackupLoading(true);

    const { data, error } = await authClient.twoFactor
      .generateBackupCodes({ password: backupPwd })
      .catch(() => ({ data: null, error: { message: 'Erreur réseau.' } }));
    setBackupLoading(false);

    if (error || !data?.backupCodes) {
      setBackupError('Mot de passe incorrect ou génération impossible.');
      return;
    }
    setBackupPwd('');
    setBackupCodes(data.backupCodes);
  }

  async function copyCodes() {
    if (!backupCodes) return;
    setCopied(await copyToClipboard(backupCodes.join('\n')));
  }

  function downloadCodes() {
    if (!backupCodes) return;
    const blob = new Blob([`Codes de secours Toron (usage unique)\n\n${backupCodes.join('\n')}\n`], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'toron-codes-secours.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {/* Section 1 : Mot de passe */}
      <section className="org-create" style={{ paddingTop: 16 }}>
        <h2>Mot de passe</h2>
        <p className="org-help">
          Utilisez au moins {MIN_PWD_LEN} caractères. Par défaut, la modification ferme vos sessions sur
          les autres navigateurs.
        </p>

        <form onSubmit={onChangePassword} style={{ display: 'grid', gap: 12 }}>
          <label>
            Mot de passe actuel
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <label>
            Nouveau mot de passe ({MIN_PWD_LEN} caractères min.)
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              minLength={MIN_PWD_LEN}
              required
            />
          </label>
          <label>
            Confirmer le nouveau mot de passe
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              minLength={MIN_PWD_LEN}
              required
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={revokeOthers}
              onChange={(e) => setRevokeOthers(e.target.checked)}
            />
            <span>Fermer automatiquement les autres sessions ouvertes</span>
          </label>

          {pwdError ? <p role="alert">{pwdError}</p> : null}
          {pwdSuccess ? (
            <p role="status" style={{ color: 'var(--ok)', fontSize: 12.5, fontWeight: 600 }}>
              {pwdSuccess}
            </p>
          ) : null}

          <div className="org-form-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={pwdLoading}>
              {pwdLoading ? 'Mise à jour…' : 'Mettre à jour le mot de passe'}
            </button>
          </div>
        </form>
      </section>

      {/* Section 2 : Double authentification & codes de secours */}
      <section className="org-create" style={{ paddingTop: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <h2>Double authentification (TOTP)</h2>
          <span
            className="mono"
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              padding: '2px 9px',
              borderRadius: 999,
              color: twoFactorEnabled ? 'var(--ok)' : 'var(--warn)',
              background: twoFactorEnabled
                ? 'color-mix(in srgb, var(--ok) 14%, transparent)'
                : 'color-mix(in srgb, var(--warn) 14%, transparent)',
            }}
          >
            {twoFactorEnabled ? 'ACTIVE' : 'INACTIVE'}
          </span>
        </div>

        {!twoFactorEnabled ? (
          <>
            <p className="org-help">
              Protégez votre compte avec une application d’authentification TOTP (obligatoire pour les
              rôles Propriétaire, Direction et RSSI).
            </p>
            <div className="org-form-actions">
              <a
                className="btn btn-primary btn-sm"
                href={`/securite/2fa?suite=${encodeURIComponent(retour)}`}
              >
                Activer la double authentification
              </a>
            </div>
          </>
        ) : (
          <>
            <p className="org-help">
              La double authentification TOTP est active. Vous pouvez régénérer un nouveau jeu de codes
              de secours à usage unique (les anciens codes seront immédiatement invalidés).
            </p>
            <form onSubmit={onRegenerateBackupCodes} style={{ display: 'grid', gap: 10 }}>
              <label>
                Confirmez votre mot de passe pour régénérer les codes de secours
                <input
                  type="password"
                  value={backupPwd}
                  onChange={(e) => setBackupPwd(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
              {backupError ? <p role="alert">{backupError}</p> : null}
              <div className="org-form-actions">
                <button type="submit" className="btn btn-ghost btn-sm" disabled={backupLoading}>
                  {backupLoading ? 'Génération…' : 'Régénérer les codes de secours'}
                </button>
              </div>
            </form>

            {backupCodes ? (
              <div className="totp-backup" role="region" aria-label="Nouveaux codes de secours">
                <b>Nouveaux codes de secours (conservez-les hors ligne)</b>
                <code>{backupCodes.join('   ')}</code>
                <small>Chaque code ne sert qu’une seule fois. Les anciens codes ne sont plus valides.</small>
                <div className="totp-backup-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={copyCodes}>
                    {copied ? 'Copié' : 'Copier'}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={downloadCodes}>
                    Télécharger (.txt)
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
