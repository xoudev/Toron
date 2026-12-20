import {
  DOCUMENT_TYPE_LABEL,
  canManageControls,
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
  buildMarkdownExport,
  buildRealDocxBuffer,
  buildRealPdfBuffer,
  buildStandaloneHtml,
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
    if (!canReadDocument(ctx.role, ctx.userId, meta)) return { status: 403 as const };
    const profile = await getOrganisationProfile(tx);
    const snapshot = await getVersionSnapshot(
      tx,
      versionId,
      { publishedOnly: !canManageControls(ctx.role) },
      profile.brandColor,
      profile.docStyleConfig,
    );
    if (!snapshot || !snapshot.body) return { status: 404 as const };
    const members = await listTenantMembers(tx);
    const ownerName = meta.ownerUserId ? members.find((m) => m.userId === meta.ownerUserId)?.name ?? null : null;
    return { status: 200 as const, meta, profile, snapshot, ownerName };
  });

  if (res.status === 403) return new Response('Document classifié : accès refusé', { status: 403 });
  if (res.status === 404) return new Response('Version introuvable ou sans texte', { status: 404 });

  const payload = {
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

  const baseName = `${res.meta.title.toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'document'}-v${res.snapshot.semver}`;

  if (format === 'docx') {
    const buf = await buildRealDocxBuffer(payload);
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${baseName}.docx"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  if (format === 'pdf') {
    const buf = await buildRealPdfBuffer(payload);
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${baseName}.pdf"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  if (format === 'html') {
    const html = buildStandaloneHtml(payload);
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `attachment; filename="${baseName}.html"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  const md = buildMarkdownExport(payload);
  return new Response(md, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${baseName}.md"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
