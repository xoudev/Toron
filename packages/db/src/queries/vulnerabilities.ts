import type { VulnerabilitySeverity, VulnerabilitySource, VulnerabilityStatus } from '@toron/core';
import { eq, sql } from 'drizzle-orm';

import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

export interface VulnerabilityRow {
  id: string;
  title: string;
  source: VulnerabilitySource;
  campaignName: string | null;
  cveId: string | null;
  cvssScore: number | null;
  severity: VulnerabilitySeverity;
  status: VulnerabilityStatus;
  detectedAt: string;
  dueDate: string | null;
  remediatedAt: string | null;
  affectedAssetId: string | null;
  affectedAssetName: string | null;
  linkedRiskId: string | null;
  linkedRiskTitle: string | null;
  linkedActionId: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  description: string | null;
  remediationNotes: string | null;
  createdAt: Date;
}

export interface CreateVulnerabilityInput {
  tenantId: string;
  title: string;
  source: VulnerabilitySource;
  campaignName?: string | null;
  cveId?: string | null;
  cvssScore?: number | null;
  severity: VulnerabilitySeverity;
  detectedAt: string;
  dueDate?: string | null;
  affectedAssetId?: string | null;
  linkedRiskId?: string | null;
  ownerUserId?: string | null;
  description?: string | null;
  createdBy?: string | null;
}

export interface UpdateVulnerabilityInput {
  id: string;
  status?: VulnerabilityStatus;
  severity?: VulnerabilitySeverity;
  dueDate?: string | null;
  remediatedAt?: string | null;
  ownerUserId?: string | null;
  linkedActionId?: string | null;
  remediationNotes?: string | null;
}

export async function listVulnerabilities(tx: TenantTx): Promise<VulnerabilityRow[]> {
  const rows = await tx.execute(sql`
    SELECT v.id, v.title, v.source, v.campaign_name, v.cve_id, v.cvss_score::text AS cvss_score,
           v.severity, v.status, v.detected_at::text AS detected_at,
           v.due_date::text AS due_date, v.remediated_at::text AS remediated_at,
           v.affected_asset_id, a.name AS affected_asset_name,
           v.linked_risk_id, r.title AS linked_risk_title,
           v.linked_action_id, v.owner_user_id, u.name AS owner_name,
           v.description, v.remediation_notes, v.created_at::text AS created_at
      FROM vulnerabilities v
      LEFT JOIN assets a ON a.id = v.affected_asset_id
      LEFT JOIN risks r ON r.id = v.linked_risk_id
      LEFT JOIN users u ON u.id = v.owner_user_id
     ORDER BY
       CASE v.status WHEN 'ouverte' THEN 0 WHEN 'en_cours' THEN 1 WHEN 'retest' THEN 2 ELSE 3 END,
       CASE v.severity WHEN 'critique' THEN 0 WHEN 'elevee' THEN 1 WHEN 'moyenne' THEN 2 WHEN 'faible' THEN 3 ELSE 4 END,
       v.due_date ASC NULLS LAST, v.created_at DESC
  `);
  return (rows as unknown as {
    id: string;
    title: string;
    source: VulnerabilitySource;
    campaign_name: string | null;
    cve_id: string | null;
    cvss_score: string | null;
    severity: VulnerabilitySeverity;
    status: VulnerabilityStatus;
    detected_at: string;
    due_date: string | null;
    remediated_at: string | null;
    affected_asset_id: string | null;
    affected_asset_name: string | null;
    linked_risk_id: string | null;
    linked_risk_title: string | null;
    linked_action_id: string | null;
    owner_user_id: string | null;
    owner_name: string | null;
    description: string | null;
    remediation_notes: string | null;
    created_at: string;
  }[]).map((r) => ({
    id: r.id,
    title: r.title,
    source: r.source,
    campaignName: r.campaign_name,
    cveId: r.cve_id,
    cvssScore: r.cvss_score !== null ? Number(r.cvss_score) : null,
    severity: r.severity,
    status: r.status,
    detectedAt: r.detected_at,
    dueDate: r.due_date,
    remediatedAt: r.remediated_at,
    affectedAssetId: r.affected_asset_id,
    affectedAssetName: r.affected_asset_name,
    linkedRiskId: r.linked_risk_id,
    linkedRiskTitle: r.linked_risk_title,
    linkedActionId: r.linked_action_id,
    ownerUserId: r.owner_user_id,
    ownerName: r.owner_name,
    description: r.description,
    remediationNotes: r.remediation_notes,
    createdAt: new Date(r.created_at),
  }));
}

export async function createVulnerability(tx: TenantTx, input: CreateVulnerabilityInput): Promise<string> {
  const [row] = await tx
    .insert(schema.vulnerabilities)
    .values({
      tenantId: input.tenantId,
      title: input.title,
      source: input.source,
      campaignName: input.campaignName ?? null,
      cveId: input.cveId ?? null,
      cvssScore: input.cvssScore !== null && input.cvssScore !== undefined ? input.cvssScore.toFixed(1) : null,
      severity: input.severity,
      detectedAt: input.detectedAt,
      dueDate: input.dueDate ?? null,
      affectedAssetId: input.affectedAssetId ?? null,
      linkedRiskId: input.linkedRiskId ?? null,
      ownerUserId: input.ownerUserId ?? null,
      description: input.description ?? null,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.vulnerabilities.id });
  return row!.id;
}

export async function updateVulnerability(tx: TenantTx, input: UpdateVulnerabilityInput): Promise<number> {
  const patch: Partial<typeof schema.vulnerabilities.$inferInsert> = {};
  if (input.status !== undefined) patch.status = input.status;
  if (input.severity !== undefined) patch.severity = input.severity;
  if (input.dueDate !== undefined) patch.dueDate = input.dueDate;
  if (input.remediatedAt !== undefined) patch.remediatedAt = input.remediatedAt;
  if (input.ownerUserId !== undefined) patch.ownerUserId = input.ownerUserId;
  if (input.linkedActionId !== undefined) patch.linkedActionId = input.linkedActionId;
  if (input.remediationNotes !== undefined) patch.remediationNotes = input.remediationNotes;
  const u = await tx
    .update(schema.vulnerabilities)
    .set(patch)
    .where(eq(schema.vulnerabilities.id, input.id))
    .returning({ id: schema.vulnerabilities.id });
  return u.length;
}

export async function deleteVulnerability(tx: TenantTx, id: string): Promise<number> {
  const d = await tx
    .delete(schema.vulnerabilities)
    .where(eq(schema.vulnerabilities.id, id))
    .returning({ id: schema.vulnerabilities.id });
  return d.length;
}
