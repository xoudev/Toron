import { DOCUMENT_TYPE_LABEL, canApproveVersionRole, canManageControls, documentTemplate, nextSemver } from '@toron/core';
import { getVersionBody, latestSemver, listDocuments, listVersions, withTenant } from '@toron/db';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { refCode } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { DocumentEditor } from './document-editor';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Studio documentaire — Toron' };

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
  if (!canManageControls(ctx.role)) redirect(`/t/${slug}/documents`);

  const data = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const doc = (await listDocuments(tx)).find((d) => d.id === documentId);
    if (!doc) return null;
    const versions = await listVersions(tx, documentId);
    const latestBodyVersion = versions.find((v) => v.hasBody) ?? null;
    const body = latestBodyVersion ? await getVersionBody(tx, latestBodyVersion.id) : null;
    return {
      doc,
      body,
      hasDraft: versions.some((v) => v.status === 'brouillon'),
      latestStatus: versions[0]?.status ?? null,
      next: nextSemver(await latestSemver(tx, documentId)),
    };
  });
  if (!data) redirect(`/t/${slug}/documents`);

  const initial = data.body ?? documentTemplate(templateParam ?? data.doc.type);
  const entityMeta = `${ctx.tenantName} · ${DOCUMENT_TYPE_LABEL[data.doc.type]}`;

  return (
    <DocumentEditor
      slug={slug}
      documentId={documentId}
      docCode={refCode('DOC', data.doc.id)}
      title={data.doc.title}
      docType={data.doc.type}
      docTypeLabel={DOCUMENT_TYPE_LABEL[data.doc.type]}
      processName={data.doc.processName}
      ownerName={data.doc.ownerName}
      reviewDue={data.doc.reviewDue}
      tenantName={ctx.tenantName}
      initialBody={initial}
      nextSemver={data.next}
      hasDraft={data.hasDraft}
      latestStatus={data.latestStatus}
      canApprove={canApproveVersionRole(ctx.role)}
      entityMeta={entityMeta}
    />
  );
}
