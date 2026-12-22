'use server';

import {
  STARTER_AUTOMATION_RULES,
  TICKET_PROVIDERS,
  TICKET_PROVIDER_META,
  WEBHOOK_FORMATS,
  WORKFLOW_BLUEPRINTS,
  WORKFLOW_OPERATORS,
  WORKFLOW_STEP_KINDS,
  WORKFLOW_TRIGGERS,
  canEditModule,
  evaluateWorkflowConditions,
  normalizeIp,
  normalizeWorkflowDefinition,
  validateOutboundUrl,
  type WorkflowDefinition,
} from '@toron/core';
import {
  createAutomationRule,
  deleteAutomationRule,
  listAutomationRules,
  listTenantMembers,
  listTicketIntegrations,
  toggleAutomationRule,
  updateAutomationRule,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import {
  DEFAULT_NOTIFIED_ROLES,
  MAX_TICKETS_PER_RUN,
  WEBHOOK_FORMAT_LABEL,
  collectTriggerItems,
  defaultDueDays,
  executeAutomationRule,
  type AutomationRunResult,
} from '@toron/integrations';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { integrationRuntime, outboundPolicy } from '@/lib/integrations';
import { getTenantContext } from '@/lib/tenant-context-cache';

const RuleIdSchema = z.string().uuid('Identifiant de workflow invalide.');

const WorkflowConditionSchema = z.object({
  id: z.string().trim().max(64).optional(),
  field: z.string().trim().min(1, 'Champ de condition requis.').max(64),
  operator: z.enum(WORKFLOW_OPERATORS),
  value: z.string().trim().max(240),
});

const WorkflowStepSchema = z.object({
  id: z.string().trim().min(1).max(64),
  kind: z.enum(WORKFLOW_STEP_KINDS),
  label: z.string().trim().max(120).optional(),
  priority: z.enum(['p1', 'p2', 'p3']).optional(),
  dueDays: z.number().int().min(1).max(365).optional(),
  titleTemplate: z.string().trim().max(240).optional(),
  descriptionTemplate: z.string().trim().max(1200).optional(),
  provider: z.enum(TICKET_PROVIDERS).optional(),
  projectKey: z.string().trim().max(120).optional(),
  issueType: z.string().trim().max(80).optional(),
  labels: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  roles: z.array(z.string().trim().min(1).max(64)).max(8).optional(),
  messageTemplate: z.string().trim().max(400).optional(),
  webhookFormat: z.enum(WEBHOOK_FORMATS).optional(),
  webhookUrl: z.string().trim().max(1000).optional(),
});

const WorkflowDefinitionSchema = z.object({
  version: z.literal(1).default(1),
  trigger: z.enum(WORKFLOW_TRIGGERS),
  matchMode: z.enum(['all', 'any']).default('all'),
  conditions: z.array(WorkflowConditionSchema).max(12).default([]),
  steps: z.array(WorkflowStepSchema).min(1, 'Ajoutez au moins une étape ALORS.').max(10),
});

const SaveWorkflowInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z
    .string()
    .trim()
    .min(2, 'Indiquez un nom de workflow (2 caractères minimum).')
    .max(160, 'Le nom du workflow ne doit pas dépasser 160 caractères.'),
  description: z.string().trim().max(400).optional().default(''),
  enabled: z.boolean().optional(),
  workflowDefinition: WorkflowDefinitionSchema,
});

function validateAutomationWebhookUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  if (!raw.trim()) return { ok: false, reason: 'Indiquez une URL de webhook pour cette étape.' };
  return validateOutboundUrl(raw, outboundPolicy());
}

async function readRequestMeta(): Promise<{ ip?: string; userAgent?: string }> {
  const h = await headers();
  return {
    ip: normalizeIp(h.get('x-forwarded-for')),
    userAgent: h.get('user-agent') || undefined,
  };
}

function revalidateAutomationViews(slug: string) {
  revalidatePath(`/t/${slug}/automatisations`);
  revalidatePath(`/t/${slug}/plan-action`);
  revalidatePath(`/t/${slug}/vulnerabilites`);
  revalidatePath(`/t/${slug}/revues-acces`);
}

export interface SaveWorkflowRuleInput {
  id?: string;
  name: string;
  description?: string;
  enabled?: boolean;
  workflowDefinition: WorkflowDefinition;
}

export async function saveWorkflowRuleAction(
  slug: string,
  input: SaveWorkflowRuleInput,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants pour enregistrer un workflow.' };
  }

  const parsed = SaveWorkflowInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Configuration de workflow invalide.' };
  }

  const data = parsed.data;
  const normalized = normalizeWorkflowDefinition({
    triggerKind: data.workflowDefinition.trigger,
    workflowDefinition: data.workflowDefinition,
  });

  const webhookHosts: string[] = [];
  for (let i = 0; i < normalized.steps.length; i += 1) {
    const step = normalized.steps[i]!;
    if (step.kind === 'send_webhook') {
      const check = validateAutomationWebhookUrl(step.webhookUrl ?? '');
      if (!check.ok) {
        return { ok: false, message: `Étape ${i + 1} (Webhook) : ${check.reason}` };
      }
      step.webhookUrl = check.url;
      webhookHosts.push(new URL(check.url).hostname);
    }
  }

  const meta = await readRequestMeta();

  if (data.id) {
    const updated = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
      const ok = await updateAutomationRule(tx, data.id!, {
        name: data.name,
        description: data.description,
        triggerKind: normalized.trigger,
        enabled: data.enabled,
        workflowDefinition: normalized,
      });
      if (!ok) return false;
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'automation.rule_updated',
        objectType: 'automation_rule',
        objectId: data.id,
        after: {
          name: data.name,
          triggerKind: normalized.trigger,
          conditionsCount: normalized.conditions.length,
          stepsCount: normalized.steps.length,
          webhookHosts,
        },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return true;
    });

    if (!updated) return { ok: false, message: 'Workflow introuvable.' };
    revalidatePath(`/t/${slug}/automatisations`);
    return { ok: true, id: data.id };
  }

  const createdId = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createAutomationRule(tx, {
      tenantId: ctx.tenantId,
      name: data.name,
      description: data.description,
      triggerKind: normalized.trigger,
      workflowDefinition: normalized,
      enabled: data.enabled ?? true,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'automation.rule_created',
      objectType: 'automation_rule',
      objectId: id,
      after: {
        name: data.name,
        triggerKind: normalized.trigger,
        conditionsCount: normalized.conditions.length,
        stepsCount: normalized.steps.length,
        webhookHosts,
      },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return id;
  });

  revalidatePath(`/t/${slug}/automatisations`);
  return { ok: true, id: createdId };
}

export async function installBlueprintAction(
  slug: string,
  blueprintKey: string,
): Promise<{ ok: true; id: string; name: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const bp = WORKFLOW_BLUEPRINTS.find((b) => b.id === blueprintKey);
  if (!bp) {
    return { ok: false, message: 'Modèle de workflow introuvable.' };
  }

  const meta = await readRequestMeta();
  const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const createdId = await createAutomationRule(tx, {
      tenantId: ctx.tenantId,
      name: bp.name,
      description: bp.description,
      triggerKind: bp.definition.trigger,
      workflowDefinition: bp.definition,
      enabled: true,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'automation.blueprint_installed',
      objectType: 'automation_rule',
      objectId: createdId,
      after: { blueprintId: bp.id, name: bp.name, triggerKind: bp.definition.trigger },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return createdId;
  });

  revalidatePath(`/t/${slug}/automatisations`);
  return { ok: true, id, name: bp.name };
}

export interface WorkflowSimulationResult {
  ok: true;
  totalBeforeFilter: number;
  matchedCount: number;
  matchedItems: { ref: string; title: string; meta: string }[];
  plannedSteps: string[];
}

export async function simulateWorkflowAction(
  slug: string,
  workflowDefinition: WorkflowDefinition,
): Promise<WorkflowSimulationResult | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants pour simuler un workflow.' };
  }

  const parsed = WorkflowDefinitionSchema.safeParse(workflowDefinition);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Définition de workflow invalide.' };
  }

  const normalized = normalizeWorkflowDefinition({
    triggerKind: parsed.data.trigger,
    workflowDefinition: parsed.data,
  });

  return withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const rawItems = await collectTriggerItems(tx, normalized.trigger, 'Simulation');
    const matched = rawItems.filter((it) =>
      evaluateWorkflowConditions(it.fields, normalized.conditions, normalized.matchMode),
    );
    const members = await listTenantMembers(tx);
    const integrations = await listTicketIntegrations(tx);
    const enabledIntegrations = integrations.filter((i) => i.enabled);

    const plannedSteps = normalized.steps.map((step, idx) => {
      const n = idx + 1;
      if (step.kind === 'create_action') {
        const prio = (step.priority ?? 'p2').toUpperCase();
        const due = step.dueDays ?? defaultDueDays(step.priority ?? 'p2');
        return `Étape ${n} : Créer jusqu'à ${matched.length} action(s) ${prio} (+${due} j, anti-doublon actif)`;
      }
      if (step.kind === 'create_jira_ticket') {
        const target = step.provider
          ? enabledIntegrations.find((i) => i.provider === step.provider)
          : enabledIntegrations[0];
        if (!target) {
          return `Étape ${n} : Ticketing non configuré (connectez Jira / GitHub / Linear dans Paramètres > Intégrations)`;
        }
        const providerLabel = TICKET_PROVIDER_META[target.provider].label;
        const proj = step.projectKey || target.projectKey;
        return `Étape ${n} : Ouvrir jusqu'à ${Math.min(matched.length, MAX_TICKETS_PER_RUN)} ticket(s) ${providerLabel} dans ${proj} (${step.issueType || target.issueType})`;
      }
      if (step.kind === 'notify_managers') {
        const roles = step.roles && step.roles.length > 0 ? step.roles : DEFAULT_NOTIFIED_ROLES;
        const count = members.filter((m) => roles.includes(m.role)).length;
        return `Étape ${n} : Notifier ${count} responsable(s) dans Toron (${roles.join(', ')})`;
      }
      const fmt = WEBHOOK_FORMAT_LABEL[step.webhookFormat ?? 'generic'];
      const check = validateAutomationWebhookUrl(step.webhookUrl ?? '');
      if (!check.ok) {
        return `Étape ${n} : Alerte ${fmt} (URL requise ou bloquée : ${check.reason})`;
      }
      const host = new URL(check.url).hostname;
      return `Étape ${n} : Envoyer 1 carte ${fmt} vers ${host}`;
    });

    return {
      ok: true,
      totalBeforeFilter: rawItems.length,
      matchedCount: matched.length,
      matchedItems: matched.slice(0, 12).map((m) => ({
        ref: m.ref,
        title: m.title,
        meta: m.meta,
      })),
      plannedSteps,
    };
  });
}

export async function installStarterAutomationsAction(
  slug: string,
): Promise<{ ok: true; createdCount: number; skippedCount: number } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const meta = await readRequestMeta();
  const result = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const existing = await listAutomationRules(tx);
    const existingKeys = new Set(existing.map((r) => `${r.triggerKind}::${r.actionKind}`));

    let createdCount = 0;
    let skippedCount = 0;

    for (const starter of STARTER_AUTOMATION_RULES) {
      const key = `${starter.triggerKind}::${starter.actionKind}`;
      if (existingKeys.has(key)) {
        skippedCount += 1;
        continue;
      }
      await createAutomationRule(tx, {
        tenantId: ctx.tenantId,
        name: starter.name,
        triggerKind: starter.triggerKind,
        actionKind: starter.actionKind,
        webhookFormat: 'generic',
        webhookUrl: null,
        createdBy: ctx.userId,
      });
      existingKeys.add(key);
      createdCount += 1;
    }

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'automation.starters_installed',
      objectType: 'automation_rule',
      after: { createdCount, skippedCount },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return { createdCount, skippedCount };
  });

  revalidatePath(`/t/${slug}/automatisations`);
  return { ok: true, ...result };
}

export async function toggleAutomationRuleAction(
  slug: string,
  ruleId: string,
  enabled: boolean,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const idCheck = RuleIdSchema.safeParse(ruleId);
  if (!idCheck.success) return { ok: false, message: 'Identifiant de workflow invalide.' };

  const meta = await readRequestMeta();
  const updated = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const ok = await toggleAutomationRule(tx, idCheck.data, Boolean(enabled));
    if (!ok) return false;
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'automation.rule_toggled',
      objectType: 'automation_rule',
      objectId: idCheck.data,
      after: { enabled: Boolean(enabled) },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return true;
  });

  if (!updated) return { ok: false, message: 'Workflow introuvable.' };
  revalidatePath(`/t/${slug}/automatisations`);
  return { ok: true };
}

export async function deleteAutomationRuleAction(
  slug: string,
  ruleId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const idCheck = RuleIdSchema.safeParse(ruleId);
  if (!idCheck.success) return { ok: false, message: 'Identifiant de workflow invalide.' };

  const meta = await readRequestMeta();
  const deleted = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const ok = await deleteAutomationRule(tx, idCheck.data);
    if (!ok) return false;
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'automation.rule_deleted',
      objectType: 'automation_rule',
      objectId: idCheck.data,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return true;
  });

  if (!deleted) return { ok: false, message: 'Workflow introuvable.' };
  revalidatePath(`/t/${slug}/automatisations`);
  return { ok: true };
}

export async function runAutomationRuleNowAction(
  slug: string,
  ruleId: string,
): Promise<({ ok: true } & AutomationRunResult) | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const idCheck = RuleIdSchema.safeParse(ruleId);
  if (!idCheck.success) return { ok: false, message: 'Identifiant de workflow invalide.' };

  const rules = await withTenant(appDb().db, ctx.tenantId, (tx) => listAutomationRules(tx));
  const rule = rules.find((r) => r.id === idCheck.data);
  if (!rule) return { ok: false, message: 'Workflow introuvable.' };

  const meta = await readRequestMeta();
  const result = await executeAutomationRule(appDb().db, integrationRuntime(), ctx.tenantId, rule, { userId: ctx.userId, ...meta });
  revalidateAutomationViews(slug);
  return { ok: true, ...result };
}

export async function runAllActiveAutomationsAction(
  slug: string,
): Promise<
  | {
      ok: true;
      rulesRun: number;
      matchedCount: number;
      actionsTaken: number;
      errorCount: number;
      summary: string;
    }
  | { ok: false; message: string }
> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const rules = await withTenant(appDb().db, ctx.tenantId, (tx) => listAutomationRules(tx));
  const activeRules = rules.filter((r) => r.enabled);

  if (activeRules.length === 0) {
    return {
      ok: true,
      rulesRun: 0,
      matchedCount: 0,
      actionsTaken: 0,
      errorCount: 0,
      summary: 'Aucun workflow actif à exécuter.',
    };
  }

  const meta = await readRequestMeta();
  let totalMatched = 0;
  let totalActions = 0;
  let errorCount = 0;

  for (const rule of activeRules) {
    const res = await executeAutomationRule(appDb().db, integrationRuntime(), ctx.tenantId, rule, { userId: ctx.userId, ...meta });
    totalMatched += res.matchedCount;
    totalActions += res.actionsTaken;
    if (res.status === 'erreur') errorCount += 1;
  }

  revalidateAutomationViews(slug);

  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  const summary = [
    plural(activeRules.length, 'workflow exécuté', 'workflows exécutés'),
    plural(totalMatched, 'élément détecté', 'éléments détectés'),
    plural(totalActions, 'opération effectuée', 'opérations effectuées'),
    ...(errorCount > 0 ? [`${errorCount} en erreur : consultez l’historique`] : []),
  ].join(', ');

  return {
    ok: true,
    rulesRun: activeRules.length,
    matchedCount: totalMatched,
    actionsTaken: totalActions,
    errorCount,
    summary,
  };
}
