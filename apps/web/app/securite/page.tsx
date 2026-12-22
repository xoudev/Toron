import { BrandMark, ThemeToggle } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { getSession } from '@/lib/session';
import { AccountSessionRequired } from '@/components/account-session-required';
import { safeInternalPath } from '@/lib/safe-path';

import { AccountSecurityClient } from './account-security';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Sécurité du compte | Toron' };

export default async function SecuritePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams)['retour'];
  const retour = safeInternalPath(typeof raw === 'string' ? raw : null);
  const session = await getSession();
  if (!session) redirect(`/connexion?suite=${encodeURIComponent('/securite')}`);
  if (session.session.ssoTenantId) return <AccountSessionRequired title="Sécurité du compte" suite="/securite" />;

  return (
    <main className="auth-page org-page">
      <div className="org-card" style={{ maxWidth: 640 }}>
        <div className="org-head">
          <span className="org-brand">
            <BrandMark size={22} />
            <b>TORON</b>
          </span>
          <div className="org-head-actions">
            <a className="btn btn-ghost btn-sm" href={retour}>
              ← Retour
            </a>
            <ThemeToggle />
          </div>
        </div>

        <div>
          <h1>Sécurité du compte</h1>
          <p className="org-help" style={{ marginTop: 4 }}>
            Connecté en tant que <b>{session.user.name}</b> ({session.user.email}).
          </p>
        </div>

        <AccountSecurityClient
          twoFactorEnabled={Boolean(session.user.twoFactorEnabled)}
          retour={retour}
        />
      </div>
    </main>
  );
}
