import {
  reviewOverdue,
  type DocumentType,
  type DocumentVersionStatus,
} from '@toron/core';
import { and, eq, sql } from 'drizzle-orm';

import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

// ── Couche d'accès de la gestion documentaire (module 5.6, MVP light) ──
// RLS active. RM §5.6 : une version publiée est immuable (garantie par un
// trigger en base) — on n'expose donc que « ajouter une version » et
// « publier un brouillon ».

export interface CreateDocumentInput {
  tenantId: string;
  type: DocumentType;
  title: string;
  scopeId?: string | null;
  processId?: string | null;
  ownerUserId?: string | null;
  reviewDue?: string | null;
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
}

/**
 * Met à jour l'en-tête d'un document : intitulé, propriétaire, date de revue
 * (reporter la date solde une revue échue). Les versions ne sont pas
 * touchées. Renvoie le nombre de lignes affectées (0 si introuvable).
 */
export async function updateDocument(tx: TenantTx, input: UpdateDocumentInput): Promise<number> {
  const u = await tx
    .update(schema.documents)
    .set({ title: input.title, ownerUserId: input.ownerUserId, reviewDue: input.reviewDue })
    .where(eq(schema.documents.id, input.documentId))
    .returning({ id: schema.documents.id });
  return u.length;
}

export interface DocumentRef {
  title: string;
  ownerUserId: string | null;
  reviewDue: string | null;
}

/** En-tête actuel d'un document (état « avant » du journal), ou null. */
export async function getDocumentRef(tx: TenantTx, documentId: string): Promise<DocumentRef | null> {
  const [row] = await tx
    .select({ title: schema.documents.title, ownerUserId: schema.documents.ownerUserId, reviewDue: schema.documents.reviewDue })
    .from(schema.documents)
    .where(eq(schema.documents.id, documentId));
  return row ?? null;
}

export interface AddVersionInput {
  tenantId: string;
  documentId: string;
  semver: string;
  fileName?: string | null;
  content?: Buffer | null;
  /** Contenu rédigé dans l'éditeur intégré (alternative à l'upload). */
  body?: string | null;
  createdBy: string;
}

/** Ajoute une version en brouillon. Renvoie son id. */
export async function addVersion(tx: TenantTx, input: AddVersionInput): Promise<string> {
  const [row] = await tx
    .insert(schema.documentVersions)
    .values({
      tenantId: input.tenantId,
      documentId: input.documentId,
      semver: input.semver,
      fileName: input.fileName ?? null,
      content: input.content ?? null,
      body: input.body ?? null,
      createdBy: input.createdBy,
    })
    .returning({ id: schema.documentVersions.id });
  return row!.id;
}

/** Contenu rédigé (éditeur intégré) d'une version, ou null. */
/** Options de lecture : un lecteur ne voit que les versions publiées. */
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

/**
 * Soumet un brouillon pour approbation (brouillon -> en_revue, ISO 27001 §7.5).
 */
export async function submitVersionForReview(tx: TenantTx, versionId: string, submittedBy: string): Promise<number> {
  const updated = await tx
    .update(schema.documentVersions)
    .set({ status: 'en_revue', submittedBy, submittedAt: new Date(), approvalComment: null })
    .where(and(eq(schema.documentVersions.id, versionId), eq(schema.documentVersions.status, 'brouillon')))
    .returning({ id: schema.documentVersions.id });
  return updated.length;
}

/**
 * Renvoie une version « en_revue » en brouillon avec commentaire de révision.
 */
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

/**
 * Publie une version en brouillon ou en approbation (brouillon|en_revue -> publié).
 * Enregistre l'approbateur et son éventuel commentaire. Ne touche jamais une
 * version déjà publiée (le trigger `document_versions_freeze` la protège).
 */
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
  /** Lecture obligatoire par tous les membres (accusé par version publiée). */
  acknowledgementRequired: boolean;
  publishedVersionId: string | null;
  publishedSemver: string | null;
  /** Accusés reçus sur la version publiée courante. */
  ackCount: number;
  memberCount: number;
}

interface RawDocument {
  id: string;
  type: DocumentType;
  title: string;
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

/** Liste les documents du tenant avec leur dernière version et l'alerte de revue. */
export async function listDocuments(tx: TenantTx): Promise<DocumentSummary[]> {
  const rows = await tx.execute(sql`
    SELECT
      d.id, d.type, d.title, s.name AS scope_name, d.owner_user_id, o.name AS owner_name,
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
    ORDER BY d.type, d.title
  `);
  const now = new Date();
  return (rows as unknown as RawDocument[]).map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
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
  createdByName: string | null;
  submittedByName: string | null;
  approvedByName: string | null;
  approvalComment: string | null;
  createdAt: Date;
}

/** Versions d'un document (la plus récente d'abord). */
export async function listVersions(tx: TenantTx, documentId: string, opts: VersionReadOptions = {}): Promise<DocumentVersionRow[]> {
  const rows = await tx.execute(sql`
    SELECT v.id, v.semver, v.status, v.file_name, (v.content IS NOT NULL) AS has_content,
           (v.body IS NOT NULL) AS has_body,
           u.name AS created_by_name,
           su.name AS submitted_by_name,
           au.name AS approved_by_name,
           v.approval_comment,
           v.created_at::text AS created_at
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
      created_by_name: string | null;
      submitted_by_name: string | null;
      approved_by_name: string | null;
      approval_comment: string | null;
      created_at: string;
    }[]
  ).map((r) => ({
    id: r.id,
    semver: r.semver,
    status: r.status,
    fileName: r.file_name,
    hasContent: r.has_content,
    hasBody: r.has_body,
    createdByName: r.created_by_name,
    submittedByName: r.submitted_by_name,
    approvedByName: r.approved_by_name,
    approvalComment: r.approval_comment,
    createdAt: new Date(r.created_at),
  }));
}

/** Dernier semver d'un document (pour proposer le prochain), ou null. */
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

/** Contenu binaire d'une version (téléchargement), scopé au tenant. */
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

// ── Exigences couvertes (RM §5.6 : apparaissent dans la SoA) ────────────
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

/** Documents couvrant une exigence (alimente la SoA, RM §5.6). */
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
