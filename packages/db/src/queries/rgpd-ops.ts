import type { DpiaRiskLevel, DpiaStatus, DsarRightType, DsarStatus } from '@toron/core';
import { eq, sql } from 'drizzle-orm';

import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

// ── AIPD / DPIA (Art. 35 RGPD) ───────────────────────────────────────────

export interface DpiaRow {
  id: string;
  processingId: string | null;
  processingName: string | null;
  title: string;
  status: DpiaStatus;
  necessitySummary: string | null;
  risksSummary: string | null;
  mitigationMeasures: string | null;
  residualRisk: DpiaRiskLevel;
  dpoOpinion: string | null;
  reviewerUserId: string | null;
  reviewerName: string | null;
  validatedAt: string | null;
  nextReviewAt: string | null;
  updatedAt: Date;
}

export interface CreateDpiaInput {
  tenantId: string;
  processingId?: string | null;
  title: string;
  necessitySummary?: string | null;
  risksSummary?: string | null;
  mitigationMeasures?: string | null;
  residualRisk?: DpiaRiskLevel;
  reviewerUserId?: string | null;
  nextReviewAt?: string | null;
  createdBy?: string | null;
}

export async function listDpiaAssessments(tx: TenantTx): Promise<DpiaRow[]> {
  const rows = await tx.execute(sql`
    SELECT d.id, d.processing_id, p.name AS processing_name, d.title, d.status,
           d.necessity_summary, d.risks_summary, d.mitigation_measures, d.residual_risk,
           d.dpo_opinion, d.reviewer_user_id, u.name AS reviewer_name,
           d.validated_at::text AS validated_at, d.next_review_at::text AS next_review_at,
           d.updated_at::text AS updated_at
      FROM dpia_assessments d
      LEFT JOIN processing_activities p ON p.id = d.processing_id
      LEFT JOIN users u ON u.id = d.reviewer_user_id
     ORDER BY d.updated_at DESC
  `);
  return (rows as unknown as {
    id: string;
    processing_id: string | null;
    processing_name: string | null;
    title: string;
    status: DpiaStatus;
    necessity_summary: string | null;
    risks_summary: string | null;
    mitigation_measures: string | null;
    residual_risk: DpiaRiskLevel;
    dpo_opinion: string | null;
    reviewer_user_id: string | null;
    reviewer_name: string | null;
    validated_at: string | null;
    next_review_at: string | null;
    updated_at: string;
  }[]).map((r) => ({
    id: r.id,
    processingId: r.processing_id,
    processingName: r.processing_name,
    title: r.title,
    status: r.status,
    necessitySummary: r.necessity_summary,
    risksSummary: r.risks_summary,
    mitigationMeasures: r.mitigation_measures,
    residualRisk: r.residual_risk,
    dpoOpinion: r.dpo_opinion,
    reviewerUserId: r.reviewer_user_id,
    reviewerName: r.reviewer_name,
    validatedAt: r.validated_at,
    nextReviewAt: r.next_review_at,
    updatedAt: new Date(r.updated_at),
  }));
}

export async function createDpiaAssessment(tx: TenantTx, input: CreateDpiaInput): Promise<string> {
  const [row] = await tx
    .insert(schema.dpiaAssessments)
    .values({
      tenantId: input.tenantId,
      processingId: input.processingId ?? null,
      title: input.title,
      necessitySummary: input.necessitySummary ?? null,
      risksSummary: input.risksSummary ?? null,
      mitigationMeasures: input.mitigationMeasures ?? null,
      residualRisk: input.residualRisk ?? 'modere',
      reviewerUserId: input.reviewerUserId ?? null,
      nextReviewAt: input.nextReviewAt ?? null,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.dpiaAssessments.id });
  return row!.id;
}

export async function updateDpiaAssessment(
  tx: TenantTx,
  input: {
    id: string;
    status?: DpiaStatus;
    residualRisk?: DpiaRiskLevel;
    dpoOpinion?: string | null;
    validatedAt?: string | null;
    nextReviewAt?: string | null;
  },
): Promise<number> {
  const patch: Partial<typeof schema.dpiaAssessments.$inferInsert> = {};
  if (input.status !== undefined) patch.status = input.status;
  if (input.residualRisk !== undefined) patch.residualRisk = input.residualRisk;
  if (input.dpoOpinion !== undefined) patch.dpoOpinion = input.dpoOpinion;
  if (input.validatedAt !== undefined) patch.validatedAt = input.validatedAt;
  if (input.nextReviewAt !== undefined) patch.nextReviewAt = input.nextReviewAt;
  const u = await tx
    .update(schema.dpiaAssessments)
    .set(patch)
    .where(eq(schema.dpiaAssessments.id, input.id))
    .returning({ id: schema.dpiaAssessments.id });
  return u.length;
}

export async function deleteDpiaAssessment(tx: TenantTx, id: string): Promise<number> {
  const d = await tx
    .delete(schema.dpiaAssessments)
    .where(eq(schema.dpiaAssessments.id, id))
    .returning({ id: schema.dpiaAssessments.id });
  return d.length;
}

// ── DSAR — Exercice des droits (Art. 15-22 RGPD) ─────────────────────────

export interface DsarRow {
  id: string;
  reference: string;
  requesterLabel: string;
  rightType: DsarRightType;
  receivedAt: string;
  dueAt: string;
  extendedDueAt: string | null;
  status: DsarStatus;
  identityVerified: boolean;
  ownerUserId: string | null;
  ownerName: string | null;
  responseSummary: string | null;
  closedAt: string | null;
}

export interface CreateDsarInput {
  tenantId: string;
  reference: string;
  requesterLabel: string;
  rightType: DsarRightType;
  receivedAt: string;
  dueAt: string;
  identityVerified?: boolean;
  ownerUserId?: string | null;
  createdBy?: string | null;
}

export async function listDsarRequests(tx: TenantTx): Promise<DsarRow[]> {
  const rows = await tx.execute(sql`
    SELECT r.id, r.reference, r.requester_label, r.right_type,
           r.received_at::text AS received_at, r.due_at::text AS due_at,
           r.extended_due_at::text AS extended_due_at, r.status,
           r.identity_verified, r.owner_user_id, u.name AS owner_name,
           r.response_summary, r.closed_at::text AS closed_at
      FROM dsar_requests r
      LEFT JOIN users u ON u.id = r.owner_user_id
     ORDER BY
       CASE r.status WHEN 'recue' THEN 0 WHEN 'en_cours' THEN 1 ELSE 2 END,
       COALESCE(r.extended_due_at, r.due_at) ASC
  `);
  return (rows as unknown as {
    id: string;
    reference: string;
    requester_label: string;
    right_type: DsarRightType;
    received_at: string;
    due_at: string;
    extended_due_at: string | null;
    status: DsarStatus;
    identity_verified: boolean;
    owner_user_id: string | null;
    owner_name: string | null;
    response_summary: string | null;
    closed_at: string | null;
  }[]).map((r) => ({
    id: r.id,
    reference: r.reference,
    requesterLabel: r.requester_label,
    rightType: r.right_type,
    receivedAt: r.received_at,
    dueAt: r.due_at,
    extendedDueAt: r.extended_due_at,
    status: r.status,
    identityVerified: r.identity_verified,
    ownerUserId: r.owner_user_id,
    ownerName: r.owner_name,
    responseSummary: r.response_summary,
    closedAt: r.closed_at,
  }));
}

export async function createDsarRequest(tx: TenantTx, input: CreateDsarInput): Promise<string> {
  const [row] = await tx
    .insert(schema.dsarRequests)
    .values({
      tenantId: input.tenantId,
      reference: input.reference,
      requesterLabel: input.requesterLabel,
      rightType: input.rightType,
      receivedAt: input.receivedAt,
      dueAt: input.dueAt,
      identityVerified: input.identityVerified ?? false,
      ownerUserId: input.ownerUserId ?? null,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.dsarRequests.id });
  return row!.id;
}

export async function updateDsarRequest(
  tx: TenantTx,
  input: {
    id: string;
    status?: DsarStatus;
    identityVerified?: boolean;
    extendedDueAt?: string | null;
    responseSummary?: string | null;
    closedAt?: string | null;
  },
): Promise<number> {
  const patch: Partial<typeof schema.dsarRequests.$inferInsert> = {};
  if (input.status !== undefined) patch.status = input.status;
  if (input.identityVerified !== undefined) patch.identityVerified = input.identityVerified;
  if (input.extendedDueAt !== undefined) patch.extendedDueAt = input.extendedDueAt;
  if (input.responseSummary !== undefined) patch.responseSummary = input.responseSummary;
  if (input.closedAt !== undefined) patch.closedAt = input.closedAt;
  const u = await tx
    .update(schema.dsarRequests)
    .set(patch)
    .where(eq(schema.dsarRequests.id, input.id))
    .returning({ id: schema.dsarRequests.id });
  return u.length;
}
