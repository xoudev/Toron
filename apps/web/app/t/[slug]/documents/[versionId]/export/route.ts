import {
  DOCUMENT_TYPE_LABEL,
  buildDocumentExportFilename,
  canEditModule,
  canReadDocument,
} from '@toron/core';
import {
  getDocumentAccessByVersion,
  getOrganisationProfile,
  getVersionSnapshot,
  listTenantMembers,
  withTenant,
} from '@toron/db';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import {
  generateDocumentDocxBuffer,
  generateDocumentMarkdownBuffer,
  generateDocumentPdfBuffer,
  generateDocumentPrintHtml,
  type DocumentExportPayload,
} from '@/lib/document-server-export';
import { refCode } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; versionId: string }> },
): Promise<Response> {
  const { slug, versionId } = await params;
  if (!z.uuid().safeParse(versionId).success) {
    return new Response('Référence invalide', { status: 400 });
  }
  const format = new URL(req.url).searchParams.get('format') ?? 'pdf';
  if (!['pdf', 'docx', 'html', 'md'].includes(format)) {
    return new Response('Format invalide (pdf, docx, html, md)', { status: 400 });
  }

  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') {
    return new Response('Accès refusé', { status: 403 });
  }

  const res = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const meta = await getDocumentAccessByVersion(tx, versionId);
    if (!meta) return { status: 404 as const };
    if (!canReadDocument(ctx.access, ctx.userId, meta)) return { status: 403 as const };
    const profile = await getOrganisationProfile(tx);
    const snapshot = await getVersionSnapshot(
      tx,
      versionId,
      { publishedOnly: !canEditModule(ctx.access, 'documents') },
      profile.brandColor,
      profile.docStyleConfig,
    );
    if (!snapshot || !snapshot.body) return { status: 404 as const };
    const members = await listTenantMembers(tx);
    const ownerName = meta.ownerUserId
      ? (members.find((m) => m.userId === meta.ownerUserId)?.name ?? null)
      : null;
    return { status: 200 as const, meta, profile, snapshot, ownerName };
  });

  if (res.status === 403) return new Response('Document classifié : accès refusé', { status: 403 });
  if (res.status === 404) return new Response('Version introuvable ou sans texte', { status: 404 });

  const payload: DocumentExportPayload = {
    title: res.meta.title,
    docCode: refCode('DOC', res.meta.documentId),
    docTypeLabel: DOCUMENT_TYPE_LABEL[res.meta.type],
    classification: res.meta.classification,
    semver: res.snapshot.semver,
    tenantName: res.profile.name,
    tenantLogo: res.profile.logoDataUrl,
    tenantFooterText: res.profile.docFooterText,
    tenantLegalMention: res.profile.legalMention,
    ownerName: res.ownerName,
    reviewDue: res.meta.reviewDue,
    bodySha256: res.snapshot.bodySha256,
    html: res.snapshot.body ?? '',
    style: res.snapshot.styleConfig,
  };

  const filename = buildDocumentExportFilename(
    payload.tenantName,
    payload.docCode,
    payload.title,
    payload.semver,
    format,
  );

  if (format === 'docx') {
    const buf = await generateDocumentDocxBuffer(payload);
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  if (format === 'pdf') {
    const buf = await generateDocumentPdfBuffer(payload);
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  if (format === 'html') {
    const html = generateDocumentPrintHtml(payload);
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  const mdBuf = generateDocumentMarkdownBuffer(payload);
  return new Response(new Uint8Array(mdBuf), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
