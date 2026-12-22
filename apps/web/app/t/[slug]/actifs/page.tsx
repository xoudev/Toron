import { canEditModule } from '@toron/core';
import { listAssets, listAssetSyncSources, listRisks, listScopes, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ExportCsvLink } from '@/components/export-csv-link';
import { appDb } from '@/lib/db';
import { ModuleDisabled } from '@/components/module-disabled';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { AssetInventory } from './asset-inventory';
import { AssetSyncPanel } from './asset-sync-panel';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Cartographie des actifs · Toron' };

export default async function ActifsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  if (!(await getOrganisationOverview(ctx.tenantId)).enabled('actifs')) return <ModuleDisabled slug={slug} module="actifs" access={ctx.access} />;
  const canManage = canEditModule(ctx.access, 'actifs');

  const { assets, scopes, risks, syncSources } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    assets: await listAssets(tx),
    scopes: await listScopes(tx),
    risks: await listRisks(tx),
    syncSources: await listAssetSyncSources(tx),
  }));

  const sensitive = assets.filter((a) => a.sensitivity >= 4).length;

  return (
    <>
      <Topbar
        crumbRoot="Risques"
        crumbCurrent="Cartographie des actifs"
        actions={
          <>
            <span className="topbar-crumb" style={{ marginRight: 4 }}>
              {assets.length} actif{assets.length > 1 ? 's' : ''}
            </span>
            <ExportCsvLink slug={slug} registre="actifs" />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Cartographie des actifs</h1>
            <p className="sub">
              Tout ce que votre organisation doit protéger : matériel, logiciels, données et échanges. Chaque actif
              se relie aux risques qui le concernent. Commencez par un import CSV ou une synchronisation.
            </p>
          </div>
          <div className="page-head-actions">
            <AssetSyncPanel slug={slug} canManage={canManage} sources={syncSources} />
          </div>
        </div>

        {sensitive > 0 ? (
          <div className="mut-band" style={{ marginBottom: 16 }}>
            <p>
              <b>{sensitive} actif{sensitive > 1 ? 's' : ''} critique{sensitive > 1 ? 's' : ''}</b> (sensibilité 4) : à couvrir en priorité par des contrôles et des risques traités.
            </p>
          </div>
        ) : null}

        <AssetInventory
          slug={slug}
          canManage={canManage}
          assets={assets}
          scopes={scopes}
          risks={risks.map((r) => ({ id: r.id, title: r.title }))}
        />
      </main>
    </>
  );
}
