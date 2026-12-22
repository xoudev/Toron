import { canApproveVersion, canEditModule, canReadDocument } from '@toron/core';
import { getOrganisationProfile, listDocuments, listProcesses, listScopes, listTenantMembers, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ExportCsvLink } from '@/components/export-csv-link';
import { PageGuide } from '@/components/page-guide';
import { appDb } from '@/lib/db';
import { listActiveRequirements } from '@/lib/requirements';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { DocumentsBoard } from './documents-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Documents · Toron' };

export default async function DocumentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  const canManage = canEditModule(ctx.access, 'documents');

  const { allDocuments, scopes, members, processes, requirements, profile } = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const prof = await getOrganisationProfile(tx);
    return {
      profile: prof,
      allDocuments: await listDocuments(tx, { includeArchived: canManage, tenantBrandColor: prof.brandColor, orgDocStyle: prof.docStyleConfig }),
      scopes: await listScopes(tx),
      members: await listTenantMembers(tx),
      processes: (await listProcesses(tx)).map((p) => ({ id: p.id, name: p.name })),
      requirements: await listActiveRequirements(tx),
    };
  });

  // Contrôle d'accès réel par classification (Confidentiel / Restreint)
  const documents = allDocuments.filter((d) => canReadDocument(ctx.access, ctx.userId, d));
  const restrictedCount = allDocuments.filter((d) => !d.archivedAt).length - documents.filter((d) => !d.archivedAt).length;
  const late = documents.filter((d) => !d.archivedAt && d.reviewOverdue).length;

  return (
    <>
      <Topbar
        crumbRoot="Système de management"
        crumbCurrent="Documents"
        actions={
          <>
            <span className="topbar-crumb" style={{ marginRight: 4 }}>
              {documents.filter((d) => !d.archivedAt).length} document{documents.filter((d) => !d.archivedAt).length > 1 ? 's' : ''}
            </span>
            <PageGuide
              id="documents"
              title="Rédiger et uniformiser vos documents maîtrisés"
              summary="Tous vos documents suivent la charte visuelle de votre entreprise et une piste de versions SHA-256."
              steps={[
                {
                  title: '1. Définir la charte de l’entreprise',
                  body: 'Dans Paramètres > Organisation, importez votre logo et choisissez votre mise en page, police et marges par défaut : tous les documents héritent de ce style.',
                },
                {
                  title: '2. Créer depuis un modèle ISO / NIS 2 / RGPD',
                  body: 'Choisissez un modèle prêt à l’emploi, classez le document (Public, Interne, Confidentiel ou Restreint) et rédigez dans le Studio.',
                },
                {
                  title: '3. Valider et exporter à l’identique',
                  body: 'Soumettez le brouillon pour approbation puis publiez : les exports PDF et Word reprennent exactement votre charte, cartouche et empreinte SHA-256.',
                },
              ]}
            />
            <ExportCsvLink slug={slug} registre="documents" />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Documents</h1>
            <p className="sub">
              Vos politiques et procédures : qui les écrit, qui les valide et quand les revoir.
              {restrictedCount > 0 ? ` (${restrictedCount} document${restrictedCount > 1 ? 's' : ''} classifié${restrictedCount > 1 ? 's' : ''} masqué${restrictedCount > 1 ? 's' : ''} selon vos droits.)` : ''}
            </p>
          </div>
        </div>

        {late > 0 ? (
          <div className="mut-band" style={{ marginBottom: 16 }}>
            <p>
              <b>{late} document{late > 1 ? 's' : ''} à revoir</b> : date de revue dépassée.
            </p>
          </div>
        ) : null}

        <DocumentsBoard
          slug={slug}
          canManage={canManage}
          canApprove={canApproveVersion(ctx.access)}
          currentUserId={ctx.userId}
          documents={documents}
          scopes={scopes}
          members={members}
          processes={processes}
          requirements={requirements}
          tenantName={profile.name}
          tenantLogo={profile.logoDataUrl}
          tenantBrandColor={profile.brandColor}
        />
      </main>
    </>
  );
}
