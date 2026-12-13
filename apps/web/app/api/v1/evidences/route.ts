import { createHash } from 'node:crypto';

import { EVIDENCE_MAX_BYTES, EVIDENCE_RECURRENCES, EVIDENCE_TYPES, type EvidenceRecurrence, type EvidenceType } from '@toron/core';
import { createEvidence, listEvidences, withTenant, writeAuditEntry } from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { scanContent } from '@/lib/antivirus';
import { authenticateApiRequest } from '@/lib/api-v1-auth';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export const dynamic = 'force-dynamic';

const CreateEvidenceSchema = z.object({
  title: z.string().trim().min(2).max(200),
  type: z.enum(EVIDENCE_TYPES).optional().default('export'),
  recurrence: z.enum(EVIDENCE_RECURRENCES).optional().default('ponctuelle'),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  fileName: z.string().trim().min(1).max(160).optional().default('evidence.json'),
  contentBase64: z.string().min(1),
});

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:all');
  if (!auth.ok) return auth.response;
  const rows = await withTenant(appDb().db, auth.key.tenantId, (tx) => listEvidences(tx));
  return NextResponse.json({ count: rows.length, items: rows });
}

export async function POST(req: Request) {
  const auth = await authenticateApiRequest(req, 'write:evidences');
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Corps JSON invalide.' }, { status: 400 });
  }
  const parsed = CreateEvidenceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Données invalides.', issues: parsed.error.issues }, { status: 400 });
  }
  const d = parsed.data;
  const buffer = Buffer.from(d.contentBase64, 'base64');
  if (buffer.length === 0 || buffer.length > EVIDENCE_MAX_BYTES) {
    return NextResponse.json({ error: 'Taille de fichier invalide (max 10 Mo).' }, { status: 400 });
  }

  const scan = await scanContent(buffer);
  if (scan.status === 'infecte') {
    return NextResponse.json({ error: `Fichier rejeté par l’antivirus (${scan.signature}).` }, { status: 422 });
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const id = await withTenant(appDb().db, auth.key.tenantId, async (tx) => {
    const createdId = await createEvidence(tx, {
      tenantId: auth.key.tenantId,
      title: d.title,
      type: d.type as EvidenceType,
      fileName: d.fileName,
      content: buffer,
      sha256,
      collectedAt: todayParis(),
      validUntil: d.validUntil ?? null,
      recurrence: d.recurrence as EvidenceRecurrence,
      collectorUserId: auth.key.createdBy ?? undefined,
    });
    await writeAuditEntry(tx, {
      tenantId: auth.key.tenantId,
      actorUserId: auth.key.createdBy ?? undefined,
      action: 'api.evidence_uploaded',
      objectType: 'evidence',
      objectId: createdId,
      after: { apiKey: auth.key.keyName, title: d.title, sha256 },
    });
    return createdId;
  });

  void dispatchTenantWebhooks(auth.key.tenantId, 'evidence.uploaded', { id, title: d.title, sha256 });
  return NextResponse.json({ id, sha256 }, { status: 201 });
}
