'use server';

import { appError, buildProcessDocumentHtml, canConfigureOrganisation, hardenDocumentHtml, processDefinitionChanged, processTransition } from '@toron/core';
import {
  addProcessRisk,
  addVersion,
  createDocument,
  createProcess,
  findOpenRequest,
  getOrganisationProfile,
  getProcess,
  processNeedsCircuit,
  removeProcessRisk,
  requestApproval,
  setProcessWorkflow,
  updateProcess,
  withTenant,
  withdrawApproval,
  writeAuditEntry,
  type ProcessDetail,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { authorizeModule, authorizeRole, isActionError, logFailure, type ActionResult } from '@/lib/action-guard';
import { appDb } from '@/lib/db';

export type { ActionResult };

const Family = z.enum(['management', 'realisation', 'support']);
const Workflow = z.enum(['brouillon', 'relecture', 'approuve', 'publie']);

export async function createProcessAction(slug: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeModule(slug, 'qualite');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z
    .object({
      family: Family,
      name: z.string().trim().min(2).max(200),
      pilotUserId: z.uuid().optional().nullable(),
      version: z.string().trim().max(20).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Processus invalide : une famille et un nom sont requis.') };
  const d = parsed.data;
  try {
    const id = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const pid = await createProcess(tx, { tenantId: auth.tenantId, family: d.family, name: d.name, pilotUserId: d.pilotUserId ?? null, version: d.version || 'v1.0' });
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'process.create', objectType: 'process', objectId: pid, after: { name: d.name, family: d.family }, ip: auth.ip, userAgent: auth.userAgent });
      return pid;
    });
    revalidatePath(`/t/${slug}/processus`);
    return { ok: true, data: { id } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_CREATION', 'La création du processus a échoué : réessayez.')) };
  }
}

/** Change le statut d'une fiche ; avec un circuit, « Relecture » saisit les valideurs. */
export async function setProcessWorkflowAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'qualite');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ processId: z.uuid(), workflow: Workflow }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Statut invalide.') };
  try {
    const { processId, workflow } = parsed.data;
    const refused = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const process = await getProcess(tx, processId);
      if (!process) return 'Ce processus n’existe plus : rechargez la page.';
      if (process.workflow === workflow) return null;
      const object = { kind: 'processus' as const, processId };
      const open = await findOpenRequest(tx, object);
      const move = processTransition({ from: process.workflow, to: workflow, hasCircuit: await processNeedsCircuit(tx, processId), openRequest: open !== null });
      if (move.kind === 'refuser') return move.reason;
      if (move.kind === 'retirer') {
        if (open!.requestedBy !== auth.userId && !canConfigureOrganisation(auth.access)) return 'Seule la personne qui a soumis la fiche, ou un responsable de l’organisation, peut retirer la demande.';
        await withdrawApproval(tx, open!.id, null);
      } else if (move.kind === 'soumettre') {
        const r = await requestApproval(tx, { tenantId: auth.tenantId, slug, object, actorUserId: auth.userId });
        if (r.outcome === 'impossible') return r.reason;
        if (r.outcome !== 'demandee') return 'Le statut de cette fiche a changé entre-temps : rechargez la page.';
      } else {
        await setProcessWorkflow(tx, processId, workflow);
      }
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId,
        action: move.kind === 'soumettre' ? 'approval.request' : move.kind === 'retirer' ? 'approval.withdraw' : 'process.workflow',
        objectType: 'process', objectId: processId, before: { workflow: process.workflow }, after: { workflow }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return null;
    });
    if (refused) return { ok: false, error: appError('CIRCUIT_REQUIS', refused) };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_STATUT', 'Le changement de statut a échoué.')) };
  }
}

const StrList = z.array(z.string().trim().max(200)).max(20);
const Tone = z.enum(['ok', 'warn', 'danger', 'muted']);
const UpdateSchema = z.object({
  processId: z.uuid(),
  family: Family.optional(),
  name: z.string().trim().min(2).max(200).optional(),
  version: z.string().trim().max(20).optional(),
  pilotUserId: z.uuid().optional().nullable(),
  sipoc: z.object({ suppliers: StrList, inputs: StrList, activities: StrList, outputs: StrList, clients: StrList }).optional(),
  kpis: z.array(z.object({ label: z.string().trim().min(1).max(120), actual: z.string().trim().max(40), target: z.string().trim().max(40), tone: Tone })).max(12).optional(),
  coveredRequirements: z.array(z.object({ framework: z.string().trim().min(1).max(20), code: z.string().trim().min(1).max(30), mutualized: z.boolean() })).max(24).optional(),
  interactions: z.array(z.object({ dir: z.enum(['←', '→', '↔']), name: z.string().trim().min(1).max(120) })).max(20).optional(),
});

/** Met à jour la fiche. Une définition déjà validée par un circuit redevient un brouillon si elle change. */
export async function updateProcessAction(slug: string, input: unknown): Promise<ActionResult<{ reopened: boolean }>> {
  const auth = await authorizeModule(slug, 'qualite');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = UpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Fiche invalide : vérifiez les champs.') };
  const { processId, ...rest } = parsed.data;
  try {
    const out = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const before = await getProcess(tx, processId);
      if (!before) return 'introuvable' as const;
      const changed = processDefinitionChanged(before, rest);
      if (changed && (await findOpenRequest(tx, { kind: 'processus', processId }))) return 'en_validation' as const;
      await updateProcess(tx, processId, rest);
      const reopened = changed && before.workflow !== 'brouillon' && (await processNeedsCircuit(tx, processId));
      if (reopened) await setProcessWorkflow(tx, processId, 'brouillon');
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'process.update', objectType: 'process', objectId: processId,
        after: { fields: Object.keys(rest), ...(reopened ? { workflow: 'brouillon' } : {}) }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return { reopened };
    });
    if (out === 'introuvable') return { ok: false, error: appError('INTROUVABLE', 'Ce processus n’existe plus : rechargez la page.') };
    if (out === 'en_validation') {
      return { ok: false, error: appError('VALIDATION_EN_COURS', 'Cette fiche est en cours de validation : retirez la demande pour modifier sa définition. Les indicateurs restent modifiables.') };
    }
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MAJ', 'La mise à jour de la fiche a échoué.')) };
  }
}

export async function addProcessRiskAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'qualite');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ processId: z.uuid(), riskId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Rattachement invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => addProcessRisk(tx, { tenantId: auth.tenantId, processId: parsed.data.processId, riskId: parsed.data.riskId }));
    revalidatePath(`/t/${slug}/processus`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_RATTACHEMENT', 'Le rattachement du risque a échoué.')) };
  }
}

export async function removeProcessRiskAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'qualite');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ processId: z.uuid(), riskId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Rattachement invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => removeProcessRisk(tx, parsed.data.processId, parsed.data.riskId));
    revalidatePath(`/t/${slug}/processus`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_RATTACHEMENT', 'Le retrait du risque a échoué.')) };
  }
}

export type ProcessView = ProcessDetail & {
  /** Un circuit de validation s'applique : « Approuvé » ne se choisit plus à la main. */
  hasCircuit: boolean;
  openRequest: boolean;
};

/** Lecture ouverte à tous les membres, comme la liste des processus. */
export async function getProcessAction(slug: string, processId: string): Promise<ActionResult<ProcessView>> {
  const auth = await authorizeRole(slug, () => true, 'Accès refusé.');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.uuid().safeParse(processId);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const d = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const process = await getProcess(tx, parsed.data);
      if (!process) return null;
      return {
        ...process,
        hasCircuit: await processNeedsCircuit(tx, process.id),
        openRequest: (await findOpenRequest(tx, { kind: 'processus', processId: process.id })) !== null,
      };
    });
    if (!d) return { ok: false, error: appError('INTROUVABLE', 'Processus introuvable.') };
    return { ok: true, data: d };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'La lecture a échoué.')) };
  }
}

/**
 * Génère en un clic une Fiche d'identité processus (document maîtrisé) pré-remplie
 * avec la cartouche SIPOC, les KPI, exigences, risques et interactions du processus,
 * et renvoie son identifiant pour ouverture immédiate dans le Studio documentaire.
 */
export async function generateProcessDocumentAction(slug: string, processId: string): Promise<ActionResult<{ documentId: string }>> {
  const auth = await authorizeModule(slug, 'qualite');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.uuid().safeParse(processId);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Processus invalide.') };
  try {
    const documentId = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const proc = await getProcess(tx, parsed.data);
      if (!proc) return null;
      const profile = await getOrganisationProfile(tx);
      const html = hardenDocumentHtml(buildProcessDocumentHtml(proc, profile.name));
      const docId = await createDocument(tx, {
        tenantId: auth.tenantId,
        type: 'fiche_processus',
        title: `Fiche processus : ${proc.name}`.slice(0, 200),
        scopeId: null,
        processId: proc.id,
        ownerUserId: proc.pilotUserId ?? auth.userId,
        reviewDue: null,
      });
      await addVersion(tx, {
        tenantId: auth.tenantId,
        documentId: docId,
        semver: '1.0',
        fileName: 'document.html',
        body: html,
        createdBy: auth.userId,
      });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'document.create',
        objectType: 'document',
        objectId: docId,
        after: { source: 'process_fiche', processId: proc.id, title: proc.name },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return docId;
    });
    if (!documentId) return { ok: false, error: appError('INTROUVABLE', 'Processus introuvable.') };
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: { documentId } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_GENERATION', 'La génération de la fiche processus a échoué.')) };
  }
}
