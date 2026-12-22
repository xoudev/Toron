import { PROCESS_FAMILY_LABEL, canEditModule } from '@toron/core';
import { listNc, listProcesses, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ExportCsvLink } from '@/components/export-csv-link';
import { ModuleDisabled } from '@/components/module-disabled';
import { appDb } from '@/lib/db';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { NcBoard } from './nc-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Non-conformités & CAPA · Toron' };

export default async function NonConformitesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  const overview = await getOrganisationOverview(ctx.tenantId);
  if (!overview.enabled('non_conformites')) return <ModuleDisabled slug={slug} module="non_conformites" access={ctx.access} />;
  const canManage = canEditModule(ctx.access, 'qualite');

  const { ncs, processes } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    ncs: await listNc(tx),
    processes: overview.enabled('processus') ? await listProcesses(tx) : [],
  }));
  const toVerify = ncs.filter((n) => n.effectivenessDue).length;
  const initialCreateSource = sp['nouveau'] === 'reclamation' ? 'reclamation_client' : null;
  const processOptions = processes.map((p) => `${PROCESS_FAMILY_LABEL[p.family]} · ${p.name}`);

  return (
    <>
      <Topbar
        crumbRoot="Qualité"
        crumbCurrent="Non-conformités & CAPA"
        actions={<><span className="topbar-crumb" style={{ marginRight: 4 }}>ISO 9001</span><ExportCsvLink slug={slug} registre="non-conformites" />
            <ThemeToggle /></>}
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Non-conformités &amp; CAPA</h1>
            <p className="sub">
              Un écart, une réclamation, une erreur : cherchez la cause avec les 5 pourquoi, chiffrez le coût, lancez
              les actions. Toron vous rappelle de vérifier leur efficacité 90 jours après la clôture.
            </p>
          </div>
        </div>
        {toVerify > 0 ? (
          <div className="mut-band" style={{ marginBottom: 16 }}>
            <p><b>{toVerify} vérification{toVerify > 1 ? 's' : ''} d’efficacité échue{toVerify > 1 ? 's' : ''}</b> : confirmez l’efficacité ou rouvrez la NC.</p>
          </div>
        ) : null}
        <NcBoard
          slug={slug}
          canManage={canManage}
          ncs={ncs}
          processOptions={processOptions}
          initialCreateSource={initialCreateSource}
        />
      </main>
    </>
  );
}
