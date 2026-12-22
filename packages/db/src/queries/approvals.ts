import {
  approvalProgress,
  approvalTitle,
  canEditModule,
  canReadDocument,
  decisionVerdict,
  notificationHref,
  parseCustomPermissions,
  pickCircuit,
  resolveApprovalSteps,
  type Access,
  type ApprovalDecisionKind,
  type ApprovalMember,
  type ApprovalStatus,
  type ApprovalStep,
  type CircuitSource,
  type DocumentClassification,
  type DocumentType,
  type DocumentVersionStatus,
  type MembershipRole,
  type ProcessWorkflow,
  type ResolvedStep,
  type StepProgress,
} from '@toron/core';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';

import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';
import { publishVersion, returnVersionToDraft, submitVersionForReview } from './documents.ts';
import { setProcessWorkflow } from './processes.ts';

// ── Circuits de validation (modules 5.6 et 7.1) ────────────────────────
// Le même moteur pour une version de document et une fiche processus. Les
// règles (qui valide, à qui le tour) vivent dans packages/core ; ici, la
// demande est verrouillée pendant qu'on tranche. RLS active.

// ── Circuits ────────────────────────────────────────────────────────────

export interface ApprovalCircuitRow {
  id: string;
  processId: string | null;
  processName: string | null;
  documentType: DocumentType | null;
  steps: ApprovalStep[];
  authorMayApprove: boolean;
  updatedAt: Date;
  updatedByName: string | null;
}

export async function listApprovalCircuits(tx: TenantTx): Promise<ApprovalCircuitRow[]> {
  const rows = await tx
    .select({
      id: schema.approvalCircuits.id,
      processId: schema.approvalCircuits.processId,
      processName: schema.processes.name,
      documentType: schema.approvalCircuits.documentType,
      steps: schema.approvalCircuits.steps,
      authorMayApprove: schema.approvalCircuits.authorMayApprove,
      updatedAt: schema.approvalCircuits.updatedAt,
      updatedByName: schema.users.name,
    })
    .from(schema.approvalCircuits)
    .leftJoin(schema.processes, eq(schema.processes.id, schema.approvalCircuits.processId))
    .leftJoin(schema.users, eq(schema.users.id, schema.approvalCircuits.updatedBy))
    .orderBy(schema.processes.name, schema.approvalCircuits.documentType);
  return rows as ApprovalCircuitRow[];
}

export interface CircuitTargetInput {
  processId: string | null;
  documentType: DocumentType | null;
}

function targetFilter(t: CircuitTargetInput): SQL {
  return and(
    t.processId ? eq(schema.approvalCircuits.processId, t.processId) : isNull(schema.approvalCircuits.processId),
    t.documentType ? eq(schema.approvalCircuits.documentType, t.documentType) : isNull(schema.approvalCircuits.documentType),
  )!;
}

/** Crée ou remplace le circuit d'une cible. Renvoie les anciennes étapes, pour le journal. */
export async function saveApprovalCircuit(
  tx: TenantTx,
  input: CircuitTargetInput & { tenantId: string; steps: ApprovalStep[]; authorMayApprove: boolean; updatedBy: string },
): Promise<{ id: string; previous: ApprovalStep[] | null }> {
  const [before] = await tx.select({ steps: schema.approvalCircuits.steps }).from(schema.approvalCircuits).where(targetFilter(input));
  const values = { steps: input.steps, authorMayApprove: input.authorMayApprove, updatedBy: input.updatedBy };
  const [row] = await tx
    .insert(schema.approvalCircuits)
    .values({ tenantId: input.tenantId, processId: input.processId, documentType: input.documentType, ...values })
    .onConflictDoUpdate({ target: [schema.approvalCircuits.tenantId, schema.approvalCircuits.processId, schema.approvalCircuits.documentType], set: values })
    .returning({ id: schema.approvalCircuits.id });
  return { id: row!.id, previous: before?.steps ?? null };
}

export async function deleteApprovalCircuit(tx: TenantTx, target: CircuitTargetInput): Promise<{ id: string; steps: ApprovalStep[] } | null> {
  const [row] = await tx.delete(schema.approvalCircuits).where(targetFilter(target))
    .returning({ id: schema.approvalCircuits.id, steps: schema.approvalCircuits.steps });
  return row ?? null;
}

// ── Valideurs possibles ─────────────────────────────────────────────────

interface MemberAccessRow {
  userId: string;
  name: string;
  access: Access;
  active: boolean;
}

async function listMemberAccesses(tx: TenantTx): Promise<MemberAccessRow[]> {
  const rows = (await tx.execute(sql`
    SELECT u.id, u.name, m.role, (m.expires_at IS NULL OR m.expires_at > now()) AS active,
           cr.id AS custom_id, cr.name AS custom_name, cr.permissions
    FROM memberships m JOIN users u ON u.id = m.user_id
    LEFT JOIN custom_roles cr ON cr.id = m.custom_role_id
    ORDER BY u.name
  `)) as unknown as { id: string; name: string; role: MembershipRole; active: boolean; custom_id: string | null; custom_name: string | null; permissions: unknown }[];
  return rows.map((r) => ({
    userId: r.id,
    name: r.name,
    active: r.active,
    access: { role: r.role, custom: r.custom_id ? { id: r.custom_id, name: r.custom_name ?? '', permissions: parseCustomPermissions(r.permissions) } : null },
  }));
}

export type ApprovalObject = { kind: 'document'; versionId: string } | { kind: 'processus'; processId: string };

export interface ApproverCandidate {
  userId: string;
  name: string;
  /** Rôle système, ou null pour un rôle personnalisé. */
  role: MembershipRole | null;
  /** Peut valider des documents, des fiches processus. */
  documents: boolean;
  processes: boolean;
}

/** Membres qu'on peut nommer dans un circuit : droit d'écriture sur l'un des deux modules. */
export async function listApproverCandidates(tx: TenantTx): Promise<ApproverCandidate[]> {
  return (await listMemberAccesses(tx))
    .map((m) => ({
      userId: m.userId,
      name: m.name,
      role: m.access.custom ? null : m.access.role,
      documents: m.active && canEditModule(m.access, 'documents'),
      processes: m.active && canEditModule(m.access, 'qualite'),
    }))
    .filter((m) => m.documents || m.processes);
}

// ── L'objet à valider ───────────────────────────────────────────────────

interface LoadedObject {
  /** Identifiant ouvert à l'écran : le document, ou le processus. */
  openId: string;
  title: string;
  processId: string | null;
  documentType: DocumentType;
  pilotUserId: string | null;
  authorId: string | null;
  isDraft: boolean;
  access: { classification: DocumentClassification; ownerUserId: string | null; allowedUserIds: string[] } | null;
}

async function loadObject(tx: TenantTx, object: ApprovalObject): Promise<LoadedObject | null> {
  if (object.kind === 'processus') {
    const [p] = (await tx.execute(sql`
      SELECT p.id, p.name, p.version, p.workflow, p.pilot_user_id FROM processes p WHERE p.id = ${object.processId}
    `)) as unknown as { id: string; name: string; version: string; workflow: ProcessWorkflow; pilot_user_id: string | null }[];
    return p
      ? { openId: p.id, title: `${p.name} ${p.version}`, processId: p.id, documentType: 'fiche_processus', pilotUserId: p.pilot_user_id, authorId: null, isDraft: p.workflow === 'brouillon', access: null }
      : null;
  }
  const [v] = (await tx.execute(sql`
    SELECT d.id, d.title, d.type, d.process_id, d.classification, d.owner_user_id, d.allowed_user_ids,
           v.semver, v.status, v.created_by, p.pilot_user_id
    FROM document_versions v JOIN documents d ON d.id = v.document_id
    LEFT JOIN processes p ON p.id = d.process_id
    WHERE v.id = ${object.versionId}
  `)) as unknown as {
    id: string; title: string; type: DocumentType; process_id: string | null; classification: DocumentClassification; owner_user_id: string | null;
    allowed_user_ids: string[]; semver: string; status: DocumentVersionStatus; created_by: string | null; pilot_user_id: string | null;
  }[];
  return v
    ? {
        openId: v.id, title: `${v.title} v${v.semver}`, processId: v.process_id, documentType: v.type, pilotUserId: v.pilot_user_id, authorId: v.created_by,
        isDraft: v.status === 'brouillon',
        access: { classification: v.classification, ownerUserId: v.owner_user_id, allowedUserIds: v.allowed_user_ids ?? [] },
      }
    : null;
}

function membersFor(members: readonly MemberAccessRow[], kind: ApprovalObject['kind'], loaded: LoadedObject): ApprovalMember[] {
  return members.map((m) => ({
    userId: m.userId,
    name: m.name,
    role: m.access.custom ? null : m.access.role,
    canApprove: m.active && canEditModule(m.access, kind === 'document' ? 'documents' : 'qualite'),
    canRead: loaded.access === null || canReadDocument(m.access, m.userId, loaded.access),
  }));
}

/** Circuit qui s'applique à un objet, ou null : la règle par rôle décide alors. */
export async function getEffectiveCircuit(
  tx: TenantTx,
  target: CircuitTargetInput,
): Promise<{ circuit: ApprovalCircuitRow; source: CircuitSource } | null> {
  return pickCircuit(await listApprovalCircuits(tx), target);
}

export async function versionNeedsCircuit(tx: TenantTx, versionId: string): Promise<boolean> {
  const loaded = await loadObject(tx, { kind: 'document', versionId });
  return loaded !== null && (await getEffectiveCircuit(tx, loaded)) !== null;
}

export async function processNeedsCircuit(tx: TenantTx, processId: string): Promise<boolean> {
  return (await getEffectiveCircuit(tx, { processId, documentType: 'fiche_processus' })) !== null;
}

// ── Demander, trancher, retirer ─────────────────────────────────────────

const objectColumn = (object: ApprovalObject): SQL =>
  object.kind === 'document' ? sql`r.version_id = ${object.versionId}` : sql`r.process_id = ${object.processId}`;

async function notify(
  tx: TenantTx,
  n: { tenantId: string; slug: string; actorUserId: string; recipients: readonly string[]; kind: 'validation' | 'decision'; subject: ApprovalObject['kind']; title: string; openId: string },
): Promise<void> {
  const recipients = [...new Set(n.recipients)].filter((id) => id !== n.actorUserId);
  if (recipients.length === 0) return;
  await tx.execute(sql`
    INSERT INTO notifications (tenant_id, user_id, kind, subject, title, href, actor_user_id)
    SELECT m.tenant_id, m.user_id, ${n.kind}, ${n.subject}, ${n.title}, ${notificationHref(n.slug, n.subject, n.openId)}, ${n.actorUserId}
    FROM memberships m
    WHERE m.tenant_id = ${n.tenantId} AND m.user_id IN (${sql.join(recipients.map((r) => sql`${r}`), sql`, `)})
  `);
}

export type RequestOutcome =
  | { outcome: 'demandee'; requestId: string; waitingFor: string[] }
  | { outcome: 'sans_circuit' }
  | { outcome: 'pas_un_brouillon' }
  | { outcome: 'impossible'; reason: string };

/**
 * Soumet un brouillon à son circuit : fige les valideurs, bloque l'objet et
 * prévient la première étape. « sans_circuit » : à l'appelant d'appliquer la
 * règle par rôle.
 */
export async function requestApproval(
  tx: TenantTx,
  input: { tenantId: string; slug: string; object: ApprovalObject; actorUserId: string },
): Promise<RequestOutcome> {
  const { object } = input;
  const loaded = await loadObject(tx, object);
  if (!loaded) return { outcome: 'pas_un_brouillon' };
  const effective = await getEffectiveCircuit(tx, loaded);
  if (!effective) return { outcome: 'sans_circuit' };
  if (!loaded.isDraft) return { outcome: 'pas_un_brouillon' };

  const members = membersFor(await listMemberAccesses(tx), object.kind, loaded);
  const authorIds = [input.actorUserId, ...(loaded.authorId ? [loaded.authorId] : [])];
  const resolved = resolveApprovalSteps(effective.circuit, { members, pilotUserId: loaded.pilotUserId, authorIds });
  if (!resolved.ok) return { outcome: 'impossible', reason: resolved.reason };

  // Le statut d'abord : une seconde soumission simultanée n'y trouve plus de brouillon.
  const moved = object.kind === 'document'
    ? await submitVersionForReview(tx, object.versionId, input.actorUserId)
    : await setProcessWorkflow(tx, object.processId, 'relecture', 'brouillon');
  if (moved === 0) return { outcome: 'pas_un_brouillon' };
  const [row] = await tx
    .insert(schema.approvalRequests)
    .values({
      tenantId: input.tenantId,
      versionId: object.kind === 'document' ? object.versionId : null,
      processId: object.kind === 'processus' ? object.processId : null,
      steps: resolved.steps,
      requestedBy: input.actorUserId,
    })
    .returning({ id: schema.approvalRequests.id });

  const progress = approvalProgress(resolved.steps, []);
  const waiting = progress.steps[progress.currentStep!]!.waitingFor;
  await notify(tx, { ...input, recipients: waiting, kind: 'validation', subject: object.kind, title: approvalTitle('a_valider', loaded.title), openId: loaded.openId });
  const nameOf = new Map(members.map((m) => [m.userId, m.name]));
  return { outcome: 'demandee', requestId: row!.id, waitingFor: waiting.map((id) => nameOf.get(id) ?? '') };
}

interface OpenRequest {
  id: string;
  object: ApprovalObject;
  steps: ResolvedStep[];
  requestedBy: string;
}

async function lockRequest(tx: TenantTx, requestId: string): Promise<OpenRequest | null> {
  const [r] = await tx.select().from(schema.approvalRequests)
    .where(and(eq(schema.approvalRequests.id, requestId), eq(schema.approvalRequests.status, 'en_cours')))
    .for('update');
  if (!r) return null;
  return {
    id: r.id,
    object: r.versionId ? { kind: 'document', versionId: r.versionId } : { kind: 'processus', processId: r.processId! },
    steps: r.steps,
    requestedBy: r.requestedBy,
  };
}

async function closeRequest(tx: TenantTx, id: string, status: Exclude<ApprovalStatus, 'en_cours'>): Promise<void> {
  await tx.update(schema.approvalRequests).set({ status, closedAt: new Date() }).where(eq(schema.approvalRequests.id, id));
}

/** Rend l'objet modifiable après un refus ou un retrait. */
async function backToDraft(tx: TenantTx, object: ApprovalObject, comment: string | null): Promise<void> {
  if (object.kind === 'document') await returnVersionToDraft(tx, object.versionId, comment);
  else await setProcessWorkflow(tx, object.processId, 'brouillon');
}

export type DecideOutcome =
  | { ok: true; object: ApprovalObject; result: 'etape_en_cours' | 'etape_suivante' | 'approuvee' | 'refusee'; stepLabel: string; waitingFor: string[] }
  | { ok: false; reason: string };

/** Enregistre la décision d'un valideur et fait avancer, aboutir ou échouer la demande. */
export async function decideApproval(
  tx: TenantTx,
  input: { tenantId: string; slug: string; requestId: string; userId: string; decision: ApprovalDecisionKind; comment: string | null },
): Promise<DecideOutcome> {
  const request = await lockRequest(tx, input.requestId);
  if (!request) return { ok: false, reason: 'Cette demande de validation est déjà tranchée : rechargez la page.' };
  const loaded = await loadObject(tx, request.object);
  if (!loaded) return { ok: false, reason: 'Cet élément n’existe plus : rechargez la page.' };

  // Les droits se relisent au moment de trancher : ils ont pu changer depuis la demande.
  const members = membersFor(await listMemberAccesses(tx), request.object.kind, loaded);
  const me = members.find((m) => m.userId === input.userId);
  if (!me?.canApprove || !me.canRead) return { ok: false, reason: 'Vos droits ne vous permettent plus de valider cet élément : prévenez la personne qui l’a soumis.' };

  const before = await tx
    .select({ stepIndex: schema.approvalDecisions.stepIndex, userId: schema.approvalDecisions.userId, decision: schema.approvalDecisions.decision })
    .from(schema.approvalDecisions).where(eq(schema.approvalDecisions.requestId, request.id));
  const verdict = decisionVerdict(request.steps, before, input.userId);
  if (!verdict.ok) return verdict;
  const decided = { stepIndex: verdict.stepIndex, userId: input.userId, decision: input.decision };
  await tx.insert(schema.approvalDecisions).values({ tenantId: input.tenantId, requestId: request.id, comment: input.comment, ...decided });

  const progress = approvalProgress(request.steps, [...before, decided]);
  const base = { tenantId: input.tenantId, slug: input.slug, actorUserId: input.userId, subject: request.object.kind, openId: loaded.openId };
  const stepLabel = request.steps[verdict.stepIndex]!.label;
  const done = { ok: true as const, object: request.object, stepLabel };

  if (progress.outcome === 'refuse') {
    await closeRequest(tx, request.id, 'refusee');
    await backToDraft(tx, request.object, input.comment);
    await notify(tx, { ...base, recipients: [request.requestedBy], kind: 'decision', title: approvalTitle('refuse', loaded.title) });
    return { ...done, result: 'refusee', waitingFor: [] };
  }
  if (progress.outcome === 'approuve') {
    await closeRequest(tx, request.id, 'approuvee');
    if (request.object.kind === 'document') await publishVersion(tx, request.object.versionId, { approvedBy: input.userId, comment: input.comment });
    else await setProcessWorkflow(tx, request.object.processId, 'approuve');
    await notify(tx, { ...base, recipients: [request.requestedBy], kind: 'decision', title: approvalTitle('valide', loaded.title) });
    return { ...done, result: 'approuvee', waitingFor: [] };
  }
  const waiting = progress.steps[progress.currentStep!]!.waitingFor;
  const nameOf = new Map(members.map((m) => [m.userId, m.name]));
  const next = progress.currentStep !== verdict.stepIndex;
  if (next) await notify(tx, { ...base, recipients: waiting, kind: 'validation', title: approvalTitle('a_valider', loaded.title) });
  return { ...done, result: next ? 'etape_suivante' : 'etape_en_cours', waitingFor: waiting.map((id) => nameOf.get(id) ?? '') };
}

/** Demande ouverte sur un objet, ou null. */
export async function findOpenRequest(tx: TenantTx, object: ApprovalObject): Promise<{ id: string; requestedBy: string } | null> {
  const [r] = (await tx.execute(sql`
    SELECT r.id, r.requested_by FROM approval_requests r WHERE ${objectColumn(object)} AND r.status = 'en_cours'
  `)) as unknown as { id: string; requested_by: string }[];
  return r ? { id: r.id, requestedBy: r.requested_by } : null;
}

/** Retire une demande ouverte : l'objet redevient un brouillon modifiable. */
export async function withdrawApproval(tx: TenantTx, requestId: string, comment: string | null): Promise<ApprovalObject | null> {
  const request = await lockRequest(tx, requestId);
  if (!request) return null;
  await closeRequest(tx, request.id, 'retiree');
  await backToDraft(tx, request.object, comment);
  return request.object;
}

// ── Lecture pour l'écran ────────────────────────────────────────────────

export interface ApprovalRequestView {
  id: string;
  versionId: string | null;
  status: ApprovalStatus;
  requestedByName: string | null;
  requestedById: string;
  requestedAt: Date;
  closedAt: Date | null;
  steps: (StepProgress & { approvers: { userId: string; name: string; decision: ApprovalDecisionKind | null; comment: string | null; decidedAt: Date | null }[] })[];
  /** Vrai si c'est au tour de la personne qui regarde. */
  myTurn: boolean;
}

/** Demandes d'un document (toutes versions) ou d'un processus, les plus récentes d'abord. */
export async function listApprovalRequests(
  tx: TenantTx,
  target: { documentId: string } | { processId: string },
  viewerId: string,
): Promise<ApprovalRequestView[]> {
  const filter = 'documentId' in target
    ? sql`r.version_id IN (SELECT v.id FROM document_versions v WHERE v.document_id = ${target.documentId})`
    : sql`r.process_id = ${target.processId}`;
  const requests = (await tx.execute(sql`
    SELECT r.id, r.version_id, r.steps, r.status, r.requested_by, u.name AS requested_by_name, r.requested_at, r.closed_at
    FROM approval_requests r LEFT JOIN users u ON u.id = r.requested_by
    WHERE ${filter} ORDER BY r.requested_at DESC LIMIT 50
  `)) as unknown as {
    id: string; version_id: string | null; steps: ResolvedStep[]; status: ApprovalStatus; requested_by: string; requested_by_name: string | null;
    requested_at: string | Date; closed_at: string | Date | null;
  }[];
  if (requests.length === 0) return [];
  const decisions = await tx
    .select()
    .from(schema.approvalDecisions)
    .where(sql`${schema.approvalDecisions.requestId} IN (${sql.join(requests.map((r) => sql`${r.id}`), sql`, `)})`);
  const names = new Map(((await tx.execute(sql`SELECT id, name FROM users`)) as unknown as { id: string; name: string }[]).map((u) => [u.id, u.name]));

  return requests.map((r) => {
    const mine = decisions.filter((d) => d.requestId === r.id);
    const progress = approvalProgress(r.steps, mine);
    return {
      id: r.id,
      versionId: r.version_id,
      status: r.status,
      requestedById: r.requested_by,
      requestedByName: r.requested_by_name,
      requestedAt: new Date(r.requested_at),
      closedAt: r.closed_at ? new Date(r.closed_at) : null,
      steps: progress.steps.map((s, i) => ({
        ...s,
        approvers: r.steps[i]!.approverIds.map((id) => {
          const d = mine.find((x) => x.stepIndex === i && x.userId === id);
          return { userId: id, name: names.get(id) ?? 'Ancien membre', decision: d?.decision ?? null, comment: d?.comment ?? null, decidedAt: d?.decidedAt ?? null };
        }),
      })),
      myTurn: r.status === 'en_cours' && decisionVerdict(r.steps, mine, viewerId).ok,
    };
  });
}

export interface PendingApproval {
  kind: ApprovalObject['kind'];
  /** Document ou processus à ouvrir. */
  openId: string;
  title: string;
  stepLabel: string;
  requestedAt: Date;
}

/** Ce qui attend la décision de cette personne, à son étape. */
export async function listMyPendingApprovals(tx: TenantTx, userId: string): Promise<PendingApproval[]> {
  const rows = (await tx.execute(sql`
    SELECT r.id, r.steps, r.requested_at, r.version_id,
           coalesce(d.id, p.id) AS open_id,
           CASE WHEN d.id IS NULL THEN p.name || ' ' || p.version ELSE d.title || ' v' || v.semver END AS title,
           (SELECT coalesce(jsonb_agg(jsonb_build_object('stepIndex', x.step_index, 'userId', x.user_id, 'decision', x.decision)), '[]')
              FROM approval_decisions x WHERE x.request_id = r.id) AS decisions
    FROM approval_requests r
    LEFT JOIN document_versions v ON v.id = r.version_id
    LEFT JOIN documents d ON d.id = v.document_id
    LEFT JOIN processes p ON p.id = r.process_id
    WHERE r.status = 'en_cours'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.steps) s WHERE s -> 'approverIds' ? ${userId})
    ORDER BY r.requested_at
  `)) as unknown as {
    steps: ResolvedStep[]; requested_at: string | Date; version_id: string | null; open_id: string; title: string;
    decisions: { stepIndex: number; userId: string; decision: ApprovalDecisionKind }[];
  }[];
  return rows.flatMap((r) => {
    const verdict = decisionVerdict(r.steps, r.decisions, userId);
    return verdict.ok
      ? [{ kind: r.version_id ? 'document' as const : 'processus' as const, openId: r.open_id, title: r.title, stepLabel: r.steps[verdict.stepIndex]!.label, requestedAt: new Date(r.requested_at) }]
      : [];
  });
}
