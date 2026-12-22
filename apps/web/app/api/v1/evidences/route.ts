import { createHash } from 'node:crypto';

import {
  EVIDENCE_MAX_BYTES,
  EVIDENCE_RECURRENCES,
  EVIDENCE_TYPES,
  clientIpFrom,
  evidenceFileError,
  type EvidenceRecurrence,
  type EvidenceType,
} from '@toron/core';
import { createEvidence, listEvidences, withTenant, writeAuditEntry } from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { scanContent } from '@/lib/antivirus';
import { authenticateApiRequest } from '@/lib/api-v1-auth';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { readJsonBody } from '@/lib/json-body';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export const dynamic = 'force-dynamic';

// Fichier encodé en base64 (un tiers plus long), plus les autres champs.
const MAX_BODY_BYTES = Math.ceil(EVIDENCE_MAX_BYTES / 3) * 4 + 64 * 1024;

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
  return NextResponse.json({ count: rows.length, items: rows }, { headers: auth.headers });
}

export async function POST(req: Request) {
  const auth = await authenticateApiRequest(req, 'write:evidences');
  if (!auth.ok) return auth.response;

  const body = await readJsonBody(req, MAX_BODY_BYTES);
  if (!body.ok) {
    return NextResponse.json(
      { error: body.reason === 'trop_volumineux' ? 'Corps de requête trop volumineux.' : 'Corps JSON invalide.' },
      { status: body.reason === 'trop_volumineux' ? 413 : 400, headers: auth.headers },
    );
  }
  const parsed = CreateEvidenceSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Données invalides.', issues: parsed.error.issues },
      { status: 400, headers: auth.headers },
    );
  }
  const d = parsed.data;
  const buffer = Buffer.from(d.contentBase64, 'base64');
  const fileErr = evidenceFileError({ name: d.fileName, size: buffer.length });
  if (fileErr) {
    return NextResponse.json(
      { error: fileErr.message, code: fileErr.code },
      { status: 400, headers: auth.headers },
    );
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const ip = clientIpFrom(req.headers);
  const userAgent = req.headers.get('user-agent')?.slice(0, 200) ?? undefined;

  const scan = await scanContent(buffer);
  if (scan.status === 'infecte') {
    await withTenant(appDb().db, auth.key.tenantId, (tx) =>
      writeAuditEntry(tx, {
        tenantId: auth.key.tenantId,
        actorUserId: auth.key.createdBy ?? undefined,
        action: 'upload.malware_blocked',
        objectType: 'upload',
        after: {
          apiKey: auth.key.keyName,
          fileName: d.fileName.slice(0, 200),
          sha256,
          signature: scan.signature,
        },
        ip,
        userAgent,
      }),
    );
    return NextResponse.json(
      { error: `Fichier rejeté par l’antivirus (${scan.signature}).`, code: 'FICHIER_INFECTE' },
      { status: 422, headers: auth.headers },
    );
  }
  if (scan.status !== 'sain' && scan.status !== 'desactive') {
    return NextResponse.json(
      {
        error: 'L’analyse antivirus est indisponible : le fichier n’a pas été enregistré.',
        code: 'ANTIVIRUS_INDISPONIBLE',
      },
      { status: 503, headers: auth.headers },
    );
  }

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
      after: { apiKey: auth.key.keyName, title: d.title, sha256, antivirus: scan.status },
      ip,
      userAgent,
    });
    return createdId;
  });

  void dispatchTenantWebhooks(auth.key.tenantId, 'evidence.uploaded', { id, title: d.title, sha256 });
  return NextResponse.json({ id, sha256 }, { status: 201, headers: auth.headers });
}
