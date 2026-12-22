import { canEditModule } from '@toron/core';
import {
  ensureDefaultScale,
  getActiveScale,
  listControls,
  listRisks,
  listScopes,
  listTenantMembers,
  withTenant,
} from '@toron/db';
import { BrandMark, ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ExportCsvLink } from '@/components/export-csv-link';
import { PageGuide } from '@/components/page-guide';
import { appDb } from '@/lib/db';
import { ModuleDisabled } from '@/components/module-disabled';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { RiskRegister } from './risk-register';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Registre des risques · Toron' };

export default async function RisquesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  if (!(await getOrganisationOverview(ctx.tenantId)).enabled('risques')) return <ModuleDisabled slug={slug} module="risques" access={ctx.access} />;
  const canManage = canEditModule(ctx.access, 'risques');

  const { risks, scale, scopes, controls, members } = await withTenant(
    appDb().db,
    ctx.tenantId,
    async (tx) => {
      // Garantit une échelle active (4×4 par défaut au premier accès).
      const active = canManage ? await ensureDefaultScale(tx, ctx.tenantId) : await getActiveScale(tx);
      return {
        risks: await listRisks(tx),
        scale: active,
        scopes: await listScopes(tx),
        controls: await listControls(tx),
        members: await listTenantMembers(tx),
      };
    },
  );

  const scaleView = scale
    ? { size: scale.scale.size, gLabels: scale.scale.gLabels, vLabels: scale.scale.vLabels, bands: scale.scale.bands }
    : { size: 4, gLabels: [], vLabels: [], bands: [] };

  const attention = risks.filter(
    (r) => r.acceptanceState === 'en_attente' || r.acceptanceState === 'expiree',
  ).length;

  return (
    <>
      <Topbar
        crumbRoot="Risques"
        crumbCurrent="Registre des risques"
        actions={
          <>
            <span className="topbar-crumb" style={{ marginRight: 4 }}>
              {risks.length} risque{risks.length > 1 ? 's' : ''}
            </span>
            <PageGuide
              id="risques"
              title="Utiliser le registre et personnaliser la matrice"
              summary="Adaptez l’échelle de risques à la méthodologie de votre entreprise et reliez vos contrôles."
              steps={[
                {
                  title: '1. Personnaliser la matrice de l’entreprise',
                  body: 'Cliquez sur « Configurer la matrice » pour choisir 3×3, 4×4 (EBIOS RM) ou 5×5 (ISO 27005), renommer les axes et cliquer sur chaque case pour ajuster son seuil.',
                },
                {
                  title: '2. Filtrer par cellule ou par niveau',
                  body: 'Cliquez directement sur une case colorée de la matrice ou un niveau de la légende pour isoler les risques correspondants.',
                },
                {
                  title: '3. Planifier le traitement',
                  body: 'Ouvrez un risque pour lier des contrôles atténuants, recoter le risque net ou planifier une action dans le Plan d’action.',
                },
              ]}
            />
            <ExportCsvLink slug={slug} registre="risques" />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Registre des risques</h1>
            <p className="sub">
              Ce qui pourrait mal tourner, avec sa gravité et sa vraisemblance avant et après vos mesures. Décidez pour
              chaque risque : le réduire, le transférer, l’éviter ou l’accepter.
            </p>
          </div>
        </div>

        {attention > 0 ? (
          <div className="mut-band" style={{ marginBottom: 16 }}>
            <p>
              <b>
                {attention} risque{attention > 1 ? 's' : ''}
              </b>{' '}
              en acceptation à traiter : à remonter en revue de direction.
            </p>
          </div>
        ) : null}

        {risks.length === 0 && !canManage ? (
          <div className="empty-state">
            <span className="brand-ghost">
              <BrandMark size={34} />
            </span>
            <h2>Aucun risque enregistré</h2>
            <p>Le registre est vide pour l’instant.</p>
          </div>
        ) : (
          <RiskRegister
            slug={slug}
            canManage={canManage}
            scale={scaleView}
            risks={risks}
            scopes={scopes}
            controls={controls.map((c) => ({ id: c.id, title: c.title }))}
            members={members}
          />
        )}
      </main>
    </>
  );
}
