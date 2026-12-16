import { canManageControls } from '@toron/core';
import { listConnectors, listControls, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { ConnectorsBoard } from './connectors-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Connecteurs & collecte continue — Toron' };

export default async function ConnectorsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { connectors, controls } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    connectors: await listConnectors(tx),
    controls: await listControls(tx),
  }));

  return (
    <>
      <Topbar crumbRoot="Système" crumbCurrent="Connecteurs continus" actions={<ThemeToggle />} />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Connecteurs & contrôle continu de conformité</h1>
            <p className="sub">
              Automatisez les vérifications techniques (HTTPS/TLS, SPF/DMARC, GitHub, GitLab, Entra ID, AWS, Trivy),
              détectez les dérives en temps réel et archivez les rapports JSON scellés SHA-256 directement dans le coffre de preuves.
            </p>
          </div>
        </div>
        <ConnectorsBoard
          slug={slug}
          canEdit={canManageControls(ctx.role)}
          connectors={connectors}
          controls={controls.map((c) => ({ id: c.id, title: c.title }))}
        />
      </main>
    </>
  );
}
