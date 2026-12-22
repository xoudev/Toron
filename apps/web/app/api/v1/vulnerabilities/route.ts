import {
  VULNERABILITY_SEVERITIES,
  VULNERABILITY_SOURCES,
  severityFromCvss,
  suggestedVulnerabilityDueDate,
  type VulnerabilitySeverity,
  type VulnerabilitySource,
} from '@toron/core';
import { createVulnerability, listVulnerabilities, withTenant, writeAuditEntry } from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { authenticateApiRequest } from '@/lib/api-v1-auth';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { readJsonBody } from '@/lib/json-body';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export const dynamic = 'force-dynamic';

const CreateVulnSchema = z.object({
  title: z.string().trim().min(2).max(240),
  source: z.enum(VULNERABILITY_SOURCES).optional().default('scan'),
  campaignName: z.string().trim().max(160).optional(),
  cveId: z.string().trim().max(40).optional(),
  cvssScore: z.number().min(0).max(10).optional(),
  severity: z.enum(VULNERABILITY_SEVERITIES).optional(),
  detectedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  description: z.string().trim().max(4000).optional(),
});

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:all');
  if (!auth.ok) return auth.response;
  const rows = await withTenant(appDb().db, auth.key.tenantId, (tx) => listVulnerabilities(tx));
  return NextResponse.json({ count: rows.length, items: rows });
}

export async function POST(req: Request) {
  const auth = await authenticateApiRequest(req, 'write:vulnerabilities');
  if (!auth.ok) return auth.response;

  const body = await readJsonBody(req, 256 * 1024);
  if (!body.ok) {
    return NextResponse.json(
      { error: body.reason === 'trop_volumineux' ? 'Corps de requête trop volumineux.' : 'Corps JSON invalide.' },
      { status: body.reason === 'trop_volumineux' ? 413 : 400, headers: auth.headers },
    );
  }
  const parsed = CreateVulnSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Données invalides.', issues: parsed.error.issues }, { status: 400 });
  }

  const d = parsed.data;
  const detectedAt = d.detectedAt ?? todayParis();
  const severity: VulnerabilitySeverity = d.severity ?? severityFromCvss(d.cvssScore);
  const dueDate = d.dueDate ?? suggestedVulnerabilityDueDate(detectedAt, severity);

  const id = await withTenant(appDb().db, auth.key.tenantId, async (tx) => {
    const createdId = await createVulnerability(tx, {
      tenantId: auth.key.tenantId,
      title: d.title,
      source: d.source as VulnerabilitySource,
      campaignName: d.campaignName ?? null,
      cveId: d.cveId?.toUpperCase() ?? null,
      cvssScore: d.cvssScore ?? null,
      severity,
      detectedAt,
      dueDate,
      description: d.description ?? null,
      createdBy: auth.key.createdBy,
    });
    await writeAuditEntry(tx, {
      tenantId: auth.key.tenantId,
      actorUserId: auth.key.createdBy ?? undefined,
      action: 'api.vulnerability_created',
      objectType: 'vulnerability',
      objectId: createdId,
      after: { apiKey: auth.key.keyName, title: d.title, severity, cveId: d.cveId ?? null },
    });
    return createdId;
  });

  if (severity === 'critique' || severity === 'elevee') {
    void dispatchTenantWebhooks(auth.key.tenantId, 'vulnerability.critical', {
      id,
      title: d.title,
      severity,
      cveId: d.cveId ?? null,
      dueDate,
    });
  }

  return NextResponse.json({ id, severity, dueDate }, { status: 201 });
}
