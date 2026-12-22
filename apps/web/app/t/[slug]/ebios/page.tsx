import { canEditModule, defaultRiskScale } from '@toron/core';
import { getActiveScale, listAssets, listScopes, listStudies, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageGuide } from '@/components/page-guide';
import { appDb } from '@/lib/db';
import { ModuleDisabled } from '@/components/module-disabled';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { EbiosBoard } from './ebios-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Ateliers EBIOS RM · Toron' };

export default async function EbiosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  if (!(await getOrganisationOverview(ctx.tenantId)).enabled('ebios')) return <ModuleDisabled slug={slug} module="ebios" access={ctx.access} />;
  const canManage = canEditModule(ctx.access, 'risques');

  const { studies, scopes, assets, scale } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    studies: await listStudies(tx),
    scopes: await listScopes(tx),
    assets: (await listAssets(tx)).map((a) => ({ id: a.id, name: a.name, category: a.category })),
    scale: (await getActiveScale(tx))?.scale ?? defaultRiskScale(),
  }));

  return (
    <>
      <Topbar
        crumbRoot="Risques & Cyber"
        crumbCurrent="Ateliers EBIOS RM"
        actions={
          <>
            <PageGuide
              id="ebios"
              title="Conduire une étude EBIOS Risk Manager"
              summary="Méthode ANSSI complète et réversible en 5 ateliers, reliée au registre des risques."
              steps={[
                {
                  title: 'Atelier 1 : Cadrage et socle',
                  body: 'Ajoutez vos valeurs métier, biens supports et événements redoutés avec leur gravité. Vous pouvez modifier ou supprimer chaque élément à tout moment.',
                },
                {
                  title: 'Atelier 2 : Sources de risque',
                  body: 'Identifiez les couples Source de risque / Objectif visé pertinents pour votre secteur.',
                },
                {
                  title: 'Ateliers 3 & 4 : Scénarios stratégiques et opérationnels',
                  body: 'Cartographiez les parties prenantes de l’écosystème puis décrivez les chemins d’attaque et leur vraisemblance.',
                },
                {
                  title: 'Atelier 5 : Traitement et dossier PDF',
                  body: 'Poussez chaque scénario retenu dans le Registre des risques en 1 clic et générez le dossier PDF scellé SHA-256.',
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
            <h1>Ateliers EBIOS RM</h1>
            <p className="sub">
              L’analyse de risques de l’ANSSI, guidée en cinq ateliers. Vous pouvez revenir en arrière à tout moment,
              et ajouter les scénarios retenus à votre registre des risques.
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
