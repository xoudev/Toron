import {
  DOCUMENT_CLASSIFICATION_LABEL,
  DOCUMENT_TYPE_LABEL,
  canApproveVersion,
  canEditModule,
  canReadDocument,
  documentTemplate,
  nextSemver,
} from '@toron/core';
import { getEffectiveCircuit, getOrganisationProfile, getVersionBody, latestSemver, listDocuments, listVersions, withTenant } from '@toron/db';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { refCode } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { DocumentEditor } from './document-editor';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Studio documentaire · Toron' };

export default async function DocumentEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; documentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug, documentId } = await params;
  const sp = await searchParams;
  const templateParam = typeof sp['modele'] === 'string' ? sp['modele'] : null;

  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  if (!canEditModule(ctx.access, 'documents')) redirect(`/t/${slug}/documents`);

  const data = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const profile = await getOrganisationProfile(tx);
    const doc = (
      await listDocuments(tx, {
        includeArchived: true,
        tenantBrandColor: profile.brandColor,
        orgDocStyle: profile.docStyleConfig,
      })
    ).find((d) => d.id === documentId);
    if (!doc) return null;
    if (!canReadDocument(ctx.access, ctx.userId, doc)) return null;
    const versions = await listVersions(tx, documentId);
    const latestBodyVersion = versions.find((v) => v.hasBody) ?? null;
    const body = latestBodyVersion ? await getVersionBody(tx, latestBodyVersion.id) : null;
    return {
      profile,
      doc,
      body,
      versions: versions.map((v) => ({
        id: v.id,
        semver: v.semver,
        status: v.status,
        hasBody: v.hasBody,
        changeNote: v.changeNote,
        bodySha256: v.bodySha256,
        createdByName: v.createdByName,
        approvedByName: v.approvedByName,
        createdAt: v.createdAt.toISOString(),
      })),
      hasDraft: versions.some((v) => v.status === 'brouillon'),
      latestStatus: versions[0]?.status ?? null,
      latestVersionId: latestBodyVersion?.id ?? null,
      circuit: await getEffectiveCircuit(tx, { processId: doc.processId, documentType: doc.type }),
      next: nextSemver(await latestSemver(tx, documentId)),
    };
  });
  if (!data) redirect(`/t/${slug}/documents`);

  const initial = data.body ?? documentTemplate(templateParam ?? data.doc.type);
  const entityMeta = `${data.profile.name} · ${DOCUMENT_TYPE_LABEL[data.doc.type]}`;

  return (
    <DocumentEditor
      slug={slug}
      documentId={documentId}
      docCode={refCode('DOC', data.doc.id)}
      title={data.doc.title}
      docType={data.doc.type}
      docTypeLabel={DOCUMENT_TYPE_LABEL[data.doc.type]}
      classification={data.doc.classification}
      classificationLabel={DOCUMENT_CLASSIFICATION_LABEL[data.doc.classification]}
      processName={data.doc.processName}
      ownerName={data.doc.ownerName}
      reviewDue={data.doc.reviewDue}
      tenantName={data.profile.name}
      tenantLogo={data.profile.logoDataUrl}
      tenantBrandColor={data.profile.brandColor}
      tenantFooterText={data.profile.docFooterText}
      tenantLegalMention={data.profile.legalMention}
      orgDefaultStyle={data.profile.docStyleConfig}
      initialStyle={data.doc.styleConfig}
      initialBody={initial}
      versions={data.versions}
      latestVersionId={data.latestVersionId}
      nextSemver={data.next}
      hasDraft={data.hasDraft}
      latestStatus={data.latestStatus}
      canApprove={canApproveVersion(ctx.access) && !data.circuit}
      circuitSteps={data.circuit?.circuit.steps.map((s) => s.label) ?? null}
      entityMeta={entityMeta}
    />
  );
}
