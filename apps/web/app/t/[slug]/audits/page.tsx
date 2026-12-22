import { canEditModule, canReadDocument, canRecordAuditFindings } from '@toron/core';
import { listAudits, listDocuments, listEvidences, listFrameworks, listPbcRequests, listScopes, listTenantMembers, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageGuide } from '@/components/page-guide';
import { appDb } from '@/lib/db';
import { ModuleDisabled } from '@/components/module-disabled';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { AuditBoard } from './audit-board';
import { PbcPanel } from './pbc-panel';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Audits internes · Toron' };

export default async function AuditsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  if (!(await getOrganisationOverview(ctx.tenantId)).enabled('audits')) return <ModuleDisabled slug={slug} module="audits" access={ctx.access} />;
  const canManage = canEditModule(ctx.access, 'audits');
  const canRecord = canRecordAuditFindings(ctx.access);

  const { audits, frameworks, scopes, members, pbcRequests, evidences, documents } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    audits: await listAudits(tx),
    frameworks: await listFrameworks(tx),
    scopes: await listScopes(tx),
    members: await listTenantMembers(tx),
    pbcRequests: await listPbcRequests(tx, { access: ctx.access, userId: ctx.userId }),
    evidences: await listEvidences(tx),
    documents: (await listDocuments(tx)).filter((d) => canReadDocument(ctx.access, ctx.userId, d)),
  }));

  const openNc = audits.reduce((n, a) => n + a.ncCount, 0);

  return (
    <>
      <Topbar
        crumbRoot="Conformité & Preuves"
        crumbCurrent="Audits internes"
        actions={
          <>
            <PageGuide
              id="audits"
              title="Préparer un audit et gérer la Data Room PBC"
              summary="Centralisez vos audits internes/externes, constats et pièces attendues par l’auditeur."
              steps={[
                {
                  title: '1. Planifier l’audit',
                  body: 'Créez un audit sur un périmètre et un référentiel. L’auditeur dispose de droits séparés pour consigner ses constats sans modifier les objets audités.',
                },
                {
                  title: '2. Alimenter la Data Room PBC',
                  body: 'Ajoutez les demandes de preuves PBC de l’auditeur, rattachez directement une preuve SHA-256 ou un document publié, puis soumettez pour validation.',
                },
                {
                  title: '3. Exporter le Pack d’audit (.zip)',
                  body: 'Téléchargez le Pack d’audit en 1 clic : il regroupe registres CSV, attestations et synthèse.',
                },
              ]}
            />
            <a className="btn btn-primary btn-sm" href={`/t/${slug}/audits/pack`}>Pack d’audit (.zip)</a>
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Audits internes &amp; Data Room PBC</h1>
            <p className="sub">
              Préparez vos audits, notez les constats et transformez-les en actions. Les pièces demandées par
              l’auditeur se suivent ici aussi.
            </p>
          </div>
        </div>
        {openNc > 0 ? (
          <div className="mut-band" style={{ marginBottom: 16 }}>
            <p><b>{openNc} non-conformité{openNc > 1 ? 's' : ''}</b> relevée{openNc > 1 ? 's' : ''} en audit : à convertir en action corrective si ce n’est pas déjà fait.</p>
          </div>
        ) : null}
        <AuditBoard slug={slug} canManage={canManage} canRecord={canRecord} audits={audits} frameworks={frameworks} scopes={scopes} members={members} />
        <PbcPanel
          slug={slug}
          canManage={canManage}
          canRecord={canRecord}
          requests={pbcRequests}
          audits={audits.map((a) => ({ id: a.id, title: a.title }))}
          members={members.map((m) => ({ userId: m.userId, name: m.name }))}
          evidences={evidences.map((e) => ({ id: e.id, title: e.title }))}
          documents={documents.map((d) => ({ id: d.id, title: d.title }))}
        />
      </main>
    </>
  );
}
