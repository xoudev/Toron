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
  WORKFLOW_TRIGGER_META,
  addDaysIso,
  canManageControls,
  evaluateWorkflowConditions,
  formatAutomationWebhookPayload,
  freshnessNeedsAttention,
  normalizeIp,
  normalizeWorkflowDefinition,
  renderWorkflowTemplate,
  validateWebhookUrl,
  type ActionOrigin,
  type NotificationSubject,
  type TicketProvider,
  type WebhookFormat,
  type WorkflowDefinition,
  type WorkflowStep,
  type WorkflowTrigger,
} from '@toron/core';
import {
  createAction,
  createAutomationRule,
  deleteAutomationRule,
  getActiveTicketIntegrationRaw,
  linkAccessReviewItemAction,
  listAccessReviewItems,
  listActions,
  listAiSystems,
  listAutomationRules,
  listConnectors,
  listDocuments,
  listEvidences,
  listIncidents,
  listSuppliers,
  listTenantMembers,
  listTicketIntegrations,
  listVulnerabilities,
  recordAutomationRun,
  schema,
  setActionExternalTicket,
  toggleAutomationRule,
  updateAutomationRule,
  updateVulnerability,
  withTenant,
  writeAuditEntry,
  type AutomationRuleRow,
  type TenantTx,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { refCode, todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';
import { createExternalTicket } from '@/lib/ticketing';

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

const WEBHOOK_FORMAT_LABEL: Record<WebhookFormat, string> = {
  generic: 'Webhook JSON',
  slack: 'Slack',
  teams: 'Microsoft Teams',
  mattermost: 'Mattermost',
};

const ALWAYS_BLOCKED_HOST_RE =
  /^(0\.0\.0\.0|169\.254\.|100\.64\.|metadata\.google\.internal$|metadata\.goog$|\[?fd00:ec2::254\]?$|\[?::ffff:169\.254\.)/i;
const PRIVATE_HOST_RE =
  /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|\[::1\]$|\[?f[cd][0-9a-f]{2}:|\[?fe80:|\[?::ffff:|.*\.local$|.*\.internal$)/i;

function validateAutomationWebhookUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Indiquez une URL de webhook pour cette étape.' };
  }
  const allowLocal = env().TORON_ENV === 'local';
  const baseCheck = validateWebhookUrl(trimmed, allowLocal);
  if (!baseCheck.ok) return baseCheck;

  const parsed = new URL(baseCheck.url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Seuls les protocoles HTTP et HTTPS sont autorisés.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (ALWAYS_BLOCKED_HOST_RE.test(host)) {
    return { ok: false, reason: 'Adresse de métadonnées cloud bloquée par la protection anti-SSRF.' };
  }
  if (!allowLocal && PRIVATE_HOST_RE.test(host)) {
    return { ok: false, reason: 'Adresse locale ou réseau privé bloquée en production (anti-SSRF).' };
  }
  return { ok: true, url: parsed.toString() };
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trim()}...`;
}

async function readRequestMeta(): Promise<{ ip?: string; userAgent?: string }> {
  const h = await headers();
  return {
    ip: normalizeIp(h.get('x-forwarded-for')),
    userAgent: h.get('user-agent') || undefined,
  };
}

function extractStepAssigneeUserId(step: WorkflowStep): string | null {
  const token = (step.roles ?? []).find((r) => r.startsWith('assignee:'));
  if (!token) return null;
  const candidate = token.slice('assignee:'.length).trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)
    ? candidate
    : null;
}

interface TriggerRouteMeta {
  routeSegment: string;
  notifSubject: NotificationSubject;
}

const TRIGGER_ROUTE_META: Record<WorkflowTrigger, TriggerRouteMeta> = {
  vuln_critical_open: { routeSegment: 'vulnerabilites', notifSubject: 'risque' },
  evidence_expiring_15d: { routeSegment: 'preuves', notifSubject: 'controle' },
  connector_drift: { routeSegment: 'connecteurs', notifSubject: 'controle' },
  nis2_incident_open: { routeSegment: 'incidents', notifSubject: 'risque' },
  supplier_insufficient: { routeSegment: 'fournisseurs', notifSubject: 'fournisseur' },
  access_review_revoke: { routeSegment: 'revues-acces', notifSubject: 'controle' },
  ai_system_high_risk_gap: { routeSegment: 'systemes-ia', notifSubject: 'controle' },
  document_review_overdue: { routeSegment: 'documents', notifSubject: 'controle' },
};

interface WorkflowMatchedItem {
  id: string;
  ref: string;
  title: string;
  meta: string;
  label: string;
  defaultActionTitle: string;
  defaultActionDescription: string;
  originType: ActionOrigin;
  originId: string | null;
  ownerUserId: string | null;
  linkControlId?: string | null;
  linkKind?: 'vulnerability' | 'uar_item';
  fields: Record<string, string | number | boolean>;
}

function dayDiffFromToday(isoDate: string | null | undefined, todayIso: string): number | null {
  if (!isoDate) return null;
  const d1 = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`).getTime();
  const d0 = new Date(`${todayIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d0)) return null;
  return Math.round((d1 - d0) / 86_400_000);
}

async function collectTriggerItems(
  tx: TenantTx,
  trigger: WorkflowTrigger,
  ruleName: string,
): Promise<WorkflowMatchedItem[]> {
  const today = todayParis();

  if (trigger === 'vuln_critical_open') {
    const vulns = await listVulnerabilities(tx);
    return vulns
      .filter(
        (v) =>
          (v.status === 'ouverte' || v.status === 'en_cours') &&
          v.severity === 'critique' &&
          !v.linkedActionId,
      )
      .map((v) => {
        const ref = v.cveId || refCode('VLN', v.id);
        const cvss = v.cvssScore ?? 0;
        const assetName = v.affectedAssetName ?? '';
        return {
          id: v.id,
          ref,
          title: v.title,
          meta: [
            `Sévérité ${v.severity}`,
            v.cvssScore !== null ? `CVSS ${v.cvssScore.toFixed(1)}` : '',
            assetName ? `Actif : ${assetName}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          label: `${ref} : ${v.title}${assetName ? ` (${assetName})` : ''}`,
          defaultActionTitle: truncateText(`[Auto] Remédier vulnérabilité critique : ${ref} - ${v.title}`, 180),
          defaultActionDescription: [
            `Action créée automatiquement par le workflow "${ruleName}".`,
            v.cveId ? `CVE : ${v.cveId}.` : '',
            v.cvssScore !== null ? `Score CVSS : ${v.cvssScore.toFixed(1)}.` : '',
            assetName ? `Actif affecté : ${assetName}.` : '',
            `Détectée le ${v.detectedAt}.`,
          ]
            .filter(Boolean)
            .join(' '),
          originType: 'vulnerability',
          originId: v.id,
          ownerUserId: v.ownerUserId,
          linkKind: 'vulnerability',
          fields: {
            severity: v.severity,
            cvssScore: cvss,
            cvss: cvss,
            cveId: v.cveId ?? '',
            source: v.source,
            assetName,
            status: v.status,
            title: v.title,
          },
        };
      });
  }

  if (trigger === 'evidence_expiring_15d') {
    const evidences = await listEvidences(tx);
    return evidences
      .filter((e) => !e.supersededById && freshnessNeedsAttention(e.freshness))
      .map((e) => {
        const ref = refCode('PRV', e.id);
        const daysRemaining = dayDiffFromToday(e.validUntil, today) ?? -1;
        const mappedFreshness = e.freshness === 'bientot' ? 'a_renouveler' : e.freshness;
        const statusText = e.freshness === 'expiree' ? 'expirée' : `échéance ${e.validUntil ?? 'proche'}`;
        return {
          id: e.id,
          ref,
          title: e.title,
          meta: `${e.type} · ${statusText} (${daysRemaining} j)`,
          label: `${e.title} (${statusText})`,
          defaultActionTitle: truncateText(`[Auto] Renouveler la preuve : ${e.title}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". État actuel : ${statusText}. Collectée le ${e.collectedAt}.`,
          originType: 'manual',
          originId: null,
          ownerUserId: null,
          fields: {
            freshness: mappedFreshness,
            type: e.type,
            recurrence: e.recurrence,
            daysRemaining,
            days_left: daysRemaining,
            title: e.title,
            status: mappedFreshness,
          },
        };
      });
  }

  if (trigger === 'connector_drift') {
    const connectors = await listConnectors(tx);
    return connectors
      .filter((c) => c.active && (c.lastStatus === 'derive' || c.lastStatus === 'erreur'))
      .map((c) => {
        const ref = refCode('CNT', c.id);
        const stateLabel = c.lastStatus === 'erreur' ? 'erreur' : 'dérive';
        return {
          id: c.id,
          ref,
          title: c.name,
          meta: `${c.kind} · ${stateLabel} · ${c.target}`,
          label: `${c.name} (${c.target}) : ${stateLabel}`,
          defaultActionTitle: truncateText(`[Auto] Corriger dérive connecteur : ${c.name}`, 180),
          defaultActionDescription: [
            `Action créée automatiquement par le workflow "${ruleName}".`,
            `Cible : ${c.target}. Statut : ${stateLabel}.`,
            c.lastSummary ? `Dernier résumé : ${c.lastSummary}` : '',
          ]
            .filter(Boolean)
            .join(' '),
          originType: c.linkedControlId ? 'control' : 'manual',
          originId: c.linkedControlId ?? null,
          ownerUserId: null,
          linkControlId: c.linkedControlId ?? null,
          fields: {
            kind: c.kind,
            lastStatus: c.lastStatus ?? 'derive',
            status: c.lastStatus ?? 'derive',
            name: c.name,
            title: c.name,
            target: c.target,
          },
        };
      });
  }

  if (trigger === 'nis2_incident_open') {
    const incidents = await listIncidents(tx);
    return incidents
      .filter((i) => i.status !== 'clos' && i.nis2Important)
      .map((i) => {
        const ref = refCode('INC', i.id);
        return {
          id: i.id,
          ref,
          title: i.title,
          meta: `Gravité ${i.severity} · Statut ${i.status}${i.gdprBreach ? ' · Violation RGPD' : ''}`,
          label: `${i.title} (gravité ${i.severity}, statut ${i.status})`,
          defaultActionTitle: truncateText(`[Auto] Suivi incident NIS 2 : ${i.title}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Incident important NIS 2 ouvert (gravité ${i.severity}, statut ${i.status}). Vérifier les échéances 24 h, 72 h et J+30.`,
          originType: 'incident',
          originId: i.id,
          ownerUserId: null,
          fields: {
            severity: i.severity,
            status: i.status,
            gdprBreach: Boolean(i.gdprBreach),
            title: i.title,
          },
        };
      });
  }

  if (trigger === 'supplier_insufficient') {
    const suppliers = await listSuppliers(tx);
    return suppliers
      .filter((s) => s.lastRating === 'insuffisant' || (s.tier === 't1' && s.contractStatus !== 'conforme'))
      .map((s) => {
        const ref = refCode('FRN', s.id);
        const reasons: string[] = [];
        if (s.lastRating === 'insuffisant') reasons.push('évaluation insuffisante');
        if (s.tier === 't1' && s.contractStatus !== 'conforme') reasons.push('contrat T1 non conforme');
        const reasonStr = reasons.join(', ');
        return {
          id: s.id,
          ref,
          title: s.name,
          meta: `${s.tier.toUpperCase()} · ${reasonStr}${s.lastScore !== null ? ` · Score ${s.lastScore}/100` : ''}`,
          label: `${s.name} (${s.tier.toUpperCase()} : ${reasonStr})`,
          defaultActionTitle: truncateText(`[Auto] Remédiation fournisseur : ${s.name}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Fournisseur ${s.name} (${s.tier.toUpperCase()}) : ${reasonStr}.`,
          originType: 'supplier',
          originId: s.id,
          ownerUserId: s.ownerUserId,
          fields: {
            tier: s.tier,
            contractStatus: s.contractStatus,
            lastRating: s.lastRating ?? '',
            lastScore: s.lastScore ?? 0,
            name: s.name,
            title: s.name,
            status: s.contractStatus,
          },
        };
      });
  }

  if (trigger === 'access_review_revoke') {
    const uarItems = await listAccessReviewItems(tx);
    return uarItems
      .filter((it) => (it.decision === 'revoquer' || it.decision === 'reduire') && !it.linkedActionId)
      .map((it) => {
        const ref = refCode('UAR', it.id);
        const verb = it.decision === 'revoquer' ? 'Révoquer accès' : 'Réduire privilèges';
        return {
          id: it.id,
          ref,
          title: it.accountName,
          meta: `${verb} · ${it.privilegeLevel}${it.isPrivileged ? ' · Privilégié' : ''}`,
          label: `${it.accountName}${it.accountEmail ? ` (${it.accountEmail})` : ''} : ${verb.toLowerCase()}`,
          defaultActionTitle: truncateText(`[Auto] ${verb} : ${it.accountName}`, 180),
          defaultActionDescription: [
            `Action créée automatiquement par le workflow "${ruleName}".`,
            `Compte : ${it.accountName}${it.accountEmail ? ` (${it.accountEmail})` : ''}.`,
            `Privilèges : ${it.privilegeLevel}.`,
            it.justification ? `Justification : ${it.justification}.` : '',
          ]
            .filter(Boolean)
            .join(' '),
          originType: 'manual',
          originId: null,
          ownerUserId: null,
          linkKind: 'uar_item',
          fields: {
            decision: it.decision,
            isPrivileged: it.isPrivileged,
            is_privileged: it.isPrivileged,
            privilegeLevel: it.privilegeLevel,
            accountName: it.accountName,
            title: it.accountName,
            status: it.decision,
          },
        };
      });
  }

  if (trigger === 'ai_system_high_risk_gap') {
    const aiSystems = await listAiSystems(tx);
    return aiSystems
      .filter(
        (s) =>
          (s.riskLevel === 'interdit' || s.riskLevel === 'haut_risque') &&
          s.status !== 'suspendu' &&
          (!s.friaDone || !s.technicalDocReady || !s.transparencyNotice),
      )
      .map((s) => {
        const ref = refCode('IA', s.id);
        const missing: string[] = [];
        if (!s.friaDone) missing.push('FRIA');
        if (!s.technicalDocReady) missing.push('Doc Annexe IV');
        if (!s.transparencyNotice) missing.push('Transparence');
        const missingStr = missing.join(', ');
        return {
          id: s.id,
          ref,
          title: s.name,
          meta: `${s.riskLevel === 'interdit' ? 'Interdit' : 'Haut risque'} · Manquant : ${missingStr}`,
          label: `${s.name} (${s.riskLevel} : manque ${missingStr})`,
          defaultActionTitle: truncateText(`[Auto] Conformité EU AI Act : ${s.name}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Système IA "${s.name}" (${s.provider}, ${s.riskLevel}) : éléments manquants (${missingStr}).`,
          originType: 'control',
          originId: null,
          ownerUserId: s.ownerUserId,
          fields: {
            riskLevel: s.riskLevel,
            risk_level: s.riskLevel,
            friaDone: s.friaDone,
            technicalDocReady: s.technicalDocReady,
            transparencyNotice: s.transparencyNotice,
            usesPersonalData: s.usesPersonalData,
            domain: s.domain,
            name: s.name,
            title: s.name,
            status: s.status,
          },
        };
      });
  }

  // document_review_overdue
  const docs = await listDocuments(tx);
  return docs
    .filter((d) => d.reviewOverdue && Boolean(d.reviewDue))
    .map((d) => {
      const ref = refCode('DOC', d.id);
      const diff = dayDiffFromToday(d.reviewDue, today);
      const daysOverdue = diff !== null ? Math.max(1, -diff) : 1;
      return {
        id: d.id,
        ref,
        title: d.title,
        meta: `${d.type.toUpperCase()} · ${d.classification} · ${daysOverdue} j de retard`,
        label: `${d.title} (revue échue le ${d.reviewDue}, +${daysOverdue} j)`,
        defaultActionTitle: truncateText(`[Auto] Réviser le document : ${d.title}`, 180),
        defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Revue périodique échue depuis ${daysOverdue} jour(s) (date prévue : ${d.reviewDue}).`,
        originType: 'manual',
        originId: null,
        ownerUserId: d.ownerUserId,
        fields: {
          type: d.type,
          classification: d.classification,
          daysOverdue,
          days_left: -daysOverdue,
          title: d.title,
          status: 'en_retard',
        },
      };
    });
}

function buildTemplateVars(
  item: WorkflowMatchedItem,
  tenantName: string,
  ruleName: string,
): Record<string, string | number | boolean | null | undefined> {
  return {
    ...item.fields,
    title: item.title,
    ref: item.ref,
    'item.title': item.title,
    'item.ref': item.ref,
    'tenant.name': tenantName,
    'rule.name': ruleName,
  };
}

export interface AutomationExecutionResult {
  ok: true;
  ruleId: string;
  ruleName: string;
  status: 'ok' | 'erreur';
  matchedCount: number;
  actionsTaken: number;
  summary: string;
}

async function executeSingleRule(
  ctx: { tenantId: string; tenantName: string; userId: string },
  slug: string,
  rule: AutomationRuleRow,
  meta: { ip?: string; userAgent?: string },
): Promise<AutomationExecutionResult> {
  const workflow = normalizeWorkflowDefinition({
    triggerKind: rule.triggerKind,
    actionKind: rule.actionKind,
    webhookFormat: rule.webhookFormat,
    webhookUrl: rule.webhookUrl,
    workflowDefinition: rule.workflowDefinition,
  });

  const triggerRoute = TRIGGER_ROUTE_META[workflow.trigger];
  const baseUrl = env().BETTER_AUTH_URL.replace(/\/$/, '');

  // Etape 0 : Evaluation live du declencheur + conditions SI + chargement contexte DB
  const prep = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const rawItems = await collectTriggerItems(tx, workflow.trigger, rule.name);
    const matched = rawItems.filter((it) =>
      evaluateWorkflowConditions(it.fields, workflow.conditions, workflow.matchMode),
    );
    const members = await listTenantMembers(tx);
    const neededProviders = new Set<TicketProvider | 'default'>();
    for (const s of workflow.steps) {
      if (s.kind === 'create_jira_ticket') {
        neededProviders.add(s.provider ?? 'default');
      }
    }
    const ticketConfigs = new Map<
      TicketProvider | 'default',
      Awaited<ReturnType<typeof getActiveTicketIntegrationRaw>>
    >();
    for (const p of neededProviders) {
      ticketConfigs.set(
        p,
        await getActiveTicketIntegrationRaw(tx, p === 'default' ? undefined : p),
      );
    }
    return { totalBeforeFilter: rawItems.length, matched, members, ticketConfigs };
  });

  const matchedCount = prep.matched.length;
  if (matchedCount === 0) {
    const summary =
      prep.totalBeforeFilter > 0 && workflow.conditions.length > 0
        ? `0 élément retenu après filtrage SI (${prep.totalBeforeFilter} évalué(s)).`
        : 'Aucun élément correspondant détecté.';

    await withTenant(appDb().db, ctx.tenantId, async (tx) => {
      await recordAutomationRun(tx, {
        tenantId: ctx.tenantId,
        ruleId: rule.id,
        matchedCount: 0,
        actionsTaken: 0,
        status: 'ok',
        summary,
      });
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'automation.rule_executed',
        objectType: 'automation_rule',
        objectId: rule.id,
        after: {
          ruleName: rule.name,
          triggerKind: workflow.trigger,
          stepsCount: workflow.steps.length,
          matchedCount: 0,
          actionsTaken: 0,
          status: 'ok',
        },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return {
      ok: true,
      ruleId: rule.id,
      ruleName: rule.name,
      status: 'ok',
      matchedCount: 0,
      actionsTaken: 0,
      summary,
    };
  }

  let totalActionsTaken = 0;
  let hasError = false;
  const stepNotes: string[] = [];
  const memberIds = new Set(prep.members.map((m) => m.userId));

  // Permet de rattacher automatiquement un ticket Jira/GitHub/Linear a l'action creee dans une etape precedente
  const createdActionByItemId = new Map<
    string,
    { actionId: string; title: string; description: string; priority: 'p1' | 'p2' | 'p3'; dueDate: string }
  >();
  const skippedDuplicateItemIds = new Set<string>();

  for (const step of workflow.steps) {
    if (step.kind === 'create_action') {
      const priority = step.priority ?? 'p2';
      const dueDays = step.dueDays ?? (priority === 'p1' ? 7 : priority === 'p2' ? 15 : 30);
      const dueDate = addDaysIso(todayParis(), dueDays);
      const requestedAssignee = extractStepAssigneeUserId(step);
      const validatedAssignee =
        requestedAssignee && memberIds.has(requestedAssignee) ? requestedAssignee : null;

      const stepRes = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
        const existingActions = await listActions(tx);
        const openTitles = new Set(
          existingActions
            .filter((a) => a.status !== 'termine')
            .map((a) => a.title.trim().toLowerCase()),
        );

        let created = 0;
        let skipped = 0;

        for (const item of prep.matched) {
          const vars = buildTemplateVars(item, ctx.tenantName, rule.name);
          const renderedTitle = step.titleTemplate?.trim()
            ? truncateText(renderWorkflowTemplate(step.titleTemplate, vars), 180)
            : item.defaultActionTitle;
          const finalTitle = renderedTitle.length >= 2 ? renderedTitle : item.defaultActionTitle;
          const finalDesc = step.descriptionTemplate?.trim()
            ? renderWorkflowTemplate(step.descriptionTemplate, vars).trim()
            : item.defaultActionDescription;

          const normTitle = finalTitle.trim().toLowerCase();
          if (openTitles.has(normTitle)) {
            skipped += 1;
            skippedDuplicateItemIds.add(item.id);
            continue;
          }

          const actionId = await createAction(tx, {
            tenantId: ctx.tenantId,
            title: finalTitle,
            description: finalDesc,
            originType: item.originType,
            originId: item.originId,
            ownerUserId: validatedAssignee ?? item.ownerUserId,
            dueDate,
            priority,
            links: item.linkControlId
              ? [{ targetType: 'control', targetId: item.linkControlId }]
              : undefined,
          });

          openTitles.add(normTitle);
          created += 1;
          createdActionByItemId.set(item.id, {
            actionId,
            title: finalTitle,
            description: finalDesc,
            priority,
            dueDate,
          });

          if (item.linkKind === 'vulnerability') {
            await updateVulnerability(tx, { id: item.id, linkedActionId: actionId });
          } else if (item.linkKind === 'uar_item') {
            await linkAccessReviewItemAction(tx, item.id, actionId);
          }
        }

        return { created, skipped };
      });

      totalActionsTaken += stepRes.created;
      const prioLabel = priority.toUpperCase();
      if (stepRes.created > 0 && stepRes.skipped > 0) {
        stepNotes.push(`${stepRes.created} action(s) ${prioLabel} créée(s) (${stepRes.skipped} doublon(s) ignoré(s))`);
      } else if (stepRes.created > 0) {
        stepNotes.push(`${stepRes.created} action(s) ${prioLabel} (+${dueDays} j)`);
      } else {
        stepNotes.push(`0 nouvelle action (${stepRes.skipped} déjà ouverte(s))`);
      }
      continue;
    }

    if (step.kind === 'create_jira_ticket') {
      const cfg = prep.ticketConfigs.get(step.provider ?? 'default');
      if (!cfg) {
        const providerName = step.provider ? TICKET_PROVIDER_META[step.provider].label : 'Jira / GitHub / Linear';
        stepNotes.push(`${providerName} non configuré (Paramètres > Intégrations)`);
        continue;
      }

      const itemsForTicket = prep.matched
        .filter((it) => !skippedDuplicateItemIds.has(it.id) || createdActionByItemId.has(it.id))
        .slice(0, 10);

      if (itemsForTicket.length === 0) {
        stepNotes.push('0 ticket créé (actions déjà suivies)');
        continue;
      }

      let ticketsCreated = 0;
      let ticketErrors = 0;
      let firstError = '';
      const createdKeys: string[] = [];

      for (const item of itemsForTicket) {
        const linked = createdActionByItemId.get(item.id);
        const vars = buildTemplateVars(item, ctx.tenantName, rule.name);
        const title = step.titleTemplate?.trim()
          ? truncateText(renderWorkflowTemplate(step.titleTemplate, vars), 200)
          : linked?.title ?? item.defaultActionTitle;
        const description = step.descriptionTemplate?.trim()
          ? renderWorkflowTemplate(step.descriptionTemplate, vars).trim()
          : linked?.description ?? item.defaultActionDescription;
        const toronUrl = linked
          ? `${baseUrl}/t/${slug}/plan-action?ouvrir=${linked.actionId}`
          : `${baseUrl}/t/${slug}/${triggerRoute.routeSegment}`;

        const ticketRes = await createExternalTicket(
          {
            provider: cfg.provider as TicketProvider,
            baseUrl: cfg.baseUrl,
            accountEmail: cfg.accountEmail,
            secretEnc: cfg.secretEnc,
            projectKey: cfg.projectKey,
            issueType: cfg.issueType,
            defaultLabels: cfg.defaultLabels,
          },
          {
            title,
            description,
            priority: linked?.priority ?? step.priority ?? 'p2',
            dueDate: linked?.dueDate ?? null,
            labels: step.labels,
            issueType: step.issueType,
            projectKey: step.projectKey,
            toronUrl,
          },
        );

        if (ticketRes.ok) {
          ticketsCreated += 1;
          createdKeys.push(ticketRes.key);
          if (linked) {
            await withTenant(appDb().db, ctx.tenantId, (tx) =>
              setActionExternalTicket(tx, linked.actionId, {
                provider: ticketRes.provider,
                key: ticketRes.key,
                url: ticketRes.url,
                status: ticketRes.status,
              }),
            );
          }
        } else {
          ticketErrors += 1;
          if (!firstError) firstError = ticketRes.message;
        }
      }

      totalActionsTaken += ticketsCreated;
      if (ticketErrors > 0) {
        hasError = true;
        stepNotes.push(
          ticketsCreated > 0
            ? `${ticketsCreated} ticket(s) créé(s), ${ticketErrors} erreur(s) (${truncateText(firstError, 80)})`
            : `échec ticketing (${truncateText(firstError, 90)})`,
        );
      } else {
        const previewKeys = createdKeys.slice(0, 3).join(', ');
        stepNotes.push(`${ticketsCreated} ticket(s) ${TICKET_PROVIDER_META[cfg.provider as TicketProvider].label} (${previewKeys})`);
      }
      continue;
    }

    if (step.kind === 'notify_managers') {
      const targetRoles =
        step.roles && step.roles.length > 0 ? step.roles : ['owner', 'direction', 'rssi'];
      let recipients = prep.members.filter((m) => targetRoles.includes(m.role));
      if (recipients.length === 0) {
        recipients = prep.members.filter((m) => m.userId === ctx.userId);
      }

      const firstVars = buildTemplateVars(prep.matched[0]!, ctx.tenantName, rule.name);
      const preview = prep.matched
        .slice(0, 2)
        .map((f) => f.label)
        .join(', ');
      const extra = prep.matched.length > 2 ? ` (+${prep.matched.length - 2})` : '';
      const rawTitle = step.messageTemplate?.trim()
        ? renderWorkflowTemplate(step.messageTemplate, {
            ...firstVars,
            count: matchedCount,
          })
        : `[Auto] ${rule.name} : ${matchedCount} détection(s) (${preview}${extra})`;
      const notifTitle = truncateText(rawTitle, 280);
      const notifHref = `/t/${slug}/${triggerRoute.routeSegment}`;

      if (recipients.length > 0) {
        await withTenant(appDb().db, ctx.tenantId, async (tx) => {
          await tx.insert(schema.notifications).values(
            recipients.map((m) => ({
              tenantId: ctx.tenantId,
              userId: m.userId,
              kind: 'decision' as const,
              subject: triggerRoute.notifSubject,
              title: notifTitle,
              href: notifHref,
              actorUserId: ctx.userId,
            })),
          );
        });
        totalActionsTaken += recipients.length;
      }
      stepNotes.push(`${recipients.length} responsable(s) notifié(s)`);
      continue;
    }

    if (step.kind === 'send_webhook') {
      const rawUrl = (step.webhookUrl ?? rule.webhookUrl ?? '').trim();
      const fmt: WebhookFormat = step.webhookFormat ?? rule.webhookFormat ?? 'generic';
      const urlCheck = validateAutomationWebhookUrl(rawUrl);

      if (!urlCheck.ok) {
        hasError = true;
        stepNotes.push(`webhook bloqué (${urlCheck.reason})`);
        continue;
      }

      const appUrl = `${baseUrl}/t/${slug}/${triggerRoute.routeSegment}`;
      const triggerLabel = WORKFLOW_TRIGGER_META[workflow.trigger].label;
      const firstVars = buildTemplateVars(prep.matched[0]!, ctx.tenantName, rule.name);
      const headerSummary = step.messageTemplate?.trim()
        ? renderWorkflowTemplate(step.messageTemplate, { ...firstVars, count: matchedCount })
        : `${matchedCount} élément(s) détecté(s) sur : ${triggerLabel}.`;

      const payload = formatAutomationWebhookPayload(fmt, {
        tenantName: ctx.tenantName,
        ruleName: rule.name,
        summary: headerSummary,
        items: prep.matched.map((f) => f.label),
        appUrl,
      });

      try {
        const response = await fetch(urlCheck.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Toron-GRC-Automation/1.0',
          },
          body: JSON.stringify(payload),
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) {
          totalActionsTaken += 1;
          stepNotes.push(`alerte ${WEBHOOK_FORMAT_LABEL[fmt]} envoyée (HTTP ${response.status})`);
        } else {
          hasError = true;
          stepNotes.push(`échec ${WEBHOOK_FORMAT_LABEL[fmt]} (HTTP ${response.status})`);
        }
      } catch (err) {
        hasError = true;
        const reason = err instanceof Error ? err.message : 'erreur réseau';
        stepNotes.push(`erreur webhook (${truncateText(reason, 80)})`);
      }
    }
  }

  const finalStatus: 'ok' | 'erreur' = hasError ? 'erreur' : 'ok';
  const summary = truncateText(
    `${matchedCount} détection(s) : ${stepNotes.join(' · ')}.`,
    450,
  );

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await recordAutomationRun(tx, {
      tenantId: ctx.tenantId,
      ruleId: rule.id,
      matchedCount,
      actionsTaken: totalActionsTaken,
      status: finalStatus,
      summary,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'automation.rule_executed',
      objectType: 'automation_rule',
      objectId: rule.id,
      after: {
        ruleName: rule.name,
        triggerKind: workflow.trigger,
        stepsCount: workflow.steps.length,
        matchedCount,
        actionsTaken: totalActionsTaken,
        status: finalStatus,
      },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  });

  return {
    ok: true,
    ruleId: rule.id,
    ruleName: rule.name,
    status: finalStatus,
    matchedCount,
    actionsTaken: totalActionsTaken,
    summary,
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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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
        const due = step.dueDays ?? (step.priority === 'p1' ? 7 : step.priority === 'p3' ? 30 : 15);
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
        return `Étape ${n} : Ouvrir jusqu'à ${Math.min(matched.length, 10)} ticket(s) ${providerLabel} dans ${proj} (${step.issueType || target.issueType})`;
      }
      if (step.kind === 'notify_managers') {
        const roles = step.roles && step.roles.length > 0 ? step.roles : ['owner', 'direction', 'rssi'];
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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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
): Promise<AutomationExecutionResult | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const idCheck = RuleIdSchema.safeParse(ruleId);
  if (!idCheck.success) return { ok: false, message: 'Identifiant de workflow invalide.' };

  const rules = await withTenant(appDb().db, ctx.tenantId, (tx) => listAutomationRules(tx));
  const rule = rules.find((r) => r.id === idCheck.data);
  if (!rule) return { ok: false, message: 'Workflow introuvable.' };

  const meta = await readRequestMeta();
  const result = await executeSingleRule(ctx, slug, rule, meta);
  revalidateAutomationViews(slug);
  return result;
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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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
    const res = await executeSingleRule(ctx, slug, rule, meta);
    totalMatched += res.matchedCount;
    totalActions += res.actionsTaken;
    if (res.status === 'erreur') errorCount += 1;
  }

  revalidateAutomationViews(slug);

  const summary =
    errorCount > 0
      ? `${activeRules.length} workflow(s) exécuté(s) : ${totalMatched} détection(s), ${totalActions} action(s), ${errorCount} erreur(s).`
      : `${activeRules.length} workflow(s) exécuté(s) : ${totalMatched} détection(s), ${totalActions} action(s) déclenchée(s).`;

  return {
    ok: true,
    rulesRun: activeRules.length,
    matchedCount: totalMatched,
    actionsTaken: totalActions,
    errorCount,
    summary,
  };
}
