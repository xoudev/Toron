import { attachmentDisposition } from '@toron/core';
import { getEvidenceContent, logAccess, withTenant } from '@toron/db';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

const SAFE_INLINE_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function safeInlineMime(fileName: string | null): string | null {
  if (!fileName) return null;
  const m = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  if (!m) return null;
  return SAFE_INLINE_MIME[`.${m[1]!.toLowerCase()}`] ?? null;
}

/**
 * Téléchargement ou prévisualisation intégrée (`?inline=1`) d'une preuve.
 * Réservé aux membres du tenant (RLS). Chaque accès est journalisé.
 * Seuls les types sûrs (PDF, images raster, texte/JSON/CSV) peuvent être rendus inline ;
 * tout autre type (dont HTML/SVG) reste forcé en pièce jointe binaire.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; evidenceId: string }> },
): Promise<Response> {
  const { slug, evidenceId } = await params;
  if (!z.uuid().safeParse(evidenceId).success) {
    return new Response('Référence invalide', { status: 400 });
  }
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') {
    return new Response('Accès refusé', { status: 403 });
  }
  const wantInline = new URL(req.url).searchParams.get('inline') === '1';

  const found = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const content = await getEvidenceContent(tx, evidenceId);
    if (content) {
      await logAccess(tx, {
        tenantId: ctx.tenantId,
        evidenceId,
        userId: ctx.userId,
        kind: wantInline ? 'consultation' : 'telechargement',
      });
    }
    return content;
  });
  if (!found) {
    return new Response('Preuve introuvable ou sans contenu', { status: 404 });
  }

  const inlineMime = wantInline ? safeInlineMime(found.fileName) : null;
  if (inlineMime) {
    const cleanName = (found.fileName ?? 'preuve').replace(/["\r\n]/g, '');
    return new Response(new Uint8Array(found.content), {
      headers: {
        'Content-Type': inlineMime,
        'Content-Disposition': `inline; filename="${cleanName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
        'Cache-Control': 'private, no-store',
      },
    });
  }

  return new Response(new Uint8Array(found.content), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': attachmentDisposition(found.fileName, 'preuve'),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
