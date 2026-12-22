import {
  normalizeWorkflowDefinition,
  type AiRiskLevel,
  type AssetSyncKind,
  type AutomationAction,
  type DiscoveredAsset,
  type RagCitation,
  type TicketProvider,
  type UarDecision,
  type WebhookFormat,
  type WorkflowDefinition,
  type WorkflowStepKind,
  type WorkflowTrigger,
} from '@toron/core';
import { and, asc, desc, eq, notInArray, sql } from 'drizzle-orm';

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
    model: process.env.TORON_OLLAMA_MODEL?.trim() || 'qwen2.5:3b',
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

export type AutomationRuleActionKind = AutomationAction | WorkflowStepKind | 'workflow';

export interface AutomationRuleRow {
  id: string;
  name: string;
  description: string;
  triggerKind: WorkflowTrigger;
  actionKind: AutomationRuleActionKind;
  webhookFormat: WebhookFormat;
  webhookUrl: string | null;
  workflowDefinition: WorkflowDefinition;
  enabled: boolean;
  lastRunAt: Date | null;
  runCount: number;
  createdBy: string | null;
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

function deriveLegacyActionKind(def?: WorkflowDefinition | null): AutomationRuleActionKind {
  if (!def || def.steps.length === 0) return 'workflow';
  if (def.steps.length > 1) return 'workflow';
  const step = def.steps[0]!;
  if (step.kind === 'create_action') {
    return step.priority === 'p1' ? 'create_action_p1' : 'create_action_p2';
  }
  if (step.kind === 'create_jira_ticket') return 'create_jira_ticket';
  if (step.kind === 'notify_managers') return 'notify_managers';
  if (step.kind === 'send_webhook') return 'send_webhook';
  return 'workflow';
}

export async function listAutomationRules(tx: TenantTx): Promise<AutomationRuleRow[]> {
  const rows = await tx
    .select()
    .from(schema.automationRules)
    .orderBy(desc(schema.automationRules.enabled), asc(schema.automationRules.name));
  return rows.map((r) => {
    const workflowDefinition = normalizeWorkflowDefinition({
      triggerKind: r.triggerKind,
      actionKind: r.actionKind,
      webhookFormat: r.webhookFormat,
      webhookUrl: r.webhookUrl,
      workflowDefinition: r.workflowDefinition,
    });
    return {
      id: r.id,
      name: r.name,
      description: r.description ?? '',
      triggerKind: workflowDefinition.trigger,
      actionKind: r.actionKind as AutomationRuleActionKind,
      webhookFormat: (r.webhookFormat as WebhookFormat) || 'generic',
      webhookUrl: r.webhookUrl ?? null,
      workflowDefinition,
      enabled: r.enabled,
      lastRunAt: r.lastRunAt ?? null,
      runCount: r.runCount,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
    };
  });
}

export async function createAutomationRule(
  tx: TenantTx,
  input: {
    tenantId: string;
    name: string;
    description?: string;
    triggerKind: WorkflowTrigger;
    actionKind?: AutomationRuleActionKind;
    webhookFormat?: WebhookFormat;
    webhookUrl?: string | null;
    workflowDefinition?: WorkflowDefinition | null;
    enabled?: boolean;
    createdBy?: string | null;
  },
): Promise<string> {
  const normalized = normalizeWorkflowDefinition({
    triggerKind: input.triggerKind,
    actionKind: input.actionKind ?? deriveLegacyActionKind(input.workflowDefinition),
    webhookFormat: input.webhookFormat ?? 'generic',
    webhookUrl: input.webhookUrl ?? null,
    workflowDefinition: input.workflowDefinition ?? undefined,
  });
  const effectiveActionKind = input.actionKind ?? deriveLegacyActionKind(normalized);
  const webhookStep = normalized.steps.find((s) => s.kind === 'send_webhook');

  const [row] = await tx
    .insert(schema.automationRules)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      description: input.description?.trim() ?? '',
      triggerKind: normalized.trigger,
      actionKind: effectiveActionKind,
      webhookFormat: input.webhookFormat ?? webhookStep?.webhookFormat ?? 'generic',
      webhookUrl: input.webhookUrl ?? webhookStep?.webhookUrl ?? null,
      workflowDefinition: normalized,
      enabled: input.enabled ?? true,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.automationRules.id });
  return row!.id;
}

export async function updateAutomationRule(
  tx: TenantTx,
  id: string,
  input: {
    name?: string;
    description?: string;
    triggerKind?: WorkflowTrigger;
    actionKind?: AutomationRuleActionKind;
    webhookFormat?: WebhookFormat;
    webhookUrl?: string | null;
    enabled?: boolean;
    workflowDefinition?: WorkflowDefinition;
  },
): Promise<boolean> {
  const patch: Partial<typeof schema.automationRules.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description.trim();
  if (input.enabled !== undefined) patch.enabled = input.enabled;

  if (input.workflowDefinition !== undefined) {
    const normalized = normalizeWorkflowDefinition({
      triggerKind: input.triggerKind ?? input.workflowDefinition.trigger,
      actionKind: input.actionKind ?? deriveLegacyActionKind(input.workflowDefinition),
      webhookFormat: input.webhookFormat,
      webhookUrl: input.webhookUrl,
      workflowDefinition: input.workflowDefinition,
    });
    const webhookStep = normalized.steps.find((s) => s.kind === 'send_webhook');
    patch.workflowDefinition = normalized;
    patch.triggerKind = normalized.trigger;
    patch.actionKind = input.actionKind ?? deriveLegacyActionKind(normalized);
    if (input.webhookFormat !== undefined || webhookStep?.webhookFormat) {
      patch.webhookFormat = input.webhookFormat ?? webhookStep?.webhookFormat ?? 'generic';
    }
    if (input.webhookUrl !== undefined || webhookStep?.webhookUrl !== undefined) {
      patch.webhookUrl = input.webhookUrl ?? webhookStep?.webhookUrl ?? null;
    }
  } else {
    if (input.triggerKind !== undefined) patch.triggerKind = input.triggerKind;
    if (input.actionKind !== undefined) patch.actionKind = input.actionKind;
    if (input.webhookFormat !== undefined) patch.webhookFormat = input.webhookFormat;
    if (input.webhookUrl !== undefined) patch.webhookUrl = input.webhookUrl;
  }

  if (Object.keys(patch).length === 0) return false;
  const updated = await tx
    .update(schema.automationRules)
    .set(patch)
    .where(eq(schema.automationRules.id, id))
    .returning({ id: schema.automationRules.id });
  return updated.length > 0;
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

/** Passage planifié sans nouveauté : horodaté, sans ligne d'historique. */
export async function touchAutomationRule(tx: TenantTx, ruleId: string): Promise<void> {
  await tx.update(schema.automationRules).set({ lastRunAt: new Date() }).where(eq(schema.automationRules.id, ruleId));
}

export async function getLastAutomationRunSummary(tx: TenantTx, ruleId: string): Promise<string | null> {
  const [row] = await tx
    .select({ summary: schema.automationRuns.summary })
    .from(schema.automationRuns)
    .where(eq(schema.automationRuns.ruleId, ruleId))
    .orderBy(desc(schema.automationRuns.executedAt))
    .limit(1);
  return row?.summary ?? null;
}

export interface AutomationDelivery {
  stepKey: string;
  itemId: string;
  actionId: string | null;
}

export async function listAutomationDeliveries(tx: TenantTx, ruleId: string): Promise<AutomationDelivery[]> {
  return tx
    .select({
      stepKey: schema.automationDeliveries.stepKey,
      itemId: schema.automationDeliveries.itemId,
      actionId: schema.automationDeliveries.actionId,
    })
    .from(schema.automationDeliveries)
    .where(eq(schema.automationDeliveries.ruleId, ruleId));
}

export async function recordAutomationDeliveries(
  tx: TenantTx,
  input: { tenantId: string; ruleId: string; stepKey: string; items: { itemId: string; actionId?: string | null }[] },
): Promise<void> {
  if (input.items.length === 0) return;
  await tx
    .insert(schema.automationDeliveries)
    .values(input.items.map((i) => ({
      tenantId: input.tenantId, ruleId: input.ruleId, stepKey: input.stepKey, itemId: i.itemId, actionId: i.actionId ?? null,
    })))
    .onConflictDoNothing();
}

/** Oublie les éléments sortis du déclencheur : s'ils y reviennent, la règle les traite de nouveau. */
export async function pruneAutomationDeliveries(tx: TenantTx, ruleId: string, keepItemIds: readonly string[]): Promise<void> {
  const ofRule = eq(schema.automationDeliveries.ruleId, ruleId);
  await tx
    .delete(schema.automationDeliveries)
    .where(keepItemIds.length === 0 ? ofRule : and(ofRule, notInArray(schema.automationDeliveries.itemId, [...keepItemIds])));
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

// ── 5. Sources de synchronisation CMDB & Actifs ─────────────────────────

export interface AssetSyncSourceRow {
  id: string;
  kind: AssetSyncKind;
  name: string;
  target: string;
  hasSecret: boolean;
  configJson: Record<string, unknown>;
  enabled: boolean;
  lastSyncedAt: Date | null;
  lastStatus: string | null;
  lastSummary: string | null;
  assetsSynced: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateAssetSyncSourceInput {
  tenantId: string;
  kind: AssetSyncKind;
  name: string;
  target: string;
  secretEnc?: string | null;
  configJson?: Record<string, unknown>;
  enabled?: boolean;
  createdBy?: string | null;
}

export async function listAssetSyncSources(tx: TenantTx): Promise<AssetSyncSourceRow[]> {
  const rows = await tx
    .select()
    .from(schema.assetSyncSources)
    .orderBy(desc(schema.assetSyncSources.enabled), desc(schema.assetSyncSources.createdAt));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as AssetSyncKind,
    name: r.name,
    target: r.target,
    hasSecret: Boolean(r.secretEnc),
    configJson:
      r.configJson && typeof r.configJson === 'object' && !Array.isArray(r.configJson)
        ? (r.configJson as Record<string, unknown>)
        : {},
    enabled: r.enabled,
    lastSyncedAt: r.lastSyncedAt ?? null,
    lastStatus: r.lastStatus ?? null,
    lastSummary: r.lastSummary ?? null,
    assetsSynced: r.assetsSynced,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function getAssetSyncSourceRaw(tx: TenantTx, id: string) {
  const [row] = await tx
    .select()
    .from(schema.assetSyncSources)
    .where(eq(schema.assetSyncSources.id, id));
  return row ?? null;
}

export async function createAssetSyncSource(
  tx: TenantTx,
  input: CreateAssetSyncSourceInput,
): Promise<string> {
  const [row] = await tx
    .insert(schema.assetSyncSources)
    .values({
      tenantId: input.tenantId,
      kind: input.kind,
      name: input.name,
      target: input.target,
      secretEnc: input.secretEnc ?? null,
      configJson: input.configJson ?? {},
      enabled: input.enabled ?? true,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.assetSyncSources.id });
  return row!.id;
}

export async function recordAssetSyncResult(
  tx: TenantTx,
  id: string,
  result: { status: string; summary: string; assetsSynced: number },
): Promise<boolean> {
  const updated = await tx
    .update(schema.assetSyncSources)
    .set({
      lastSyncedAt: new Date(),
      lastStatus: result.status,
      lastSummary: result.summary,
      assetsSynced: Math.max(0, Math.round(result.assetsSynced)),
    })
    .where(eq(schema.assetSyncSources.id, id))
    .returning({ id: schema.assetSyncSources.id });
  return updated.length > 0;
}

export async function deleteAssetSyncSource(tx: TenantTx, id: string): Promise<boolean> {
  const del = await tx
    .delete(schema.assetSyncSources)
    .where(eq(schema.assetSyncSources.id, id))
    .returning({ id: schema.assetSyncSources.id });
  return del.length > 0;
}

export interface UpsertSyncedAssetsResult {
  created: number;
  updated: number;
  skipped: number;
}

function clampAxis(n: number): number {
  return Math.min(4, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));
}

/**
 * Synchronise un lot d'actifs decouverts dans le registre des actifs du tenant.
 * Deduplique par (externalSource, externalId) OU par nom normalise (insensible a la casse).
 */
export async function upsertSyncedAssets(
  tx: TenantTx,
  tenantId: string,
  sourceName: string,
  items: readonly DiscoveredAsset[],
): Promise<UpsertSyncedAssetsResult> {
  const source = sourceName.trim().slice(0, 160) || 'sync';
  if (items.length === 0) return { created: 0, updated: 0, skipped: 0 };

  const existingRows = await tx
    .select({
      id: schema.assets.id,
      name: schema.assets.name,
      category: schema.assets.category,
      description: schema.assets.description,
      externalSource: schema.assets.externalSource,
      externalId: schema.assets.externalId,
    })
    .from(schema.assets);

  type ExistingAsset = (typeof existingRows)[number];
  const byExternal = new Map<string, ExistingAsset>();
  const byNormName = new Map<string, ExistingAsset>();

  for (const row of existingRows) {
    if (row.externalSource && row.externalId) {
      byExternal.set(`${row.externalSource}::${row.externalId}`, row);
    }
    byNormName.set(row.name.trim().toLowerCase(), row);
  }

  const seenBatchExt = new Set<string>();
  const seenBatchName = new Set<string>();
  const now = new Date();
  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const item of items) {
    const cleanName = item.name.trim().slice(0, 200);
    if (!cleanName) {
      skipped += 1;
      continue;
    }
    const cleanExtId = item.externalId.trim().slice(0, 240);
    const normName = cleanName.toLowerCase();

    if ((cleanExtId && seenBatchExt.has(cleanExtId)) || seenBatchName.has(normName)) {
      skipped += 1;
      continue;
    }
    if (cleanExtId) seenBatchExt.add(cleanExtId);
    seenBatchName.add(normName);

    const extKey = cleanExtId ? `${source}::${cleanExtId}` : '';
    const match = (extKey ? byExternal.get(extKey) : undefined) ?? byNormName.get(normName);
    const nextDesc = item.description ? item.description.slice(0, 2000) : null;

    if (match) {
      const changed =
        match.name !== cleanName ||
        match.category !== item.category ||
        (nextDesc !== null && match.description !== nextDesc) ||
        match.externalSource !== source ||
        (cleanExtId !== '' && match.externalId !== cleanExtId);

      await tx
        .update(schema.assets)
        .set({
          name: cleanName,
          category: item.category,
          ...(nextDesc !== null ? { description: nextDesc } : {}),
          externalSource: source,
          externalId: cleanExtId || match.externalId,
          lastSyncedAt: now,
        })
        .where(eq(schema.assets.id, match.id));

      const refreshed: ExistingAsset = {
        ...match,
        name: cleanName,
        category: item.category,
        description: nextDesc ?? match.description,
        externalSource: source,
        externalId: cleanExtId || match.externalId,
      };
      if (extKey) byExternal.set(extKey, refreshed);
      byNormName.set(normName, refreshed);

      if (changed) updated += 1;
      else skipped += 1;
    } else {
      const [inserted] = await tx
        .insert(schema.assets)
        .values({
          tenantId,
          name: cleanName,
          category: item.category,
          description: nextDesc,
          dicpD: clampAxis(item.dicp.d),
          dicpI: clampAxis(item.dicp.i),
          dicpC: clampAxis(item.dicp.c),
          dicpP: clampAxis(item.dicp.p),
          externalSource: source,
          externalId: cleanExtId || null,
          lastSyncedAt: now,
        })
        .returning({ id: schema.assets.id });

      const newEntry: ExistingAsset = {
        id: inserted!.id,
        name: cleanName,
        category: item.category,
        description: nextDesc,
        externalSource: source,
        externalId: cleanExtId || null,
      };
      if (extKey) byExternal.set(extKey, newEntry);
      byNormName.set(normName, newEntry);
      created += 1;
    }
  }

  return { created, updated, skipped };
}

// ── 6. Integrations Ticketing (Jira / GitHub Issues / Linear) ───────────

export interface TicketIntegrationRow {
  id: string;
  provider: TicketProvider;
  name: string;
  baseUrl: string;
  accountEmail: string | null;
  hasSecret: boolean;
  projectKey: string;
  issueType: string;
  defaultLabels: string;
  enabled: boolean;
  lastTestedAt: Date | null;
  lastTestOk: boolean | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertTicketIntegrationInput {
  id?: string;
  provider: TicketProvider;
  name: string;
  baseUrl: string;
  accountEmail?: string | null;
  secretEnc?: string | null;
  projectKey: string;
  issueType?: string;
  defaultLabels?: string;
  enabled?: boolean;
  createdBy?: string | null;
}

export async function listTicketIntegrations(tx: TenantTx): Promise<TicketIntegrationRow[]> {
  const rows = await tx
    .select()
    .from(schema.ticketIntegrations)
    .orderBy(desc(schema.ticketIntegrations.enabled), desc(schema.ticketIntegrations.updatedAt));
  return rows.map((r) => ({
    id: r.id,
    provider: r.provider as TicketProvider,
    name: r.name,
    baseUrl: r.baseUrl,
    accountEmail: r.accountEmail ?? null,
    hasSecret: Boolean(r.secretEnc),
    projectKey: r.projectKey,
    issueType: r.issueType,
    defaultLabels: r.defaultLabels,
    enabled: r.enabled,
    lastTestedAt: r.lastTestedAt ?? null,
    lastTestOk: r.lastTestOk ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function getTicketIntegrationRaw(tx: TenantTx, id: string) {
  const [row] = await tx
    .select()
    .from(schema.ticketIntegrations)
    .where(eq(schema.ticketIntegrations.id, id));
  return row ?? null;
}

export async function getActiveTicketIntegrationRaw(tx: TenantTx, provider?: TicketProvider) {
  const rows = await tx
    .select()
    .from(schema.ticketIntegrations)
    .where(
      provider
        ? and(eq(schema.ticketIntegrations.enabled, true), eq(schema.ticketIntegrations.provider, provider))
        : eq(schema.ticketIntegrations.enabled, true),
    )
    .orderBy(desc(schema.ticketIntegrations.updatedAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function upsertTicketIntegration(
  tx: TenantTx,
  tenantId: string,
  input: UpsertTicketIntegrationInput,
): Promise<string> {
  let targetId = input.id;
  if (!targetId) {
    const [existing] = await tx
      .select({ id: schema.ticketIntegrations.id })
      .from(schema.ticketIntegrations)
      .where(eq(schema.ticketIntegrations.provider, input.provider))
      .limit(1);
    targetId = existing?.id;
  }

  if (targetId) {
    const [updated] = await tx
      .update(schema.ticketIntegrations)
      .set({
        provider: input.provider,
        name: input.name,
        baseUrl: input.baseUrl,
        accountEmail: input.accountEmail ?? null,
        ...(input.secretEnc ? { secretEnc: input.secretEnc } : {}),
        projectKey: input.projectKey,
        issueType: input.issueType?.trim() || 'Task',
        defaultLabels: input.defaultLabels ?? 'toron,grc',
        enabled: input.enabled ?? true,
      })
      .where(eq(schema.ticketIntegrations.id, targetId))
      .returning({ id: schema.ticketIntegrations.id });
    if (updated) return updated.id;
  }

  const [inserted] = await tx
    .insert(schema.ticketIntegrations)
    .values({
      tenantId,
      provider: input.provider,
      name: input.name,
      baseUrl: input.baseUrl,
      accountEmail: input.accountEmail ?? null,
      secretEnc: input.secretEnc ?? null,
      projectKey: input.projectKey,
      issueType: input.issueType?.trim() || 'Task',
      defaultLabels: input.defaultLabels ?? 'toron,grc',
      enabled: input.enabled ?? true,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: schema.ticketIntegrations.id });
  return inserted!.id;
}

export async function recordTicketIntegrationTest(
  tx: TenantTx,
  id: string,
  ok: boolean,
): Promise<boolean> {
  const updated = await tx
    .update(schema.ticketIntegrations)
    .set({ lastTestedAt: new Date(), lastTestOk: ok })
    .where(eq(schema.ticketIntegrations.id, id))
    .returning({ id: schema.ticketIntegrations.id });
  return updated.length > 0;
}

export async function deleteTicketIntegration(tx: TenantTx, id: string): Promise<boolean> {
  const del = await tx
    .delete(schema.ticketIntegrations)
    .where(eq(schema.ticketIntegrations.id, id))
    .returning({ id: schema.ticketIntegrations.id });
  return del.length > 0;
}

export async function setActionExternalTicket(
  tx: TenantTx,
  actionId: string,
  ticket: {
    provider: TicketProvider | string | null;
    key: string | null;
    url: string | null;
    status: string | null;
  },
): Promise<boolean> {
  const updated = await tx
    .update(schema.actions)
    .set({
      externalTicketProvider: ticket.provider ?? null,
      externalTicketKey: ticket.key ?? null,
      externalTicketUrl: ticket.url ?? null,
      externalTicketStatus: ticket.status ?? null,
      externalTicketSyncedAt: ticket.key ? new Date() : null,
    })
    .where(eq(schema.actions.id, actionId))
    .returning({ id: schema.actions.id });
  return updated.length > 0;
}
