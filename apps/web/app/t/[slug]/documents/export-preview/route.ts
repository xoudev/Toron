import { createHash } from 'node:crypto';

import {
  DOCUMENT_CLASSIFICATIONS,
  buildDocumentExportFilename,
  canEditModule,
  canReadDocument,
  hardenDocumentHtml,
  normalizeDocumentStyle,
} from '@toron/core';
import { getDocumentRef, getOrganisationProfile, withTenant } from '@toron/db';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import {
  generateDocumentDocxBuffer,
  generateDocumentPdfBuffer,
  generateDocumentPrintHtml,
  type DocumentExportPayload,
} from '@/lib/document-server-export';
import { readJsonBody } from '@/lib/json-body';
import { getTenantContext } from '@/lib/tenant-context-cache';

export const dynamic = 'force-dynamic';

const PreviewExportSchema = z.object({
  documentId: z.uuid(),
  title: z.string().min(1).max(200),
  docCode: z.string().min(1).max(40),
  docTypeLabel: z.string().min(1).max(80),
  classification: z.enum(DOCUMENT_CLASSIFICATIONS),
  semver: z.string().min(1).max(24),
  ownerName: z.string().max(120).nullable().optional(),
  reviewDue: z.string().max(32).nullable().optional(),
  html: z.string().min(1).max(1_500_000),
  styleConfig: z.record(z.string(), z.unknown()).optional(),
  format: z.enum(['pdf', 'docx', 'html']),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'documents')) {
    return new Response('Accès refusé', { status: 403 });
  }

  const body = await readJsonBody(req, 8 * 1024 * 1024);
  if (!body.ok) return new Response('JSON invalide', { status: 400 });
  const parsed = PreviewExportSchema.safeParse(body.value);
  if (!parsed.success) {
    return new Response('Paramètres d’export invalides', { status: 400 });
  }
  const d = parsed.data;

  const tenantData = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const ref = await getDocumentRef(tx, d.documentId);
    if (!ref || !canReadDocument(ctx.access, ctx.userId, ref)) return null;
    return getOrganisationProfile(tx);
  });
  if (!tenantData) {
    return new Response('Accès refusé sur ce document classifié', { status: 403 });
  }

  const cleanHtml = hardenDocumentHtml(d.html);
  const style = normalizeDocumentStyle(
    d.styleConfig,
    tenantData.brandColor,
    tenantData.docStyleConfig,
  );
  const payload: DocumentExportPayload = {
    title: d.title,
    docCode: d.docCode,
    docTypeLabel: d.docTypeLabel,
    classification: d.classification,
    semver: d.semver,
    tenantName: tenantData.name,
    tenantLogo: tenantData.logoDataUrl,
    tenantFooterText: tenantData.docFooterText,
    tenantLegalMention: tenantData.legalMention,
    ownerName: d.ownerName ?? null,
    reviewDue: d.reviewDue ?? null,
    bodySha256: createHash('sha256').update(cleanHtml).digest('hex'),
    html: cleanHtml,
    style,
  };

  const filename = buildDocumentExportFilename(
    payload.tenantName,
    payload.docCode,
    payload.title,
    payload.semver,
    d.format,
  );

  if (d.format === 'docx') {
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
  if (d.format === 'pdf') {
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
  return new Response(generateDocumentPrintHtml(payload), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // Ouvert malgré tout dans le navigateur, le fichier n'a ni script ni accès à la session.
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline'",
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
