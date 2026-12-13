'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { revokeBootstrapAdminAction } from '@/app/securite/bootstrap-actions';

interface Props {
  bootstrapEmails: string[];
  realOwnerCount: number;
  settingsHref?: string;
}

export function BootstrapAdminBanner({ bootstrapEmails, realOwnerCount, settingsHref }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  const canRevoke = realOwnerCount > 0;
  const emailList = bootstrapEmails.join(', ');

  function onRevoke() {
    setError(null);
    start(async () => {
      const res = await revokeBootstrapAdminAction();
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      if (res.data.selfRevoked) {
        window.location.assign('/connexion');
      } else {
        setDismissed(true);
        router.refresh();
      }
    });
  }

  return (
    <div
      role="status"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 18px',
        background: 'color-mix(in srgb, var(--warn) 12%, var(--surface))',
        borderBottom: '1px solid color-mix(in srgb, var(--warn) 42%, transparent)',
        fontSize: 12.5,
        color: 'var(--text)',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: '1 1 360px' }}>
        <strong style={{ color: 'var(--warn)', fontWeight: 700, letterSpacing: '0.02em' }}>
          COMPTE ADMINISTRATEUR TEMPORAIRE ACTIF ({emailList})
        </strong>
        {canRevoke ? (
          <span style={{ color: 'var(--text-2)' }}>
            {realOwnerCount} compte{realOwnerCount > 1 ? 's' : ''} Propriétaire définitif{realOwnerCount > 1 ? 's' : ''} détecté{realOwnerCount > 1 ? 's' : ''}. Révoquez maintenant le compte temporaire d’installation (ou via <code className="mono">./install.sh --revoke-bootstrap</code>).
          </span>
        ) : (
          <span style={{ color: 'var(--text-2)' }}>
            Ce compte sert uniquement à amorcer Toron. Créez votre organisation, invitez votre vrai compte Propriétaire{settingsHref ? ' dans Paramètres > Membres' : ''}, activez-le, puis supprimez ce compte temporaire.
          </span>
        )}
        {error ? (
          <span role="alert" style={{ color: 'var(--danger)', fontWeight: 600, marginTop: 2 }}>
            {error}
          </span>
        ) : null}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        {!canRevoke && settingsHref ? (
          <a className="btn btn-ghost btn-sm" href={settingsHref}>
            Inviter un Propriétaire
          </a>
        ) : null}
        {canRevoke ? (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={pending}
            onClick={onRevoke}
          >
            {pending ? 'Révocation…' : 'Supprimer l’admin temporaire'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
