import { SEARCH_KIND_META, canReadDocument, parseSearchQuery, refCodeFor, workKindEnabled } from '@toron/core';
import { listDocuments, searchTenant, withTenant } from '@toron/db';

import { appDb } from '@/lib/db';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

// Recherche transverse pour la palette Ctrl+K : lecture seule, réservée aux
// membres de l'organisation, filtrée par classification documentaire (RBAC).

export interface SearchResult {
  kind: string;
  label: string;
  code: string | null;
  title: string;
  detail: string | null;
  href: string;
}

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') return Response.json({ results: [] }, { status: 403 });

  const raw = new URL(req.url).searchParams.get('q') ?? '';
  const query = parseSearchQuery(raw.slice(0, 200));
  const { disabledModules } = await getOrganisationOverview(ctx.tenantId);
  const { rawHits, readableDocIds } = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const found = await searchTenant(tx, query);
    const hasDocs = found.some((h) => h.kind === 'document');
    const docs = hasDocs ? await listDocuments(tx) : [];
    const allowed = new Set(docs.filter((d) => canReadDocument(ctx.access, ctx.userId, d)).map((d) => d.id));
    return { rawHits: found, readableDocIds: allowed };
  });
  const hits = rawHits.filter(
    (h) => workKindEnabled(h.kind, disabledModules) && (h.kind !== 'document' || readableDocIds.has(h.id)),
  );
  const base = `/t/${slug}`;

  const results: SearchResult[] = hits.map((h) => {
    const meta = SEARCH_KIND_META[h.kind];
    // Une exigence s'ouvre dans son référentiel, désignée par `exigence`.
    const href = h.kind === 'exigence' && h.parentId
      ? `${base}/referentiels/${h.parentId}?exigence=${h.id}`
      : meta.path.includes('?')
        ? `${base}${meta.path}`
        : `${base}${meta.path}?ouvrir=${h.id}`;
    return { kind: h.kind, label: meta.label, code: refCodeFor(h.kind, h.id), title: h.title, detail: h.detail, href };
  });

  return Response.json({ results }, { headers: { 'Cache-Control': 'private, no-store' } });
}
