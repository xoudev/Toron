import { canConfigureOrganisation } from '@toron/core';
import { getTrustCenterConfig, listTrustAccessRequests, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { TrustAdminClient } from './trust-admin-client';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Centre de confiance — Toron' };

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
      <Topbar crumbRoot="Pilotage" crumbCurrent="Centre de confiance" actions={<ThemeToggle />} />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Centre de confiance client (Trust Center)</h1>
            <p className="sub">
              Publiez votre posture sécurité aux couleurs de <b>{ctx.tenantName}</b> et contrôlez l’accès aux rapports
              confidentiels (PSSI, pentest, certificats) après signature d’un NDA horodaté.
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
          canConfigure={canConfigureOrganisation(ctx.role)}
          initialConfig={config}
          requests={requests}
        />
      </main>
    </>
  );
}
