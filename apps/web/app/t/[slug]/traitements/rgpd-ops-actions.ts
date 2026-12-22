'use server';

import {
  DPIA_RISK_LEVELS,
  DPIA_STATUSES,
  DSAR_RIGHT_TYPES,
  DSAR_STATUSES,
  addDaysIso,
  canEditModule,
  dsarDefaultDueDate,
  type DpiaRiskLevel,
  type DpiaStatus,
  type DsarRightType,
  type DsarStatus,
} from '@toron/core';
import {
  createDpiaAssessment,
  createDsarRequest,
  deleteDpiaAssessment,
  updateDpiaAssessment,
  updateDsarRequest,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export type RgpdOpsResult = { ok: true; id?: string } | { ok: false; message: string };

export async function createDpiaAction(slug: string, formData: FormData): Promise<RgpdOpsResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'traitements')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const title = String(formData.get('title') ?? '').trim();
  if (title.length < 2 || title.length > 240) {
    return { ok: false, message: 'Indiquez un intitulé d’AIPD (2 à 240 caractères).' };
  }
  const processingId = String(formData.get('processingId') ?? '').trim() || null;
  const necessitySummary = String(formData.get('necessitySummary') ?? '').trim() || null;
  const risksSummary = String(formData.get('risksSummary') ?? '').trim() || null;
  const mitigationMeasures = String(formData.get('mitigationMeasures') ?? '').trim() || null;
  const rawRisk = String(formData.get('residualRisk') ?? 'modere') as DpiaRiskLevel;
  const residualRisk: DpiaRiskLevel = (DPIA_RISK_LEVELS as readonly string[]).includes(rawRisk) ? rawRisk : 'modere';
  const reviewerUserId = String(formData.get('reviewerUserId') ?? '').trim() || null;
  const nextReviewAt = String(formData.get('nextReviewAt') ?? '').trim() || null;

  const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const createdId = await createDpiaAssessment(tx, {
      tenantId: ctx.tenantId,
      processingId,
      title,
      necessitySummary,
      risksSummary,
      mitigationMeasures,
      residualRisk,
      reviewerUserId,
      nextReviewAt,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'dpia.created',
      objectType: 'dpia',
      objectId: createdId,
      after: { title, residualRisk },
    });
    return createdId;
  });

  revalidatePath(`/t/${slug}/traitements`);
  return { ok: true, id };
}

export async function updateDpiaStatusAction(
  slug: string,
  input: { id: string; status: DpiaStatus; dpoOpinion?: string },
): Promise<RgpdOpsResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'traitements')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  if (!(DPIA_STATUSES as readonly string[]).includes(input.status)) {
    return { ok: false, message: 'Statut AIPD invalide.' };
  }
  const validatedAt = input.status === 'validee' ? todayParis() : undefined;
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await updateDpiaAssessment(tx, {
      id: input.id,
      status: input.status,
      dpoOpinion: input.dpoOpinion,
      validatedAt,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'dpia.updated',
      objectType: 'dpia',
      objectId: input.id,
      after: { status: input.status },
    });
  });
  revalidatePath(`/t/${slug}/traitements`);
  return { ok: true };
}

export async function deleteDpiaAction(slug: string, id: string): Promise<RgpdOpsResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'traitements')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await deleteDpiaAssessment(tx, id);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'dpia.deleted',
      objectType: 'dpia',
      objectId: id,
    });
  });
  revalidatePath(`/t/${slug}/traitements`);
  return { ok: true };
}

const DSAR_REFERENCE_MAX = 60;
const DSAR_REQUESTER_MAX = 180;
const DSAR_RESPONSE_SUMMARY_MAX = 4000;

const CreateDsarSchema = z.object({
  reference: z
    .string()
    .trim()
    .max(DSAR_REFERENCE_MAX, `La référence interne ne peut pas dépasser ${DSAR_REFERENCE_MAX} caractères.`)
    .refine(
      (v) => v.length === 0 || v.length >= 2,
      'La référence interne doit contenir au moins 2 caractères (ou rester vide pour une génération automatique).',
    ),
  requesterLabel: z
    .string()
    .trim()
    .min(2, 'Indiquez un libellé de demandeur (2 à 180 caractères).')
    .max(DSAR_REQUESTER_MAX, 'Indiquez un libellé de demandeur (2 à 180 caractères).'),
  rightType: z.enum(DSAR_RIGHT_TYPES).catch('acces'),
  receivedAt: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Date de réception invalide (format AAAA-MM-JJ).'),
  identityVerified: z.boolean(),
  ownerUserId: z.string().trim().refine((v) => v === '' || z.uuid().safeParse(v).success, 'Responsable invalide.'),
});

export async function createDsarAction(slug: string, formData: FormData): Promise<RgpdOpsResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'traitements')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const parsed = CreateDsarSchema.safeParse({
    reference: String(formData.get('reference') ?? ''),
    requesterLabel: String(formData.get('requesterLabel') ?? ''),
    rightType: String(formData.get('rightType') ?? 'acces'),
    receivedAt: String(formData.get('receivedAt') ?? ''),
    identityVerified: formData.get('identityVerified') === 'on',
    ownerUserId: String(formData.get('ownerUserId') ?? ''),
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? 'Saisie invalide : vérifiez les champs de la demande DSAR.',
    };
  }

  const receivedAt = parsed.data.receivedAt || todayParis();
  const dueAt = dsarDefaultDueDate(receivedAt);
  const reference = parsed.data.reference || `DSAR-${receivedAt.replace(/-/g, '')}`;
  const requesterLabel = parsed.data.requesterLabel;
  const rightType: DsarRightType = parsed.data.rightType;
  const identityVerified = parsed.data.identityVerified;
  const ownerUserId = parsed.data.ownerUserId || ctx.userId;

  try {
    const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
      const createdId = await createDsarRequest(tx, {
        tenantId: ctx.tenantId,
        reference,
        requesterLabel,
        rightType,
        receivedAt,
        dueAt,
        identityVerified,
        ownerUserId,
        createdBy: ctx.userId,
      });
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'dsar.created',
        objectType: 'dsar',
        objectId: createdId,
        after: { reference, rightType, dueAt },
      });
      return createdId;
    });

    void dispatchTenantWebhooks(ctx.tenantId, 'dsar.received', { id, reference, rightType, dueAt });
    revalidatePath(`/t/${slug}/traitements`);
    revalidatePath(`/t/${slug}/calendrier`);
    return { ok: true, id };
  } catch {
    return { ok: false, message: 'L’enregistrement de la demande DSAR a échoué : vérifiez les champs saisis et réessayez.' };
  }
}

export async function updateDsarAction(
  slug: string,
  input: { id: string; status?: DsarStatus; identityVerified?: boolean; extendTwoMonthsFrom?: string; responseSummary?: string },
): Promise<RgpdOpsResult> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'traitements')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  if (input.status && !(DSAR_STATUSES as readonly string[]).includes(input.status)) {
    return { ok: false, message: 'Statut DSAR invalide.' };
  }
  if (input.responseSummary && input.responseSummary.length > DSAR_RESPONSE_SUMMARY_MAX) {
    return { ok: false, message: `La synthèse de réponse ne peut pas dépasser ${DSAR_RESPONSE_SUMMARY_MAX} caractères.` };
  }
  const closedAt = input.status === 'cloturee' || input.status === 'refusee' ? todayParis() : undefined;
  const extendedDueAt = input.extendTwoMonthsFrom ? addDaysIso(input.extendTwoMonthsFrom, 60) : undefined;

  try {
    await withTenant(appDb().db, ctx.tenantId, async (tx) => {
      await updateDsarRequest(tx, {
        id: input.id,
        status: input.status,
        identityVerified: input.identityVerified,
        extendedDueAt,
        responseSummary: input.responseSummary,
        closedAt,
      });
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'dsar.updated',
        objectType: 'dsar',
        objectId: input.id,
        after: { status: input.status, extendedDueAt },
      });
    });

    revalidatePath(`/t/${slug}/traitements`);
    revalidatePath(`/t/${slug}/calendrier`);
    return { ok: true };
  } catch {
    return { ok: false, message: 'La mise à jour de la demande DSAR a échoué : réessayez.' };
  }
}
