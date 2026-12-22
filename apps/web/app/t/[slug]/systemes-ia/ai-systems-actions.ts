'use server';

import {
  AI_RISK_LEVEL_LABEL,
  AI_RISK_LEVELS,
  canEditModule,
  classifyEuAiActRisk,
  euAiActObligations,
  normalizeIp,
  type AiRiskLevel,
} from '@toron/core';
import {
  createAction,
  createAiSystem,
  deleteAiSystem,
  listAiSystems,
  updateAiSystem,
  withTenant,
  writeAuditEntry,
  type AiSystemRow,
  type UpsertAiSystemInput,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

export type AiSystemActionResult =
  | { ok: true; id?: string }
  | { ok: false; message: string };

const DEPLOYMENT_ROLES = ['deployer', 'provider', 'importer', 'distributor'] as const;
const AI_STATUSES = ['en_evaluation', 'approuve', 'surveillance', 'suspendu'] as const;

const uuidOrNull = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.uuid().nullable());

const dateOrNull = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());

const CreateAiSystemSchema = z.object({
  name: z.string().trim().min(2, 'Le nom du système IA doit contenir au moins 2 caractères.').max(180),
  provider: z
    .string()
    .trim()
    .max(160)
    .transform((v) => v || 'Interne'),
  purpose: z.string().trim().max(4000).default(''),
  domain: z
    .string()
    .trim()
    .max(80)
    .transform((v) => v || 'autre'),
  deploymentRole: z.enum(DEPLOYMENT_ROLES).default('deployer'),
  riskLevel: z
    .string()
    .trim()
    .transform((v) => (v === '' ? undefined : v))
    .pipe(z.enum(AI_RISK_LEVELS).optional()),
  usesPersonalData: z.boolean().default(false),
  humanOversight: z
    .string()
    .trim()
    .max(2000)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .default(null),
  transparencyNotice: z.boolean().default(false),
  friaDone: z.boolean().default(false),
  technicalDocReady: z.boolean().default(false),
  status: z.enum(AI_STATUSES).default('en_evaluation'),
  ownerUserId: uuidOrNull.default(null),
  supplierId: uuidOrNull.default(null),
  processingId: uuidOrNull.default(null),
  nextReviewAt: dateOrNull.default(null),
});

const UpdateAiSystemSchema = z.object({
  name: z.string().trim().min(2).max(180).optional(),
  provider: z
    .string()
    .trim()
    .max(160)
    .transform((v) => v || 'Interne')
    .optional(),
  purpose: z.string().trim().max(4000).optional(),
  domain: z
    .string()
    .trim()
    .max(80)
    .transform((v) => v || 'autre')
    .optional(),
  deploymentRole: z.enum(DEPLOYMENT_ROLES).optional(),
  riskLevel: z.enum(AI_RISK_LEVELS).optional(),
  usesPersonalData: z.boolean().optional(),
  humanOversight: z
    .string()
    .trim()
    .max(2000)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  transparencyNotice: z.boolean().optional(),
  friaDone: z.boolean().optional(),
  technicalDocReady: z.boolean().optional(),
  status: z.enum(AI_STATUSES).optional(),
  ownerUserId: uuidOrNull.optional(),
  supplierId: uuidOrNull.optional(),
  processingId: uuidOrNull.optional(),
  nextReviewAt: dateOrNull.optional(),
});

function parseFormBool(value: FormDataEntryValue | null): boolean {
  if (value === null) return false;
  const s = String(value).trim().toLowerCase();
  return s === 'true' || s === 'on' || s === '1' || s === 'oui';
}

function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, (m! || 1) - 1, d! || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

interface ManagerAuth {
  tenantId: string;
  userId: string;
  ip?: string;
  userAgent?: string;
}

async function requireAiManager(slug: string): Promise<ManagerAuth | { error: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') {
    return { error: 'Accès refusé : reconnectez-vous puis réessayez depuis votre organisation.' };
  }
  if (!canEditModule(ctx.access, 'systemes_ia')) {
    return { error: 'Droits insuffisants : votre rôle ne permet pas de modifier le registre IA.' };
  }
  const h = await headers();
  return {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    ip: normalizeIp(h.get('x-forwarded-for')),
    userAgent: h.get('user-agent') || undefined,
  };
}

export async function createAiSystemAction(
  slug: string,
  formData: FormData,
): Promise<AiSystemActionResult> {
  const auth = await requireAiManager(slug);
  if ('error' in auth) return { ok: false, message: auth.error };

  const raw = {
    name: String(formData.get('name') ?? ''),
    provider: String(formData.get('provider') ?? ''),
    purpose: String(formData.get('purpose') ?? ''),
    domain: String(formData.get('domain') ?? 'autre'),
    deploymentRole: String(formData.get('deploymentRole') ?? 'deployer'),
    riskLevel: String(formData.get('riskLevel') ?? ''),
    usesPersonalData: parseFormBool(formData.get('usesPersonalData')),
    humanOversight: String(formData.get('humanOversight') ?? ''),
    transparencyNotice: parseFormBool(formData.get('transparencyNotice')),
    friaDone: parseFormBool(formData.get('friaDone')),
    technicalDocReady: parseFormBool(formData.get('technicalDocReady')),
    status: String(formData.get('status') ?? 'en_evaluation'),
    ownerUserId: String(formData.get('ownerUserId') ?? ''),
    supplierId: String(formData.get('supplierId') ?? ''),
    processingId: String(formData.get('processingId') ?? ''),
    nextReviewAt: String(formData.get('nextReviewAt') ?? ''),
  };

  const parsed = CreateAiSystemSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    return { ok: false, message: firstIssue || 'Saisie invalide : vérifiez les champs obligatoires.' };
  }

  const d = parsed.data;
  const resolvedRiskLevel: AiRiskLevel = d.riskLevel ?? classifyEuAiActRisk(d.domain, d.purpose).level;

  const payload: UpsertAiSystemInput = {
    name: d.name,
    provider: d.provider,
    purpose: d.purpose,
    domain: d.domain,
    deploymentRole: d.deploymentRole,
    riskLevel: resolvedRiskLevel,
    usesPersonalData: d.usesPersonalData,
    humanOversight: d.humanOversight,
    transparencyNotice: d.transparencyNotice,
    friaDone: d.friaDone,
    technicalDocReady: d.technicalDocReady,
    status: d.status,
    ownerUserId: d.ownerUserId,
    supplierId: d.supplierId,
    processingId: d.processingId,
    nextReviewAt: d.nextReviewAt,
  };

  try {
    const id = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const createdId = await createAiSystem(tx, auth.tenantId, auth.userId, payload);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'ai_system.created',
        objectType: 'ai_system',
        objectId: createdId,
        after: {
          name: payload.name,
          provider: payload.provider,
          domain: payload.domain,
          deploymentRole: payload.deploymentRole,
          riskLevel: payload.riskLevel,
          usesPersonalData: payload.usesPersonalData,
          status: payload.status,
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return createdId;
    });

    revalidatePath(`/t/${slug}/systemes-ia`);
    revalidatePath(`/t/${slug}/calendrier`);
    return { ok: true, id };
  } catch (err) {
    console.error('[toron] createAiSystemAction failed', err);
    return { ok: false, message: 'L’enregistrement du système IA a échoué : vérifiez les liaisons sélectionnées.' };
  }
}

export async function updateAiSystemAction(
  slug: string,
  id: string,
  formData: FormData,
): Promise<AiSystemActionResult> {
  const auth = await requireAiManager(slug);
  if ('error' in auth) return { ok: false, message: auth.error };

  const idCheck = z.uuid().safeParse(id);
  if (!idCheck.success) return { ok: false, message: 'Identifiant de système IA invalide.' };

  const candidate: Record<string, unknown> = {};
  if (formData.has('name')) candidate.name = String(formData.get('name') ?? '');
  if (formData.has('provider')) candidate.provider = String(formData.get('provider') ?? '');
  if (formData.has('purpose')) candidate.purpose = String(formData.get('purpose') ?? '');
  if (formData.has('domain')) candidate.domain = String(formData.get('domain') ?? 'autre');
  if (formData.has('deploymentRole')) candidate.deploymentRole = String(formData.get('deploymentRole') ?? 'deployer');
  if (formData.has('riskLevel')) {
    const rl = String(formData.get('riskLevel') ?? '').trim();
    if (rl) candidate.riskLevel = rl;
  }
  if (formData.has('usesPersonalData')) candidate.usesPersonalData = parseFormBool(formData.get('usesPersonalData'));
  if (formData.has('humanOversight')) candidate.humanOversight = String(formData.get('humanOversight') ?? '');
  if (formData.has('transparencyNotice')) candidate.transparencyNotice = parseFormBool(formData.get('transparencyNotice'));
  if (formData.has('friaDone')) candidate.friaDone = parseFormBool(formData.get('friaDone'));
  if (formData.has('technicalDocReady')) candidate.technicalDocReady = parseFormBool(formData.get('technicalDocReady'));
  if (formData.has('status')) candidate.status = String(formData.get('status') ?? 'en_evaluation');
  if (formData.has('ownerUserId')) candidate.ownerUserId = String(formData.get('ownerUserId') ?? '');
  if (formData.has('supplierId')) candidate.supplierId = String(formData.get('supplierId') ?? '');
  if (formData.has('processingId')) candidate.processingId = String(formData.get('processingId') ?? '');
  if (formData.has('nextReviewAt')) candidate.nextReviewAt = String(formData.get('nextReviewAt') ?? '');

  if (Object.keys(candidate).length === 0) {
    return { ok: false, message: 'Aucune modification à enregistrer.' };
  }

  const parsed = UpdateAiSystemSchema.safeParse(candidate);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    return { ok: false, message: firstIssue || 'Mise à jour invalide : vérifiez les champs saisis.' };
  }

  const patch: Partial<UpsertAiSystemInput> = parsed.data;

  try {
    const updated = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ok = await updateAiSystem(tx, idCheck.data, patch);
      if (ok) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'ai_system.updated',
          objectType: 'ai_system',
          objectId: idCheck.data,
          after: patch,
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      }
      return ok;
    });

    if (!updated) return { ok: false, message: 'Système IA introuvable : rechargez la page.' };
    revalidatePath(`/t/${slug}/systemes-ia`);
    revalidatePath(`/t/${slug}/calendrier`);
    return { ok: true, id: idCheck.data };
  } catch (err) {
    console.error('[toron] updateAiSystemAction failed', err);
    return { ok: false, message: 'La mise à jour du système IA a échoué : réessayez.' };
  }
}

export async function setAiSystemStatusAction(
  slug: string,
  id: string,
  status: AiSystemRow['status'],
): Promise<AiSystemActionResult> {
  const auth = await requireAiManager(slug);
  if ('error' in auth) return { ok: false, message: auth.error };

  const idCheck = z.uuid().safeParse(id);
  const statusCheck = z.enum(AI_STATUSES).safeParse(status);
  if (!idCheck.success || !statusCheck.success) {
    return { ok: false, message: 'Paramètres de statut invalides.' };
  }

  try {
    const updated = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ok = await updateAiSystem(tx, idCheck.data, { status: statusCheck.data });
      if (ok) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'ai_system.updated',
          objectType: 'ai_system',
          objectId: idCheck.data,
          after: { status: statusCheck.data },
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      }
      return ok;
    });

    if (!updated) return { ok: false, message: 'Système IA introuvable.' };
    revalidatePath(`/t/${slug}/systemes-ia`);
    return { ok: true, id: idCheck.data };
  } catch (err) {
    console.error('[toron] setAiSystemStatusAction failed', err);
    return { ok: false, message: 'Le changement de statut a échoué : réessayez.' };
  }
}

export async function createAiComplianceActionAction(
  slug: string,
  id: string,
): Promise<AiSystemActionResult> {
  const auth = await requireAiManager(slug);
  if ('error' in auth) return { ok: false, message: auth.error };

  const idCheck = z.uuid().safeParse(id);
  if (!idCheck.success) return { ok: false, message: 'Identifiant de système IA invalide.' };

  try {
    const result = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const systems = await listAiSystems(tx);
      const system = systems.find((s) => s.id === idCheck.data);
      if (!system) return null;

      const obligations = euAiActObligations(system.riskLevel, system.usesPersonalData);
      const missing: string[] = [];
      if (!system.transparencyNotice) {
        missing.push('Publier la notice de transparence utilisateur (Art. 50 EU AI Act)');
      }
      if (!system.technicalDocReady) {
        missing.push('Compléter la documentation technique Annexe IV / fiche modèle');
      }
      if (!system.friaDone) {
        missing.push('Réaliser l’analyse d’impact sur les droits fondamentaux FRIA (Art. 27)');
      }
      if ((system.riskLevel === 'haut_risque' || system.riskLevel === 'interdit') && !system.humanOversight?.trim()) {
        missing.push('Formaliser la supervision humaine effective et le droit d’arrêt (Art. 14)');
      }
      if (system.usesPersonalData && !system.processingId) {
        missing.push('Rattacher le système au registre des traitements RGPD Art. 30');
      }

      const priority =
        system.riskLevel === 'interdit' || system.riskLevel === 'haut_risque'
          ? 'p1'
          : system.riskLevel === 'gpai' || system.riskLevel === 'limite'
            ? 'p2'
            : 'p3';

      const today = todayParis();
      const defaultDueDays = priority === 'p1' ? 14 : priority === 'p2' ? 30 : 60;
      const dueDate =
        system.nextReviewAt && system.nextReviewAt >= today
          ? system.nextReviewAt
          : addDaysIso(today, defaultDueDays);

      const titlePrefix =
        system.riskLevel === 'interdit'
          ? 'Arbitrage Art. 5 EU AI Act (pratique interdite)'
          : 'Mise en conformité EU AI Act';
      const title = `${titlePrefix} : ${system.name}`.slice(0, 200);

      const descriptionLines = [
        `Système IA : ${system.name} (${system.provider})`,
        `Classification EU AI Act : ${AI_RISK_LEVEL_LABEL[system.riskLevel]}`,
        '',
        missing.length > 0 ? 'Éléments de dossier manquants :' : 'Vérification périodique de conformité ISO/IEC 42001 :',
        ...(missing.length > 0 ? missing.map((m) => `- ${m}`) : ['- Revue annuelle des obligations EU AI Act et ISO/IEC 42001']),
        '',
        'Obligations réglementaires applicables :',
        ...obligations.map((ob) => `- ${ob}`),
      ];

      const actionId = await createAction(tx, {
        tenantId: auth.tenantId,
        title,
        description: descriptionLines.join('\n'),
        originType: 'manual',
        originId: system.id,
        ownerUserId: system.ownerUserId,
        dueDate,
        priority,
      });

      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'ai_system.compliance_action_created',
        objectType: 'ai_system',
        objectId: system.id,
        after: {
          actionId,
          priority,
          riskLevel: system.riskLevel,
          missingCount: missing.length,
          dueDate,
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });

      return actionId;
    });

    if (!result) return { ok: false, message: 'Système IA introuvable.' };
    revalidatePath(`/t/${slug}/systemes-ia`);
    revalidatePath(`/t/${slug}/plan-action`);
    revalidatePath(`/t/${slug}/calendrier`);
    return { ok: true, id: result };
  } catch (err) {
    console.error('[toron] createAiComplianceActionAction failed', err);
    return { ok: false, message: 'Impossible de créer l’action de conformité : réessayez.' };
  }
}

export async function deleteAiSystemAction(
  slug: string,
  id: string,
): Promise<AiSystemActionResult> {
  const auth = await requireAiManager(slug);
  if ('error' in auth) return { ok: false, message: auth.error };

  const idCheck = z.uuid().safeParse(id);
  if (!idCheck.success) return { ok: false, message: 'Identifiant de système IA invalide.' };

  try {
    const deleted = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ok = await deleteAiSystem(tx, idCheck.data);
      if (ok) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'ai_system.deleted',
          objectType: 'ai_system',
          objectId: idCheck.data,
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      }
      return ok;
    });

    if (!deleted) return { ok: false, message: 'Ce système IA a déjà été supprimé.' };
    revalidatePath(`/t/${slug}/systemes-ia`);
    revalidatePath(`/t/${slug}/calendrier`);
    return { ok: true };
  } catch (err) {
    console.error('[toron] deleteAiSystemAction failed', err);
    return { ok: false, message: 'La suppression a échoué : réessayez.' };
  }
}
