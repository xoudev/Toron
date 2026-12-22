import { createHash } from 'node:crypto';

import {
  canReadDocument,
  normalizeDocumentStyle,
  reviewOverdue,
  type Access,
  type DocumentClassification,
  type DocumentStyleConfig,
  type DocumentType,
  type DocumentVersionStatus,
} from '@toron/core';
import { and, eq, inArray, sql } from 'drizzle-orm';

import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

// ── Couche d'accès de la gestion documentaire (module 5.6 + Studio) ─────
// RLS active. Une version PUBLIÉE est immuable (trigger PostgreSQL) : toute
// modification produit une nouvelle version traçable (changeNote + SHA-256).

export interface CreateDocumentInput {
  tenantId: string;
  type: DocumentType;
  title: string;
  scopeId?: string | null;
  processId?: string | null;
  ownerUserId?: string | null;
  reviewDue?: string | null;
  classification?: DocumentClassification;
  allowedUserIds?: string[];
  styleConfig?: Partial<DocumentStyleConfig>;
}

export async function createDocument(tx: TenantTx, input: CreateDocumentInput): Promise<string> {
  const [row] = await tx
    .insert(schema.documents)
    .values({
      tenantId: input.tenantId,
      type: input.type,
      title: input.title,
      scopeId: input.scopeId ?? null,
      processId: input.processId ?? null,
      ownerUserId: input.ownerUserId ?? null,
      reviewDue: input.reviewDue ?? null,
      classification: input.classification ?? 'interne',
      allowedUserIds: input.allowedUserIds ?? [],
      styleConfig: input.styleConfig ?? {},
    })
    .returning({ id: schema.documents.id });
  return row!.id;
}

/** Rattache (ou détache si null) un document à un processus. */
export async function setDocumentProcess(tx: TenantTx, documentId: string, processId: string | null): Promise<number> {
  const u = await tx
    .update(schema.documents)
    .set({ processId })
    .where(eq(schema.documents.id, documentId))
    .returning({ id: schema.documents.id });
  return u.length;
}

export interface UpdateDocumentInput {
  documentId: string;
  title: string;
  ownerUserId: string | null;
  reviewDue: string | null;
  classification?: DocumentClassification;
  allowedUserIds?: string[];
}

export async function updateDocument(tx: TenantTx, input: UpdateDocumentInput): Promise<number> {
  const patch: Record<string, unknown> = {
    title: input.title,
    ownerUserId: input.ownerUserId,
    reviewDue: input.reviewDue,
  };
  if (input.classification !== undefined) patch.classification = input.classification;
  if (input.allowedUserIds !== undefined) patch.allowedUserIds = input.allowedUserIds;
  const u = await tx
    .update(schema.documents)
    .set(patch)
    .where(eq(schema.documents.id, input.documentId))
    .returning({ id: schema.documents.id });
  return u.length;
}

export async function updateDocumentStyle(
  tx: TenantTx,
  documentId: string,
  styleConfig: DocumentStyleConfig,
): Promise<number> {
  const u = await tx
    .update(schema.documents)
    .set({ styleConfig })
    .where(eq(schema.documents.id, documentId))
    .returning({ id: schema.documents.id });
  return u.length;
}

export async function setDocumentArchived(
  tx: TenantTx,
  documentId: string,
  archived: boolean,
): Promise<number> {
  const u = await tx
    .update(schema.documents)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(schema.documents.id, documentId))
    .returning({ id: schema.documents.id });
  return u.length;
}

export async function deleteDocument(tx: TenantTx, documentId: string): Promise<number> {
  const d = await tx
    .delete(schema.documents)
    .where(eq(schema.documents.id, documentId))
    .returning({ id: schema.documents.id });
  return d.length;
}

export interface DocumentRef {
  title: string;
  type: DocumentType;
  processId: string | null;
  ownerUserId: string | null;
  reviewDue: string | null;
  classification: DocumentClassification;
  allowedUserIds: string[];
  archivedAt: Date | null;
}

/** En-tête & métadonnées d'accès d'un document, ou null. */
export async function getDocumentRef(tx: TenantTx, documentId: string): Promise<DocumentRef | null> {
  const [row] = await tx
    .select({
      title: schema.documents.title,
      type: schema.documents.type,
      processId: schema.documents.processId,
      ownerUserId: schema.documents.ownerUserId,
      reviewDue: schema.documents.reviewDue,
      classification: schema.documents.classification,
      allowedUserIds: schema.documents.allowedUserIds,
      archivedAt: schema.documents.archivedAt,
    })
    .from(schema.documents)
    .where(eq(schema.documents.id, documentId));
  if (!row) return null;
  return {
    title: row.title,
    type: row.type,
    processId: row.processId,
    ownerUserId: row.ownerUserId,
    reviewDue: row.reviewDue,
    classification: (row.classification as DocumentClassification) ?? 'interne',
    allowedUserIds: row.allowedUserIds ?? [],
    archivedAt: row.archivedAt ?? null,
  };
}

export interface DocumentAccessByVersion extends DocumentRef {
  documentId: string;
  type: DocumentType;
}

/** Métadonnées d'accès du document parent d'une version (contrôle RBAC réel). */
export async function getDocumentAccessByVersion(
  tx: TenantTx,
  versionId: string,
): Promise<DocumentAccessByVersion | null> {
  const rows = await tx.execute(sql`
    SELECT d.id AS document_id, d.type, d.process_id, d.title, d.owner_user_id, d.review_due::text AS review_due,
           d.classification, d.allowed_user_ids, d.archived_at
    FROM document_versions v
    JOIN documents d ON d.id = v.document_id
    WHERE v.id = ${versionId}
    LIMIT 1
  `);
  const r = (rows as unknown as {
    document_id: string;
    type: DocumentType;
    process_id: string | null;
    title: string;
    owner_user_id: string | null;
    review_due: string | null;
    classification: DocumentClassification;
    allowed_user_ids: string[] | null;
    archived_at: string | null;
  }[])[0];
  if (!r) return null;
  return {
    documentId: r.document_id,
    type: r.type,
    processId: r.process_id,
    title: r.title,
    ownerUserId: r.owner_user_id,
    reviewDue: r.review_due,
    classification: r.classification ?? 'interne',
    allowedUserIds: r.allowed_user_ids ?? [],
    archivedAt: r.archived_at ? new Date(r.archived_at) : null,
  };
}

export interface AddVersionInput {
  tenantId: string;
  documentId: string;
  semver: string;
  fileName?: string | null;
  content?: Buffer | null;
  /** Contenu rédigé dans l'éditeur intégré (alternative à l'upload). */
  body?: string | null;
  changeNote?: string | null;
  styleConfig?: Partial<DocumentStyleConfig> | null;
  createdBy: string;
}

/** Ajoute une version en brouillon avec empreinte SHA-256 du contenu. Renvoie son id. */
export async function addVersion(tx: TenantTx, input: AddVersionInput): Promise<string> {
  const hashSource = input.body ?? (input.content ? input.content : null);
  const bodySha256 = hashSource
    ? createHash('sha256').update(hashSource).digest('hex')
    : null;
  const [row] = await tx
    .insert(schema.documentVersions)
    .values({
      tenantId: input.tenantId,
      documentId: input.documentId,
      semver: input.semver,
      fileName: input.fileName ?? null,
      content: input.content ?? null,
      body: input.body ?? null,
      changeNote: input.changeNote ?? null,
      styleConfig: input.styleConfig ?? {},
      bodySha256,
      createdBy: input.createdBy,
    })
    .returning({ id: schema.documentVersions.id });
  return row!.id;
}

export interface VersionReadOptions {
  publishedOnly?: boolean;
}

export async function getVersionBody(tx: TenantTx, versionId: string, opts: VersionReadOptions = {}): Promise<string | null> {
  const [row] = await tx
    .select({ body: schema.documentVersions.body, status: schema.documentVersions.status })
    .from(schema.documentVersions)
    .where(eq(schema.documentVersions.id, versionId));
  if (!row || (opts.publishedOnly && row.status !== 'publie')) return null;
  return row.body ?? null;
}

export interface DocumentVersionSnapshot {
  id: string;
  documentId: string;
  semver: string;
  status: DocumentVersionStatus;
  body: string | null;
  changeNote: string | null;
  styleConfig: DocumentStyleConfig;
  bodySha256: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  approvalComment: string | null;
  createdAt: Date;
  publishedAt: Date | null;
}

/** Instantané complet d'une version (aperçu historique, diff, restauration, exports). */
export async function getVersionSnapshot(
  tx: TenantTx,
  versionId: string,
  opts: VersionReadOptions = {},
  tenantBrandColor?: string | null,
  orgDocStyle?: Partial<DocumentStyleConfig> | null,
): Promise<DocumentVersionSnapshot | null> {
  const rows = await tx.execute(sql`
    SELECT v.id, v.document_id, v.semver, v.status, v.body, v.change_note,
           v.style_config, d.style_config AS doc_style_config, v.body_sha256,
           u.name AS created_by_name, au.name AS approved_by_name, v.approval_comment,
           v.created_at::text AS created_at, v.published_at::text AS published_at
    FROM document_versions v
    JOIN documents d ON d.id = v.document_id
    LEFT JOIN users u ON u.id = v.created_by
    LEFT JOIN users au ON au.id = v.approved_by
    WHERE v.id = ${versionId}
      ${opts.publishedOnly ? sql`AND v.status = 'publie'` : sql``}
    LIMIT 1
  `);
  const r = (rows as unknown as {
    id: string;
    document_id: string;
    semver: string;
    status: DocumentVersionStatus;
    body: string | null;
    change_note: string | null;
    style_config: unknown;
    doc_style_config: unknown;
    body_sha256: string | null;
    created_by_name: string | null;
    approved_by_name: string | null;
    approval_comment: string | null;
    created_at: string;
    published_at: string | null;
  }[])[0];
  if (!r) return null;
  const rawStyle = r.style_config && typeof r.style_config === 'object' && Object.keys(r.style_config as object).length > 0
    ? r.style_config
    : r.doc_style_config;
  return {
    id: r.id,
    documentId: r.document_id,
    semver: r.semver,
    status: r.status,
    body: r.body,
    changeNote: r.change_note,
    styleConfig: normalizeDocumentStyle(rawStyle, tenantBrandColor, orgDocStyle),
    bodySha256: r.body_sha256,
    createdByName: r.created_by_name,
    approvedByName: r.approved_by_name,
    approvalComment: r.approval_comment,
    createdAt: new Date(r.created_at),
    publishedAt: r.published_at ? new Date(r.published_at) : null,
  };
}

export async function submitVersionForReview(tx: TenantTx, versionId: string, submittedBy: string): Promise<number> {
  const updated = await tx
    .update(schema.documentVersions)
    .set({ status: 'en_revue', submittedBy, submittedAt: new Date(), approvalComment: null })
    .where(and(eq(schema.documentVersions.id, versionId), eq(schema.documentVersions.status, 'brouillon')))
    .returning({ id: schema.documentVersions.id });
  return updated.length;
}

export async function returnVersionToDraft(
  tx: TenantTx,
  versionId: string,
  comment: string | null,
): Promise<number> {
  const updated = await tx
    .update(schema.documentVersions)
    .set({ status: 'brouillon', approvalComment: comment })
    .where(and(eq(schema.documentVersions.id, versionId), eq(schema.documentVersions.status, 'en_revue')))
    .returning({ id: schema.documentVersions.id });
  return updated.length;
}

export async function publishVersion(
  tx: TenantTx,
  versionId: string,
  approval?: { approvedBy?: string; comment?: string | null },
): Promise<number> {
  const now = new Date();
  const updated = await tx
    .update(schema.documentVersions)
    .set({
      status: 'publie',
      publishedAt: now,
      approvedBy: approval?.approvedBy ?? null,
      approvedAt: approval?.approvedBy ? now : null,
      approvalComment: approval?.comment ?? null,
    })
    .where(
      and(
        eq(schema.documentVersions.id, versionId),
        sql`${schema.documentVersions.status} IN ('brouillon', 'en_revue')`,
      ),
    )
    .returning({ id: schema.documentVersions.id });
  return updated.length;
}

export interface DocumentSummary {
  id: string;
  type: DocumentType;
  title: string;
  classification: DocumentClassification;
  allowedUserIds: string[];
  styleConfig: DocumentStyleConfig;
  archivedAt: Date | null;
  scopeName: string | null;
  processId: string | null;
  processName: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  reviewDue: string | null;
  reviewOverdue: boolean;
  versionCount: number;
  latestVersionId: string | null;
  latestSemver: string | null;
  latestStatus: DocumentVersionStatus | null;
  requirementCount: number;
  acknowledgementRequired: boolean;
  publishedVersionId: string | null;
  publishedSemver: string | null;
  ackCount: number;
  memberCount: number;
}

interface RawDocument {
  id: string;
  type: DocumentType;
  title: string;
  classification: DocumentClassification;
  allowed_user_ids: string[] | null;
  style_config: unknown;
  archived_at: string | null;
  scope_name: string | null;
  process_id: string | null;
  process_name: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  review_due: string | null;
  version_count: number | string;
  latest_version_id: string | null;
  latest_semver: string | null;
  latest_status: DocumentVersionStatus | null;
  requirement_count: number | string;
  acknowledgement_required: boolean;
  published_version_id: string | null;
  published_semver: string | null;
  ack_count: number | string;
  member_count: number | string;
}

/** Liste les documents du tenant avec classification, style, dernière version et alerte de revue. */
export async function listDocuments(
  tx: TenantTx,
  opts: { includeArchived?: boolean; tenantBrandColor?: string | null; orgDocStyle?: Partial<DocumentStyleConfig> | null } = {},
): Promise<DocumentSummary[]> {
  const rows = await tx.execute(sql`
    SELECT
      d.id, d.type, d.title, d.classification, d.allowed_user_ids, d.style_config,
      d.archived_at::text AS archived_at,
      s.name AS scope_name, d.owner_user_id, o.name AS owner_name,
      d.process_id, p.name AS process_name,
      d.review_due::text AS review_due,
      (SELECT count(*) FROM document_versions v WHERE v.document_id = d.id) AS version_count,
      (SELECT count(*) FROM document_requirements dr WHERE dr.document_id = d.id) AS requirement_count,
      lv.id AS latest_version_id, lv.semver AS latest_semver, lv.status AS latest_status,
      d.acknowledgement_required, pv.id AS published_version_id, pv.semver AS published_semver,
      (SELECT count(*) FROM document_acknowledgements a WHERE a.version_id = pv.id) AS ack_count,
      (SELECT count(*) FROM memberships) AS member_count
    FROM documents d
    LEFT JOIN scopes s ON s.id = d.scope_id
    LEFT JOIN processes p ON p.id = d.process_id
    LEFT JOIN users o ON o.id = d.owner_user_id
    LEFT JOIN LATERAL (
      SELECT id, semver, status FROM document_versions v
      WHERE v.document_id = d.id ORDER BY v.created_at DESC LIMIT 1
    ) lv ON true
    LEFT JOIN LATERAL (
      SELECT id, semver FROM document_versions v
      WHERE v.document_id = d.id AND v.status = 'publie' ORDER BY v.published_at DESC NULLS LAST, v.created_at DESC LIMIT 1
    ) pv ON true
    ${opts.includeArchived ? sql`` : sql`WHERE d.archived_at IS NULL`}
    ORDER BY d.archived_at NULLS FIRST, d.type, d.title
  `);
  const now = new Date();
  return (rows as unknown as RawDocument[]).map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    classification: r.classification ?? 'interne',
    allowedUserIds: r.allowed_user_ids ?? [],
    styleConfig: normalizeDocumentStyle(r.style_config, opts.tenantBrandColor, opts.orgDocStyle),
    archivedAt: r.archived_at ? new Date(r.archived_at) : null,
    scopeName: r.scope_name,
    processId: r.process_id,
    processName: r.process_name,
    ownerUserId: r.owner_user_id,
    ownerName: r.owner_name,
    reviewDue: r.review_due,
    reviewOverdue: reviewOverdue(r.review_due ? new Date(r.review_due) : null, now),
    versionCount: Number(r.version_count),
    latestVersionId: r.latest_version_id,
    latestSemver: r.latest_semver,
    latestStatus: r.latest_status,
    requirementCount: Number(r.requirement_count),
    acknowledgementRequired: r.acknowledgement_required,
    publishedVersionId: r.published_version_id,
    publishedSemver: r.published_semver,
    ackCount: Number(r.ack_count),
    memberCount: Number(r.member_count),
  }));
}

export interface DocumentVersionRow {
  id: string;
  semver: string;
  status: DocumentVersionStatus;
  fileName: string | null;
  hasContent: boolean;
  hasBody: boolean;
  changeNote: string | null;
  bodySha256: string | null;
  createdByName: string | null;
  submittedByName: string | null;
  approvedByName: string | null;
  approvalComment: string | null;
  createdAt: Date;
  publishedAt: Date | null;
}

/** Versions d'un document (la plus récente d'abord). */
export async function listVersions(tx: TenantTx, documentId: string, opts: VersionReadOptions = {}): Promise<DocumentVersionRow[]> {
  const rows = await tx.execute(sql`
    SELECT v.id, v.semver, v.status, v.file_name, (v.content IS NOT NULL) AS has_content,
           (v.body IS NOT NULL) AS has_body,
           v.change_note, v.body_sha256,
           u.name AS created_by_name,
           su.name AS submitted_by_name,
           au.name AS approved_by_name,
           v.approval_comment,
           v.created_at::text AS created_at,
           v.published_at::text AS published_at
    FROM document_versions v
    LEFT JOIN users u ON u.id = v.created_by
    LEFT JOIN users su ON su.id = v.submitted_by
    LEFT JOIN users au ON au.id = v.approved_by
    WHERE v.document_id = ${documentId}
      ${opts.publishedOnly ? sql`AND v.status = 'publie'` : sql``}
    ORDER BY v.created_at DESC
  `);
  return (
    rows as unknown as {
      id: string;
      semver: string;
      status: DocumentVersionStatus;
      file_name: string | null;
      has_content: boolean;
      has_body: boolean;
      change_note: string | null;
      body_sha256: string | null;
      created_by_name: string | null;
      submitted_by_name: string | null;
      approved_by_name: string | null;
      approval_comment: string | null;
      created_at: string;
      published_at: string | null;
    }[]
  ).map((r) => ({
    id: r.id,
    semver: r.semver,
    status: r.status,
    fileName: r.file_name,
    hasContent: r.has_content,
    hasBody: r.has_body,
    changeNote: r.change_note,
    bodySha256: r.body_sha256,
    createdByName: r.created_by_name,
    submittedByName: r.submitted_by_name,
    approvedByName: r.approved_by_name,
    approvalComment: r.approval_comment,
    createdAt: new Date(r.created_at),
    publishedAt: r.published_at ? new Date(r.published_at) : null,
  }));
}

export async function latestSemver(tx: TenantTx, documentId: string): Promise<string | null> {
  const rows = await tx.execute(sql`
    SELECT semver FROM document_versions WHERE document_id = ${documentId}
    ORDER BY created_at DESC LIMIT 1
  `);
  const list = rows as unknown as { semver: string }[];
  return list[0]?.semver ?? null;
}

export interface VersionContent {
  content: Buffer;
  fileName: string | null;
}

export async function getVersionContent(
  tx: TenantTx,
  versionId: string,
  opts: VersionReadOptions = {},
): Promise<VersionContent | null> {
  const [row] = await tx
    .select({ content: schema.documentVersions.content, fileName: schema.documentVersions.fileName, status: schema.documentVersions.status })
    .from(schema.documentVersions)
    .where(eq(schema.documentVersions.id, versionId));
  if (!row || !row.content || (opts.publishedOnly && row.status !== 'publie')) return null;
  return { content: row.content, fileName: row.fileName };
}

export async function linkRequirement(
  tx: TenantTx,
  input: { tenantId: string; documentId: string; requirementId: string },
): Promise<void> {
  await tx
    .insert(schema.documentRequirements)
    .values({
      tenantId: input.tenantId,
      documentId: input.documentId,
      requirementId: input.requirementId,
    })
    .onConflictDoNothing();
}

export async function unlinkRequirement(
  tx: TenantTx,
  input: { documentId: string; requirementId: string },
): Promise<number> {
  const deleted = await tx
    .delete(schema.documentRequirements)
    .where(
      and(
        eq(schema.documentRequirements.documentId, input.documentId),
        eq(schema.documentRequirements.requirementId, input.requirementId),
      ),
    )
    .returning({ documentId: schema.documentRequirements.documentId });
  return deleted.length;
}

export async function listDocumentRequirementIds(
  tx: TenantTx,
  documentId: string,
): Promise<string[]> {
  const rows = await tx.execute(sql`
    SELECT requirement_id FROM document_requirements WHERE document_id = ${documentId}
  `);
  return (rows as unknown as { requirement_id: string }[]).map((r) => r.requirement_id);
}

export interface CoveringDocument {
  documentId: string;
  title: string;
  type: DocumentType;
  latestStatus: DocumentVersionStatus | null;
}

/** Affiché à la place du titre d'un document que le lecteur ne peut pas ouvrir. */
export const CLASSIFIED_DOCUMENT_TITLE = 'Document à diffusion restreinte';

/** Personne pour qui une liste est préparée. */
export interface DocumentReader {
  access: Access;
  userId: string;
}

/**
 * Documents classifiés que cette personne ne peut pas ouvrir. Les écrans qui
 * citent un document hors du registre (calendrier, continuité, audits, export)
 * s'en servent pour taire jusqu'à son titre.
 */
export async function listUnreadableDocumentIds(tx: TenantTx, reader: DocumentReader): Promise<Set<string>> {
  const rows = await tx
    .select({
      id: schema.documents.id,
      classification: schema.documents.classification,
      ownerUserId: schema.documents.ownerUserId,
      allowedUserIds: schema.documents.allowedUserIds,
    })
    .from(schema.documents)
    .where(inArray(schema.documents.classification, ['confidentiel', 'restreint']));
  return new Set(rows.filter((d) => !canReadDocument(reader.access, reader.userId, d)).map((d) => d.id));
}

export async function listDocumentsCoveringRequirement(
  tx: TenantTx,
  requirementId: string,
): Promise<CoveringDocument[]> {
  const rows = await tx.execute(sql`
    SELECT d.id AS document_id, d.title, d.type,
      (SELECT status FROM document_versions v WHERE v.document_id = d.id
       ORDER BY v.created_at DESC LIMIT 1) AS latest_status
    FROM document_requirements dr
    JOIN documents d ON d.id = dr.document_id
    WHERE dr.requirement_id = ${requirementId}
      AND d.archived_at IS NULL
    ORDER BY d.title
  `);
  return (
    rows as unknown as {
      document_id: string;
      title: string;
      type: DocumentType;
      latest_status: DocumentVersionStatus | null;
    }[]
  ).map((r) => ({
    documentId: r.document_id,
    title: r.title,
    type: r.type,
    latestStatus: r.latest_status,
  }));
}
