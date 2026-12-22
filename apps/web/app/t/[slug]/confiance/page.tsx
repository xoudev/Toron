import { canConfigureOrganisation } from '@toron/core';
import { getTrustCenterConfig, listTrustAccessRequests, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageGuide } from '@/components/page-guide';
import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { TrustAdminClient } from './trust-admin-client';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Centre de confiance · Toron' };

export default async function TrustAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { config, requests } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    config: await getTrustCenterConfig(tx),
    requests: await listTrustAccessRequests(tx),
  }));

  const publicUrl = `${env().BETTER_AUTH_URL.replace(/\/$/, '')}/confiance/${slug}`;

  return (
    <>
      <Topbar
        crumbRoot="Tiers & Confiance"
        crumbCurrent="Centre de confiance"
        actions={
          <>
            <PageGuide
              id="confiance"
              title="Publier votre Centre de confiance"
              summary="Partagez votre posture sécurité avec vos clients tout en protégeant vos documents sensibles sous NDA."
              steps={[
                {
                  title: '1. Activer le portail public',
                  body: 'Cochez « Portail public actif », renseignez votre contact sécurité et personnalisez le texte du NDA.',
                },
                {
                  title: '2. Ajouter vos certifications & FAQ',
                  body: 'Renseignez ISO 27001, SOC 2, HDS ou conformité NIS 2 et répondez aux questions récurrentes de vos prospects.',
                },
                {
                  title: '3. Classer vos documents',
                  body: 'Les documents publiés classés « Public » sont accessibles directement ; les autres exigent une validation manuelle de demande d’accès NDA.',
                },
                {
                  title: '4. Partager votre lien',
                  body: 'Communiquez l’URL publique ci-dessous dans vos réponses commerciales ou en pied de site.',
                  snippet: publicUrl,
                },
              ]}
            />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Centre de confiance</h1>
            <p className="sub">
              Portail sécurité public de <b>{ctx.tenantName}</b> avec gestion des certifications et accès NDA aux rapports.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            {config.enabled ? (
              <a className="btn btn-primary btn-sm" href={`/confiance/${slug}`} target="_blank" rel="noreferrer">
                Ouvrir le portail public
              </a>
            ) : null}
          </div>
        </div>
        <TrustAdminClient
          slug={slug}
          publicUrl={publicUrl}
          canConfigure={canConfigureOrganisation(ctx.access)}
          initialConfig={config}
          requests={requests}
        />
      </main>
    </>
  );
}
