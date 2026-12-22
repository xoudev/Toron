import { accessLabel, urgentWorkCount, workKindEnabled } from '@toron/core';
import { countUnreadNotifications, getBootstrapAdminStatus, listMyWork, withTenant } from '@toron/db';
import { AppShell, BrandMark, NotificationsProvider } from '@toron/ui';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { BootstrapAdminBanner } from '@/components/bootstrap-admin-banner';
import { LocaleToggle } from '@/components/locale-toggle';
import { LocaleTranslator } from '@/components/locale-translator';
import { NotificationCenter } from '@/components/notification-center';
import { OnboardingTour, OnboardingTourTrigger } from '@/components/onboarding-tour';
import { SearchPalette } from '@/components/search-palette';
import { SignOutButton } from '@/components/sign-out-button';
import { ToriAssistant } from '@/components/tori-assistant';
import { appDb, authDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { normalizeLocale, tNav } from '@/lib/i18n';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { TenantSidebar } from './tenant-sidebar';

export const dynamic = 'force-dynamic';

export default async function TenantLayout({
  params,
  children,
}: {
  params: Promise<{ slug: string }>;
  children: ReactNode;
}) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);

  if (ctx.verdict === 'non_connecte') redirect('/connexion');
  // Refus : la page rend le message, sans chrome de shell.
  if (ctx.verdict === 'refuse') return <>{children}</>;
  // TOTP requis : même carte sur toutes les pages de l'organisation, avec la
  // raison et les issues possibles (activer, changer d'organisation, sortir).
  if (ctx.verdict === 'totp_requis') {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <span className="org-brand"><BrandMark size={22} /><b>toron</b></span>
          <h1>{ctx.tenantName}</h1>
          <p>
            Votre rôle exige la double authentification. Il donne des droits étendus : un mot de
            passe seul ne suffit pas. L’activation prend deux minutes avec une application
            d’authentification.
          </p>
          {ctx.viaSso ? (
            <>
              <p>
                Vous êtes connecté par le SSO de votre organisation, qui ne gère pas la sécurité de
                votre compte Toron. Reconnectez-vous une fois par e-mail pour l’activer (« Mot de
                passe oublié » si vous n’en avez pas), puis revenez par le SSO.
              </p>
              <SignOutButton
                className="btn btn-primary"
                label="Se reconnecter par e-mail"
                redirectTo={`/connexion?suite=${encodeURIComponent(`/securite/2fa?suite=${encodeURIComponent(`/t/${slug}`)}`)}`}
              />
            </>
          ) : (
            <>
              <a className="btn btn-primary" href={`/securite/2fa?suite=${encodeURIComponent(`/t/${slug}`)}`}>
                Activer la double authentification
              </a>
              <div className="auth-actions">
                <a className="btn btn-ghost btn-sm" href="/organisations?choisir=1">Changer d’organisation</a>
                <SignOutButton className="btn btn-ghost btn-sm" />
              </div>
            </>
          )}
        </div>
      </main>
    );
  }

  const cookieStore = await cookies();
  const locale = normalizeLocale(cookieStore.get('toron-locale')?.value);
  const overview = await getOrganisationOverview(ctx.tenantId);
  const [{ myWork, unread }, bootstrapStatus] = await Promise.all([
    withTenant(appDb().db, ctx.tenantId, async (tx) => ({
      myWork: await listMyWork(tx, ctx.userId),
      unread: await countUnreadNotifications(tx, ctx.userId),
    })),
    getBootstrapAdminStatus(authDb().db),
  ]);
  const showBootstrapBanner =
    bootstrapStatus.active && !ctx.viaSso &&
    (ctx.access.role === 'owner' || bootstrapStatus.bootstrapUsers.some((u) => u.id === ctx.userId));

  // Chaque page fournit sa propre topbar (fil d'Ariane contextuel).
  return (
    <NotificationsProvider initialUnread={unread}>
      <AppShell
        sidebar={
          <TenantSidebar
            slug={slug}
            tenantName={ctx.tenantName}
            tenantDetail={overview.headline}
            tenantLogoUrl={overview.profile.logoDataUrl}
            tenantBrandColor={overview.profile.brandColor}
            userName={ctx.userName}
            userRole={accessLabel(ctx.access)}
            urgentWork={urgentWorkCount(myWork.filter((i) => workKindEnabled(i.kind, overview.disabledModules)), todayParis())}
            disabledModules={overview.disabledModules}
            locale={locale}
            footerActions={
              <>
                <LocaleToggle current={locale} />
                <OnboardingTourTrigger />
                {ctx.viaSso ? null : (
                  <>
                    <a className="sidebar-link" href={`/securite?retour=${encodeURIComponent(`/t/${slug}`)}`}>{tNav(locale, 'account_security')}</a>
                    <a className="sidebar-link" href="/organisations?choisir=1">{tNav(locale, 'switch_org')}</a>
                  </>
                )}
                <SignOutButton />
              </>
            }
          />
        }
      >
        {showBootstrapBanner ? (
          <BootstrapAdminBanner
            bootstrapEmails={bootstrapStatus.bootstrapUsers.map((u) => u.email)}
            realOwnerCount={bootstrapStatus.realOwnerCount}
            settingsHref={`/t/${slug}/parametres`}
          />
        ) : null}
        {children}
        <LocaleTranslator locale={locale} />
        <SearchPalette slug={slug} />
        <NotificationCenter slug={slug} />
        <OnboardingTour slug={slug} />
        <ToriAssistant slug={slug} tenantName={ctx.tenantName} locale={locale} />
      </AppShell>
    </NotificationsProvider>
  );
}
