import {
  parseCustomPermissions,
  type ConnectorCheckItem,
  type ConnectorKind,
  type CustomPermissions,
  type PbcStatus,
  type TrustCertification,
  type TrustFaqItem,
} from '@toron/core';
import { and, desc, eq, sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';
import { CLASSIFIED_DOCUMENT_TITLE, listUnreadableDocumentIds, type DocumentReader } from './documents.ts';

// ── 1. TRUST CENTER ─────────────────────────────────────────────────────

export interface TrustCenterConfigRow {
  enabled: boolean;
  headline: string;
  intro: string;
  securityEmail: string | null;
  ndaText: string;
  certifications: TrustCertification[];
  subprocessorsVisible: boolean;
  controlsVisible: boolean;
  faq: TrustFaqItem[];
}

export interface TrustAccessRequestRow {
  id: string;
  requesterName: string;
  requesterEmail: string;
  company: string;
  reason: string | null;
  ndaAcceptedAt: Date;
  status: 'en_attente' | 'approuvee' | 'refusee' | 'revoquee';
  expiresAt: Date | null;
  reviewedByName: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export async function getTrustCenterConfig(tx: TenantTx): Promise<TrustCenterConfigRow> {
  const [row] = await tx.select().from(schema.trustCenterConfigs);
  if (!row) {
    return {
      enabled: false,
      headline: 'Centre de confiance & sécurité',
      intro: 'Consultez notre posture de conformité, nos certifications et nos engagements de sécurité.',
      securityEmail: null,
      ndaText: 'En accédant au dossier de sécurité confidentiel, vous vous engagez à ne pas divulguer les documents transmis à des tiers et à les utiliser exclusivement pour l’évaluation de sécurité de notre organisation.',
      certifications: [],
      subprocessorsVisible: true,
      controlsVisible: true,
      faq: [],
    };
  }
  return {
    enabled: row.enabled,
    headline: row.headline,
    intro: row.intro,
    securityEmail: row.securityEmail,
    ndaText: row.ndaText,
    certifications: Array.isArray(row.certifications) ? (row.certifications as TrustCertification[]) : [],
    subprocessorsVisible: row.subprocessorsVisible,
    controlsVisible: row.controlsVisible,
    faq: Array.isArray(row.faq) ? (row.faq as TrustFaqItem[]) : [],
  };
}

export async function upsertTrustCenterConfig(
  tx: TenantTx,
  tenantId: string,
  input: TrustCenterConfigRow,
): Promise<void> {
  const [existing] = await tx.select({ id: schema.trustCenterConfigs.id }).from(schema.trustCenterConfigs);
  if (existing) {
    await tx
      .update(schema.trustCenterConfigs)
      .set({
        enabled: input.enabled,
        headline: input.headline,
        intro: input.intro,
        securityEmail: input.securityEmail,
        ndaText: input.ndaText,
        certifications: input.certifications,
        subprocessorsVisible: input.subprocessorsVisible,
        controlsVisible: input.controlsVisible,
        faq: input.faq,
      })
      .where(eq(schema.trustCenterConfigs.id, existing.id));
  } else {
    await tx.insert(schema.trustCenterConfigs).values({
      tenantId,
      enabled: input.enabled,
      headline: input.headline,
      intro: input.intro,
      securityEmail: input.securityEmail,
      ndaText: input.ndaText,
      certifications: input.certifications,
      subprocessorsVisible: input.subprocessorsVisible,
      controlsVisible: input.controlsVisible,
      faq: input.faq,
    });
  }
}

export async function listTrustAccessRequests(tx: TenantTx): Promise<TrustAccessRequestRow[]> {
  const rows = await tx.execute(sql`
    SELECT r.id, r.requester_name, r.requester_email, r.company, r.reason,
           r.nda_accepted_at::text, r.status, r.expires_at::text,
           u.name AS reviewed_by_name, r.reviewed_at::text, r.created_at::text
    FROM trust_access_requests r
    LEFT JOIN users u ON u.id = r.reviewed_by
    ORDER BY r.created_at DESC
  `);
  return (rows as unknown as {
    id: string; requester_name: string; requester_email: string; company: string; reason: string | null;
    nda_accepted_at: string; status: TrustAccessRequestRow['status']; expires_at: string | null;
    reviewed_by_name: string | null; reviewed_at: string | null; created_at: string;
  }[]).map((r) => ({
    id: r.id,
    requesterName: r.requester_name,
    requesterEmail: r.requester_email,
    company: r.company,
    reason: r.reason,
    ndaAcceptedAt: new Date(r.nda_accepted_at),
    status: r.status,
    expiresAt: r.expires_at ? new Date(r.expires_at) : null,
    reviewedByName: r.reviewed_by_name,
    reviewedAt: r.reviewed_at ? new Date(r.reviewed_at) : null,
    createdAt: new Date(r.created_at),
  }));
}

export async function reviewTrustAccessRequest(
  tx: TenantTx,
  input: {
    requestId: string;
    status: 'approuvee' | 'refusee' | 'revoquee';
    reviewedBy: string;
    accessTokenHash?: string | null;
    expiresAt?: Date | null;
  },
): Promise<number> {
  const u = await tx
    .update(schema.trustAccessRequests)
    .set({
      status: input.status,
      reviewedBy: input.reviewedBy,
      reviewedAt: new Date(),
      accessTokenHash: input.status === 'approuvee' ? (input.accessTokenHash ?? null) : null,
      expiresAt: input.status === 'approuvee' ? (input.expiresAt ?? null) : null,
    })
    .where(eq(schema.trustAccessRequests.id, input.requestId))
    .returning({ id: schema.trustAccessRequests.id });
  return u.length;
}

export interface PublicTrustCenterPayload {
  tenantId: string;
  tenantName: string;
  slug: string;
  sector: string | null;
  logoDataUrl: string | null;
  brandColor: string | null;
  website: string | null;
  legalMention: string | null;
  headline: string;
  intro: string;
  securityEmail: string | null;
  ndaText: string;
  certifications: TrustCertification[];
  faq: TrustFaqItem[];
  frameworks: { code: string; name: string; version: string }[];
  controls: { id: string; title: string; status: string }[];
  subprocessors: { name: string; tier: string; service: string | null }[];
  documents: { id: string; title: string; type: string; classification: string; versionId: string; semver: string; publishedAt: string | null }[];
}

export async function getPublicTrustCenter(db: Db, slug: string): Promise<PublicTrustCenterPayload | null> {
  const rows = await db.execute(sql`SELECT get_public_trust_center(${slug}) AS payload`);
  const payload = (rows as unknown as { payload: PublicTrustCenterPayload | null }[])[0]?.payload;
  return payload ?? null;
}

export async function submitPublicTrustRequest(
  db: Db,
  input: { slug: string; name: string; email: string; company: string; reason: string; ndaSha256: string },
): Promise<string | null> {
  const rows = await db.execute(
    sql`SELECT submit_trust_access_request(${input.slug}, ${input.name}, ${input.email}, ${input.company}, ${input.reason}, ${input.ndaSha256}) AS id`,
  );
  return (rows as unknown as { id: string | null }[])[0]?.id ?? null;
}

export async function resolvePublicTrustToken(
  db: Db,
  slug: string,
  tokenHash: string,
): Promise<{ requestId: string; requesterName: string; company: string; expiresAt: Date | null } | null> {
  const rows = await db.execute(sql`SELECT * FROM resolve_trust_access_token(${slug}, ${tokenHash})`);
  const r = (rows as unknown as { request_id: string; requester_name: string; company: string; expires_at: string | null }[])[0];
  if (!r) return null;
  return { requestId: r.request_id, requesterName: r.requester_name, company: r.company, expiresAt: r.expires_at ? new Date(r.expires_at) : null };
}

export async function getTrustPublicDocument(
  db: Db,
  slug: string,
  versionId: string,
  tokenHash: string | null,
) {
  const rows = await db.execute(
    sql`SELECT * FROM get_trust_document_body(${slug}, ${versionId}::uuid, ${tokenHash})`,
  );
  return (rows as unknown as {
    title: string; doc_type: string; classification: string; semver: string; body: string | null;
    tenant_name: string; logo_data_url: string | null; brand_color: string | null;
    doc_footer_text: string | null; legal_mention: string | null; style_config: unknown; body_sha256: string | null;
  }[])[0] ?? null;
}

// ── 2. KNOWLEDGE BASE & SECURITY QUESTIONNAIRES ─────────────────────────

export interface KnowledgeQaRow {
  id: string;
  category: string;
  question: string;
  answer: string;
  tags: string[];
  linkedControlId: string | null;
  verifiedAt: string | null;
}

export async function listKnowledgeQa(tx: TenantTx): Promise<KnowledgeQaRow[]> {
  const rows = await tx.select().from(schema.knowledgeQa).orderBy(schema.knowledgeQa.category, desc(schema.knowledgeQa.updatedAt));
  return rows.map((r) => ({
    id: r.id, category: r.category, question: r.question, answer: r.answer,
    tags: r.tags ?? [], linkedControlId: r.linkedControlId, verifiedAt: r.verifiedAt,
  }));
}

export async function createKnowledgeQa(
  tx: TenantTx,
  input: { tenantId: string; category: string; question: string; answer: string; tags?: string[]; linkedControlId?: string | null; ownerUserId?: string | null },
): Promise<string> {
  const [r] = await tx
    .insert(schema.knowledgeQa)
    .values({
      tenantId: input.tenantId, category: input.category, question: input.question, answer: input.answer,
      tags: input.tags ?? [], linkedControlId: input.linkedControlId ?? null, ownerUserId: input.ownerUserId ?? null,
      verifiedAt: new Date().toISOString().slice(0, 10),
    })
    .returning({ id: schema.knowledgeQa.id });
  return r!.id;
}

export async function deleteKnowledgeQa(tx: TenantTx, id: string): Promise<void> {
  await tx.delete(schema.knowledgeQa).where(eq(schema.knowledgeQa.id, id));
}

export interface QuestionnaireSummary {
  id: string;
  title: string;
  clientName: string;
  dueDate: string | null;
  status: 'en_cours' | 'en_revue' | 'termine';
  itemCount: number;
  answeredCount: number;
  validatedCount: number;
  createdAt: Date;
}

export interface QuestionnaireItemRow {
  id: string;
  position: number;
  section: string | null;
  question: string;
  answer: string | null;
  sourceLabel: string | null;
  confidence: number | null;
  status: 'a_repondre' | 'suggere' | 'valide';
}

export async function listQuestionnaires(tx: TenantTx): Promise<QuestionnaireSummary[]> {
  const rows = await tx.execute(sql`
    SELECT q.id, q.title, q.client_name, q.due_date::text, q.status, q.created_at::text,
           (SELECT count(*) FROM questionnaire_items i WHERE i.questionnaire_id = q.id) AS item_count,
           (SELECT count(*) FROM questionnaire_items i WHERE i.questionnaire_id = q.id AND i.answer IS NOT NULL AND btrim(i.answer) <> '') AS answered_count,
           (SELECT count(*) FROM questionnaire_items i WHERE i.questionnaire_id = q.id AND i.status = 'valide') AS validated_count
    FROM security_questionnaires q
    ORDER BY q.created_at DESC
  `);
  return (rows as unknown as {
    id: string; title: string; client_name: string; due_date: string | null; status: QuestionnaireSummary['status'];
    created_at: string; item_count: string | number; answered_count: string | number; validated_count: string | number;
  }[]).map((r) => ({
    id: r.id, title: r.title, clientName: r.client_name, dueDate: r.due_date, status: r.status,
    itemCount: Number(r.item_count), answeredCount: Number(r.answered_count), validatedCount: Number(r.validated_count),
    createdAt: new Date(r.created_at),
  }));
}

export async function createQuestionnaire(
  tx: TenantTx,
  input: {
    tenantId: string; title: string; clientName: string; dueDate?: string | null; ownerId?: string | null;
    items: { section?: string | null; question: string }[];
  },
): Promise<string> {
  const [q] = await tx
    .insert(schema.securityQuestionnaires)
    .values({ tenantId: input.tenantId, title: input.title, clientName: input.clientName, dueDate: input.dueDate ?? null, ownerId: input.ownerId ?? null })
    .returning({ id: schema.securityQuestionnaires.id });
  const qid = q!.id;
  if (input.items.length > 0) {
    await tx.insert(schema.questionnaireItems).values(
      input.items.map((it, idx) => ({
        tenantId: input.tenantId,
        questionnaireId: qid,
        position: idx + 1,
        section: it.section ?? null,
        question: it.question,
      })),
    );
  }
  return qid;
}

export async function listQuestionnaireItems(tx: TenantTx, questionnaireId: string): Promise<QuestionnaireItemRow[]> {
  const rows = await tx
    .select()
    .from(schema.questionnaireItems)
    .where(eq(schema.questionnaireItems.questionnaireId, questionnaireId))
    .orderBy(schema.questionnaireItems.position);
  return rows.map((r) => ({
    id: r.id, position: r.position, section: r.section, question: r.question,
    answer: r.answer, sourceLabel: r.sourceLabel, confidence: r.confidence,
    status: r.status as QuestionnaireItemRow['status'],
  }));
}

export async function updateQuestionnaireItem(
  tx: TenantTx,
  input: { itemId: string; answer: string | null; sourceLabel?: string | null; confidence?: number | null; status: 'a_repondre' | 'suggere' | 'valide' },
): Promise<void> {
  await tx
    .update(schema.questionnaireItems)
    .set({
      answer: input.answer,
      sourceLabel: input.sourceLabel ?? null,
      confidence: input.confidence ?? null,
      status: input.status,
    })
    .where(eq(schema.questionnaireItems.id, input.itemId));
}

export async function deleteQuestionnaire(tx: TenantTx, id: string): Promise<void> {
  await tx.delete(schema.securityQuestionnaires).where(eq(schema.securityQuestionnaires.id, id));
}

// ── 3. CONTINUOUS COMPLIANCE CONNECTORS ─────────────────────────────────

export interface ConnectorRow {
  id: string;
  kind: ConnectorKind;
  name: string;
  target: string;
  hasSecret: boolean;
  schedule: 'manual' | 'daily' | 'weekly';
  linkedControlId: string | null;
  linkedControlTitle: string | null;
  autoEvidence: boolean;
  active: boolean;
  lastRunAt: Date | null;
  lastStatus: 'conforme' | 'derive' | 'erreur' | null;
  lastSummary: string | null;
}

export interface ConnectorRunRow {
  id: string;
  connectorId: string;
  status: 'conforme' | 'derive' | 'erreur';
  summary: string;
  checks: ConnectorCheckItem[];
  driftCount: number;
  evidenceId: string | null;
  executedAt: Date;
}

export async function listConnectors(tx: TenantTx): Promise<ConnectorRow[]> {
  const rows = await tx.execute(sql`
    SELECT c.id, c.kind, c.name, c.target, (c.secret_enc IS NOT NULL) AS has_secret,
           c.schedule, c.linked_control_id, ctrl.title AS linked_control_title,
           c.auto_evidence, c.active, c.last_run_at::text, c.last_status, c.last_summary
    FROM compliance_connectors c
    LEFT JOIN controls ctrl ON ctrl.id = c.linked_control_id
    ORDER BY c.created_at DESC
  `);
  return (rows as unknown as {
    id: string; kind: ConnectorKind; name: string; target: string; has_secret: boolean;
    schedule: ConnectorRow['schedule']; linked_control_id: string | null; linked_control_title: string | null;
    auto_evidence: boolean; active: boolean; last_run_at: string | null;
    last_status: ConnectorRow['lastStatus']; last_summary: string | null;
  }[]).map((r) => ({
    id: r.id, kind: r.kind, name: r.name, target: r.target, hasSecret: r.has_secret,
    schedule: r.schedule, linkedControlId: r.linked_control_id, linkedControlTitle: r.linked_control_title,
    autoEvidence: r.auto_evidence, active: r.active,
    lastRunAt: r.last_run_at ? new Date(r.last_run_at) : null,
    lastStatus: r.last_status, lastSummary: r.last_summary,
  }));
}

export async function getConnectorRaw(tx: TenantTx, id: string) {
  const [row] = await tx.select().from(schema.complianceConnectors).where(eq(schema.complianceConnectors.id, id));
  return row ?? null;
}

export async function createConnector(
  tx: TenantTx,
  input: {
    tenantId: string; kind: ConnectorKind; name: string; target: string; secretEnc?: string | null;
    schedule: 'manual' | 'daily' | 'weekly'; linkedControlId?: string | null; autoEvidence: boolean;
  },
): Promise<string> {
  const [r] = await tx
    .insert(schema.complianceConnectors)
    .values({
      tenantId: input.tenantId, kind: input.kind, name: input.name, target: input.target,
      secretEnc: input.secretEnc ?? null, schedule: input.schedule,
      linkedControlId: input.linkedControlId ?? null, autoEvidence: input.autoEvidence,
    })
    .returning({ id: schema.complianceConnectors.id });
  return r!.id;
}

export async function recordConnectorRun(
  tx: TenantTx,
  input: {
    tenantId: string; connectorId: string; status: 'conforme' | 'derive' | 'erreur';
    summary: string; checks: ConnectorCheckItem[]; driftCount: number; evidenceId?: string | null;
  },
): Promise<string> {
  const [run] = await tx
    .insert(schema.connectorRuns)
    .values({
      tenantId: input.tenantId, connectorId: input.connectorId, status: input.status,
      summary: input.summary, checks: input.checks, driftCount: input.driftCount,
      evidenceId: input.evidenceId ?? null,
    })
    .returning({ id: schema.connectorRuns.id });
  await tx
    .update(schema.complianceConnectors)
    .set({ lastRunAt: new Date(), lastStatus: input.status, lastSummary: input.summary })
    .where(eq(schema.complianceConnectors.id, input.connectorId));
  return run!.id;
}

/** Preuve en cours (non remplacée) la plus récente produite par ce connecteur. */
export async function lastConnectorEvidence(tx: TenantTx, connectorId: string): Promise<{ id: string; collectedAt: Date } | null> {
  const rows = (await tx.execute(sql`
    SELECT e.id, r.executed_at::text AS executed_at
    FROM connector_runs r
    JOIN evidences e ON e.id = r.evidence_id AND e.superseded_by IS NULL
    WHERE r.connector_id = ${connectorId}
    ORDER BY r.executed_at DESC
    LIMIT 1
  `)) as unknown as { id: string; executed_at: string }[];
  return rows[0] ? { id: rows[0].id, collectedAt: new Date(rows[0].executed_at) } : null;
}

export async function listConnectorRuns(tx: TenantTx, connectorId: string): Promise<ConnectorRunRow[]> {
  const rows = await tx
    .select()
    .from(schema.connectorRuns)
    .where(eq(schema.connectorRuns.connectorId, connectorId))
    .orderBy(desc(schema.connectorRuns.executedAt))
    .limit(12);
  return rows.map((r) => ({
    id: r.id, connectorId: r.connectorId, status: r.status as ConnectorRunRow['status'],
    summary: r.summary, checks: Array.isArray(r.checks) ? (r.checks as ConnectorCheckItem[]) : [],
    driftCount: r.driftCount, evidenceId: r.evidenceId, executedAt: r.executedAt,
  }));
}

export async function deleteConnector(tx: TenantTx, id: string): Promise<void> {
  await tx.delete(schema.complianceConnectors).where(eq(schema.complianceConnectors.id, id));
}

// ── 4. PBC AUDITOR DATA ROOM ────────────────────────────────────────────

export interface PbcRequestRow {
  id: string;
  auditId: string | null;
  auditTitle: string | null;
  code: string;
  title: string;
  description: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  status: PbcStatus;
  evidenceId: string | null;
  evidenceTitle: string | null;
  documentId: string | null;
  documentTitle: string | null;
  responseNote: string | null;
  auditorComment: string | null;
  createdAt: Date;
}

export async function listPbcRequests(tx: TenantTx, reader: DocumentReader): Promise<PbcRequestRow[]> {
  const hidden = await listUnreadableDocumentIds(tx, reader);
  const rows = await tx.execute(sql`
    SELECT p.id, p.audit_id, a.title AS audit_title, p.code, p.title, p.description,
           p.assignee_id, u.name AS assignee_name, p.due_date::text, p.status,
           p.evidence_id, e.title AS evidence_title, p.document_id, d.title AS document_title,
           p.response_note, p.auditor_comment, p.created_at::text
    FROM pbc_requests p
    LEFT JOIN audits a ON a.id = p.audit_id
    LEFT JOIN users u ON u.id = p.assignee_id
    LEFT JOIN evidences e ON e.id = p.evidence_id
    LEFT JOIN documents d ON d.id = p.document_id
    ORDER BY p.created_at DESC
  `);
  return (rows as unknown as {
    id: string; audit_id: string | null; audit_title: string | null; code: string; title: string;
    description: string | null; assignee_id: string | null; assignee_name: string | null; due_date: string | null;
    status: PbcStatus; evidence_id: string | null; evidence_title: string | null;
    document_id: string | null; document_title: string | null; response_note: string | null;
    auditor_comment: string | null; created_at: string;
  }[]).map((r) => ({
    id: r.id, auditId: r.audit_id, auditTitle: r.audit_title, code: r.code, title: r.title,
    description: r.description, assigneeId: r.assignee_id, assigneeName: r.assignee_name,
    dueDate: r.due_date, status: r.status, evidenceId: r.evidence_id, evidenceTitle: r.evidence_title,
    documentId: r.document_id,
    documentTitle: r.document_id && hidden.has(r.document_id) ? CLASSIFIED_DOCUMENT_TITLE : r.document_title,
    responseNote: r.response_note, auditorComment: r.auditor_comment, createdAt: new Date(r.created_at),
  }));
}

export async function createPbcRequest(
  tx: TenantTx,
  input: {
    tenantId: string; auditId?: string | null; code: string; title: string; description?: string | null;
    assigneeId?: string | null; requestedBy: string; dueDate?: string | null;
  },
): Promise<string> {
  const [r] = await tx
    .insert(schema.pbcRequests)
    .values({
      tenantId: input.tenantId, auditId: input.auditId ?? null, code: input.code, title: input.title,
      description: input.description ?? null, assigneeId: input.assigneeId ?? null,
      requestedBy: input.requestedBy, dueDate: input.dueDate ?? null,
    })
    .returning({ id: schema.pbcRequests.id });
  return r!.id;
}

export async function updatePbcRequest(
  tx: TenantTx,
  input: {
    id: string; status?: PbcStatus; evidenceId?: string | null; documentId?: string | null;
    responseNote?: string | null; auditorComment?: string | null;
  },
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.status !== undefined) patch.status = input.status;
  if (input.evidenceId !== undefined) patch.evidenceId = input.evidenceId;
  if (input.documentId !== undefined) patch.documentId = input.documentId;
  if (input.responseNote !== undefined) patch.responseNote = input.responseNote;
  if (input.auditorComment !== undefined) patch.auditorComment = input.auditorComment;
  await tx.update(schema.pbcRequests).set(patch).where(eq(schema.pbcRequests.id, input.id));
}

export async function deletePbcRequest(tx: TenantTx, id: string): Promise<void> {
  await tx.delete(schema.pbcRequests).where(eq(schema.pbcRequests.id, id));
}

// ── 5. SCIM 2.0 TOKENS & MEMBER EXPIRY ──────────────────────────────────

export interface ScimTokenRow {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export async function listScimTokens(tx: TenantTx): Promise<ScimTokenRow[]> {
  return tx
    .select({
      id: schema.scimTokens.id, name: schema.scimTokens.name, tokenPrefix: schema.scimTokens.tokenPrefix,
      lastUsedAt: schema.scimTokens.lastUsedAt, revokedAt: schema.scimTokens.revokedAt, createdAt: schema.scimTokens.createdAt,
    })
    .from(schema.scimTokens)
    .orderBy(desc(schema.scimTokens.createdAt));
}

export async function createScimTokenRecord(
  tx: TenantTx,
  input: { tenantId: string; name: string; tokenPrefix: string; tokenHash: string; createdBy: string },
): Promise<string> {
  const [r] = await tx.insert(schema.scimTokens).values(input).returning({ id: schema.scimTokens.id });
  return r!.id;
}

export async function revokeScimTokenRecord(tx: TenantTx, id: string): Promise<void> {
  await tx.update(schema.scimTokens).set({ revokedAt: new Date() }).where(eq(schema.scimTokens.id, id));
}

export async function resolveScimTokenByHash(
  db: Db,
  tokenHash: string,
): Promise<{ tokenId: string; tenantId: string; tokenName: string } | null> {
  const rows = await db.execute(sql`SELECT * FROM resolve_scim_token(${tokenHash})`);
  const r = (rows as unknown as { token_id: string; tenant_id: string; token_name: string }[])[0];
  if (!r) return null;
  return { tokenId: r.token_id, tenantId: r.tenant_id, tokenName: r.token_name };
}

export async function setMemberExpiration(tx: TenantTx, userId: string, expiresAt: Date | null): Promise<void> {
  await tx.update(schema.memberships).set({ expiresAt }).where(eq(schema.memberships.userId, userId));
}

// ── 6. OBJECT COMMENTS (@MENTION) ───────────────────────────────────────

export interface ObjectCommentRow {
  id: string;
  authorId: string | null;
  authorName: string | null;
  body: string;
  createdAt: Date;
}

export async function listObjectComments(tx: TenantTx, objectType: string, objectId: string): Promise<ObjectCommentRow[]> {
  const rows = await tx.execute(sql`
    SELECT c.id, c.author_id, u.name AS author_name, c.body, c.created_at::text
    FROM object_comments c
    LEFT JOIN users u ON u.id = c.author_id
    WHERE c.object_type = ${objectType} AND c.object_id = ${objectId}::uuid
    ORDER BY c.created_at ASC
  `);
  return (rows as unknown as { id: string; author_id: string | null; author_name: string | null; body: string; created_at: string }[]).map((r) => ({
    id: r.id, authorId: r.author_id, authorName: r.author_name, body: r.body, createdAt: new Date(r.created_at),
  }));
}

export async function addObjectComment(
  tx: TenantTx,
  input: { tenantId: string; objectType: string; objectId: string; authorId: string; body: string; mentionedUserIds: string[] },
): Promise<string> {
  const [r] = await tx
    .insert(schema.objectComments)
    .values({
      tenantId: input.tenantId,
      objectType: input.objectType,
      objectId: input.objectId,
      authorId: input.authorId,
      body: input.body,
      mentionedUserIds: input.mentionedUserIds,
    })
    .returning({ id: schema.objectComments.id });
  return r!.id;
}

export async function deleteObjectComment(tx: TenantTx, commentId: string, authorId: string): Promise<number> {
  const d = await tx
    .delete(schema.objectComments)
    .where(and(eq(schema.objectComments.id, commentId), eq(schema.objectComments.authorId, authorId)))
    .returning({ id: schema.objectComments.id });
  return d.length;
}

// ── 7. COMPLIANCE SNAPSHOTS (12-MONTH TRENDS & MULTI-ENTITY) ────────────

export interface ComplianceSnapshotRow {
  id: string;
  capturedOn: string;
  compliancePct: number;
  controlsActive: number;
  risksCritical: number;
  risksHigh: number;
  vulnsOpen: number;
  actionsOverdue: number;
  evidencesFreshPct: number;
  entityBreakdown: { scopeName: string; kind: string; risks: number; frameworks: number }[];
}

export async function listComplianceSnapshots(tx: TenantTx): Promise<ComplianceSnapshotRow[]> {
  const rows = await tx
    .select()
    .from(schema.complianceSnapshots)
    .orderBy(schema.complianceSnapshots.capturedOn);
  return rows.map((r) => ({
    id: r.id,
    capturedOn: r.capturedOn,
    compliancePct: r.compliancePct,
    controlsActive: r.controlsActive,
    risksCritical: r.risksCritical,
    risksHigh: r.risksHigh,
    vulnsOpen: r.vulnsOpen,
    actionsOverdue: r.actionsOverdue,
    evidencesFreshPct: r.evidencesFreshPct,
    entityBreakdown: Array.isArray(r.entityBreakdown) ? (r.entityBreakdown as ComplianceSnapshotRow['entityBreakdown']) : [],
  }));
}

export async function captureComplianceSnapshot(
  tx: TenantTx,
  tenantId: string,
  input: Omit<ComplianceSnapshotRow, 'id'>,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO compliance_snapshots (
      tenant_id, captured_on, compliance_pct, controls_active, risks_critical, risks_high,
      vulns_open, actions_overdue, evidences_fresh_pct, entity_breakdown
    ) VALUES (
      ${tenantId}::uuid, ${input.capturedOn}::date, ${input.compliancePct}, ${input.controlsActive},
      ${input.risksCritical}, ${input.risksHigh}, ${input.vulnsOpen}, ${input.actionsOverdue},
      ${input.evidencesFreshPct}, ${JSON.stringify(input.entityBreakdown)}::jsonb
    )
    ON CONFLICT (tenant_id, captured_on) DO UPDATE SET
      compliance_pct = EXCLUDED.compliance_pct,
      controls_active = EXCLUDED.controls_active,
      risks_critical = EXCLUDED.risks_critical,
      risks_high = EXCLUDED.risks_high,
      vulns_open = EXCLUDED.vulns_open,
      actions_overdue = EXCLUDED.actions_overdue,
      evidences_fresh_pct = EXCLUDED.evidences_fresh_pct,
      entity_breakdown = EXCLUDED.entity_breakdown
  `);
}

// ── 8. RÔLES PERSONNALISÉS MODULAIRES ──────────────────────────────────

export interface CustomRoleRow {
  id: string;
  name: string;
  description: string | null;
  permissions: CustomPermissions;
  memberCount: number;
  createdAt: Date;
}

export async function listCustomRoles(tx: TenantTx): Promise<CustomRoleRow[]> {
  const rows = await tx
    .select({
      id: schema.customRoles.id,
      name: schema.customRoles.name,
      description: schema.customRoles.description,
      permissions: schema.customRoles.permissions,
      createdAt: schema.customRoles.createdAt,
      memberCount: sql<number>`(SELECT count(*)::integer FROM memberships m WHERE m.custom_role_id = custom_roles.id)`,
    })
    .from(schema.customRoles)
    .orderBy(schema.customRoles.createdAt);
  return rows.map((r) => ({ ...r, permissions: parseCustomPermissions(r.permissions) }));
}

export async function upsertCustomRole(
  tx: TenantTx,
  input: {
    tenantId: string;
    id?: string;
    name: string;
    description?: string | null;
    permissions: CustomPermissions;
  },
): Promise<string> {
  if (input.id) {
    const [updated] = await tx
      .update(schema.customRoles)
      .set({
        name: input.name,
        description: input.description ?? null,
        permissions: input.permissions,
      })
      .where(eq(schema.customRoles.id, input.id))
      .returning({ id: schema.customRoles.id });
    if (!updated) throw new Error('Rôle personnalisé introuvable.');
    return updated.id;
  }
  const [inserted] = await tx
    .insert(schema.customRoles)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      description: input.description ?? null,
      permissions: input.permissions,
    })
    .returning({ id: schema.customRoles.id });
  return inserted!.id;
}

export type DeleteCustomRoleResult = { ok: true; name: string } | { ok: false; reason: 'introuvable' } | { ok: false; reason: 'attribue'; memberCount: number };

/** Un rôle encore attribué ne se supprime pas : ses membres perdraient leurs droits sans prévenir. */
export async function deleteCustomRole(tx: TenantTx, id: string): Promise<DeleteCustomRoleResult> {
  const role = (await listCustomRoles(tx)).find((r) => r.id === id);
  if (!role) return { ok: false, reason: 'introuvable' };
  if (role.memberCount > 0) return { ok: false, reason: 'attribue', memberCount: role.memberCount };
  await tx.delete(schema.customRoles).where(eq(schema.customRoles.id, id));
  return { ok: true, name: role.name };
}

// ── 9. MODÈLES DE QUESTIONNAIRES CRÉABLES PAR L'ENTREPRISE ──────────────

export interface QuestionnaireTemplateQuestion {
  id: string;
  section: string;
  label: string;
  help?: string;
}

export interface QuestionnaireTemplateRow {
  id: string;
  title: string;
  category: string;
  description: string;
  questions: QuestionnaireTemplateQuestion[];
  createdAt: Date;
}

export async function listQuestionnaireTemplates(tx: TenantTx): Promise<QuestionnaireTemplateRow[]> {
  const rows = await tx
    .select({
      id: schema.questionnaireTemplates.id,
      title: schema.questionnaireTemplates.title,
      category: schema.questionnaireTemplates.category,
      description: schema.questionnaireTemplates.description,
      questions: schema.questionnaireTemplates.questions,
      createdAt: schema.questionnaireTemplates.createdAt,
    })
    .from(schema.questionnaireTemplates)
    .orderBy(desc(schema.questionnaireTemplates.createdAt));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    category: r.category,
    description: r.description,
    questions: Array.isArray(r.questions) ? (r.questions as QuestionnaireTemplateQuestion[]) : [],
    createdAt: r.createdAt,
  }));
}

export async function createQuestionnaireTemplate(
  tx: TenantTx,
  input: {
    tenantId: string;
    title: string;
    category: string;
    description: string;
    questions: QuestionnaireTemplateQuestion[];
    createdBy: string;
  },
): Promise<string> {
  const [row] = await tx
    .insert(schema.questionnaireTemplates)
    .values({
      tenantId: input.tenantId,
      title: input.title,
      category: input.category,
      description: input.description,
      questions: input.questions,
      createdBy: input.createdBy,
    })
    .returning({ id: schema.questionnaireTemplates.id });
  return row!.id;
}

export async function deleteQuestionnaireTemplate(tx: TenantTx, id: string): Promise<void> {
  await tx.delete(schema.questionnaireTemplates).where(eq(schema.questionnaireTemplates.id, id));
}
