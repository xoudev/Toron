import { previewInvitation } from '@toron/db';
import { BrandMark } from '@toron/ui';
import type { Metadata } from 'next';

import { authDb } from '@/lib/db';
import { isPublicSignupAllowed } from '@/lib/env';
import { safeInternalPath } from '@/lib/safe-path';

import { InscriptionForm } from './inscription-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Créer un compte | Toron' };

const INVITE_PATH_RE = /^\/invitations\/([A-Za-z0-9_-]{32,64})$/;

export default async function InscriptionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawSuite = typeof params['suite'] === 'string' ? params['suite'] : undefined;
  const suite = safeInternalPath(rawSuite);

  const publicAllowed = isPublicSignupAllowed();
  const inviteMatch = INVITE_PATH_RE.exec(suite);
  const preview = inviteMatch?.[1]
    ? await previewInvitation(authDb().db, inviteMatch[1])
    : null;
  const validInvite = preview && preview.state === 'en_attente' ? preview : null;

  if (!publicAllowed && !validInvite) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <span className="org-brand" style={{ marginBottom: 12 }}>
            <BrandMark size={22} />
            <b>toron</b>
          </span>
          <h1>Inscriptions sur invitation uniquement</h1>
          <p>
            Cette instance Toron auto-hébergée n’autorise pas la création libre de compte. Demandez
            un lien d’invitation à votre administrateur ou RSSI.
          </p>
          <a className="btn btn-primary" href="/connexion">
            Aller à la connexion
          </a>
        </div>
      </main>
    );
  }

  return (
    <InscriptionForm
      suite={suite}
      invitationContext={
        validInvite
          ? { tenantName: validInvite.tenantName, maskedEmail: validInvite.maskedEmail }
          : null
      }
    />
  );
}
