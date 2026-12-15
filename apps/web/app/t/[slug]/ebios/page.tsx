import { canManageControls, defaultRiskScale } from '@toron/core';
import { getActiveScale, listAssets, listScopes, listStudies, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { ModuleDisabled } from '@/components/module-disabled';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { EbiosBoard } from './ebios-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Ateliers EBIOS RM — Toron' };

export default async function EbiosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  if (!(await getOrganisationOverview(ctx.tenantId)).enabled('ebios')) return <ModuleDisabled slug={slug} module="ebios" role={ctx.role} />;
  const canManage = canManageControls(ctx.role);

  const { studies, scopes, assets, scale } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    studies: await listStudies(tx),
    scopes: await listScopes(tx),
    assets: (await listAssets(tx)).map((a) => ({ id: a.id, name: a.name, category: a.category })),
    scale: (await getActiveScale(tx))?.scale ?? defaultRiskScale(),
  }));

  return (
    <>
      <Topbar
        crumbRoot="Risques"
        crumbCurrent="Ateliers EBIOS RM"
        actions={<><span className="topbar-crumb" style={{ marginRight: 4 }}>MÉTHODE ANSSI · 5 ATELIERS</span><ThemeToggle /></>}
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Ateliers EBIOS RM</h1>
            <p className="sub">
              Méthode ANSSI complète et réversible : cadrage &amp; valeurs métier (A1), sources de risque (A2),
              écosystème &amp; scénarios stratégiques (A3), kill chain opérationnelle (A4) et traitement dans le registre (A5).
            </p>
          </div>
        </div>
        <EbiosBoard
          slug={slug}
          canManage={canManage}
          studies={studies}
          scopes={scopes}
          assets={assets}
          gravityLabels={Array.from({ length: scale.size }, (_, i) => scale.gLabels[i] ?? `Niveau ${i + 1}`)}
        />
      </main>
    </>
  );
}
