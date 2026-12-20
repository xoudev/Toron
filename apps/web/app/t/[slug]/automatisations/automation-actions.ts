'use server';

import {
  AUTOMATION_ACTIONS,
  AUTOMATION_TRIGGER_META,
  AUTOMATION_TRIGGERS,
  STARTER_AUTOMATION_RULES,
  WEBHOOK_FORMATS,
  addDaysIso,
  canManageControls,
  formatAutomationWebhookPayload,
  freshnessNeedsAttention,
  normalizeIp,
  validateWebhookUrl,
  type ActionOrigin,
  type AutomationTrigger,
  type NotificationSubject,
  type WebhookFormat,
} from '@toron/core';
import {
  createAction,
  createAutomationRule,
  deleteAutomationRule,
  linkAccessReviewItemAction,
  listAccessReviewItems,
  listActions,
  listAutomationRules,
  listConnectors,
  listEvidences,
  listIncidents,
  listSuppliers,
  listTenantMembers,
  listVulnerabilities,
  recordAutomationRun,
  schema,
  toggleAutomationRule,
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
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

const CreateRuleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Indiquez un nom de règle (2 caractères minimum).')
    .max(160, 'Le nom de la règle ne doit pas dépasser 160 caractères.'),
  triggerKind: z.enum(AUTOMATION_TRIGGERS),
  actionKind: z.enum(AUTOMATION_ACTIONS),
  webhookFormat: z.enum(WEBHOOK_FORMATS).default('generic'),
  webhookUrl: z.string().trim().max(1000).optional().default(''),
});

const RuleIdSchema = z.string().uuid('Identifiant de règle invalide.');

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
    return { ok: false, reason: 'Indiquez une URL de webhook pour cette action.' };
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

interface TriggerRouteMeta {
  routeSegment: string;
  notifSubject: NotificationSubject;
}

const TRIGGER_ROUTE_META: Record<AutomationTrigger, TriggerRouteMeta> = {
  vuln_critical_open: { routeSegment: 'vulnerabilites', notifSubject: 'risque' },
  evidence_expiring_15d: { routeSegment: 'preuves', notifSubject: 'controle' },
  connector_drift: { routeSegment: 'connecteurs', notifSubject: 'controle' },
  nis2_incident_open: { routeSegment: 'incidents', notifSubject: 'risque' },
  supplier_insufficient: { routeSegment: 'fournisseurs', notifSubject: 'fournisseur' },
  access_review_revoke: { routeSegment: 'revues-acces', notifSubject: 'controle' },
};

interface MatchedFinding {
  id: string;
  label: string;
  actionTitle: string;
  actionDescription: string;
  originType: ActionOrigin;
  originId: string | null;
  ownerUserId: string | null;
  linkControlId?: string | null;
  linkKind?: 'vulnerability' | 'uar_item';
}

async function evaluateTrigger(
  tx: TenantTx,
  triggerKind: AutomationTrigger,
  ruleName: string,
): Promise<MatchedFinding[]> {
  if (triggerKind === 'vuln_critical_open') {
    const vulns = await listVulnerabilities(tx);
    return vulns
      .filter(
        (v) =>
          (v.status === 'ouverte' || v.status === 'en_cours') &&
          v.severity === 'critique' &&
          !v.linkedActionId,
      )
      .map((v) => {
        const prefix = v.cveId ? `${v.cveId} : ` : '';
        return {
          id: v.id,
          label: `${prefix}${v.title}${v.affectedAssetName ? ` (${v.affectedAssetName})` : ''}`,
          actionTitle: truncateText(`[Auto] Remédier vulnérabilité critique : ${prefix}${v.title}`, 180),
          actionDescription: [
            `Action créée automatiquement par la règle "${ruleName}".`,
            v.cveId ? `Référence CVE : ${v.cveId}.` : '',
            v.affectedAssetName ? `Actif concerné : ${v.affectedAssetName}.` : '',
            `Détectée le ${v.detectedAt}.`,
          ]
            .filter(Boolean)
            .join(' '),
          originType: 'vulnerability',
          originId: v.id,
          ownerUserId: v.ownerUserId,
          linkKind: 'vulnerability',
        };
      });
  }

  if (triggerKind === 'evidence_expiring_15d') {
    const evidences = await listEvidences(tx);
    return evidences
      .filter((e) => !e.supersededById && freshnessNeedsAttention(e.freshness))
      .map((e) => {
        const statusText = e.freshness === 'expiree' ? 'expirée' : `échéance ${e.validUntil ?? 'proche'}`;
        return {
          id: e.id,
          label: `${e.title} (${statusText})`,
          actionTitle: truncateText(`[Auto] Renouveler la preuve : ${e.title}`, 180),
          actionDescription: `Action créée automatiquement par la règle "${ruleName}". État actuel : ${statusText}. Collectée le ${e.collectedAt}.`,
          originType: 'manual',
          originId: null,
          ownerUserId: null,
        };
      });
  }

  if (triggerKind === 'connector_drift') {
    const connectors = await listConnectors(tx);
    return connectors
      .filter((c) => c.active && (c.lastStatus === 'derive' || c.lastStatus === 'erreur'))
      .map((c) => {
        const stateLabel = c.lastStatus === 'erreur' ? 'erreur' : 'dérive';
        return {
          id: c.id,
          label: `${c.name} (${c.target}) : ${stateLabel}`,
          actionTitle: truncateText(`[Auto] Corriger dérive connecteur : ${c.name}`, 180),
          actionDescription: [
            `Action créée automatiquement par la règle "${ruleName}".`,
            `Cible : ${c.target}. Statut : ${stateLabel}.`,
            c.lastSummary ? `Dernier résumé : ${c.lastSummary}` : '',
          ]
            .filter(Boolean)
            .join(' '),
          originType: c.linkedControlId ? 'control' : 'manual',
          originId: c.linkedControlId ?? null,
          ownerUserId: null,
          linkControlId: c.linkedControlId ?? null,
        };
      });
  }

  if (triggerKind === 'nis2_incident_open') {
    const incidents = await listIncidents(tx);
    return incidents
      .filter((i) => i.status !== 'clos' && i.nis2Important)
      .map((i) => ({
        id: i.id,
        label: `${i.title} (sévérité ${i.severity}, statut ${i.status})`,
        actionTitle: truncateText(`[Auto] Suivi incident NIS 2 : ${i.title}`, 180),
        actionDescription: `Action créée automatiquement par la règle "${ruleName}". Incident important NIS 2 ouvert (sévérité ${i.severity}, statut ${i.status}). Vérifier les échéances 24 h, 72 h et J+30.`,
        originType: 'incident',
        originId: i.id,
        ownerUserId: null,
      }));
  }

  if (triggerKind === 'supplier_insufficient') {
    const suppliers = await listSuppliers(tx);
    return suppliers
      .filter((s) => s.lastRating === 'insuffisant' || (s.tier === 't1' && s.contractStatus !== 'conforme'))
      .map((s) => {
        const reasons: string[] = [];
        if (s.lastRating === 'insuffisant') reasons.push('évaluation insuffisante');
        if (s.tier === 't1' && s.contractStatus !== 'conforme') reasons.push('contrat T1 non conforme');
        const reasonStr = reasons.join(', ');
        return {
          id: s.id,
          label: `${s.name} (${s.tier.toUpperCase()} : ${reasonStr})`,
          actionTitle: truncateText(`[Auto] Remédiation fournisseur : ${s.name}`, 180),
          actionDescription: `Action créée automatiquement par la règle "${ruleName}". Fournisseur ${s.name} (${s.tier.toUpperCase()}) : ${reasonStr}.`,
          originType: 'supplier',
          originId: s.id,
          ownerUserId: s.ownerUserId,
        };
      });
  }

  // access_review_revoke
  const uarItems = await listAccessReviewItems(tx);
  return uarItems
    .filter((it) => (it.decision === 'revoquer' || it.decision === 'reduire') && !it.linkedActionId)
    .map((it) => {
      const verb = it.decision === 'revoquer' ? 'Révoquer accès' : 'Réduire privilèges';
      return {
        id: it.id,
        label: `${it.accountName}${it.accountEmail ? ` (${it.accountEmail})` : ''} : ${verb.toLowerCase()} (${it.privilegeLevel})`,
        actionTitle: truncateText(`[Auto] ${verb} : ${it.accountName}`, 180),
        actionDescription: [
          `Action créée automatiquement par la règle "${ruleName}".`,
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
      };
    });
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
  const triggerRoute = TRIGGER_ROUTE_META[rule.triggerKind];

  // Cas 1 : Webhook sortant (évaluation en DB, requête HTTP hors transaction, puis enregistrement du run)
  if (rule.actionKind === 'send_webhook') {
    const findings = await withTenant(appDb().db, ctx.tenantId, (tx) =>
      evaluateTrigger(tx, rule.triggerKind, rule.name),
    );
    const matchedCount = findings.length;

    let status: 'ok' | 'erreur' = 'ok';
    let actionsTaken = 0;
    let summary = 'Aucun élément correspondant détecté.';

    if (matchedCount > 0) {
      const urlCheck = validateAutomationWebhookUrl(rule.webhookUrl ?? '');
      if (!urlCheck.ok) {
        status = 'erreur';
        summary = `${matchedCount} détection(s) : webhook bloqué (${urlCheck.reason})`;
      } else {
        const baseUrl = env().BETTER_AUTH_URL.replace(/\/$/, '');
        const appUrl = `${baseUrl}/t/${slug}/${triggerRoute.routeSegment}`;
        const triggerLabel = AUTOMATION_TRIGGER_META[rule.triggerKind].label;
        const payload = formatAutomationWebhookPayload(rule.webhookFormat, {
          tenantName: ctx.tenantName,
          ruleName: rule.name,
          summary: `${matchedCount} élément(s) détecté(s) sur : ${triggerLabel}.`,
          items: findings.map((f) => f.label),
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
            actionsTaken = 1;
            summary = `${matchedCount} détection(s) : alerte ${WEBHOOK_FORMAT_LABEL[rule.webhookFormat]} envoyée (HTTP ${response.status}).`;
          } else {
            status = 'erreur';
            summary = `${matchedCount} détection(s) : échec webhook ${WEBHOOK_FORMAT_LABEL[rule.webhookFormat]} (HTTP ${response.status}).`;
          }
        } catch (err) {
          status = 'erreur';
          const reason = err instanceof Error ? err.message : 'erreur réseau';
          summary = `${matchedCount} détection(s) : erreur d'envoi webhook (${truncateText(reason, 120)}).`;
        }
      }
    }

    await withTenant(appDb().db, ctx.tenantId, async (tx) => {
      await recordAutomationRun(tx, {
        tenantId: ctx.tenantId,
        ruleId: rule.id,
        matchedCount,
        actionsTaken,
        status,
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
          triggerKind: rule.triggerKind,
          actionKind: rule.actionKind,
          matchedCount,
          actionsTaken,
          status,
        },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return {
      ok: true,
      ruleId: rule.id,
      ruleName: rule.name,
      status,
      matchedCount,
      actionsTaken,
      summary,
    };
  }

  // Cas 2 : Actions internes DB (create_action_p1, create_action_p2, notify_managers) dans une transaction RLS
  return withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const findings = await evaluateTrigger(tx, rule.triggerKind, rule.name);
    const matchedCount = findings.length;
    let actionsTaken = 0;
    let summary = 'Aucun élément correspondant détecté.';

    if (matchedCount > 0) {
      if (rule.actionKind === 'create_action_p1' || rule.actionKind === 'create_action_p2') {
        const priority = rule.actionKind === 'create_action_p1' ? 'p1' : 'p2';
        const offsetDays = priority === 'p1' ? 7 : 15;
        const dueDate = addDaysIso(todayParis(), offsetDays);

        const existingActions = await listActions(tx);
        const openTitles = new Set(
          existingActions
            .filter((a) => a.status !== 'termine')
            .map((a) => a.title.trim().toLowerCase()),
        );

        let skippedDuplicates = 0;

        for (const finding of findings) {
          const normalized = finding.actionTitle.trim().toLowerCase();
          if (openTitles.has(normalized)) {
            skippedDuplicates += 1;
            continue;
          }

          const actionId = await createAction(tx, {
            tenantId: ctx.tenantId,
            title: finding.actionTitle,
            description: finding.actionDescription,
            originType: finding.originType,
            originId: finding.originId,
            ownerUserId: finding.ownerUserId,
            dueDate,
            priority,
            links: finding.linkControlId
              ? [{ targetType: 'control', targetId: finding.linkControlId }]
              : undefined,
          });

          openTitles.add(normalized);
          actionsTaken += 1;

          if (finding.linkKind === 'vulnerability') {
            await updateVulnerability(tx, { id: finding.id, linkedActionId: actionId });
          } else if (finding.linkKind === 'uar_item') {
            await linkAccessReviewItemAction(tx, finding.id, actionId);
          }
        }

        const prioLabel = priority.toUpperCase();
        if (actionsTaken > 0 && skippedDuplicates > 0) {
          summary = `${matchedCount} détection(s) : ${actionsTaken} action(s) ${prioLabel} créée(s), ${skippedDuplicates} doublon(s) ignoré(s).`;
        } else if (actionsTaken > 0) {
          summary = `${matchedCount} détection(s) : ${actionsTaken} action(s) ${prioLabel} créée(s) (échéance +${offsetDays} j).`;
        } else {
          summary = `${matchedCount} détection(s) : aucune nouvelle action créée (${skippedDuplicates} déjà ouverte(s)).`;
        }
      } else if (rule.actionKind === 'notify_managers') {
        const members = await listTenantMembers(tx);
        let recipients = members.filter(
          (m) => m.role === 'owner' || m.role === 'direction' || m.role === 'rssi',
        );
        if (recipients.length === 0) {
          recipients = members.filter((m) => m.userId === ctx.userId);
        }

        const preview = findings
          .slice(0, 2)
          .map((f) => f.label)
          .join(', ');
        const extra = findings.length > 2 ? ` (+${findings.length - 2})` : '';
        const notifTitle = truncateText(
          `[Auto] ${rule.name} : ${matchedCount} détection(s) (${preview}${extra})`,
          280,
        );
        const notifHref = `/t/${slug}/${triggerRoute.routeSegment}`;

        if (recipients.length > 0) {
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
          actionsTaken = recipients.length;
        }

        summary = `${matchedCount} détection(s) : ${actionsTaken} responsable(s) notifié(s) dans Toron.`;
      }
    }

    await recordAutomationRun(tx, {
      tenantId: ctx.tenantId,
      ruleId: rule.id,
      matchedCount,
      actionsTaken,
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
        triggerKind: rule.triggerKind,
        actionKind: rule.actionKind,
        matchedCount,
        actionsTaken,
        status: 'ok',
      },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return {
      ok: true,
      ruleId: rule.id,
      ruleName: rule.name,
      status: 'ok',
      matchedCount,
      actionsTaken,
      summary,
    };
  });
}

function revalidateAutomationViews(slug: string) {
  revalidatePath(`/t/${slug}/automatisations`);
  revalidatePath(`/t/${slug}/plan-action`);
  revalidatePath(`/t/${slug}/vulnerabilites`);
  revalidatePath(`/t/${slug}/revues-acces`);
}

export async function createAutomationRuleAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants pour créer une règle.' };
  }

  const parsed = CreateRuleSchema.safeParse({
    name: String(formData.get('name') ?? ''),
    triggerKind: String(formData.get('triggerKind') ?? ''),
    actionKind: String(formData.get('actionKind') ?? ''),
    webhookFormat: String(formData.get('webhookFormat') ?? 'generic') || 'generic',
    webhookUrl: String(formData.get('webhookUrl') ?? ''),
  });

  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Formulaire invalide.' };
  }

  const data = parsed.data;
  let validatedUrl: string | null = null;
  let webhookFormat: WebhookFormat = 'generic';
  let webhookHost: string | null = null;

  if (data.actionKind === 'send_webhook') {
    const urlCheck = validateAutomationWebhookUrl(data.webhookUrl);
    if (!urlCheck.ok) {
      return { ok: false, message: urlCheck.reason };
    }
    validatedUrl = urlCheck.url;
    webhookFormat = data.webhookFormat;
    webhookHost = new URL(urlCheck.url).hostname;
  }

  const meta = await readRequestMeta();
  const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const createdId = await createAutomationRule(tx, {
      tenantId: ctx.tenantId,
      name: data.name,
      triggerKind: data.triggerKind,
      actionKind: data.actionKind,
      webhookFormat,
      webhookUrl: validatedUrl,
      createdBy: ctx.userId,
    });

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'automation.rule_created',
      objectType: 'automation_rule',
      objectId: createdId,
      after: {
        name: data.name,
        triggerKind: data.triggerKind,
        actionKind: data.actionKind,
        webhookFormat,
        webhookHost,
      },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return createdId;
  });

  revalidatePath(`/t/${slug}/automatisations`);
  return { ok: true, id };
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
  if (!idCheck.success) return { ok: false, message: 'Identifiant de règle invalide.' };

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

  if (!updated) return { ok: false, message: 'Règle introuvable.' };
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
  if (!idCheck.success) return { ok: false, message: 'Identifiant de règle invalide.' };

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

  if (!deleted) return { ok: false, message: 'Règle introuvable.' };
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
  if (!idCheck.success) return { ok: false, message: 'Identifiant de règle invalide.' };

  const rules = await withTenant(appDb().db, ctx.tenantId, (tx) => listAutomationRules(tx));
  const rule = rules.find((r) => r.id === idCheck.data);
  if (!rule) return { ok: false, message: 'Règle introuvable.' };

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
      summary: 'Aucune règle active à exécuter.',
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
      ? `${activeRules.length} règle(s) exécutée(s) : ${totalMatched} détection(s), ${totalActions} action(s) déclenchée(s), ${errorCount} erreur(s).`
      : `${activeRules.length} règle(s) exécutée(s) : ${totalMatched} détection(s), ${totalActions} action(s) déclenchée(s).`;

  return {
    ok: true,
    rulesRun: activeRules.length,
    matchedCount: totalMatched,
    actionsTaken: totalActions,
    errorCount,
    summary,
  };
}
