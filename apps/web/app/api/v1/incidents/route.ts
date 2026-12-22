import { INCIDENT_SEVERITIES, type IncidentSeverity } from '@toron/core';
import { createIncident, listIncidents, withTenant, writeAuditEntry } from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { authenticateApiRequest } from '@/lib/api-v1-auth';
import { appDb } from '@/lib/db';
import { readJsonBody } from '@/lib/json-body';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export const dynamic = 'force-dynamic';

const CreateIncidentSchema = z.object({
  title: z.string().trim().min(2).max(200),
  severity: z.enum(INCIDENT_SEVERITIES).optional().default('majeur'),
  description: z.string().trim().max(4000).optional(),
});

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:all');
  if (!auth.ok) return auth.response;
  const rows = await withTenant(appDb().db, auth.key.tenantId, (tx) => listIncidents(tx));
  return NextResponse.json({ count: rows.length, items: rows });
}

export async function POST(req: Request) {
  const auth = await authenticateApiRequest(req, 'write:incidents');
  if (!auth.ok) return auth.response;

  const body = await readJsonBody(req, 256 * 1024);
  if (!body.ok) {
    return NextResponse.json(
      { error: body.reason === 'trop_volumineux' ? 'Corps de requête trop volumineux.' : 'Corps JSON invalide.' },
      { status: body.reason === 'trop_volumineux' ? 413 : 400, headers: auth.headers },
    );
  }
  const parsed = CreateIncidentSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Données invalides.', issues: parsed.error.issues }, { status: 400 });
  }
  const d = parsed.data;
  if (!auth.key.createdBy) {
    return NextResponse.json({ error: 'Clé API sans utilisateur créateur associé.' }, { status: 400 });
  }
  const detectedBy = auth.key.createdBy;
  const id = await withTenant(appDb().db, auth.key.tenantId, async (tx) => {
    const createdId = await createIncident(tx, {
      tenantId: auth.key.tenantId,
      title: d.title,
      severity: d.severity as IncidentSeverity,
      description: d.description ?? null,
      detectedBy,
    });
    await writeAuditEntry(tx, {
      tenantId: auth.key.tenantId,
      actorUserId: detectedBy,
      action: 'api.incident_created',
      objectType: 'incident',
      objectId: createdId,
      after: { apiKey: auth.key.keyName, title: d.title, severity: d.severity },
    });
    return createdId;
  });

  void dispatchTenantWebhooks(auth.key.tenantId, 'incident.created', {
    id,
    title: d.title,
    severity: d.severity,
  });

  return NextResponse.json({ id }, { status: 201 });
}
