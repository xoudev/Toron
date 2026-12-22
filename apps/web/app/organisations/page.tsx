import { MEMBERSHIP_ROLE_LABEL, type MembershipRole } from '@toron/core';
import { getBootstrapAdminStatus, listPendingInvitationsForEmail, schema } from '@toron/db';
import { BrandMark, ThemeToggle } from '@toron/ui';
import { and, eq } from 'drizzle-orm';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { BootstrapAdminBanner } from '@/components/bootstrap-admin-banner';
import { SignOutButton } from '@/components/sign-out-button';
import { authDb } from '@/lib/db';
import { getSession } from '@/lib/session';

import { AcceptInvitationForm } from './accept-invitation-form';
import { CreateTenantForm } from './create-tenant-form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Vos organisations · Toron' };

export default async function OrganisationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getSession();
  if (!session) redirect('/connexion');

  // Session SSO : elle ne montre que l'organisation qui l'a émise.
  const ssoTenantId = session.session.ssoTenantId ?? null;
  const db = authDb().db;
  const rows = await db
    .select({
      slug: schema.tenants.slug,
      name: schema.tenants.name,
      role: schema.memberships.role,
      customRoleName: schema.customRoles.name,
    })
    .from(schema.memberships)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
    .leftJoin(schema.customRoles, eq(schema.customRoles.id, schema.memberships.customRoleId))
    .where(and(
      eq(schema.memberships.userId, session.user.id),
      ssoTenantId ? eq(schema.memberships.tenantId, ssoTenantId) : undefined,
    ))
    .orderBy(schema.tenants.name);
  const invitations = ssoTenantId ? [] : await listPendingInvitationsForEmail(db, session.user.email);
  const bootstrapStatus = await getBootstrapAdminStatus(db);
  const showBootstrapBanner =
    bootstrapStatus.active && !ssoTenantId &&
    (bootstrapStatus.bootstrapUsers.some((u) => u.id === session.user.id) ||
      rows.some((r) => r.role === 'owner'));

  // Un seul espace et aucune invitation : l'utilisateur y entre directement,
  // sauf s'il vient choisir ou créer un espace (« Changer d'organisation »).
  const choisir = (await searchParams)['choisir'] !== undefined;
  if (!choisir && rows.length === 1 && invitations.length === 0) redirect(`/t/${rows[0]!.slug}`);

  return (
    <main className="auth-page org-page">
      <div className="org-card">
        <header className="org-head">
          <span className="org-brand">
            <BrandMark size={22} />
            <b>toron</b>
          </span>
          <div className="org-head-actions">
            <ThemeToggle />
            <SignOutButton className="btn btn-ghost btn-sm" />
          </div>
        </header>

        <h1>Vos organisations</h1>
        <p className="org-help">
          Connecté en tant que <b>{session.user.name || session.user.email}</b>. Chaque
          organisation est un espace isolé : ses membres, périmètres et données ne se mélangent
          jamais avec ceux d’une autre.
        </p>

        {showBootstrapBanner ? (
          <div style={{ margin: '12px 0', borderRadius: 10, overflow: 'hidden', border: '1px solid color-mix(in srgb, var(--warn) 35%, transparent)' }}>
            <BootstrapAdminBanner
              bootstrapEmails={bootstrapStatus.bootstrapUsers.map((u) => u.email)}
              realOwnerCount={bootstrapStatus.realOwnerCount}
            />
          </div>
        ) : null}

        {invitations.length > 0 ? (
          <section className="org-section" aria-labelledby="org-invitations">
            <h2 id="org-invitations">Invitations en attente</h2>
            <ul className="org-list">
              {invitations.map((inv) => (
                <li key={inv.id} className="org-item">
                  <div>
                    <b>{inv.tenantName}</b>
                    <small>
                      Rôle proposé : {inv.customRoleName ?? MEMBERSHIP_ROLE_LABEL[inv.role]} · valable jusqu’au{' '}
                      {inv.expiresAt.toLocaleDateString('fr-FR')}
                    </small>
                  </div>
                  <AcceptInvitationForm invitationId={inv.id} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="org-section" aria-labelledby="org-membre">
          <h2 id="org-membre">Vos espaces</h2>
          {rows.length === 0 && ssoTenantId ? (
            <p className="org-empty">Votre accès à cette organisation a été retiré : contactez son responsable.</p>
          ) : rows.length === 0 ? (
            <p className="org-empty">
              Vous n’appartenez encore à aucune organisation. Créez la vôtre ci-dessous, ou
              demandez à un responsable de vous inviter : son invitation apparaîtra ici.
            </p>
          ) : (
            <ul className="org-list">
              {rows.map((r) => (
                <li key={r.slug} className="org-item">
                  <div>
                    <b>{r.name}</b>
                    <small>{r.customRoleName ?? MEMBERSHIP_ROLE_LABEL[r.role as MembershipRole] ?? r.role}</small>
                  </div>
                  <a className="btn btn-primary btn-sm" href={`/t/${r.slug}`}>Ouvrir</a>
                </li>
              ))}
            </ul>
          )}
        </section>

        {ssoTenantId ? (
          <p className="org-help">
            Vous êtes connecté par le SSO de cette organisation. Pour ouvrir vos autres espaces ou
            accepter une invitation, déconnectez-vous puis reconnectez-vous par e-mail.
          </p>
        ) : <CreateTenantForm open={rows.length === 0} />}
      </div>
    </main>
  );
}
