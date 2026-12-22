import { buildSealedAuditPack, canReadDocument, clientIpFrom, hardenDocumentHtml, toCsv, trimChars, type ZipEntryInput } from '@toron/core';
import {
  getAuditChainHead,
  getVersionBody,
  listActions,
  listControls,
  listDocuments,
  listDpiaAssessments,
  listDsarRequests,
  listEvidences,
  listProcessing,
  listRisks,
  listVulnerabilities,
  verifyAuditChain,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

export const dynamic = 'force-dynamic';

const MAX_EVIDENCE_PACK_BYTES = 40 * 1024 * 1024; // 40 Mo max pour les pièces jointes dans le ZIP

function safeName(raw: string): string {
  const name = raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  // Ni « _ » en bordure, ni « . » en tête : un nom ne peut pas remonter l'arborescence de l'archive.
  return trimChars(trimChars(name, '_.').slice(0, 80), '_.') || 'fichier';
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Télécharge un Pack d'Audit complet (.zip) contenant les registres CSV,
 * politiques publiées, preuves actives, vérification de la chaîne d'audit et
 * un manifeste SHA-256 (00_MANIFESTE_INTEGRITE.json).
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  const today = todayParis();
  const files: ZipEntryInput[] = [];

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const [
      controls,
      risks,
      actions,
      vulns,
      docs,
      evidences,
      processing,
      dpias,
      dsars,
      chainHead,
      chainCheck,
    ] = await Promise.all([
      listControls(tx),
      listRisks(tx),
      listActions(tx),
      listVulnerabilities(tx),
      listDocuments(tx),
      listEvidences(tx),
      listProcessing(tx),
      listDpiaAssessments(tx),
      listDsarRequests(tx),
      getAuditChainHead(tx),
      verifyAuditChain(tx),
    ]);

    files.push({
      path: '01_controles.csv',
      content: toCsv(
        [
          { header: 'ID', value: (c) => c.id },
          { header: 'Intitulé', value: (c) => c.title },
          { header: 'Statut', value: (c) => c.status },
        ],
        controls,
      ),
    });

    files.push({
      path: '02_registre_risques.csv',
      content: toCsv(
        [
          { header: 'ID', value: (r) => r.id },
          { header: 'Risque', value: (r) => r.title },
          { header: 'Cotation brute', value: (r) => `${r.grossG}x${r.grossV}` },
          { header: 'Cotation nette', value: (r) => `${r.netG}x${r.netV}` },
          { header: 'Traitement', value: (r) => r.treatment ?? '' },
          { header: 'Propriétaire', value: (r) => r.ownerName ?? '' },
        ],
        risks,
      ),
    });

    files.push({
      path: '03_plan_action.csv',
      content: toCsv(
        [
          { header: 'ID', value: (a) => a.id },
          { header: 'Action', value: (a) => a.title },
          { header: 'Priorité', value: (a) => a.priority },
          { header: 'Statut', value: (a) => a.status },
          { header: 'Échéance', value: (a) => a.dueDate ?? '' },
          { header: 'Propriétaire', value: (a) => a.ownerName ?? '' },
        ],
        actions,
      ),
    });

    files.push({
      path: '04_vulnerabilites_pentests.csv',
      content: toCsv(
        [
          { header: 'ID', value: (v) => v.id },
          { header: 'Constat', value: (v) => v.title },
          { header: 'CVE', value: (v) => v.cveId ?? '' },
          { header: 'CVSS', value: (v) => (v.cvssScore !== null ? v.cvssScore.toFixed(1) : '') },
          { header: 'Sévérité', value: (v) => v.severity },
          { header: 'Statut', value: (v) => v.status },
          { header: 'SLA', value: (v) => v.dueDate ?? '' },
          { header: 'Actif', value: (v) => v.affectedAssetName ?? '' },
        ],
        vulns,
      ),
    });

    files.push({
      path: '05_rgpd_registre_aipd_dsar.json',
      content: JSON.stringify(
        {
          exportedOn: today,
          traitementsArt30: processing.map((p) => ({ id: p.id, name: p.name, purpose: p.purpose, legalBasis: p.legalBasis })),
          aipdArt35: dpias.map((d) => ({ id: d.id, title: d.title, status: d.status, residualRisk: d.residualRisk, validatedAt: d.validatedAt })),
          dsarArt15_22: dsars.map((r) => ({ reference: r.reference, rightType: r.rightType, status: r.status, receivedAt: r.receivedAt, dueAt: r.dueAt, closedAt: r.closedAt })),
        },
        null,
        2,
      ),
    });

    // Politiques publiées autorisées pour le demandeur (contrôle classification RBAC)
    for (const doc of docs) {
      if (!doc.publishedVersionId) continue;
      if (!canReadDocument(ctx.access, ctx.userId, doc)) continue;
      const body = await getVersionBody(tx, doc.publishedVersionId, { publishedOnly: true });
      if (body) {
        files.push({
          path: `06_politiques_publiees/${safeName(doc.type)}_${safeName(doc.title)}_v${safeName(doc.publishedSemver ?? '1.0')}.html`,
          content: `<!doctype html><html lang="fr"><meta charset="utf-8"><title>${escapeHtml(doc.title)}</title><body>${hardenDocumentHtml(body)}</body></html>`,
        });
      }
    }

    // Index des preuves + fichiers binaires stockés (jusqu'à 40 Mo cumulés)
    files.push({
      path: '07_preuves/00_index_preuves.csv',
      content: toCsv(
        [
          { header: 'ID', value: (e) => e.id },
          { header: 'Preuve', value: (e) => e.title },
          { header: 'Type', value: (e) => e.type },
          { header: 'Collectée le', value: (e) => e.collectedAt },
          { header: 'Valide jusqu’au', value: (e) => e.validUntil ?? '' },
          { header: 'SHA-256', value: (e) => e.sha256 },
        ],
        evidences,
      ),
    });

    const binRows = await tx.execute(sql`
      SELECT id, title, file_name, content
        FROM evidences
       WHERE content IS NOT NULL
       ORDER BY collected_at DESC
       LIMIT 100
    `);
    let usedBytes = 0;
    for (const row of binRows as unknown as { id: string; title: string; file_name: string | null; content: Buffer | null }[]) {
      if (!row.content) continue;
      if (usedBytes + row.content.length > MAX_EVIDENCE_PACK_BYTES) break;
      usedBytes += row.content.length;
      const fname = row.file_name ? safeName(row.file_name) : `${safeName(row.title)}.bin`;
      files.push({
        path: `07_preuves/${row.id.slice(0, 8)}_${fname}`,
        content: new Uint8Array(row.content),
      });
    }

    files.push({
      path: '08_journal_audit_chaine.json',
      content: JSON.stringify(
        {
          verifiedAt: new Date().toISOString(),
          chainHead,
          verification: chainCheck,
        },
        null,
        2,
      ),
    });

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'audit.pack_exported',
      objectType: 'audit_pack',
      objectId: ctx.tenantId,
      after: { fileCount: files.length },
      ip: clientIpFrom(req.headers),
      userAgent: req.headers.get('user-agent') || undefined,
    });
  });

  const { zip, manifestSha256 } = buildSealedAuditPack({
    tenantName: ctx.tenantName,
    generatedBy: ctx.userName,
    files,
  });

  const dateStamp = today.replace(/-/g, '');
  return new NextResponse(Buffer.from(zip), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="toron-pack-audit-${slug}-${dateStamp}.zip"`,
      'X-Toron-Manifest-Sha256': manifestSha256,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
