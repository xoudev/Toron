import { attachmentDisposition, canEditModule, canReadDocument } from '@toron/core';
import { getDocumentAccessByVersion, getVersionContent, withTenant } from '@toron/db';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

// Téléchargement du contenu d'une version documentaire : contrôle strict de
// classification (public / interne / confidentiel / restreint) + brouillons
// réservés aux rôles gestionnaires. Lecture via withTenant (RLS).

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; versionId: string }> },
): Promise<Response> {
  const { slug, versionId } = await params;
  if (!z.uuid().safeParse(versionId).success) {
    return new Response('Référence invalide', { status: 400 });
  }
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') {
    return new Response('Accès refusé', { status: 403 });
  }
  const result = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const meta = await getDocumentAccessByVersion(tx, versionId);
    if (!meta) return { status: 404 as const };
    if (!canReadDocument(ctx.access, ctx.userId, meta)) return { status: 403 as const };
    const found = await getVersionContent(tx, versionId, { publishedOnly: !canEditModule(ctx.access, 'documents') });
    if (!found) return { status: 404 as const };
    return { status: 200 as const, found };
  });
  if (result.status === 403) {
    return new Response('Accès refusé : document classifié', { status: 403 });
  }
  if (result.status === 404) {
    return new Response('Version introuvable ou sans contenu', { status: 404 });
  }
  return new Response(new Uint8Array(result.found.content), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': attachmentDisposition(result.found.fileName, 'document'),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
