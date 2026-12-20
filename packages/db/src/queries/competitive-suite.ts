import type {
  AiRiskLevel,
  AutomationAction,
  AutomationTrigger,
  RagCitation,
  UarDecision,
  WebhookFormat,
} from '@toron/core';
import { and, asc, desc, eq, sql } from 'drizzle-orm';

import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

// ── 1. Assistant IA local & RAG (Tori) ──────────────────────────────────

export type AiProviderKind = 'ollama' | 'openai_compat' | 'extractive';

export interface AiConfigRow {
  enabled: boolean;
  provider: AiProviderKind;
  endpointUrl: string;
  model: string;
  embeddingModel: string;
  temperature: number;
  maxContextChunks: number;
  systemInstructions: string;
  lastTestedAt: Date | null;
  lastTestOk: boolean | null;
}

export interface UpsertAiConfigInput {
  enabled: boolean;
  provider: AiProviderKind;
  endpointUrl: string;
  model: string;
  embeddingModel?: string;
  temperature?: number;
  maxContextChunks?: number;
  systemInstructions?: string;
}

function defaultAiConfig(): AiConfigRow {
  return {
    enabled: true,
    provider: 'ollama',
    endpointUrl: process.env.TORON_OLLAMA_URL?.trim() || 'http://127.0.0.1:11434',
    model: process.env.TORON_OLLAMA_MODEL?.trim() || 'qwen2.5:1.5b',
    embeddingModel: '',
    temperature: 0.2,
    maxContextChunks: 6,
    systemInstructions: '',
    lastTestedAt: null,
    lastTestOk: null,
  };
}

export async function getAiConfig(tx: TenantTx): Promise<AiConfigRow> {
  const [row] = await tx.select().from(schema.aiConfigs);
  if (!row) return defaultAiConfig();
  return {
    enabled: row.enabled,
    provider: (row.provider as AiProviderKind) || 'ollama',
    endpointUrl: row.endpointUrl,
    model: row.model,
    embeddingModel: row.embeddingModel,
    temperature: Number(row.temperature ?? 0.2),
    maxContextChunks: row.maxContextChunks,
    systemInstructions: row.systemInstructions,
    lastTestedAt: row.lastTestedAt ?? null,
    lastTestOk: row.lastTestOk ?? null,
  };
}

export async function upsertAiConfig(
  tx: TenantTx,
  tenantId: string,
  input: UpsertAiConfigInput,
): Promise<void> {
  const temp = Math.min(1, Math.max(0, Number(input.temperature ?? 0.2))).toFixed(2);
  const chunks = Math.min(12, Math.max(2, Math.round(input.maxContextChunks ?? 6)));
  const [existing] = await tx.select({ id: schema.aiConfigs.id }).from(schema.aiConfigs);
  if (existing) {
    await tx
      .update(schema.aiConfigs)
      .set({
        enabled: input.enabled,
        provider: input.provider,
        endpointUrl: input.endpointUrl,
        model: input.model,
        embeddingModel: input.embeddingModel ?? '',
        temperature: temp,
        maxContextChunks: chunks,
        systemInstructions: input.systemInstructions ?? '',
      })
      .where(eq(schema.aiConfigs.id, existing.id));
  } else {
    await tx.insert(schema.aiConfigs).values({
      tenantId,
      enabled: input.enabled,
      provider: input.provider,
      endpointUrl: input.endpointUrl,
      model: input.model,
      embeddingModel: input.embeddingModel ?? '',
      temperature: temp,
      maxContextChunks: chunks,
      systemInstructions: input.systemInstructions ?? '',
    });
  }
}

export async function recordAiConfigTest(
  tx: TenantTx,
  tenantId: string,
  ok: boolean,
): Promise<void> {
  const [existing] = await tx.select({ id: schema.aiConfigs.id }).from(schema.aiConfigs);
  if (existing) {
    await tx
      .update(schema.aiConfigs)
      .set({ lastTestedAt: new Date(), lastTestOk: ok })
      .where(eq(schema.aiConfigs.id, existing.id));
  } else {
    const d = defaultAiConfig();
    await tx.insert(schema.aiConfigs).values({
      tenantId,
      enabled: d.enabled,
      provider: d.provider,
      endpointUrl: d.endpointUrl,
      model: d.model,
      embeddingModel: d.embeddingModel,
      temperature: d.temperature.toFixed(2),
      maxContextChunks: d.maxContextChunks,
      systemInstructions: d.systemInstructions,
      lastTestedAt: new Date(),
      lastTestOk: ok,
    });
  }
}

export interface AiConversationRow {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AiMessageRow {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: RagCitation[];
  engineUsed: string | null;
  createdAt: Date;
}

export async function listAiConversations(tx: TenantTx, userId: string): Promise<AiConversationRow[]> {
  const rows = await tx
    .select({
      id: schema.aiConversations.id,
      title: schema.aiConversations.title,
      createdAt: schema.aiConversations.createdAt,
      updatedAt: schema.aiConversations.updatedAt,
    })
    .from(schema.aiConversations)
    .where(eq(schema.aiConversations.userId, userId))
    .orderBy(desc(schema.aiConversations.updatedAt))
    .limit(20);
  return rows;
}

export async function createAiConversation(
  tx: TenantTx,
  tenantId: string,
  userId: string,
  title: string,
): Promise<string> {
  const [row] = await tx
    .insert(schema.aiConversations)
    .values({
      tenantId,
      userId,
      title: title.trim().slice(0, 110) || 'Nouvelle conversation',
    })
    .returning({ id: schema.aiConversations.id });
  return row!.id;
}

export async function touchAiConversation(
  tx: TenantTx,
  conversationId: string,
  userId: string,
): Promise<boolean> {
  const updated = await tx
    .update(schema.aiConversations)
    .set({ updatedAt: new Date() })
    .where(and(eq(schema.aiConversations.id, conversationId), eq(schema.aiConversations.userId, userId)))
    .returning({ id: schema.aiConversations.id });
  return updated.length > 0;
}

export async function deleteAiConversation(
  tx: TenantTx,
  conversationId: string,
  userId: string,
): Promise<boolean> {
  const del = await tx
    .delete(schema.aiConversations)
    .where(and(eq(schema.aiConversations.id, conversationId), eq(schema.aiConversations.userId, userId)))
    .returning({ id: schema.aiConversations.id });
  return del.length > 0;
}

export async function listAiMessages(
  tx: TenantTx,
  conversationId: string,
): Promise<AiMessageRow[]> {
  const rows = await tx
    .select()
    .from(schema.aiMessages)
    .where(eq(schema.aiMessages.conversationId, conversationId))
    .orderBy(asc(schema.aiMessages.createdAt))
    .limit(60);
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversationId,
    role: r.role === 'assistant' ? 'assistant' : 'user',
    content: r.content,
    citations: Array.isArray(r.citations) ? (r.citations as RagCitation[]) : [],
    engineUsed: r.engineUsed ?? null,
    createdAt: r.createdAt,
  }));
}

export async function addAiMessage(
  tx: TenantTx,
  input: {
    tenantId: string;
    conversationId: string;
    role: 'user' | 'assistant';
    content: string;
    citations?: RagCitation[];
    engineUsed?: string | null;
  },
): Promise<string> {
  const [row] = await tx
    .insert(schema.aiMessages)
    .values({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      citations: input.citations ?? [],
      engineUsed: input.engineUsed ?? null,
    })
    .returning({ id: schema.aiMessages.id });
  return row!.id;
}

// ── 2. Revues d'accès utilisateurs (UAR) ────────────────────────────────

export interface AccessReviewCampaignRow {
  id: string;
  title: string;
  targetSystem: string;
  reviewerUserId: string | null;
  reviewerName: string | null;
  dueDate: string | null;
  status: 'ouverte' | 'cloturee';
  sealedEvidenceId: string | null;
  sealedEvidenceTitle: string | null;
  closedAt: Date | null;
  createdAt: Date;
  totalItems: number;
  decidedItems: number;
  revokeOrReduceCount: number;
  privilegedPending: number;
}

export interface AccessReviewItemRow {
  id: string;
  campaignId: string;
  accountName: string;
  accountEmail: string | null;
  privilegeLevel: string;
  isPrivileged: boolean;
  lastLoginAt: string | null;
  decision: UarDecision;
  justification: string | null;
  decidedByName: string | null;
  decidedAt: Date | null;
  linkedActionId: string | null;
}

export async function listAccessReviewCampaigns(tx: TenantTx): Promise<AccessReviewCampaignRow[]> {
  const rows = await tx.execute(sql`
    SELECT c.id, c.title, c.target_system, c.reviewer_user_id,
           u.name AS reviewer_name, c.due_date::text, c.status,
           c.sealed_evidence_id, e.title AS sealed_evidence_title,
           c.closed_at::text, c.created_at::text,
           COUNT(i.id)::int AS total_items,
           COUNT(i.id) FILTER (WHERE i.decision <> 'en_attente')::int AS decided_items,
           COUNT(i.id) FILTER (WHERE i.decision IN ('revoquer', 'reduire'))::int AS revoke_or_reduce_count,
           COUNT(i.id) FILTER (WHERE i.is_privileged AND i.decision = 'en_attente')::int AS privileged_pending
    FROM access_review_campaigns c
    LEFT JOIN users u ON u.id = c.reviewer_user_id
    LEFT JOIN evidences e ON e.id = c.sealed_evidence_id
    LEFT JOIN access_review_items i ON i.campaign_id = c.id
    GROUP BY c.id, u.name, e.title
    ORDER BY (c.status = 'cloturee'), c.created_at DESC
  `);
  return (rows as unknown as {
    id: string;
    title: string;
    target_system: string;
    reviewer_user_id: string | null;
    reviewer_name: string | null;
    due_date: string | null;
    status: 'ouverte' | 'cloturee';
    sealed_evidence_id: string | null;
    sealed_evidence_title: string | null;
    closed_at: string | null;
    created_at: string;
    total_items: number;
    decided_items: number;
    revoke_or_reduce_count: number;
    privileged_pending: number;
  }[]).map((r) => ({
    id: r.id,
    title: r.title,
    targetSystem: r.target_system,
    reviewerUserId: r.reviewer_user_id,
    reviewerName: r.reviewer_name,
    dueDate: r.due_date,
    status: r.status,
    sealedEvidenceId: r.sealed_evidence_id,
    sealedEvidenceTitle: r.sealed_evidence_title,
    closedAt: r.closed_at ? new Date(r.closed_at) : null,
    createdAt: new Date(r.created_at),
    totalItems: Number(r.total_items ?? 0),
    decidedItems: Number(r.decided_items ?? 0),
    revokeOrReduceCount: Number(r.revoke_or_reduce_count ?? 0),
    privilegedPending: Number(r.privileged_pending ?? 0),
  }));
}

export async function createAccessReviewCampaign(
  tx: TenantTx,
  input: {
    tenantId: string;
    title: string;
    targetSystem: string;
    reviewerUserId?: string | null;
    dueDate?: string | null;
    createdBy?: string | null;
  },
): Promise<string> {
  const [row] = await tx
    .insert(schema.accessReviewCampaigns)
    .values({
      tenantId: input.tenantId,
      title: input.title,
      targetSystem: input.targetSystem,
      reviewerUserId: input.reviewerUserId ?? null,
      dueDate: input.dueDate || null,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.accessReviewCampaigns.id });
  return row!.id;
}

export async function listAccessReviewItems(
  tx: TenantTx,
  campaignId?: string,
): Promise<AccessReviewItemRow[]> {
  const rows = await tx.execute(
    campaignId
      ? sql`
        SELECT i.id, i.campaign_id, i.account_name, i.account_email, i.privilege_level,
               i.is_privileged, i.last_login_at, i.decision, i.justification,
               u.name AS decided_by_name, i.decided_at::text, i.linked_action_id
        FROM access_review_items i
        LEFT JOIN users u ON u.id = i.decided_by
        WHERE i.campaign_id = ${campaignId}
        ORDER BY i.is_privileged DESC, i.account_name ASC
      `
      : sql`
        SELECT i.id, i.campaign_id, i.account_name, i.account_email, i.privilege_level,
               i.is_privileged, i.last_login_at, i.decision, i.justification,
               u.name AS decided_by_name, i.decided_at::text, i.linked_action_id
        FROM access_review_items i
        LEFT JOIN users u ON u.id = i.decided_by
        ORDER BY i.is_privileged DESC, i.account_name ASC
      `,
  );
  return (rows as unknown as {
    id: string;
    campaign_id: string;
    account_name: string;
    account_email: string | null;
    privilege_level: string;
    is_privileged: boolean;
    last_login_at: string | null;
    decision: UarDecision;
    justification: string | null;
    decided_by_name: string | null;
    decided_at: string | null;
    linked_action_id: string | null;
  }[]).map((r) => ({
    id: r.id,
    campaignId: r.campaign_id,
    accountName: r.account_name,
    accountEmail: r.account_email,
    privilegeLevel: r.privilege_level,
    isPrivileged: Boolean(r.is_privileged),
    lastLoginAt: r.last_login_at,
    decision: r.decision,
    justification: r.justification,
    decidedByName: r.decided_by_name,
    decidedAt: r.decided_at ? new Date(r.decided_at) : null,
    linkedActionId: r.linked_action_id,
  }));
}

export async function addAccessReviewItems(
  tx: TenantTx,
  input: {
    tenantId: string;
    campaignId: string;
    items: readonly {
      accountName: string;
      accountEmail?: string | null;
      privilegeLevel: string;
      isPrivileged: boolean;
      lastLoginAt?: string | null;
    }[];
  },
): Promise<number> {
  if (input.items.length === 0) return 0;
  const rows = await tx
    .insert(schema.accessReviewItems)
    .values(
      input.items.map((it) => ({
        tenantId: input.tenantId,
        campaignId: input.campaignId,
        accountName: it.accountName,
        accountEmail: it.accountEmail ?? null,
        privilegeLevel: it.privilegeLevel,
        isPrivileged: it.isPrivileged,
        lastLoginAt: it.lastLoginAt ?? null,
      })),
    )
    .returning({ id: schema.accessReviewItems.id });
  return rows.length;
}

export async function decideAccessReviewItem(
  tx: TenantTx,
  input: {
    itemId: string;
    decision: UarDecision;
    justification?: string | null;
    decidedBy: string;
  },
): Promise<boolean> {
  const updated = await tx
    .update(schema.accessReviewItems)
    .set({
      decision: input.decision,
      justification: input.justification?.trim() || null,
      decidedBy: input.decision === 'en_attente' ? null : input.decidedBy,
      decidedAt: input.decision === 'en_attente' ? null : new Date(),
    })
    .where(eq(schema.accessReviewItems.id, input.itemId))
    .returning({ id: schema.accessReviewItems.id });
  return updated.length > 0;
}

export async function linkAccessReviewItemAction(
  tx: TenantTx,
  itemId: string,
  actionId: string,
): Promise<void> {
  await tx
    .update(schema.accessReviewItems)
    .set({ linkedActionId: actionId })
    .where(eq(schema.accessReviewItems.id, itemId));
}

export async function sealAccessReviewCampaign(
  tx: TenantTx,
  campaignId: string,
  evidenceId: string,
): Promise<void> {
  await tx
    .update(schema.accessReviewCampaigns)
    .set({
      status: 'cloturee',
      sealedEvidenceId: evidenceId,
      closedAt: new Date(),
    })
    .where(eq(schema.accessReviewCampaigns.id, campaignId));
}

export async function deleteAccessReviewCampaign(
  tx: TenantTx,
  campaignId: string,
): Promise<boolean> {
  const del = await tx
    .delete(schema.accessReviewCampaigns)
    .where(eq(schema.accessReviewCampaigns.id, campaignId))
    .returning({ id: schema.accessReviewCampaigns.id });
  return del.length > 0;
}

// ── 3. Registre EU AI Act & ISO/IEC 42001 ───────────────────────────────

export interface AiSystemRow {
  id: string;
  name: string;
  provider: string;
  purpose: string;
  domain: string;
  deploymentRole: 'deployer' | 'provider' | 'importer' | 'distributor';
  riskLevel: AiRiskLevel;
  usesPersonalData: boolean;
  humanOversight: string | null;
  transparencyNotice: boolean;
  friaDone: boolean;
  technicalDocReady: boolean;
  status: 'en_evaluation' | 'approuve' | 'surveillance' | 'suspendu';
  ownerUserId: string | null;
  ownerName: string | null;
  supplierId: string | null;
  supplierName: string | null;
  processingId: string | null;
  processingName: string | null;
  nextReviewAt: string | null;
  createdAt: Date;
}

export interface UpsertAiSystemInput {
  name: string;
  provider: string;
  purpose: string;
  domain: string;
  deploymentRole: 'deployer' | 'provider' | 'importer' | 'distributor';
  riskLevel: AiRiskLevel;
  usesPersonalData: boolean;
  humanOversight?: string | null;
  transparencyNotice: boolean;
  friaDone: boolean;
  technicalDocReady: boolean;
  status: 'en_evaluation' | 'approuve' | 'surveillance' | 'suspendu';
  ownerUserId?: string | null;
  supplierId?: string | null;
  processingId?: string | null;
  nextReviewAt?: string | null;
}

export async function listAiSystems(tx: TenantTx): Promise<AiSystemRow[]> {
  const rows = await tx.execute(sql`
    SELECT a.id, a.name, a.provider, a.purpose, a.domain, a.deployment_role, a.risk_level,
           a.uses_personal_data, a.human_oversight, a.transparency_notice, a.fria_done,
           a.technical_doc_ready, a.status, a.owner_user_id, u.name AS owner_name,
           a.supplier_id, s.name AS supplier_name,
           a.processing_id, p.name AS processing_name,
           a.next_review_at::text, a.created_at::text
    FROM ai_systems a
    LEFT JOIN users u ON u.id = a.owner_user_id
    LEFT JOIN suppliers s ON s.id = a.supplier_id
    LEFT JOIN processing_activities p ON p.id = a.processing_id
    ORDER BY
      CASE a.risk_level
        WHEN 'interdit' THEN 1
        WHEN 'haut_risque' THEN 2
        WHEN 'gpai' THEN 3
        WHEN 'limite' THEN 4
        ELSE 5
      END,
      a.name ASC
  `);
  return (rows as unknown as {
    id: string;
    name: string;
    provider: string;
    purpose: string;
    domain: string;
    deployment_role: AiSystemRow['deploymentRole'];
    risk_level: AiRiskLevel;
    uses_personal_data: boolean;
    human_oversight: string | null;
    transparency_notice: boolean;
    fria_done: boolean;
    technical_doc_ready: boolean;
    status: AiSystemRow['status'];
    owner_user_id: string | null;
    owner_name: string | null;
    supplier_id: string | null;
    supplier_name: string | null;
    processing_id: string | null;
    processing_name: string | null;
    next_review_at: string | null;
    created_at: string;
  }[]).map((r) => ({
    id: r.id,
    name: r.name,
    provider: r.provider,
    purpose: r.purpose,
    domain: r.domain,
    deploymentRole: r.deployment_role,
    riskLevel: r.risk_level,
    usesPersonalData: Boolean(r.uses_personal_data),
    humanOversight: r.human_oversight,
    transparencyNotice: Boolean(r.transparency_notice),
    friaDone: Boolean(r.fria_done),
    technicalDocReady: Boolean(r.technical_doc_ready),
    status: r.status,
    ownerUserId: r.owner_user_id,
    ownerName: r.owner_name,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    processingId: r.processing_id,
    processingName: r.processing_name,
    nextReviewAt: r.next_review_at,
    createdAt: new Date(r.created_at),
  }));
}

export async function createAiSystem(
  tx: TenantTx,
  tenantId: string,
  createdBy: string | null,
  input: UpsertAiSystemInput,
): Promise<string> {
  const [row] = await tx
    .insert(schema.aiSystems)
    .values({
      tenantId,
      name: input.name,
      provider: input.provider,
      purpose: input.purpose,
      domain: input.domain,
      deploymentRole: input.deploymentRole,
      riskLevel: input.riskLevel,
      usesPersonalData: input.usesPersonalData,
      humanOversight: input.humanOversight ?? null,
      transparencyNotice: input.transparencyNotice,
      friaDone: input.friaDone,
      technicalDocReady: input.technicalDocReady,
      status: input.status,
      ownerUserId: input.ownerUserId || null,
      supplierId: input.supplierId || null,
      processingId: input.processingId || null,
      nextReviewAt: input.nextReviewAt || null,
      createdBy,
    })
    .returning({ id: schema.aiSystems.id });
  return row!.id;
}

export async function updateAiSystem(
  tx: TenantTx,
  id: string,
  input: Partial<UpsertAiSystemInput>,
): Promise<boolean> {
  const updated = await tx
    .update(schema.aiSystems)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.provider !== undefined ? { provider: input.provider } : {}),
      ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
      ...(input.domain !== undefined ? { domain: input.domain } : {}),
      ...(input.deploymentRole !== undefined ? { deploymentRole: input.deploymentRole } : {}),
      ...(input.riskLevel !== undefined ? { riskLevel: input.riskLevel } : {}),
      ...(input.usesPersonalData !== undefined ? { usesPersonalData: input.usesPersonalData } : {}),
      ...(input.humanOversight !== undefined ? { humanOversight: input.humanOversight ?? null } : {}),
      ...(input.transparencyNotice !== undefined ? { transparencyNotice: input.transparencyNotice } : {}),
      ...(input.friaDone !== undefined ? { friaDone: input.friaDone } : {}),
      ...(input.technicalDocReady !== undefined ? { technicalDocReady: input.technicalDocReady } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId || null } : {}),
      ...(input.supplierId !== undefined ? { supplierId: input.supplierId || null } : {}),
      ...(input.processingId !== undefined ? { processingId: input.processingId || null } : {}),
      ...(input.nextReviewAt !== undefined ? { nextReviewAt: input.nextReviewAt || null } : {}),
    })
    .where(eq(schema.aiSystems.id, id))
    .returning({ id: schema.aiSystems.id });
  return updated.length > 0;
}

export async function deleteAiSystem(tx: TenantTx, id: string): Promise<boolean> {
  const del = await tx
    .delete(schema.aiSystems)
    .where(eq(schema.aiSystems.id, id))
    .returning({ id: schema.aiSystems.id });
  return del.length > 0;
}

// ── 4. Automatisations GRC & Webhooks Slack / Teams / Mattermost ────────

export interface AutomationRuleRow {
  id: string;
  name: string;
  triggerKind: AutomationTrigger;
  actionKind: AutomationAction;
  webhookFormat: WebhookFormat;
  webhookUrl: string | null;
  enabled: boolean;
  lastRunAt: Date | null;
  runCount: number;
  createdAt: Date;
}

export interface AutomationRunRow {
  id: string;
  ruleId: string;
  ruleName: string;
  matchedCount: number;
  actionsTaken: number;
  status: 'ok' | 'erreur';
  summary: string;
  executedAt: Date;
}

export async function listAutomationRules(tx: TenantTx): Promise<AutomationRuleRow[]> {
  const rows = await tx
    .select()
    .from(schema.automationRules)
    .orderBy(desc(schema.automationRules.enabled), asc(schema.automationRules.name));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    triggerKind: r.triggerKind as AutomationTrigger,
    actionKind: r.actionKind as AutomationAction,
    webhookFormat: (r.webhookFormat as WebhookFormat) || 'generic',
    webhookUrl: r.webhookUrl ?? null,
    enabled: r.enabled,
    lastRunAt: r.lastRunAt ?? null,
    runCount: r.runCount,
    createdAt: r.createdAt,
  }));
}

export async function createAutomationRule(
  tx: TenantTx,
  input: {
    tenantId: string;
    name: string;
    triggerKind: AutomationTrigger;
    actionKind: AutomationAction;
    webhookFormat?: WebhookFormat;
    webhookUrl?: string | null;
    createdBy?: string | null;
  },
): Promise<string> {
  const [row] = await tx
    .insert(schema.automationRules)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      triggerKind: input.triggerKind,
      actionKind: input.actionKind,
      webhookFormat: input.webhookFormat ?? 'generic',
      webhookUrl: input.webhookUrl ?? null,
      enabled: true,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.automationRules.id });
  return row!.id;
}

export async function toggleAutomationRule(
  tx: TenantTx,
  id: string,
  enabled: boolean,
): Promise<boolean> {
  const updated = await tx
    .update(schema.automationRules)
    .set({ enabled })
    .where(eq(schema.automationRules.id, id))
    .returning({ id: schema.automationRules.id });
  return updated.length > 0;
}

export async function deleteAutomationRule(tx: TenantTx, id: string): Promise<boolean> {
  const del = await tx
    .delete(schema.automationRules)
    .where(eq(schema.automationRules.id, id))
    .returning({ id: schema.automationRules.id });
  return del.length > 0;
}

export async function recordAutomationRun(
  tx: TenantTx,
  input: {
    tenantId: string;
    ruleId: string;
    matchedCount: number;
    actionsTaken: number;
    status: 'ok' | 'erreur';
    summary: string;
  },
): Promise<string> {
  const [run] = await tx
    .insert(schema.automationRuns)
    .values({
      tenantId: input.tenantId,
      ruleId: input.ruleId,
      matchedCount: input.matchedCount,
      actionsTaken: input.actionsTaken,
      status: input.status,
      summary: input.summary,
    })
    .returning({ id: schema.automationRuns.id });

  await tx
    .update(schema.automationRules)
    .set({
      lastRunAt: new Date(),
      runCount: sql`${schema.automationRules.runCount} + 1`,
    })
    .where(eq(schema.automationRules.id, input.ruleId));

  return run!.id;
}

export async function listAutomationRuns(tx: TenantTx, limit = 40): Promise<AutomationRunRow[]> {
  const rows = await tx.execute(sql`
    SELECT r.id, r.rule_id, ar.name AS rule_name, r.matched_count, r.actions_taken,
           r.status, r.summary, r.executed_at::text
    FROM automation_runs r
    INNER JOIN automation_rules ar ON ar.id = r.rule_id
    ORDER BY r.executed_at DESC
    LIMIT ${limit}
  `);
  return (rows as unknown as {
    id: string;
    rule_id: string;
    rule_name: string;
    matched_count: number;
    actions_taken: number;
    status: 'ok' | 'erreur';
    summary: string;
    executed_at: string;
  }[]).map((r) => ({
    id: r.id,
    ruleId: r.rule_id,
    ruleName: r.rule_name,
    matchedCount: Number(r.matched_count ?? 0),
    actionsTaken: Number(r.actions_taken ?? 0),
    status: r.status,
    summary: r.summary,
    executedAt: new Date(r.executed_at),
  }));
}
