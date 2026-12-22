'use server';

import { LIKELIHOOD_LABEL, addDaysIso, appError, normalizeEbiosWorkspace } from '@toron/core';
import {
  addAction,
  addScenario,
  createAction,
  createExport,
  createStudy,
  deleteAction,
  deleteScenario,
  deleteStudy,
  generateRiskFromScenario,
  getEbiosScenarioRef,
  getStudy,
  listExportsForObject,
  notifyAssignment,
  saveStudyWorkspace,
  setWorkshop,
  unlinkRiskFromScenario,
  updateAction,
  updateScenario,
  updateStudy,
  withTenant,
  writeAuditEntry,
  type ExportSummary,
  type StudyDetail,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { authorizeModule, isActionError, logFailure, type ActionResult } from '@/lib/action-guard';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { sealExportNow } from '@/lib/seal-export-now';

export type { ActionResult };

const Phase = z.enum(['connaitre', 'rentrer', 'trouver', 'exploiter']);
const Likelihood = z.enum(['v1', 'v2', 'v3', 'v4']);

export async function createStudyAction(slug: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ title: z.string().trim().min(2).max(200), scopeId: z.uuid().optional().nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Étude invalide : un intitulé est requis.') };
  try {
    const id = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const sid = await createStudy(tx, { tenantId: auth.tenantId, title: parsed.data.title, scopeId: parsed.data.scopeId ?? null });
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'ebios.create', objectType: 'ebios_study', objectId: sid, after: { title: parsed.data.title }, ip: auth.ip, userAgent: auth.userAgent });
      return sid;
    });
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: { id } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_CREATION', 'La création de l’étude a échoué : réessayez.')) };
  }
}

export async function updateStudyAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ studyId: z.uuid(), title: z.string().trim().min(2).max(200), scopeId: z.uuid().optional().nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Intitulé d’étude invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      await updateStudy(tx, { studyId: parsed.data.studyId, title: parsed.data.title, scopeId: parsed.data.scopeId ?? null });
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'ebios.update', objectType: 'ebios_study', objectId: parsed.data.studyId, after: { title: parsed.data.title }, ip: auth.ip, userAgent: auth.userAgent });
    });
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'La mise à jour de l’étude a échoué.')) };
  }
}

export async function deleteStudyAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ studyId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence d’étude invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      await deleteStudy(tx, parsed.data.studyId);
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'ebios.delete', objectType: 'ebios_study', objectId: parsed.data.studyId, ip: auth.ip, userAgent: auth.userAgent });
    });
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'La suppression de l’étude a échoué.')) };
  }
}

export async function setWorkshopAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ studyId: z.uuid(), workshop: z.number().int().min(1).max(5) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Atelier invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => setWorkshop(tx, parsed.data.studyId, parsed.data.workshop));
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ATELIER', 'Le changement d’atelier a échoué.')) };
  }
}

export async function saveWorkspaceAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ studyId: z.uuid(), workspaceData: z.record(z.string(), z.unknown()) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Données d’atelier invalides.') };
  const clean = normalizeEbiosWorkspace(parsed.data.workspaceData);
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      await saveStudyWorkspace(tx, parsed.data.studyId, clean);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'ebios.workspace_update',
        objectType: 'ebios_study',
        objectId: parsed.data.studyId,
        after: {
          businessValues: clean.businessValues.length,
          fearedEvents: clean.fearedEvents.length,
          srOvCouples: clean.srOvCouples.length,
          stakeholders: clean.stakeholders.length,
          strategicScenarios: clean.strategicScenarios.length,
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
    });
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SAUVEGARDE', 'L’enregistrement des ateliers a échoué.')) };
  }
}

export async function addScenarioAction(slug: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({
    studyId: z.uuid(),
    riskSource: z.string().trim().min(2).max(200),
    targetObjective: z.string().trim().min(2).max(200),
    gravity: z.number().int().min(1).max(6).optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Scénario invalide : source et objectif requis.') };
  try {
    const id = await withTenant(appDb().db, auth.tenantId, (tx) => addScenario(tx, {
      tenantId: auth.tenantId,
      studyId: parsed.data.studyId,
      riskSource: parsed.data.riskSource,
      targetObjective: parsed.data.targetObjective,
      gravity: parsed.data.gravity ?? null,
      notes: parsed.data.notes ?? null,
    }));
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: { id } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SCENARIO', 'L’ajout du scénario a échoué.')) };
  }
}

export async function updateScenarioAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({
    scenarioId: z.uuid(),
    riskSource: z.string().trim().min(2).max(200),
    targetObjective: z.string().trim().min(2).max(200),
    gravity: z.number().int().min(1).max(6).optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
    likelihood: Likelihood.optional().nullable(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Scénario invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => updateScenario(tx, parsed.data));
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SCENARIO', 'La mise à jour du scénario a échoué.')) };
  }
}

export async function deleteScenarioAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ scenarioId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de scénario invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      await deleteScenario(tx, parsed.data.scenarioId);
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'ebios.scenario_delete', objectType: 'ebios_scenario', objectId: parsed.data.scenarioId, ip: auth.ip, userAgent: auth.userAgent });
    });
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'La suppression du scénario a échoué.')) };
  }
}

export async function addActionAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z
    .object({ scenarioId: z.uuid(), phase: Phase, label: z.string().trim().min(2).max(300), mitreId: z.string().trim().max(20).optional().nullable(), mitreName: z.string().trim().max(80).optional().nullable() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Étape invalide : décrivez ce que fait l’attaquant (2 caractères au moins).') };
  const d = parsed.data;
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => addAction(tx, { tenantId: auth.tenantId, scenarioId: d.scenarioId, phase: d.phase, label: d.label, mitreId: d.mitreId ?? null, mitreName: d.mitreName ?? null }));
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ACTION', 'L’ajout de l’étape a échoué : réessayez.')) };
  }
}

export async function updateActionAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z
    .object({ actionId: z.uuid(), phase: Phase, label: z.string().trim().min(2).max(300), mitreId: z.string().trim().max(20).optional().nullable(), mitreName: z.string().trim().max(80).optional().nullable() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Étape invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => updateAction(tx, parsed.data));
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ACTION', 'La modification de l’étape a échoué.')) };
  }
}

export async function deleteActionAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ actionId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence d’étape invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => deleteAction(tx, parsed.data.actionId));
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'La suppression de l’étape a échoué.')) };
  }
}

export async function generateRiskAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ scenarioId: z.uuid(), scopeId: z.uuid(), gravity: z.number().int().min(1).max(6) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Génération invalide : choisissez la gravité ; l’étude doit être rattachée à un périmètre.') };
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const riskId = await generateRiskFromScenario(tx, { tenantId: auth.tenantId, scenarioId: parsed.data.scenarioId, scopeId: parsed.data.scopeId, gravity: parsed.data.gravity, ratedBy: auth.userId });
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'ebios.generate_risk', objectType: 'risk', objectId: riskId, after: { scenarioId: parsed.data.scenarioId, gravity: parsed.data.gravity }, ip: auth.ip, userAgent: auth.userAgent });
    });
    revalidatePath(`/t/${slug}/ebios`);
    revalidatePath(`/t/${slug}/risques`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_GENERATION', 'La génération du risque a échoué : le scénario doit être coté.')) };
  }
}

export async function unlinkRiskAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ scenarioId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de scénario invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      await unlinkRiskFromScenario(tx, parsed.data.scenarioId);
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'ebios.unlink_risk', objectType: 'ebios_scenario', objectId: parsed.data.scenarioId, ip: auth.ip, userAgent: auth.userAgent });
    });
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'Le détachement du risque a échoué.')) };
  }
}

export async function createActionFromScenarioAction(
  slug: string,
  input: unknown,
): Promise<ActionResult<{ actionId: string; title: string }>> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ scenarioId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de scénario invalide.') };
  try {
    const res = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getEbiosScenarioRef(tx, parsed.data.scenarioId);
      if (!ref) return null;
      const scenarioTitle = `${ref.riskSource} → ${ref.targetObjective}`;
      const title = `[EBIOS] Traiter : ${scenarioTitle}`.slice(0, 200);
      const isUrgent =
        (ref.gravity !== null && ref.gravity >= 4) ||
        ref.likelihood === 'v4' ||
        (ref.gravity !== null && ref.gravity >= 3 && ref.likelihood === 'v3');
      const priority = isUrgent ? 'p1' : 'p2';
      const dueDate = addDaysIso(todayParis(), isUrgent ? 14 : 30);
      const description = [
        `Action corrective créée depuis l’étude EBIOS RM « ${ref.studyTitle} » (Atelier 5).`,
        `Source de risque : ${ref.riskSource}`,
        `Objectif visé : ${ref.targetObjective}`,
        ref.likelihood ? `Vraisemblance : ${ref.likelihood.toUpperCase()} (${LIKELIHOOD_LABEL[ref.likelihood]})` : null,
        ref.gravity !== null ? `Gravité : G${ref.gravity}` : null,
        ref.notes ? `Notes : ${ref.notes}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      const actionId = await createAction(tx, {
        tenantId: auth.tenantId,
        title,
        description,
        originType: ref.generatedRiskId ? 'risk' : 'manual',
        originId: ref.generatedRiskId ?? ref.id,
        ownerUserId: auth.userId,
        dueDate,
        priority,
      });

      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'ebios.create_action',
        objectType: 'action',
        objectId: actionId,
        after: {
          scenarioId: ref.id,
          riskId: ref.generatedRiskId,
          priority,
          dueDate,
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });

      await notifyAssignment(tx, {
        tenantId: auth.tenantId,
        slug,
        actorUserId: auth.userId,
        subject: 'action',
        objectId: actionId,
        objectTitle: title,
        previousOwnerId: null,
        nextOwnerId: auth.userId,
      });

      return { actionId, title, linkedRisk: Boolean(ref.generatedRiskId) };
    });
    if (!res) return { ok: false, error: appError('INTROUVABLE', 'Scénario introuvable.') };
    revalidatePath(`/t/${slug}/ebios`);
    revalidatePath(`/t/${slug}/plan-action`);
    if (res.linkedRisk) revalidatePath(`/t/${slug}/risques`);
    return { ok: true, data: { actionId: res.actionId, title: res.title } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_CREATION', 'La création de l’action corrective a échoué : réessayez.')) };
  }
}

export async function requestEbiosExportAction(slug: string, input: unknown): Promise<ActionResult<{ exportId: string }>> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ studyId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence d’étude invalide.') };
  try {
    const exportId = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const id = await createExport(tx, { tenantId: auth.tenantId, type: 'ebios', objectRef: parsed.data.studyId, requestedBy: auth.userId });
      await sealExportNow(tx, { exportId: id, type: 'ebios', objectRef: parsed.data.studyId });
      await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'export.request', objectType: 'export', objectId: id, after: { type: 'ebios', studyId: parsed.data.studyId }, ip: auth.ip, userAgent: auth.userAgent });
      return id;
    });
    revalidatePath(`/t/${slug}/ebios`);
    return { ok: true, data: { exportId } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_EXPORT', 'La demande de livrable a échoué : réessayez.')) };
  }
}

export async function listStudyExportsAction(slug: string, studyId: string): Promise<ActionResult<ExportSummary[]>> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.uuid().safeParse(studyId);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const list = await withTenant(appDb().db, auth.tenantId, (tx) => listExportsForObject(tx, parsed.data));
    return { ok: true, data: list };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'La lecture a échoué.')) };
  }
}

export async function getStudyAction(slug: string, studyId: string): Promise<ActionResult<StudyDetail>> {
  const auth = await authorizeModule(slug, 'risques');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.uuid().safeParse(studyId);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const d = await withTenant(appDb().db, auth.tenantId, (tx) => getStudy(tx, parsed.data));
    if (!d) return { ok: false, error: appError('INTROUVABLE', 'Étude introuvable.') };
    return { ok: true, data: d };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'La lecture a échoué.')) };
  }
}
