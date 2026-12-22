'use server';

import {
  APPROVAL_RULES, APPROVER_ROLES, DOCUMENT_TYPE_LABEL, MAX_APPROVAL_STEPS, MAX_STEP_APPROVERS, appError, approverKey, approverLabel, canConfigureOrganisation,
  canEditModule, canReadDocument, type Access, type ApprovalRule, type ApprovalStep, type CircuitSource, type DocumentType,
} from '@toron/core';
import {
  decideApproval, deleteApprovalCircuit, getDocumentAccessByVersion, getDocumentRef, getEffectiveCircuit, listApprovalRequests, listApproverCandidates,
  saveApprovalCircuit, withTenant, withdrawApproval, writeAuditEntry, type ApprovalObject, type ApprovalRequestView, type TenantTx,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { authorizeRole, isActionError, logFailure, type ActionResult, type Authorized } from '@/lib/action-guard';
import { appDb } from '@/lib/db';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

const CONFIG_REFUSAL = 'Les circuits de validation sont définis par le propriétaire, la direction, le RSSI ou le responsable qualité.';

function invalid(message: string): ActionResult<never> {
  return { ok: false, error: appError('SAISIE_INVALIDE', message) };
}

const objectAudit = (o: ApprovalObject) =>
  o.kind === 'document' ? { objectType: 'document_version', objectId: o.versionId } : { objectType: 'process', objectId: o.processId };

function writer(auth: Authorized, tx: TenantTx) {
  return (entry: { action: string; objectType: string; objectId: string; before?: unknown; after?: unknown }) =>
    writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, ip: auth.ip, userAgent: auth.userAgent, ...entry });
}

// ── Lecture ─────────────────────────────────────────────────────────────

const TargetSchema = z.union([z.object({ documentId: z.uuid() }), z.object({ processId: z.uuid() })]);
export type ApprovalTarget = z.infer<typeof TargetSchema>;

export interface CircuitView {
  source: CircuitSource;
  steps: { label: string; rule: ApprovalRule; approvers: string[] }[];
  authorMayApprove: boolean;
}

export interface ApprovalsView {
  circuit: CircuitView | null;
  requests: ApprovalRequestView[];
  /** Peut retirer une demande ouverte : la personne qui l'a faite, ou qui configure l'organisation. */
  canWithdraw: boolean;
  canConfigure: boolean;
}

export async function getApprovalsAction(slug: string, input: unknown): Promise<ActionResult<ApprovalsView>> {
  const auth = await authorizeRole(slug, () => true, 'Accès refusé.');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = TargetSchema.safeParse(input);
  if (!parsed.success) return invalid('Référence invalide.');
  const target = parsed.data;
  try {
    const view = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      let scope: { processId: string | null; documentType: DocumentType };
      if ('documentId' in target) {
        const ref = await getDocumentRef(tx, target.documentId);
        if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return null;
        scope = { processId: ref.processId, documentType: ref.type };
      } else {
        scope = { processId: target.processId, documentType: 'fiche_processus' };
      }
      const effective = await getEffectiveCircuit(tx, scope);
      const names = new Map((await listApproverCandidates(tx)).map((m) => [m.userId, m.name]));
      const all = await listApprovalRequests(tx, target, auth.userId);
      // Sans droit d'écriture, on ne voit que ce qui a abouti, comme pour les versions.
      const edits = canEditModule(auth.access, 'documentId' in target ? 'documents' : 'qualite');
      const requests = edits ? all : all.filter((r) => r.status === 'approuvee');
      const canConfigure = canConfigureOrganisation(auth.access);
      return {
        circuit: effective
          ? {
              source: effective.source,
              authorMayApprove: effective.circuit.authorMayApprove,
              steps: effective.circuit.steps.map((s) => ({ label: s.label, rule: s.rule, approvers: s.approvers.map((a) => approverLabel(a, (id) => names.get(id))) })),
            }
          : null,
        requests,
        canConfigure,
        canWithdraw: requests.some((r) => r.status === 'en_cours' && (r.requestedById === auth.userId || canConfigure)),
      };
    });
    if (!view) return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document.') };
    return { ok: true, data: view };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'Le suivi de la validation n’a pas pu être chargé : réessayez.')) };
  }
}

// ── Trancher, retirer ───────────────────────────────────────────────────

const DecideSchema = z
  .object({
    requestId: z.uuid(),
    decision: z.enum(['approuve', 'refuse']),
    comment: z.string().trim().max(2000, 'Commentaire trop long : 2 000 caractères maximum.').optional().nullable(),
  })
  .refine((d) => d.decision === 'approuve' || (d.comment ?? '').length >= 3, 'Dites en quelques mots ce qu’il faut reprendre.');

const canDecideSomething = (access: Access) => canEditModule(access, 'documents') || canEditModule(access, 'qualite');

export async function decideApprovalAction(slug: string, input: unknown): Promise<ActionResult<{ message: string }>> {
  const auth = await authorizeRole(slug, canDecideSomething, 'Votre rôle ne permet pas de valider : demandez à un responsable d’élargir vos droits.');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = DecideSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Décision invalide.');
  const d = parsed.data;
  try {
    const out = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const r = await decideApproval(tx, { tenantId: auth.tenantId, slug, requestId: d.requestId, userId: auth.userId, decision: d.decision, comment: d.comment || null });
      if (!r.ok) return r;
      const audit = writer(auth, tx);
      await audit({ action: d.decision === 'approuve' ? 'approval.approve' : 'approval.refuse', ...objectAudit(r.object), after: { step: r.stepLabel, comment: d.comment || null } });
      if (r.result === 'approuvee') {
        await audit(r.object.kind === 'document'
          ? { action: 'document.publish', ...objectAudit(r.object), after: { approvedBy: auth.userId, circuit: true } }
          : { action: 'process.workflow', ...objectAudit(r.object), after: { workflow: 'approuve', circuit: true } });
      }
      return r;
    });
    if (!out.ok) return { ok: false, error: appError('VALIDATION_IMPOSSIBLE', out.reason) };
    if (out.result === 'approuvee' && out.object.kind === 'document') {
      void dispatchTenantWebhooks(auth.tenantId, 'document.published', { versionId: out.object.versionId });
    }
    revalidatePath(`/t/${slug}`, 'layout');
    const waiting = out.waitingFor.join(', ');
    const message = {
      approuvee: out.object.kind === 'document' ? 'Validé : le document est publié.' : 'Validé : la fiche est approuvée.',
      refusee: 'Refusé : l’élément revient en brouillon et la personne qui l’a soumis est prévenue.',
      etape_suivante: `Validé. Prochaine étape : ${waiting}.`,
      etape_en_cours: `Validé. Cette étape attend encore : ${waiting}.`,
    }[out.result];
    return { ok: true, data: { message } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_VALIDATION', 'Votre décision n’a pas été enregistrée : réessayez.')) };
  }
}

export async function withdrawApprovalAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canDecideSomething, 'Votre rôle ne permet pas de retirer cette demande.');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = TargetSchema.and(z.object({ requestId: z.uuid() })).safeParse(input);
  if (!parsed.success) return invalid('Référence invalide.');
  const { requestId } = parsed.data;
  try {
    const done = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const open = (await listApprovalRequests(tx, parsed.data, auth.userId)).find((r) => r.id === requestId && r.status === 'en_cours');
      if (!open) return 'close' as const;
      if (open.versionId) {
        const ref = await getDocumentAccessByVersion(tx, open.versionId);
        if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return 'refuse' as const;
      }
      if (open.requestedById !== auth.userId && !canConfigureOrganisation(auth.access)) return 'refuse' as const;
      const object = await withdrawApproval(tx, requestId, null);
      if (!object) return 'close' as const;
      await writer(auth, tx)({ action: 'approval.withdraw', ...objectAudit(object) });
      return 'ok' as const;
    });
    if (done === 'refuse') return { ok: false, error: appError('ACCES_REFUSE', 'Seule la personne qui a soumis la demande, ou un responsable de l’organisation, peut la retirer.') };
    if (done === 'close') return { ok: false, error: appError('VALIDATION_IMPOSSIBLE', 'Cette demande est déjà tranchée : rechargez la page.') };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_RETRAIT', 'La demande n’a pas pu être retirée : réessayez.')) };
  }
}

// ── Définir les circuits ────────────────────────────────────────────────

const ApproverSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('membre'), userId: z.uuid() }),
  z.object({ kind: z.literal('pilote') }),
  z.object({ kind: z.literal('role'), role: z.enum(APPROVER_ROLES) }),
]);
const StepSchema = z.object({
  label: z.string().trim().min(2, 'Donnez un nom à chaque étape (2 caractères minimum).').max(60, 'Nom d’étape trop long : 60 caractères maximum.'),
  rule: z.enum(APPROVAL_RULES),
  approvers: z.array(ApproverSchema)
    .min(1, 'Chaque étape doit avoir au moins un valideur.')
    .max(MAX_STEP_APPROVERS, `${MAX_STEP_APPROVERS} valideurs au maximum par étape.`)
    .refine((list) => new Set(list.map(approverKey)).size === list.length, 'Un valideur est ajouté deux fois à la même étape.'),
});
const CircuitTargetSchema = z.object({
  processId: z.uuid().nullable(),
  documentType: z.enum(Object.keys(DOCUMENT_TYPE_LABEL) as [DocumentType, ...DocumentType[]]).nullable(),
}).refine((t) => !t.processId || !t.documentType, 'Choisissez un processus ou un type de document, pas les deux.');
const CircuitSchema = z.object({
  target: CircuitTargetSchema,
  steps: z.array(StepSchema).min(1, 'Ajoutez au moins une étape.').max(MAX_APPROVAL_STEPS, `${MAX_APPROVAL_STEPS} étapes au maximum.`),
  authorMayApprove: z.boolean(),
});

export async function saveApprovalCircuitAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = CircuitSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Circuit invalide.');
  const { target, authorMayApprove } = parsed.data;
  const steps: ApprovalStep[] = parsed.data.steps;
  try {
    const refused = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const known = new Map((await listApproverCandidates(tx)).map((m) => [m.userId, m]));
      const needed = target.processId ? 'processes' as const : 'documents' as const;
      for (const a of steps.flatMap((s) => s.approvers)) {
        if (a.kind !== 'membre') continue;
        const m = known.get(a.userId);
        if (!m) return 'Une personne choisie n’est plus membre, ou n’a pas les droits pour valider : retirez-la du circuit.';
        if (!m.documents && !m[needed]) return `${m.name} n’a pas les droits pour valider : changez son rôle ou choisissez quelqu’un d’autre.`;
      }
      const { id, previous } = await saveApprovalCircuit(tx, { tenantId: auth.tenantId, ...target, steps, authorMayApprove, updatedBy: auth.userId });
      await writer(auth, tx)({ action: 'approval_circuit.save', objectType: 'approval_circuit', objectId: id, before: previous ? { steps: previous } : undefined, after: { ...target, steps, authorMayApprove } });
      return null;
    });
    if (refused) return { ok: false, error: appError('VALIDEUR_INVALIDE', refused) };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_CIRCUIT', 'Le circuit n’a pas été enregistré : réessayez.')) };
  }
}

export async function deleteApprovalCircuitAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = CircuitTargetSchema.safeParse(input);
  if (!parsed.success) return invalid('Circuit invalide.');
  try {
    const deleted = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const row = await deleteApprovalCircuit(tx, parsed.data);
      if (row) await writer(auth, tx)({ action: 'approval_circuit.delete', objectType: 'approval_circuit', objectId: row.id, before: { ...parsed.data, steps: row.steps } });
      return row !== null;
    });
    if (!deleted) return { ok: false, error: appError('INTROUVABLE', 'Ce circuit n’existe plus : rechargez la page.') };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_CIRCUIT', 'Le circuit n’a pas été supprimé : réessayez.')) };
  }
}
