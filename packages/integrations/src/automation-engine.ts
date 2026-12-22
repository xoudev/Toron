// Moteur des automatisations, partagé par « Exécuter maintenant » (web) et le
// planificateur (worker).
//
// Chaque étape réussie est notée par élément (automation_deliveries) : une
// action ou un ticket n'est jamais créé deux fois pour le même élément, et un
// passage planifié ne signale que les nouveautés. Une étape en échec n'est pas
// notée : elle est retentée au passage suivant.

import {
  TICKET_PROVIDER_META,
  WORKFLOW_TRIGGER_META,
  addDaysIso,
  evaluateWorkflowConditions,
  formatAutomationWebhookPayload,
  renderWorkflowTemplate,
  todayParis,
  type TicketProvider,
  type WebhookFormat,
  type WorkflowStep,
} from '@toron/core';
import {
  createAction,
  getActiveTicketIntegrationRaw,
  getCurrentTenant,
  getLastAutomationRunSummary,
  linkAccessReviewItemAction,
  listActions,
  listAutomationDeliveries,
  listTenantMembers,
  pruneAutomationDeliveries,
  recordAutomationDeliveries,
  recordAutomationRun,
  schema,
  setActionExternalTicket,
  touchAutomationRule,
  updateVulnerability,
  withTenant,
  writeAuditEntry,
  type AutomationRuleRow,
  type Db,
} from '@toron/db';

import { TRIGGER_ROUTE_META, collectTriggerItems, truncateText, type WorkflowMatchedItem } from './automation-triggers.ts';
import type { IntegrationRuntime } from './runtime.ts';
import { OutboundError, safeFetch } from './safe-fetch.ts';
import { createExternalTicket } from './ticketing.ts';

export const WEBHOOK_FORMAT_LABEL: Record<WebhookFormat, string> = {
  generic: 'Webhook JSON',
  slack: 'Slack',
  teams: 'Microsoft Teams',
  mattermost: 'Mattermost',
};

export const DEFAULT_NOTIFIED_ROLES: readonly string[] = ['owner', 'direction', 'rssi'];
/** Au-delà, les tickets restants sont ouverts aux passages suivants. */
export const MAX_TICKETS_PER_RUN = 10;

export function defaultDueDays(priority: 'p1' | 'p2' | 'p3'): number {
  return priority === 'p1' ? 7 : priority === 'p2' ? 15 : 30;
}

export interface AutomationActor {
  userId: string;
  ip?: string;
  userAgent?: string;
}

export interface AutomationRunResult {
  ruleId: string;
  ruleName: string;
  status: 'ok' | 'erreur';
  matchedCount: number;
  actionsTaken: number;
  summary: string;
  /** false : passage planifié sans nouveauté, absent de l'historique. */
  recorded: boolean;
}

interface HandledAction {
  actionId: string;
  title: string;
  description: string;
  priority: 'p1' | 'p2' | 'p3';
  dueDate: string | null;
  hasTicket: boolean;
}

interface StepOutcome {
  note: string;
  taken: number;
  failed: boolean;
}

const count = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;
const stepKey = (step: WorkflowStep): string => `${step.kind}:${step.id}`.slice(0, 100);

function templateVars(item: WorkflowMatchedItem, tenantName: string, ruleName: string): Record<string, string | number | boolean> {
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

function requestedAssignee(step: WorkflowStep, memberIds: ReadonlySet<string>): string | null {
  const id = step.roles?.find((r) => r.startsWith('assignee:'))?.slice('assignee:'.length).trim();
  return id && memberIds.has(id) ? id : null;
}

/** Exécute une règle. `actor` null : passage planifié. */
export async function executeAutomationRule(
  db: Db,
  rt: IntegrationRuntime,
  tenantId: string,
  rule: AutomationRuleRow,
  actor: AutomationActor | null,
): Promise<AutomationRunResult> {
  const workflow = rule.workflowDefinition;
  const route = TRIGGER_ROUTE_META[workflow.trigger];

  const prep = await withTenant(db, tenantId, async (tx) => {
    const tenant = await getCurrentTenant(tx);
    if (!tenant) throw new Error('Organisation introuvable.');
    const deliveries = await listAutomationDeliveries(tx, rule.id);
    const done = new Set(deliveries.map((d) => `${d.stepKey}|${d.itemId}`));
    const unfinished = new Set(
      deliveries.map((d) => d.itemId).filter((id) => workflow.steps.some((s) => !done.has(`${stepKey(s)}|${id}`))),
    );
    const detected = await collectTriggerItems(tx, workflow.trigger, rule.name, unfinished);
    const matched = detected.filter((it) => evaluateWorkflowConditions(it.fields, workflow.conditions, workflow.matchMode));
    await pruneAutomationDeliveries(tx, rule.id, matched.map((it) => it.id));

    const handled = new Map<string, HandledAction>();
    const actionIds = new Map(deliveries.flatMap((d) => (d.actionId ? [[d.actionId, d.itemId] as const] : [])));
    if (actionIds.size > 0) {
      for (const a of await listActions(tx)) {
        const itemId = actionIds.get(a.id);
        if (itemId) {
          handled.set(itemId, {
            actionId: a.id, title: a.title, description: a.description ?? '', priority: a.priority,
            dueDate: a.dueDate, hasTicket: a.externalTicketKey !== null,
          });
        }
      }
    }
    const ticketConfigs = new Map<string, Awaited<ReturnType<typeof getActiveTicketIntegrationRaw>>>();
    for (const s of workflow.steps) {
      if (s.kind === 'create_jira_ticket') ticketConfigs.set(s.provider ?? '', await getActiveTicketIntegrationRaw(tx, s.provider));
    }
    return { tenant, done, detectedCount: detected.length, matched, handled, ticketConfigs, members: await listTenantMembers(tx) };
  });

  const { tenant, done, matched, handled } = prep;
  const pending = (step: WorkflowStep) => matched.filter((it) => !done.has(`${stepKey(step)}|${it.id}`));

  if (!actor && workflow.steps.every((s) => pending(s).length === 0)) {
    await withTenant(db, tenantId, (tx) => touchAutomationRule(tx, rule.id));
    return { ruleId: rule.id, ruleName: rule.name, status: 'ok', matchedCount: 0, actionsTaken: 0, summary: 'Aucune nouveauté.', recorded: false };
  }

  const pageUrl = `${rt.publicBaseUrl}/t/${tenant.slug}/${route.routeSegment}`;
  const varsOf = (item: WorkflowMatchedItem) => templateVars(item, tenant.name, rule.name);
  const render = (template: string | undefined, vars: Record<string, string | number | boolean>, fallback: string): string => {
    const text = template?.trim() ? renderWorkflowTemplate(template, vars).trim() : '';
    return text.length >= 2 ? text : fallback;
  };
  const markDone = (step: WorkflowStep, items: { itemId: string; actionId?: string | null }[]) =>
    withTenant(db, tenantId, (tx) => recordAutomationDeliveries(tx, { tenantId, ruleId: rule.id, stepKey: stepKey(step), items }));

  async function createActions(step: WorkflowStep): Promise<StepOutcome> {
    const priority = step.priority ?? 'p2';
    const dueDate = addDaysIso(todayParis(), step.dueDays ?? defaultDueDays(priority));
    const assignee = requestedAssignee(step, new Set(prep.members.map((m) => m.userId)));
    const todo = pending(step);
    if (todo.length === 0) return { note: 'actions déjà créées', taken: 0, failed: false };

    const outcome = await withTenant(db, tenantId, async (tx) => {
      const openByTitle = new Map(
        (await listActions(tx)).filter((a) => a.status !== 'termine').map((a) => [a.title.trim().toLowerCase(), a] as const),
      );
      const treated: { itemId: string; actionId: string }[] = [];
      const actionsByItem = new Map<string, HandledAction>();
      let created = 0;
      for (const item of todo) {
        const vars = varsOf(item);
        const title = truncateText(render(step.titleTemplate, vars, item.defaultActionTitle), 180);
        const description = render(step.descriptionTemplate, vars, item.defaultActionDescription);
        const existing = openByTitle.get(title.toLowerCase());
        if (existing) {
          treated.push({ itemId: item.id, actionId: existing.id });
          actionsByItem.set(item.id, {
            actionId: existing.id, title: existing.title, description: existing.description ?? '', priority: existing.priority,
            dueDate: existing.dueDate, hasTicket: existing.externalTicketKey !== null,
          });
          continue;
        }
        const actionId = await createAction(tx, {
          tenantId, title, description, originType: item.originType, originId: item.originId,
          ownerUserId: assignee ?? item.ownerUserId, dueDate, priority,
          links: item.linkControlId ? [{ targetType: 'control', targetId: item.linkControlId }] : undefined,
        });
        if (item.linkKind === 'vulnerability') await updateVulnerability(tx, { id: item.id, linkedActionId: actionId });
        else if (item.linkKind === 'uar_item') await linkAccessReviewItemAction(tx, item.id, actionId);
        created += 1;
        treated.push({ itemId: item.id, actionId });
        actionsByItem.set(item.id, { actionId, title, description, priority, dueDate, hasTicket: false });
      }
      await recordAutomationDeliveries(tx, { tenantId, ruleId: rule.id, stepKey: stepKey(step), items: treated });
      return { created, actionsByItem };
    });

    for (const [itemId, action] of outcome.actionsByItem) handled.set(itemId, action);
    const already = todo.length - outcome.created;
    const parts = [
      outcome.created > 0 ? `${count(outcome.created, 'action créée', 'actions créées')} en ${priority.toUpperCase()}` : '',
      already > 0 ? count(already, 'action déjà ouverte', 'actions déjà ouvertes') : '',
    ].filter(Boolean);
    return { note: parts.join(', '), taken: outcome.created, failed: false };
  }

  async function createTickets(step: WorkflowStep): Promise<StepOutcome> {
    const cfg = prep.ticketConfigs.get(step.provider ?? '');
    if (!cfg) {
      const name = step.provider ? TICKET_PROVIDER_META[step.provider].label : 'Jira, GitHub ou Linear';
      return { note: `${name} non configuré (Paramètres, Intégrations)`, taken: 0, failed: true };
    }
    const todo = pending(step);
    const tracked = todo.filter((it) => handled.get(it.id)?.hasTicket);
    if (tracked.length > 0) await markDone(step, tracked.map((it) => ({ itemId: it.id })));
    const toOpen = todo.filter((it) => !handled.get(it.id)?.hasTicket);
    if (toOpen.length === 0) return { note: 'tickets déjà ouverts', taken: 0, failed: false };

    const keys: string[] = [];
    let firstError = '';
    let errors = 0;
    for (const item of toOpen.slice(0, MAX_TICKETS_PER_RUN)) {
      const linked = handled.get(item.id);
      const vars = varsOf(item);
      const res = await createExternalTicket(rt, {
        provider: cfg.provider as TicketProvider, baseUrl: cfg.baseUrl, accountEmail: cfg.accountEmail, secretEnc: cfg.secretEnc,
        projectKey: cfg.projectKey, issueType: cfg.issueType, defaultLabels: cfg.defaultLabels,
      }, {
        title: truncateText(render(step.titleTemplate, vars, linked?.title ?? item.defaultActionTitle), 200),
        description: render(step.descriptionTemplate, vars, linked?.description ?? item.defaultActionDescription),
        priority: linked?.priority ?? step.priority ?? 'p2',
        dueDate: linked?.dueDate ?? null,
        labels: step.labels,
        issueType: step.issueType,
        projectKey: step.projectKey,
        toronUrl: linked ? `${rt.publicBaseUrl}/t/${tenant.slug}/plan-action?ouvrir=${linked.actionId}` : pageUrl,
      });
      if (!res.ok) {
        errors += 1;
        firstError ||= res.message;
        continue;
      }
      keys.push(res.key);
      if (linked) linked.hasTicket = true;
      // Noté ticket par ticket : une interruption ne doit pas en rouvrir.
      await withTenant(db, tenantId, async (tx) => {
        if (linked) await setActionExternalTicket(tx, linked.actionId, { provider: res.provider, key: res.key, url: res.url, status: res.status });
        await recordAutomationDeliveries(tx, { tenantId, ruleId: rule.id, stepKey: stepKey(step), items: [{ itemId: item.id }] });
      });
    }
    const label = TICKET_PROVIDER_META[cfg.provider as TicketProvider].label;
    const left = Math.max(0, toOpen.length - MAX_TICKETS_PER_RUN);
    const parts = [
      keys.length > 0 ? `${count(keys.length, 'ticket', 'tickets')} ${label} (${keys.slice(0, 3).join(', ')}${keys.length > 3 ? '…' : ''})` : '',
      errors > 0 ? `${count(errors, 'ticket refusé', 'tickets refusés')} : ${truncateText(firstError, 90)}` : '',
      left > 0 ? `${left} au prochain passage` : '',
    ].filter(Boolean);
    return { note: parts.join(', '), taken: keys.length, failed: errors > 0 };
  }

  /** Une exécution manuelle signale tout ce qui est détecté ; un passage planifié, seulement les nouveautés. */
  const toReport = (step: WorkflowStep) => (actor ? matched : pending(step));

  async function notifyManagers(step: WorkflowStep): Promise<StepOutcome> {
    const items = toReport(step);
    if (items.length === 0) return { note: 'responsables déjà notifiés', taken: 0, failed: false };
    const roles = step.roles && step.roles.length > 0 ? step.roles : DEFAULT_NOTIFIED_ROLES;
    const fallbackId = actor?.userId ?? rule.createdBy;
    const byRole = prep.members.filter((m) => roles.includes(m.role));
    const recipients = byRole.length > 0 ? byRole : prep.members.filter((m) => m.userId === fallbackId);
    if (recipients.length === 0) return { note: 'aucun membre à notifier pour les rôles choisis', taken: 0, failed: true };

    const preview = items.slice(0, 2).map((it) => it.label).join(', ');
    const more = items.length > 2 ? ` (+${items.length - 2})` : '';
    const title = truncateText(
      render(step.messageTemplate, { ...varsOf(items[0]!), count: items.length }, `${rule.name} : ${count(items.length, 'élément détecté', 'éléments détectés')} (${preview}${more})`),
      280,
    );
    await withTenant(db, tenantId, async (tx) => {
      await tx.insert(schema.notifications).values(recipients.map((m) => ({
        tenantId, userId: m.userId, kind: 'decision' as const, subject: route.notifSubject, title,
        href: `/t/${tenant.slug}/${route.routeSegment}`, actorUserId: actor?.userId ?? null,
      })));
      await recordAutomationDeliveries(tx, { tenantId, ruleId: rule.id, stepKey: stepKey(step), items: items.map((it) => ({ itemId: it.id })) });
    });
    return { note: count(recipients.length, 'personne notifiée', 'personnes notifiées'), taken: recipients.length, failed: false };
  }

  async function sendWebhook(step: WorkflowStep): Promise<StepOutcome> {
    const items = toReport(step);
    if (items.length === 0) return { note: 'alerte déjà envoyée', taken: 0, failed: false };
    const url = (step.webhookUrl ?? rule.webhookUrl ?? '').trim();
    if (!url) return { note: 'webhook sans adresse', taken: 0, failed: true };
    const format: WebhookFormat = step.webhookFormat ?? rule.webhookFormat;
    const payload = formatAutomationWebhookPayload(format, {
      tenantName: tenant.name,
      ruleName: rule.name,
      summary: render(step.messageTemplate, { ...varsOf(items[0]!), count: items.length },
        `${count(items.length, 'élément détecté', 'éléments détectés')} : ${WORKFLOW_TRIGGER_META[workflow.trigger].label}.`),
      items: items.map((it) => it.label),
      appUrl: pageUrl,
    });
    try {
      const res = await safeFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Toron-GRC-Automation/1.0' },
        body: JSON.stringify(payload),
      }, rt.policy);
      if (!res.ok) return { note: `${WEBHOOK_FORMAT_LABEL[format]} en échec (HTTP ${res.status})`, taken: 0, failed: true };
    } catch (err) {
      const reason = err instanceof OutboundError ? err.message : 'erreur réseau';
      return { note: `${WEBHOOK_FORMAT_LABEL[format]} en échec : ${truncateText(reason, 120)}`, taken: 0, failed: true };
    }
    await markDone(step, items.map((it) => ({ itemId: it.id })));
    return { note: `alerte ${WEBHOOK_FORMAT_LABEL[format]} envoyée`, taken: 1, failed: false };
  }

  const outcomes: StepOutcome[] = [];
  if (matched.length > 0) {
    for (const step of workflow.steps) {
      switch (step.kind) {
        case 'create_action': outcomes.push(await createActions(step)); break;
        case 'create_jira_ticket': outcomes.push(await createTickets(step)); break;
        case 'notify_managers': outcomes.push(await notifyManagers(step)); break;
        case 'send_webhook': outcomes.push(await sendWebhook(step)); break;
      }
    }
  }

  const status = outcomes.some((o) => o.failed) ? 'erreur' : 'ok';
  const actionsTaken = outcomes.reduce((sum, o) => sum + o.taken, 0);
  const summary = truncateText(
    matched.length > 0
      ? `${count(matched.length, 'élément détecté', 'éléments détectés')}. ${outcomes.map((o) => o.note).join(' · ')}.`
      : prep.detectedCount > 0
        ? `Aucun élément ne remplit les conditions (${count(prep.detectedCount, 'évalué', 'évalués')}).`
        : 'Aucun élément détecté.',
    450,
  );

  const recorded = await withTenant(db, tenantId, async (tx) => {
    // Une panne qui dure ne doit pas remplir l'historique d'une ligne par heure.
    if (!actor && actionsTaken === 0 && (await getLastAutomationRunSummary(tx, rule.id)) === summary) {
      await touchAutomationRule(tx, rule.id);
      return false;
    }
    await recordAutomationRun(tx, { tenantId, ruleId: rule.id, matchedCount: matched.length, actionsTaken, status, summary });
    await writeAuditEntry(tx, {
      tenantId,
      actorUserId: actor?.userId,
      action: 'automation.rule_executed',
      objectType: 'automation_rule',
      objectId: rule.id,
      after: {
        ruleName: rule.name, triggerKind: workflow.trigger, stepsCount: workflow.steps.length,
        matchedCount: matched.length, actionsTaken, status, planifie: actor === null,
      },
      ip: actor?.ip,
      userAgent: actor?.userAgent,
    });
    return true;
  });

  return { ruleId: rule.id, ruleName: rule.name, status, matchedCount: matched.length, actionsTaken, summary, recorded };
}
