import {
  DOCUMENT_TYPE_LABEL,
  hashTrustToken,
  normalizeDocumentStyle,
  type DocumentClassification,
  type DocumentType,
} from '@toron/core';
import { getTrustPublicDocument } from '@toron/db';
import { NextResponse } from 'next/server';

import { appDb } from '@/lib/db';
import { buildRealPdfBuffer } from '@/lib/document-server-export';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeSlug(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'document';
}

/**
 * Serves a published Trust Center document as a branded real PDF.
 * Public documents are directly downloadable; confidential documents require
 * a valid, non-expired NDA approval token (?token=...).
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; versionId: string }> },
) {
  const { slug, versionId } = await params;
  if (!UUID_RE.test(versionId)) {
    return NextResponse.json({ error: 'Document introuvable.' }, { status: 404 });
  }

  const url = new URL(req.url);
  const rawToken = url.searchParams.get('token')?.trim() ?? '';
  const tokenHash = rawToken ? hashTrustToken(rawToken) : null;

  const doc = await getTrustPublicDocument(appDb().db, slug, versionId, tokenHash);
  if (!doc) {
    return NextResponse.json(
      { error: 'Document introuvable ou accès NDA requis / expiré.' },
      { status: 403 },
    );
  }

  const style = normalizeDocumentStyle(doc.style_config ?? {}, doc.brand_color ?? undefined);
  const pdf = await buildRealPdfBuffer({
    title: doc.title,
    docCode: `TRUST-${doc.semver}`,
    docTypeLabel: DOCUMENT_TYPE_LABEL[doc.doc_type as DocumentType] ?? doc.doc_type,
    classification: (doc.classification as DocumentClassification) ?? 'public',
    semver: doc.semver,
    tenantName: doc.tenant_name,
    tenantLogo: doc.logo_data_url,
    tenantFooterText: doc.doc_footer_text,
    tenantLegalMention: doc.legal_mention,
    ownerName: null,
    reviewDue: null,
    bodySha256: doc.body_sha256,
    html: doc.body ?? '<p>Document publié depuis le centre de confiance.</p>',
    style,
  });

  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${safeSlug(doc.title)}-v${doc.semver}.pdf"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
