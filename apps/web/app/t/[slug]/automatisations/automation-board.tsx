'use client';

import {
  STARTER_AUTOMATION_RULES,
  TICKET_PROVIDERS,
  TICKET_PROVIDER_META,
  WEBHOOK_FORMATS,
  WORKFLOW_BLUEPRINTS,
  WORKFLOW_CONDITION_FIELDS,
  WORKFLOW_OPERATORS,
  WORKFLOW_OPERATOR_LABEL,
  WORKFLOW_STEP_KINDS,
  WORKFLOW_STEP_META,
  WORKFLOW_TRIGGERS,
  WORKFLOW_TRIGGER_META,
  type TicketProvider,
  type WebhookFormat,
  type WorkflowBlueprint,
  type WorkflowCondition,
  type WorkflowDefinition,
  type WorkflowOperator,
  type WorkflowStep,
  type WorkflowStepKind,
  type WorkflowTrigger,
} from '@toron/core';
import type {
  AutomationRuleRow,
  AutomationRunRow,
  TenantMember,
  TicketIntegrationRow,
} from '@toron/db';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { PageGuide } from '@/components/page-guide';
import { RowMenu } from '@/components/row-menu';

import {
  deleteAutomationRuleAction,
  installBlueprintAction,
  installStarterAutomationsAction,
  runAllActiveAutomationsAction,
  runAutomationRuleNowAction,
  saveWorkflowRuleAction,
  simulateWorkflowAction,
  toggleAutomationRuleAction,
  type WorkflowSimulationResult,
} from './automation-actions';

const WEBHOOK_FORMAT_LABEL: Record<WebhookFormat, string> = {
  slack: 'Slack',
  teams: 'Microsoft Teams',
  mattermost: 'Mattermost',
  generic: 'JSON générique',
};

const WEBHOOK_FORMAT_PLACEHOLDER: Record<WebhookFormat, string> = {
  slack: 'https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXX',
  teams: 'https://votre-orga.webhook.office.com/webhookb2/...',
  mattermost: 'https://mattermost.entreprise.fr/hooks/xxxxxxxx',
  generic: 'https://siem.entreprise.fr/api/toron-alerts',
};

const WEBHOOK_FORMAT_ORDER: readonly WebhookFormat[] = ['slack', 'teams', 'mattermost', 'generic'];

const OPERATOR_SHORT: Record<WorkflowOperator, string> = {
  eq: '=',
  neq: '!=',
  gte: '>=',
  lte: '<=',
  contains: 'contient',
};

const NOTIFY_ROLE_OPTIONS = [
  { key: 'owner', label: 'Propriétaire' },
  { key: 'direction', label: 'Direction' },
  { key: 'rssi', label: 'RSSI' },
  { key: 'resp_qualite', label: 'Resp. Qualité' },
] as const;

const TRIGGER_SHORT_LABEL: Record<WorkflowTrigger, string> = {
  vuln_critical_open: 'Vulnérabilité critique',
  evidence_expiring_15d: 'Preuve expirée / <15 j',
  connector_drift: 'Dérive connecteur',
  nis2_incident_open: 'Incident NIS 2 ouvert',
  supplier_insufficient: 'Fournisseur insuffisant',
  access_review_revoke: 'Révocation UAR',
  ai_system_high_risk_gap: 'Écart EU AI Act',
  document_review_overdue: 'Document en retard',
};

const TRIGGER_EXTRA_VARS: Record<WorkflowTrigger, readonly string[]> = {
  vuln_critical_open: ['{{cveId}}', '{{cvssScore}}', '{{assetName}}'],
  evidence_expiring_15d: ['{{daysRemaining}}', '{{type}}'],
  connector_drift: ['{{name}}', '{{target}}', '{{lastStatus}}'],
  nis2_incident_open: ['{{severity}}', '{{status}}'],
  supplier_insufficient: ['{{tier}}', '{{lastScore}}', '{{contractStatus}}'],
  access_review_revoke: ['{{accountName}}', '{{privilegeLevel}}'],
  ai_system_high_risk_gap: ['{{name}}', '{{riskLevel}}', '{{domain}}'],
  document_review_overdue: ['{{daysOverdue}}', '{{type}}'],
};

const FR_DATE_TIME = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return 'Jamais';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'Jamais';
  return FR_DATE_TIME.format(d);
}

function getStepAssigneeUserId(step: WorkflowStep): string {
  const token = (step.roles ?? []).find((r) => r.startsWith('assignee:'));
  return token ? token.slice('assignee:'.length) : '';
}

function withStepAssigneeUserId(step: WorkflowStep, userId: string): WorkflowStep {
  return {
    ...step,
    roles: userId ? [`assignee:${userId}`] : undefined,
  };
}

function summarizeCondition(trigger: WorkflowTrigger, cond: WorkflowCondition): string {
  const fieldDef = WORKFLOW_CONDITION_FIELDS[trigger].find((f) => f.key === cond.field);
  const label = fieldDef?.label ?? cond.field;
  const val =
    fieldDef?.type === 'boolean'
      ? cond.value === 'true'
        ? 'Oui'
        : 'Non'
      : cond.value || '...';
  return `${label} ${OPERATOR_SHORT[cond.operator]} ${val}`;
}

function summarizeStepShort(step: WorkflowStep): { text: string; tone: 'ok' | 'info' | 'accent' | 'neutral' } {
  if (step.kind === 'create_action') {
    const prio = (step.priority ?? 'p2').toUpperCase();
    return { text: `Action ${prio}`, tone: 'ok' };
  }
  if (step.kind === 'create_jira_ticket') {
    const prov = step.provider
      ? step.provider === 'jira'
        ? 'Jira'
        : step.provider === 'github_issues'
          ? 'GitHub'
          : 'Linear'
      : 'Ticket Jira';
    return { text: prov, tone: 'info' };
  }
  if (step.kind === 'notify_managers') {
    return { text: 'Notif RSSI', tone: 'neutral' };
  }
  const fmt = WEBHOOK_FORMAT_LABEL[step.webhookFormat ?? 'generic'];
  return { text: fmt, tone: 'accent' };
}

function makeDefaultStep(kind: WorkflowStepKind, index: number): WorkflowStep {
  const id = `step-${Date.now()}-${index}`;
  if (kind === 'create_action') {
    return {
      id,
      kind: 'create_action',
      priority: 'p1',
      dueDays: 7,
      titleTemplate: '[Auto] Traiter {{item.title}}',
      descriptionTemplate: 'Action créée automatiquement pour {{item.ref}} ({{tenant.name}}).',
    };
  }
  if (kind === 'create_jira_ticket') {
    return {
      id,
      kind: 'create_jira_ticket',
      issueType: 'Task',
      labels: ['toron', 'grc'],
    };
  }
  if (kind === 'notify_managers') {
    return {
      id,
      kind: 'notify_managers',
      roles: ['owner', 'direction', 'rssi'],
      messageTemplate: '[Toron] Alerte sur {{item.title}} ({{item.ref}})',
    };
  }
  return {
    id,
    kind: 'send_webhook',
    webhookFormat: 'slack',
    webhookUrl: '',
  };
}

function makeBlankDraft(): {
  id?: string;
  name: string;
  description: string;
  enabled: boolean;
  definition: WorkflowDefinition;
} {
  return {
    name: '',
    description: '',
    enabled: true,
    definition: {
      version: 1,
      trigger: 'vuln_critical_open',
      matchMode: 'all',
      conditions: [],
      steps: [makeDefaultStep('create_action', 1)],
    },
  };
}

interface LastRunBanner {
  title: string;
  matchedCount: number;
  actionsTaken: number;
  summary: string;
  isError: boolean;
}

type ActiveView = 'workflows' | 'blueprints' | 'editor';
type RuleFilter = 'toutes' | 'actives' | 'pause' | 'ticketing' | 'webhooks';

function FlowRail({ label, onClick }: { label?: string; onClick?: () => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', margin: '2px 0' }}>
      <div style={{ width: 2, height: 14, background: 'var(--border-strong)' }} />
      {label && onClick ? (
        <>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClick}
            style={{
              height: 26,
              minHeight: 26,
              padding: '0 11px',
              borderRadius: 999,
              fontSize: 11.5,
              borderStyle: 'dashed',
            }}
          >
            {label}
          </button>
          <div style={{ width: 2, height: 14, background: 'var(--border-strong)' }} />
        </>
      ) : null}
    </div>
  );
}

export function AutomationBoard({
  slug,
  canManage,
  rules,
  runs,
  members,
  ticketIntegrations,
}: {
  slug: string;
  canManage: boolean;
  rules: AutomationRuleRow[];
  runs: AutomationRunRow[];
  members: TenantMember[];
  ticketIntegrations: TicketIntegrationRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [runningRuleId, setRunningRuleId] = useState<string | null>(null);
  const [view, setView] = useState<ActiveView>('workflows');

  const [filter, setFilter] = useState<RuleFilter>('toutes');
  const [query, setQuery] = useState('');
  const [bpCategory, setBpCategory] = useState<string>('tous');

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<LastRunBanner | null>(null);

  // Etat du Visual Flow Editor
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [draftDef, setDraftDef] = useState<WorkflowDefinition>(() => makeBlankDraft().definition);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<WorkflowSimulationResult | null>(null);
  const [simLoading, setSimLoading] = useState(false);

  const enabledTicketIntegrations = useMemo(
    () => ticketIntegrations.filter((t) => t.enabled),
    [ticketIntegrations],
  );

  const activeCount = useMemo(() => rules.filter((r) => r.enabled).length, [rules]);
  const totalStepsCount = useMemo(
    () => rules.reduce((sum, r) => sum + (r.workflowDefinition?.steps.length ?? 1), 0),
    [rules],
  );
  const jiraStepsCount = useMemo(
    () =>
      rules.reduce(
        (sum, r) =>
          sum +
          (r.workflowDefinition?.steps.filter((s) => s.kind === 'create_jira_ticket').length ?? 0),
        0,
      ),
    [rules],
  );
  const webhookStepsCount = useMemo(
    () =>
      rules.reduce(
        (sum, r) =>
          sum +
          (r.workflowDefinition?.steps.filter((s) => s.kind === 'send_webhook').length ?? 0),
        0,
      ),
    [rules],
  );
  const totalRuns = useMemo(() => rules.reduce((acc, r) => acc + r.runCount, 0), [rules]);
  const totalActionsTaken = useMemo(
    () => runs.reduce((acc, r) => acc + r.actionsTaken, 0),
    [runs],
  );
  const recentErrorsCount = useMemo(
    () => runs.filter((r) => r.status === 'erreur').length,
    [runs],
  );
  const latestRunAt = useMemo(() => {
    const ts: number[] = [];
    for (const r of rules) if (r.lastRunAt) ts.push(new Date(r.lastRunAt).getTime());
    for (const run of runs) ts.push(new Date(run.executedAt).getTime());
    return ts.length > 0 ? new Date(Math.max(...ts)) : null;
  }, [rules, runs]);

  const blueprintCategories = useMemo(
    () => Array.from(new Set(WORKFLOW_BLUEPRINTS.map((b) => b.category))),
    [],
  );

  const filteredBlueprints = useMemo(
    () =>
      bpCategory === 'tous'
        ? WORKFLOW_BLUEPRINTS
        : WORKFLOW_BLUEPRINTS.filter((b) => b.category === bpCategory),
    [bpCategory],
  );

  const filteredRules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rules.filter((r) => {
      const steps = r.workflowDefinition.steps;
      if (filter === 'actives' && !r.enabled) return false;
      if (filter === 'pause' && r.enabled) return false;
      if (filter === 'ticketing' && !steps.some((s) => s.kind === 'create_jira_ticket')) return false;
      if (filter === 'webhooks' && !steps.some((s) => s.kind === 'send_webhook')) return false;
      if (q) {
        const hay = [
          r.name,
          r.description,
          WORKFLOW_TRIGGER_META[r.triggerKind].label,
          ...steps.map((s) => WORKFLOW_STEP_META[s.kind].label),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rules, filter, query]);

  function openNewWorkflow() {
    const blank = makeBlankDraft();
    setDraftId(undefined);
    setDraftName(blank.name);
    setDraftDesc(blank.description);
    setDraftEnabled(true);
    setDraftDef(blank.definition);
    setEditorError(null);
    setSimResult(null);
    setView('editor');
  }

  function openEditWorkflow(rule: AutomationRuleRow, asDuplicate = false) {
    setDraftId(asDuplicate ? undefined : rule.id);
    setDraftName(asDuplicate ? `${rule.name} (copie)` : rule.name);
    setDraftDesc(rule.description ?? '');
    setDraftEnabled(rule.enabled);
    setDraftDef({
      version: 1,
      trigger: rule.workflowDefinition.trigger,
      matchMode: rule.workflowDefinition.matchMode,
      conditions: rule.workflowDefinition.conditions.map((c, idx) => ({
        ...c,
        id: c.id || `cond-${idx + 1}`,
      })),
      steps: rule.workflowDefinition.steps.map((s, idx) => ({
        ...s,
        id: s.id || `step-${idx + 1}`,
        labels: s.labels ? [...s.labels] : undefined,
        roles: s.roles ? [...s.roles] : undefined,
      })),
    });
    setEditorError(null);
    setSimResult(null);
    setView('editor');
  }

  function openFromBlueprint(bp: WorkflowBlueprint) {
    setDraftId(undefined);
    setDraftName(bp.name);
    setDraftDesc(bp.description);
    setDraftEnabled(true);
    setDraftDef({
      version: 1,
      trigger: bp.definition.trigger,
      matchMode: bp.definition.matchMode,
      conditions: bp.definition.conditions.map((c, idx) => ({
        ...c,
        id: c.id || `cond-${idx + 1}`,
      })),
      steps: bp.definition.steps.map((s, idx) => ({
        ...s,
        id: s.id || `step-${idx + 1}`,
        labels: s.labels ? [...s.labels] : undefined,
        roles: s.roles ? [...s.roles] : undefined,
      })),
    });
    setEditorError(null);
    setSimResult(null);
    setView('editor');
  }

  function handleChangeTrigger(nextTrigger: WorkflowTrigger) {
    const validFieldKeys = new Set(WORKFLOW_CONDITION_FIELDS[nextTrigger].map((f) => f.key));
    setDraftDef((prev) => ({
      ...prev,
      trigger: nextTrigger,
      conditions: prev.conditions.filter((c) => validFieldKeys.has(c.field)),
    }));
    setSimResult(null);
  }

  function addCondition() {
    const fields = WORKFLOW_CONDITION_FIELDS[draftDef.trigger];
    const first = fields[0];
    if (!first) return;
    const defaultValue =
      first.type === 'boolean'
        ? 'true'
        : first.type === 'enum' && first.options?.length
          ? first.options[0]!
          : first.placeholder ?? '';
    const defaultOp: WorkflowOperator = first.type === 'number' ? 'gte' : 'eq';
    setDraftDef((prev) => ({
      ...prev,
      conditions: [
        ...prev.conditions,
        {
          id: `cond-${Date.now()}-${prev.conditions.length + 1}`,
          field: first.key,
          operator: defaultOp,
          value: defaultValue,
        },
      ],
    }));
    setSimResult(null);
  }

  function updateCondition(idx: number, patch: Partial<WorkflowCondition>) {
    setDraftDef((prev) => {
      const next = [...prev.conditions];
      const cur = next[idx];
      if (!cur) return prev;
      const updated = { ...cur, ...patch };
      if (patch.field && patch.field !== cur.field) {
        const fMeta = WORKFLOW_CONDITION_FIELDS[prev.trigger].find((f) => f.key === patch.field);
        if (fMeta?.type === 'boolean') {
          updated.operator = 'eq';
          updated.value = 'true';
        } else if (fMeta?.type === 'enum' && fMeta.options?.length) {
          updated.operator = 'eq';
          updated.value = fMeta.options[0]!;
        } else if (fMeta?.type === 'number') {
          updated.operator = 'gte';
          updated.value = fMeta.placeholder ?? '1';
        } else {
          updated.operator = 'contains';
          updated.value = '';
        }
      }
      next[idx] = updated;
      return { ...prev, conditions: next };
    });
    setSimResult(null);
  }

  function removeCondition(idx: number) {
    setDraftDef((prev) => ({
      ...prev,
      conditions: prev.conditions.filter((_, i) => i !== idx),
    }));
    setSimResult(null);
  }

  function addStep(kind: WorkflowStepKind = 'create_action') {
    setDraftDef((prev) => {
      if (prev.steps.length >= 10) return prev;
      return {
        ...prev,
        steps: [...prev.steps, makeDefaultStep(kind, prev.steps.length + 1)],
      };
    });
    setSimResult(null);
  }

  function updateStep(idx: number, updater: (step: WorkflowStep) => WorkflowStep) {
    setDraftDef((prev) => {
      const next = [...prev.steps];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = updater(cur);
      return { ...prev, steps: next };
    });
    setSimResult(null);
  }

  function changeStepKind(idx: number, nextKind: WorkflowStepKind) {
    const fresh = makeDefaultStep(nextKind, idx + 1);
    updateStep(idx, (cur) => ({ ...fresh, id: cur.id }));
  }

  function moveStep(idx: number, dir: -1 | 1) {
    setDraftDef((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.steps.length) return prev;
      const next = [...prev.steps];
      const tmp = next[idx]!;
      next[idx] = next[target]!;
      next[target] = tmp;
      return { ...prev, steps: next };
    });
  }

  function removeStep(idx: number) {
    setDraftDef((prev) => {
      if (prev.steps.length <= 1) return prev;
      return { ...prev, steps: prev.steps.filter((_, i) => i !== idx) };
    });
    setSimResult(null);
  }

  function appendVarToStepField(
    idx: number,
    field: 'titleTemplate' | 'descriptionTemplate' | 'messageTemplate',
    token: string,
  ) {
    updateStep(idx, (cur) => {
      const existing = cur[field] ?? '';
      const sep = existing && !existing.endsWith(' ') ? ' ' : '';
      return { ...cur, [field]: `${existing}${sep}${token}` };
    });
  }

  function handleSimulate() {
    setEditorError(null);
    setSimLoading(true);
    startTransition(async () => {
      const res = await simulateWorkflowAction(slug, draftDef);
      setSimLoading(false);
      if (!res.ok) {
        setEditorError(res.message);
      } else {
        setSimResult(res);
      }
    });
  }

  function handleSaveWorkflow() {
    setEditorError(null);
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await saveWorkflowRuleAction(slug, {
        id: draftId,
        name: draftName,
        description: draftDesc,
        enabled: draftEnabled,
        workflowDefinition: draftDef,
      });
      if (!res.ok) {
        setEditorError(res.message);
      } else {
        setNotice(
          draftId
            ? `Workflow « ${draftName.trim()} » mis à jour.`
            : `Workflow « ${draftName.trim()} » créé. Cliquez sur « Exécuter » pour le lancer.`,
        );
        setView('workflows');
        router.refresh();
      }
    });
  }

  function handleInstallBlueprint(bp: WorkflowBlueprint) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await installBlueprintAction(slug, bp.id);
      if (!res.ok) {
        setError(res.message);
      } else {
        setNotice(`Modèle « ${res.name} » installé et activé.`);
        setView('workflows');
        router.refresh();
      }
    });
  }

  function handleInstallStarters() {
    setError(null);
    setNotice(null);
    setLastRun(null);
    startTransition(async () => {
      const res = await installStarterAutomationsAction(slug);
      if (!res.ok) setError(res.message);
      else {
        setNotice(
          res.createdCount > 0
            ? `${res.createdCount} règle(s) de base chargée(s) et activée(s).`
            : 'Toutes les règles de base sont déjà présentes.',
        );
        router.refresh();
      }
    });
  }

  function handleToggle(rule: AutomationRuleRow) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await toggleAutomationRuleAction(slug, rule.id, !rule.enabled);
      if (!res.ok) setError(res.message);
      else router.refresh();
    });
  }

  function handleDelete(rule: AutomationRuleRow) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await deleteAutomationRuleAction(slug, rule.id);
      if (!res.ok) setError(res.message);
      else {
        setNotice(`Workflow « ${rule.name} » supprimé.`);
        router.refresh();
      }
    });
  }

  function handleRunRule(rule: AutomationRuleRow) {
    setError(null);
    setNotice(null);
    setRunningRuleId(rule.id);
    startTransition(async () => {
      const res = await runAutomationRuleNowAction(slug, rule.id);
      setRunningRuleId(null);
      if (!res.ok) {
        setError(res.message);
      } else {
        setLastRun({
          title: res.ruleName,
          matchedCount: res.matchedCount,
          actionsTaken: res.actionsTaken,
          summary: res.summary,
          isError: res.status === 'erreur',
        });
        router.refresh();
      }
    });
  }

  function handleRunAll() {
    setError(null);
    setNotice(null);
    setRunningRuleId('__all__');
    startTransition(async () => {
      const res = await runAllActiveAutomationsAction(slug);
      setRunningRuleId(null);
      if (!res.ok) {
        setError(res.message);
      } else {
        setLastRun({
          title: `Exécution globale (${res.rulesRun} workflow${res.rulesRun > 1 ? 's' : ''})`,
          matchedCount: res.matchedCount,
          actionsTaken: res.actionsTaken,
          summary: res.summary,
          isError: res.errorCount > 0,
        });
        router.refresh();
      }
    });
  }

  const triggerFields = WORKFLOW_CONDITION_FIELDS[draftDef.trigger];
  const variableChips = ['{{item.title}}', '{{item.ref}}', '{{tenant.name}}', ...TRIGGER_EXTRA_VARS[draftDef.trigger]];

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {/* En-tête de page */}
      <div className="page-head" style={{ marginBottom: 4 }}>
        <div>
          <h1>Automatisations & Workflows</h1>
          <p className="sub">
            Construisez des chaînes visuelles QUAND -&gt; SI -&gt; ALORS sur vos données SMSI : actions correctives
            dédupliquées, tickets Jira / GitHub / Linear et alertes Slack, Teams ou Mattermost.
          </p>
        </div>
        <div className="page-head-actions">
          <PageGuide
            id="automatisations"
            title="Studio visuel de workflows GRC"
            summary="Automatisez la remédiation, la création de tickets Jira et les alertes d'équipe en quelques clics."
            steps={[
              {
                title: '1. Choisir un déclencheur QUAND (8 signaux)',
                body: 'Sélectionnez un signal réel de votre SMSI : vulnérabilité critique, preuve expirant sous 15 j, dérive de connecteur, incident NIS 2, fournisseur insuffisant, révocation UAR, écart EU AI Act ou document en retard.',
              },
              {
                title: '2. Filtrer avec des conditions SI',
                body: 'Ajoutez une ou plusieurs conditions sur les champs métier (ex. CVSS >= 9, Compte privilégié = Oui, Criticité = T1) avec logique ET / OU.',
              },
              {
                title: '3. Chaîner des étapes ALORS (Plan d’action + Jira + ChatOps)',
                body: 'Enchaînez librement plusieurs étapes : ouvrir une action P1/P2/P3, créer un ticket Jira / GitHub / Linear rattaché automatiquement à cette action, notifier le RSSI ou poster une alerte Slack / Teams / Mattermost.',
              },
              {
                title: '4. Simuler (Dry-run) avant d’exécuter',
                body: 'Testez votre workflow sans modifier vos données grâce au bouton Simuler (Dry-run) : vérifiez les éléments détectés et les actions planifiées avant de sauvegarder.',
              },
            ]}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setView(view === 'blueprints' ? 'workflows' : 'blueprints')}
          >
            Modèles ({WORKFLOW_BLUEPRINTS.length})
          </button>
          {canManage ? (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={pending || activeCount === 0}
                onClick={handleRunAll}
              >
                {runningRuleId === '__all__' ? 'Exécution...' : 'Exécuter tout'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pending}
                onClick={openNewWorkflow}
              >
                + Nouveau workflow
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* Bandeau KPI (4 cartes) */}
      <div className="bcp-kpis" style={{ marginBottom: 0 }}>
        <div className={`card kpi ${activeCount > 0 ? 'kpi--ok' : ''}`}>
          <span className="kpi-label">Règles actives</span>
          <span className="kpi-value">{activeCount}</span>
          <span className="kpi-sub">
            sur {rules.length} workflow{rules.length > 1 ? 's' : ''} configuré{rules.length > 1 ? 's' : ''}
          </span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Étapes automatisées</span>
          <span className="kpi-value">{totalStepsCount}</span>
          <span className="kpi-sub">
            {jiraStepsCount} ticketing · {webhookStepsCount} webhook{webhookStepsCount > 1 ? 's' : ''}
          </span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Exécutions</span>
          <span className="kpi-value">{totalRuns}</span>
          <span className="kpi-sub">
            {latestRunAt ? `dernière : ${formatDateTime(latestRunAt)}` : 'aucun lancement pour le moment'}
          </span>
        </div>
        <div className={`card kpi ${recentErrorsCount > 0 ? 'kpi--warn' : totalActionsTaken > 0 ? 'kpi--ok' : ''}`}>
          <span className="kpi-label">Actions déclenchées</span>
          <span className="kpi-value">{totalActionsTaken}</span>
          <span className="kpi-sub">
            {recentErrorsCount > 0
              ? recentErrorsCount === 1
                ? '1 erreur dans l’historique récent'
                : `${recentErrorsCount} erreurs dans l’historique récent`
              : runs.length === 0
                ? 'aucune exécution enregistrée'
                : runs.length === 1
                  ? 'sur la dernière exécution'
                  : `sur les ${runs.length} dernières exécutions`}
          </span>
        </div>
      </div>

      {/* Onglets de navigation (masqués quand l'éditeur plein écran est ouvert) */}
      {view !== 'editor' ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="ds-tabs" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className={`ds-tab ${view === 'workflows' ? 'is-active' : ''}`}
              onClick={() => setView('workflows')}
            >
              Mes workflows
              <span className="ds-tab-count">{rules.length}</span>
            </button>
            <button
              type="button"
              className={`ds-tab ${view === 'blueprints' ? 'is-active' : ''}`}
              onClick={() => setView('blueprints')}
            >
              Bibliothèque de modèles
              <span className="ds-tab-count">{WORKFLOW_BLUEPRINTS.length}</span>
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {enabledTicketIntegrations.length > 0 ? (
              <span className="pill pill--ok">
                Ticketing connecté :{' '}
                {enabledTicketIntegrations
                  .map((t) => `${TICKET_PROVIDER_META[t.provider].label.split(' ')[0]} (${t.projectKey})`)
                  .join(', ')}
              </span>
            ) : (
              <a
                href={`/t/${slug}/parametres?section=integrations`}
                className="ds-chip"
                style={{ textDecoration: 'none' }}
              >
                Connecter Jira / GitHub / Linear -&gt;
              </a>
            )}
          </div>
        </div>
      ) : null}

      {/* Bandeaux de retour */}
      {error ? (
        <div className="mut-band ent-alert--danger" role="alert">
          <p>{error}</p>
        </div>
      ) : null}

      {notice ? (
        <div className="mut-band ent-alert--ok" role="status">
          <p>{notice}</p>
        </div>
      ) : null}

      {lastRun && view === 'workflows' ? (
        <div
          className={`mut-band ${lastRun.isError ? 'ent-alert--danger' : 'ent-alert--ok'}`}
          role="status"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}
        >
          <div style={{ display: 'grid', gap: 5 }}>
            <p style={{ margin: 0 }}>
              <b>{lastRun.title}</b> : {lastRun.summary}
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="ds-chip">
                {lastRun.matchedCount} détection{lastRun.matchedCount > 1 ? 's' : ''}
              </span>
              <span className={`pill ${lastRun.isError ? 'pill--danger' : 'pill--ok'}`}>
                {lastRun.actionsTaken} action{lastRun.actionsTaken > 1 ? 's' : ''} déclenchée
                {lastRun.actionsTaken > 1 ? 's' : ''}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {lastRun.actionsTaken > 0 && !lastRun.isError ? (
              <a className="btn btn-ghost btn-sm" href={`/t/${slug}/plan-action`}>
                Voir le Plan d’action
              </a>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLastRun(null)}>
              Fermer
            </button>
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* VUE 1 : STUDIO VISUEL DE WORKFLOWS (QUAND -> SI -> ALORS)           */}
      {/* =================================================================== */}
      {view === 'editor' && canManage ? (
        <div style={{ display: 'grid', gap: 16 }}>
          {/* Barre du studio */}
          <div
            className="card"
            style={{
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setView('workflows')}
              >
                &lt;- Retour aux workflows
              </button>
              <span className="badge badge--accent">
                {draftId ? 'Édition du workflow' : 'Nouveau workflow visuel'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={draftEnabled}
                className={`pill ${draftEnabled ? 'pill--ok' : 'pill--muted'}`}
                onClick={() => setDraftEnabled((v) => !v)}
              >
                {draftEnabled ? 'Actif' : 'En pause'}
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={pending || simLoading}
                onClick={handleSimulate}
              >
                {simLoading ? 'Simulation...' : 'Simuler (Dry-run)'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pending}
                onClick={handleSaveWorkflow}
              >
                {pending && !simLoading ? 'Enregistrement...' : 'Enregistrer le workflow'}
              </button>
            </div>
          </div>

          {editorError ? (
            <div className="mut-band ent-alert--danger" role="alert">
              <p>{editorError}</p>
            </div>
          ) : null}

          {/* Identité du workflow */}
          <div className="card" style={{ padding: '16px 18px' }}>
            <div className="settings-grid">
              <label className="field" style={{ marginBottom: 0 }}>
                Nom du workflow *
                <input
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={160}
                  placeholder="Ex. Escalade CVE critique CVSS >= 9 -> Action P1 + Jira + Slack"
                />
              </label>
              <label className="field" style={{ marginBottom: 0 }}>
                Description (optionnelle)
                <input
                  value={draftDesc}
                  onChange={(e) => setDraftDesc(e.target.value)}
                  maxLength={400}
                  placeholder="Décrivez l'objectif métier de cette automatisation..."
                />
              </label>
            </div>
          </div>

          {/* Canvas 2 colonnes : Flux vertical à gauche, Aperçu & Dry-run à droite */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 18,
              alignItems: 'flex-start',
            }}
          >
            {/* COLONNE GAUCHE : Graphe vertical QUAND -> SI -> ALORS */}
            <div style={{ flex: '1.65 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              {/* NODE 1 : QUAND (Déclencheur) */}
              <section
                className="card"
                style={{
                  padding: '16px 18px',
                  borderLeft: '4px solid var(--accent)',
                  display: 'grid',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="badge badge--accent">QUAND</span>
                    <strong style={{ fontSize: 13.5 }}>Déclencheur SMSI</strong>
                  </div>
                  <span className="ds-chip">{WORKFLOW_TRIGGER_META[draftDef.trigger].category}</span>
                </div>

                <label className="field" style={{ marginBottom: 0 }}>
                  Signal surveillé *
                  <select
                    value={draftDef.trigger}
                    onChange={(e) => handleChangeTrigger(e.target.value as WorkflowTrigger)}
                  >
                    {WORKFLOW_TRIGGERS.map((t) => (
                      <option key={t} value={t}>
                        {WORKFLOW_TRIGGER_META[t].label}
                      </option>
                    ))}
                  </select>
                </label>

                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: 'var(--radius-m)',
                    border: '1px solid var(--border)',
                    background: 'var(--surface-2)',
                    fontSize: 12,
                    color: 'var(--text-2)',
                    lineHeight: 1.45,
                  }}
                >
                  {WORKFLOW_TRIGGER_META[draftDef.trigger].description}
                </div>
              </section>

              {/* Connecteur + ajout de condition SI */}
              <FlowRail label="+ Ajouter une condition SI" onClick={addCondition} />

              {/* NODES 2..N : SI (Conditions filtrantes) */}
              {draftDef.conditions.length > 0 ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  {draftDef.conditions.length > 1 ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                      <span className="ds-muted">Logique entre conditions :</span>
                      <div className="ds-legend">
                        <button
                          type="button"
                          className="ds-legend-item"
                          aria-pressed={draftDef.matchMode === 'all'}
                          onClick={() => {
                            setDraftDef((p) => ({ ...p, matchMode: 'all' }));
                            setSimResult(null);
                          }}
                        >
                          ET (toutes)
                        </button>
                        <button
                          type="button"
                          className="ds-legend-item"
                          aria-pressed={draftDef.matchMode === 'any'}
                          onClick={() => {
                            setDraftDef((p) => ({ ...p, matchMode: 'any' }));
                            setSimResult(null);
                          }}
                        >
                          OU (au moins une)
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {draftDef.conditions.map((cond, cIdx) => {
                    const fMeta =
                      triggerFields.find((f) => f.key === cond.field) ?? triggerFields[0];
                    return (
                      <section
                        key={cond.id || `cond-${cIdx}`}
                        className="card"
                        style={{
                          padding: '13px 16px',
                          borderLeft: '4px solid var(--warn)',
                          display: 'grid',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="badge badge--warn">
                              {cIdx === 0 ? 'SI' : draftDef.matchMode === 'all' ? 'ET SI' : 'OU SI'}
                            </span>
                            <span className="ds-muted">Condition filtrante #{cIdx + 1}</span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-danger-ghost btn-sm"
                            style={{ minHeight: 26, padding: '2px 8px', fontSize: 11 }}
                            onClick={() => removeCondition(cIdx)}
                          >
                            Retirer
                          </button>
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 0.95fr) minmax(0, 1fr)',
                            gap: 8,
                          }}
                        >
                          <select
                            aria-label="Champ"
                            value={cond.field}
                            onChange={(e) => updateCondition(cIdx, { field: e.target.value })}
                          >
                            {triggerFields.map((f) => (
                              <option key={f.key} value={f.key}>
                                {f.label}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label="Opérateur"
                            value={cond.operator}
                            onChange={(e) =>
                              updateCondition(cIdx, { operator: e.target.value as WorkflowOperator })
                            }
                          >
                            {WORKFLOW_OPERATORS.map((op) => (
                              <option key={op} value={op}>
                                {WORKFLOW_OPERATOR_LABEL[op]}
                              </option>
                            ))}
                          </select>

                          {fMeta?.type === 'boolean' ? (
                            <select
                              aria-label="Valeur"
                              value={cond.value}
                              onChange={(e) => updateCondition(cIdx, { value: e.target.value })}
                            >
                              <option value="true">Oui (vrai)</option>
                              <option value="false">Non (faux)</option>
                            </select>
                          ) : fMeta?.type === 'enum' && fMeta.options?.length ? (
                            <select
                              aria-label="Valeur"
                              value={cond.value}
                              onChange={(e) => updateCondition(cIdx, { value: e.target.value })}
                            >
                              {fMeta.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              aria-label="Valeur"
                              type={fMeta?.type === 'number' ? 'number' : 'text'}
                              step={fMeta?.type === 'number' ? 'any' : undefined}
                              value={cond.value}
                              placeholder={fMeta?.placeholder ?? 'Valeur'}
                              onChange={(e) => updateCondition(cIdx, { value: e.target.value })}
                            />
                          )}
                        </div>
                      </section>
                    );
                  })}

                  <FlowRail label="+ Ajouter une autre condition SI" onClick={addCondition} />
                </div>
              ) : null}

              {/* NODES 3..M : ALORS (Chaîne d'actions séquentielles) */}
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {draftDef.steps.map((step, sIdx) => {
                  const accentColor =
                    step.kind === 'create_action'
                      ? 'var(--ok)'
                      : step.kind === 'create_jira_ticket'
                        ? 'var(--info)'
                        : step.kind === 'send_webhook'
                          ? 'var(--accent)'
                          : 'var(--border-strong)';
                  const hasPriorAction = draftDef.steps
                    .slice(0, sIdx)
                    .some((prev) => prev.kind === 'create_action');
                  const matchingIntegration = step.provider
                    ? enabledTicketIntegrations.find((t) => t.provider === step.provider)
                    : enabledTicketIntegrations[0];

                  return (
                    <div key={step.id || `step-${sIdx}`} style={{ display: 'flex', flexDirection: 'column' }}>
                      {sIdx > 0 ? <FlowRail /> : null}
                      <section
                        className="card"
                        style={{
                          padding: '16px 18px',
                          borderLeft: `4px solid ${accentColor}`,
                          display: 'grid',
                          gap: 12,
                        }}
                      >
                        {/* En-tête d'étape + réordonnancement */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span
                              className={`badge ${
                                step.kind === 'create_action'
                                  ? 'badge--ok'
                                  : step.kind === 'create_jira_ticket'
                                    ? 'badge--info'
                                    : step.kind === 'send_webhook'
                                      ? 'badge--accent'
                                      : ''
                              }`}
                            >
                              ALORS · Étape {sIdx + 1}
                            </span>
                            <span className="ds-chip">{WORKFLOW_STEP_META[step.kind].badge}</span>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ minHeight: 26, padding: '0 8px', fontSize: 11.5 }}
                              disabled={sIdx === 0}
                              title="Monter cette étape"
                              onClick={() => moveStep(sIdx, -1)}
                            >
                              Monter
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ minHeight: 26, padding: '0 8px', fontSize: 11.5 }}
                              disabled={sIdx === draftDef.steps.length - 1}
                              title="Descendre cette étape"
                              onClick={() => moveStep(sIdx, 1)}
                            >
                              Descendre
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              style={{ minHeight: 26, padding: '0 8px', fontSize: 11.5 }}
                              disabled={draftDef.steps.length <= 1}
                              onClick={() => removeStep(sIdx)}
                            >
                              Supprimer
                            </button>
                          </div>
                        </div>

                        {/* Sélecteur de type d'étape */}
                        <label className="field" style={{ marginBottom: 0 }}>
                          Type d’action *
                          <select
                            value={step.kind}
                            onChange={(e) => changeStepKind(sIdx, e.target.value as WorkflowStepKind)}
                          >
                            {WORKFLOW_STEP_KINDS.map((k) => (
                              <option key={k} value={k}>
                                {WORKFLOW_STEP_META[k].label}
                              </option>
                            ))}
                          </select>
                        </label>

                        {/* Paramètres spécifiques : Créer une action */}
                        {step.kind === 'create_action' ? (
                          <div style={{ display: 'grid', gap: 10 }}>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                                gap: 10,
                              }}
                            >
                              <label className="field" style={{ marginBottom: 0 }}>
                                Priorité
                                <select
                                  value={step.priority ?? 'p2'}
                                  onChange={(e) =>
                                    updateStep(sIdx, (cur) => ({
                                      ...cur,
                                      priority: e.target.value as 'p1' | 'p2' | 'p3',
                                    }))
                                  }
                                >
                                  <option value="p1">P1 (Critique)</option>
                                  <option value="p2">P2 (Standard)</option>
                                  <option value="p3">P3 (Mineure)</option>
                                </select>
                              </label>

                              <label className="field" style={{ marginBottom: 0 }}>
                                Échéance (jours)
                                <input
                                  type="number"
                                  min={1}
                                  max={365}
                                  value={step.dueDays ?? 7}
                                  onChange={(e) =>
                                    updateStep(sIdx, (cur) => ({
                                      ...cur,
                                      dueDays: Math.max(1, Math.min(365, Number(e.target.value) || 7)),
                                    }))
                                  }
                                />
                              </label>

                              <label className="field" style={{ marginBottom: 0 }}>
                                Responsable assigné
                                <select
                                  value={getStepAssigneeUserId(step)}
                                  onChange={(e) =>
                                    updateStep(sIdx, (cur) =>
                                      withStepAssigneeUserId(cur, e.target.value),
                                    )
                                  }
                                >
                                  <option value="">Automatique (propriétaire source)</option>
                                  {members.map((m) => (
                                    <option key={m.userId} value={m.userId}>
                                      {m.name} ({m.role})
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>

                            <label className="field" style={{ marginBottom: 0 }}>
                              Modèle de titre de l’action
                              <input
                                value={step.titleTemplate ?? ''}
                                placeholder="[Auto] Remédier {{item.title}} ({{item.ref}})"
                                onChange={(e) =>
                                  updateStep(sIdx, (cur) => ({
                                    ...cur,
                                    titleTemplate: e.target.value,
                                  }))
                                }
                              />
                            </label>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                              <span className="ds-muted" style={{ fontSize: 11 }}>
                                Variables :
                              </span>
                              {variableChips.map((tok) => (
                                <button
                                  key={tok}
                                  type="button"
                                  className="ds-chip"
                                  style={{ cursor: 'pointer', fontFamily: 'var(--font-mono)', fontSize: 10.5 }}
                                  onClick={() => appendVarToStepField(sIdx, 'titleTemplate', tok)}
                                >
                                  {tok}
                                </button>
                              ))}
                            </div>

                            <label className="field" style={{ marginBottom: 0 }}>
                              Description (optionnelle)
                              <textarea
                                rows={2}
                                value={step.descriptionTemplate ?? ''}
                                placeholder="Contexte et consignes de remédiation..."
                                onChange={(e) =>
                                  updateStep(sIdx, (cur) => ({
                                    ...cur,
                                    descriptionTemplate: e.target.value,
                                  }))
                                }
                              />
                            </label>
                          </div>
                        ) : null}

                        {/* Paramètres spécifiques : Ticket Jira / GitHub / Linear */}
                        {step.kind === 'create_jira_ticket' ? (
                          <div style={{ display: 'grid', gap: 10 }}>
                            {matchingIntegration ? (
                              <div
                                style={{
                                  padding: '8px 12px',
                                  borderRadius: 'var(--radius-m)',
                                  border: '1px solid color-mix(in srgb, var(--ok) 40%, var(--border))',
                                  background: 'color-mix(in srgb, var(--ok) 8%, var(--surface-2))',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 8,
                                  flexWrap: 'wrap',
                                  fontSize: 12,
                                }}
                              >
                                <span>
                                  Connecté : <b>{TICKET_PROVIDER_META[matchingIntegration.provider].label}</b> · Projet{' '}
                                  <code className="ds-mono">{matchingIntegration.projectKey}</code>
                                </span>
                                {hasPriorAction ? (
                                  <span className="ds-chip accent">Lié automatiquement à l’action</span>
                                ) : null}
                              </div>
                            ) : (
                              <div
                                style={{
                                  padding: '10px 12px',
                                  borderRadius: 'var(--radius-m)',
                                  border: '1px solid color-mix(in srgb, var(--warn) 42%, var(--border))',
                                  background: 'color-mix(in srgb, var(--warn) 9%, var(--surface-2))',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 10,
                                  flexWrap: 'wrap',
                                  fontSize: 12,
                                }}
                              >
                                <span>
                                  Aucune intégration Jira / GitHub / Linear active pour le moment. Vous pouvez déjà
                                  enregistrer cette étape puis connecter votre outil.
                                </span>
                                <a
                                  className="btn btn-ghost btn-sm"
                                  href={`/t/${slug}/parametres?section=integrations`}
                                >
                                  Configurer dans Paramètres -&gt;
                                </a>
                              </div>
                            )}

                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                                gap: 10,
                              }}
                            >
                              <label className="field" style={{ marginBottom: 0 }}>
                                Outil de ticketing
                                <select
                                  value={step.provider ?? ''}
                                  onChange={(e) =>
                                    updateStep(sIdx, (cur) => ({
                                      ...cur,
                                      provider: (e.target.value || undefined) as TicketProvider | undefined,
                                    }))
                                  }
                                >
                                  <option value="">Intégration active par défaut</option>
                                  {TICKET_PROVIDERS.map((p) => (
                                    <option key={p} value={p}>
                                      {TICKET_PROVIDER_META[p].label}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              <label className="field" style={{ marginBottom: 0 }}>
                                Projet / Dépôt (surcharge)
                                <input
                                  value={step.projectKey ?? ''}
                                  placeholder={matchingIntegration?.projectKey || 'Ex. SEC ou acme/secops'}
                                  onChange={(e) =>
                                    updateStep(sIdx, (cur) => ({
                                      ...cur,
                                      projectKey: e.target.value,
                                    }))
                                  }
                                />
                              </label>

                              <label className="field" style={{ marginBottom: 0 }}>
                                Type de ticket
                                <input
                                  value={step.issueType ?? ''}
                                  placeholder="Task, Bug, Incident..."
                                  onChange={(e) =>
                                    updateStep(sIdx, (cur) => ({
                                      ...cur,
                                      issueType: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                            </div>

                            <label className="field" style={{ marginBottom: 0 }}>
                              Étiquettes / Labels (séparées par des virgules)
                              <input
                                value={(step.labels ?? []).join(', ')}
                                placeholder="toron, securite, p1"
                                onChange={(e) => {
                                  const list = e.target.value
                                    .split(',')
                                    .map((x) => x.trim())
                                    .filter(Boolean);
                                  updateStep(sIdx, (cur) => ({ ...cur, labels: list }));
                                }}
                              />
                            </label>

                            <label className="field" style={{ marginBottom: 0 }}>
                              Modèle de titre du ticket (optionnel)
                              <input
                                value={step.titleTemplate ?? ''}
                                placeholder={
                                  hasPriorAction
                                    ? 'Laissez vide pour reprendre le titre de l’action créée'
                                    : '[Toron] {{item.title}} ({{item.ref}})'
                                }
                                onChange={(e) =>
                                  updateStep(sIdx, (cur) => ({
                                    ...cur,
                                    titleTemplate: e.target.value,
                                  }))
                                }
                              />
                            </label>
                          </div>
                        ) : null}

                        {/* Paramètres spécifiques : Notifier les responsables */}
                        {step.kind === 'notify_managers' ? (
                          <div style={{ display: 'grid', gap: 10 }}>
                            <div style={{ display: 'grid', gap: 6 }}>
                              <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)' }}>
                                Rôles destinataires dans Toron
                              </span>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                                {NOTIFY_ROLE_OPTIONS.map((roleOpt) => {
                                  const selectedRoles =
                                    step.roles && step.roles.length > 0
                                      ? step.roles
                                      : ['owner', 'direction', 'rssi'];
                                  const checked = selectedRoles.includes(roleOpt.key);
                                  return (
                                    <label
                                      key={roleOpt.key}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 7,
                                        fontSize: 12.5,
                                        cursor: 'pointer',
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => {
                                          const nextRoles = checked
                                            ? selectedRoles.filter((r) => r !== roleOpt.key)
                                            : [...selectedRoles, roleOpt.key];
                                          updateStep(sIdx, (cur) => ({
                                            ...cur,
                                            roles: nextRoles.length > 0 ? nextRoles : ['owner'],
                                          }));
                                        }}
                                      />
                                      <span>{roleOpt.label}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>

                            <label className="field" style={{ marginBottom: 0 }}>
                              Message de notification (optionnel)
                              <input
                                value={step.messageTemplate ?? ''}
                                placeholder="[Toron] Alerte sur {{item.title}} ({{item.ref}})"
                                onChange={(e) =>
                                  updateStep(sIdx, (cur) => ({
                                    ...cur,
                                    messageTemplate: e.target.value,
                                  }))
                                }
                              />
                            </label>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                              <span className="ds-muted" style={{ fontSize: 11 }}>
                                Variables :
                              </span>
                              {variableChips.slice(0, 5).map((tok) => (
                                <button
                                  key={tok}
                                  type="button"
                                  className="ds-chip"
                                  style={{ cursor: 'pointer', fontFamily: 'var(--font-mono)', fontSize: 10.5 }}
                                  onClick={() => appendVarToStepField(sIdx, 'messageTemplate', tok)}
                                >
                                  {tok}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {/* Paramètres spécifiques : Webhook Slack / Teams / Mattermost */}
                        {step.kind === 'send_webhook' ? (
                          <div style={{ display: 'grid', gap: 10 }}>
                            <div className="settings-grid">
                              <label className="field" style={{ marginBottom: 0 }}>
                                Format de carte
                                <select
                                  value={step.webhookFormat ?? 'slack'}
                                  onChange={(e) => {
                                    const val = e.target.value as WebhookFormat;
                                    if ((WEBHOOK_FORMATS as readonly string[]).includes(val)) {
                                      updateStep(sIdx, (cur) => ({ ...cur, webhookFormat: val }));
                                    }
                                  }}
                                >
                                  {WEBHOOK_FORMAT_ORDER.map((fmt) => (
                                    <option key={fmt} value={fmt}>
                                      {WEBHOOK_FORMAT_LABEL[fmt]}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              <label className="field" style={{ marginBottom: 0 }}>
                                URL du webhook *
                                <input
                                  type="url"
                                  value={step.webhookUrl ?? ''}
                                  placeholder={WEBHOOK_FORMAT_PLACEHOLDER[step.webhookFormat ?? 'slack']}
                                  onChange={(e) =>
                                    updateStep(sIdx, (cur) => ({
                                      ...cur,
                                      webhookUrl: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                            </div>

                            <label className="field" style={{ marginBottom: 0 }}>
                              En-tête du message (optionnel)
                              <input
                                value={step.messageTemplate ?? ''}
                                placeholder="[Toron · {{tenant.name}}] Alerte détectée sur {{item.title}}"
                                onChange={(e) =>
                                  updateStep(sIdx, (cur) => ({
                                    ...cur,
                                    messageTemplate: e.target.value,
                                  }))
                                }
                              />
                            </label>

                            <p className="ds-muted" style={{ margin: 0, fontSize: 11.5 }}>
                              Envoi sécurisé (délai 8 s, protection anti-SSRF bloquant adresses privées et métadonnées cloud).
                            </p>
                          </div>
                        ) : null}
                      </section>
                    </div>
                  );
                })}

                {/* Barre d'ajout rapide d'étape ALORS */}
                <FlowRail />
                <div
                  className="card"
                  style={{
                    padding: '12px 14px',
                    borderStyle: 'dashed',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <span className="ds-muted" style={{ fontWeight: 600 }}>
                    + Ajouter une étape ALORS :
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={draftDef.steps.length >= 10}
                      onClick={() => addStep('create_action')}
                    >
                      + Action
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={draftDef.steps.length >= 10}
                      onClick={() => addStep('create_jira_ticket')}
                    >
                      + Ticket Jira / GitHub / Linear
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={draftDef.steps.length >= 10}
                      onClick={() => addStep('notify_managers')}
                    >
                      + Notification
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={draftDef.steps.length >= 10}
                      onClick={() => addStep('send_webhook')}
                    >
                      + Webhook
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* COLONNE DROITE : Simulateur Dry-run & Aperçu en direct */}
            <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'grid', gap: 14, position: 'sticky', top: 70 }}>
              {/* Carte Simulateur Dry-run */}
              <section className="card settings-card" style={{ gap: 12 }}>
                <div className="settings-card-head">
                  <div>
                    <h2>Simulateur en direct (Dry-run)</h2>
                    <p className="hint">
                      Évalue le déclencheur et les conditions SI sur votre base réelle sans créer d’action ni envoyer de webhook.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={pending || simLoading}
                  onClick={handleSimulate}
                >
                  {simLoading ? 'Analyse en cours...' : 'Lancer la simulation sur mes données'}
                </button>

                {simResult ? (
                  <div style={{ display: 'grid', gap: 12 }}>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: 8,
                      }}
                    >
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-m)',
                          border: '1px solid var(--border)',
                          background: 'var(--surface-2)',
                        }}
                      >
                        <div className="kpi-label">Avant filtre SI</div>
                        <div className="ds-mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--text)', marginTop: 2 }}>
                          {simResult.totalBeforeFilter}
                        </div>
                      </div>
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-m)',
                          border: `1px solid ${simResult.matchedCount > 0 ? 'color-mix(in srgb, var(--ok) 45%, var(--border))' : 'var(--border)'}`,
                          background: 'var(--surface-2)',
                        }}
                      >
                        <div className="kpi-label">Retenus</div>
                        <div
                          className="ds-mono"
                          style={{
                            fontSize: 20,
                            fontWeight: 700,
                            color: simResult.matchedCount > 0 ? 'var(--ok)' : 'var(--text-2)',
                            marginTop: 2,
                          }}
                        >
                          {simResult.matchedCount}
                        </div>
                      </div>
                    </div>

                    {simResult.matchedItems.length > 0 ? (
                      <div style={{ display: 'grid', gap: 6 }}>
                        <span className="drawer-section-label" style={{ marginBottom: 0 }}>
                          Éléments correspondants ({simResult.matchedCount})
                        </span>
                        <div style={{ display: 'grid', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                          {simResult.matchedItems.map((it) => (
                            <div
                              key={`${it.ref}-${it.title}`}
                              style={{
                                padding: '8px 10px',
                                borderRadius: 8,
                                border: '1px solid var(--border)',
                                background: 'var(--surface-2)',
                                display: 'grid',
                                gap: 3,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span className="ds-id" style={{ fontSize: 10 }}>{it.ref}</span>
                                <strong
                                  style={{
                                    fontSize: 12,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                  title={it.title}
                                >
                                  {it.title}
                                </strong>
                              </div>
                              <span className="ds-muted" style={{ fontSize: 11 }}>{it.meta}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="ds-muted" style={{ margin: 0 }}>
                        Aucun élément ne correspond actuellement à ce déclencheur et ces conditions SI.
                      </p>
                    )}

                    <div style={{ display: 'grid', gap: 6 }}>
                      <span className="drawer-section-label" style={{ marginBottom: 0 }}>
                        Étapes planifiées
                      </span>
                      {simResult.plannedSteps.map((line) => (
                        <div
                          key={line}
                          style={{
                            padding: '7px 10px',
                            borderRadius: 7,
                            border: '1px solid var(--border)',
                            background: 'var(--surface-2)',
                            fontSize: 12,
                            color: 'var(--text)',
                            lineHeight: 1.4,
                          }}
                        >
                          {line}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>

              {/* Résumé compact de la chaîne */}
              <section className="card settings-card" style={{ gap: 10 }}>
                <h2 style={{ margin: 0 }}>Synthèse de la chaîne</h2>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <span className="badge badge--accent">
                    QUAND {TRIGGER_SHORT_LABEL[draftDef.trigger]}
                  </span>
                  {draftDef.conditions.map((c, idx) => (
                    <span key={c.id || idx} className="badge badge--warn">
                      SI {summarizeCondition(draftDef.trigger, c)}
                    </span>
                  ))}
                  {draftDef.steps.map((s, idx) => {
                    const st = summarizeStepShort(s);
                    const cls =
                      st.tone === 'ok'
                        ? 'badge--ok'
                        : st.tone === 'info'
                          ? 'badge--info'
                          : st.tone === 'accent'
                            ? 'badge--accent'
                            : '';
                    return (
                      <span key={s.id || idx} className={`badge ${cls}`}>
                        {idx + 1}. {st.text}
                      </span>
                    );
                  })}
                </div>
              </section>
            </aside>
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* VUE 2 : BIBLIOTHÈQUE DE MODÈLES VISUELS (7 BLUEPRINTS)              */}
      {/* =================================================================== */}
      {view === 'blueprints' ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="ds-toolbar" style={{ marginBottom: 0 }}>
            <div className="ds-legend" role="group" aria-label="Catégories de modèles">
              <button
                type="button"
                className="ds-legend-item"
                aria-pressed={bpCategory === 'tous'}
                onClick={() => setBpCategory('tous')}
              >
                Tous ({WORKFLOW_BLUEPRINTS.length})
              </button>
              {blueprintCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className="ds-legend-item"
                  aria-pressed={bpCategory === cat}
                  onClick={() => setBpCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
              gap: 14,
            }}
          >
            {filteredBlueprints.map((bp) => (
              <article
                key={bp.id}
                className="card"
                style={{
                  padding: '18px 20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="ds-chip">{bp.category}</span>
                  <span className="ds-mono">
                    {bp.definition.steps.length} étape{bp.definition.steps.length > 1 ? 's' : ''}
                  </span>
                </div>

                <div>
                  <h2 style={{ fontSize: 14.5, fontWeight: 650, margin: '0 0 5px', lineHeight: 1.35 }}>
                    {bp.name}
                  </h2>
                  <p className="ds-muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5 }}>
                    {bp.description}
                  </p>
                </div>

                {/* Chaîne visuelle QUAND -> SI -> ALORS */}
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    background: 'var(--surface-2)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span className="badge badge--accent">
                    QUAND {TRIGGER_SHORT_LABEL[bp.definition.trigger]}
                  </span>
                  {bp.definition.conditions.length > 0 ? (
                    <>
                      <span className="ds-mono">-&gt;</span>
                      {bp.definition.conditions.map((c, idx) => (
                        <span key={c.id || idx} className="badge badge--warn">
                          SI {summarizeCondition(bp.definition.trigger, c)}
                        </span>
                      ))}
                    </>
                  ) : null}
                  <span className="ds-mono">-&gt;</span>
                  {bp.definition.steps.map((s, idx) => {
                    const st = summarizeStepShort(s);
                    const cls =
                      st.tone === 'ok'
                        ? 'badge--ok'
                        : st.tone === 'info'
                          ? 'badge--info'
                          : st.tone === 'accent'
                            ? 'badge--accent'
                            : '';
                    return (
                      <span key={s.id || idx} className={`badge ${cls}`}>
                        {st.text}
                      </span>
                    );
                  })}
                </div>

                {canManage ? (
                  <div
                    style={{
                      marginTop: 'auto',
                      paddingTop: 8,
                      borderTop: '1px solid var(--border)',
                      display: 'flex',
                      justifyContent: 'flex-end',
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={pending}
                      onClick={() => openFromBlueprint(bp)}
                    >
                      Utiliser ce modèle
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={pending}
                      onClick={() => handleInstallBlueprint(bp)}
                    >
                      Installer
                    </button>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* VUE 3 : TABLEAU DES WORKFLOWS + HISTORIQUE D'EXÉCUTION              */}
      {/* =================================================================== */}
      {view === 'workflows' ? (
        <>
          {rules.length === 0 ? (
            <section className="card settings-card">
              <div className="settings-card-head">
                <div>
                  <h2>Démarrez avec un modèle ou les 5 automatisations de base</h2>
                  <p className="hint">
                    Choisissez un modèle multi-étapes dans la bibliothèque (Action P1 + Ticket Jira + Alerte RSSI)
                    ou chargez les 5 règles essentielles en 1 clic.
                  </p>
                </div>
                {canManage ? (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setView('blueprints')}
                    >
                      Explorer les {WORKFLOW_BLUEPRINTS.length} modèles
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={pending}
                      onClick={handleInstallStarters}
                    >
                      {pending ? 'Chargement...' : 'Charger les 5 règles de base'}
                    </button>
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 10,
                }}
              >
                {STARTER_AUTOMATION_RULES.map((starter) => (
                  <div
                    key={`${starter.triggerKind}-${starter.actionKind}`}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-m)',
                      border: '1px solid var(--border)',
                      background: 'var(--surface-2)',
                      display: 'grid',
                      gap: 6,
                    }}
                  >
                    <strong style={{ fontSize: 12.5 }}>{starter.name}</strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <span className="badge badge--accent">
                        QUAND {TRIGGER_SHORT_LABEL[starter.triggerKind]}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : (
            <>
              {/* Barre de recherche et filtres */}
              <div className="ds-toolbar" style={{ marginBottom: 0 }}>
                <div className="ds-search">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Rechercher un workflow, déclencheur, étape..."
                    aria-label="Rechercher un workflow"
                  />
                </div>

                <div className="ds-legend" role="group" aria-label="Filtrer les workflows">
                  {(
                    [
                      ['toutes', `Tous (${rules.length})`],
                      ['actives', `Actifs (${activeCount})`],
                      ['pause', `En pause (${rules.length - activeCount})`],
                      [
                        'ticketing',
                        `Ticketing (${rules.filter((r) => r.workflowDefinition.steps.some((s) => s.kind === 'create_jira_ticket')).length})`,
                      ],
                      [
                        'webhooks',
                        `Webhooks (${rules.filter((r) => r.workflowDefinition.steps.some((s) => s.kind === 'send_webhook')).length})`,
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className="ds-legend-item"
                      aria-pressed={filter === key}
                      onClick={() => setFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tableau des workflows (0px overflow à 1440px, zéro flex direct sur td) */}
              <div className="ds-table-card">
                <div className="ds-scroll">
                  <table className="ds-table" style={{ width: '100%', minWidth: 880, tableLayout: 'fixed' }}>
                    <thead>
                      <tr>
                        <th>Workflow</th>
                        <th style={{ width: 340 }}>Flux QUAND -&gt; SI -&gt; ALORS</th>
                        <th style={{ width: 146 }}>Exécutions</th>
                        <th style={{ width: 102 }}>État</th>
                        <th style={{ width: 214, textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRules.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="ds-empty">
                            Aucun workflow ne correspond à vos filtres.
                          </td>
                        </tr>
                      ) : (
                        filteredRules.map((rule) => {
                          const def = rule.workflowDefinition;
                          const isThisRunning = runningRuleId === rule.id;

                          return (
                            <tr key={rule.id} style={{ cursor: 'default' }}>
                              <td>
                                <div className="ds-primary" style={{ minWidth: 0 }}>
                                  <div
                                    style={{
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                    title={rule.name}
                                  >
                                    {rule.name}
                                  </div>
                                  {rule.description ? (
                                    <small
                                      style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                      title={rule.description}
                                    >
                                      {rule.description}
                                    </small>
                                  ) : null}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                                  <span className="ds-chip accent" style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    QUAND {TRIGGER_SHORT_LABEL[def.trigger]}
                                  </span>
                                  {def.conditions.length > 0 ? (
                                    <span className="badge badge--warn">
                                      SI ({def.conditions.length})
                                    </span>
                                  ) : null}
                                  {def.steps.map((s, idx) => {
                                    const st = summarizeStepShort(s);
                                    const cls =
                                      st.tone === 'ok'
                                        ? 'badge--ok'
                                        : st.tone === 'info'
                                          ? 'badge--info'
                                          : st.tone === 'accent'
                                            ? 'badge--accent'
                                            : '';
                                    return (
                                      <span key={s.id || idx} className={`badge ${cls}`}>
                                        {st.text}
                                      </span>
                                    );
                                  })}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: 'grid', gap: 2 }}>
                                  <span className="ds-mono" style={{ color: 'var(--text)' }}>
                                    {rule.runCount} exécution{rule.runCount > 1 ? 's' : ''}
                                  </span>
                                  <span className="ds-muted" style={{ fontSize: 11 }}>
                                    {rule.lastRunAt ? formatDateTime(rule.lastRunAt) : 'Jamais'}
                                  </span>
                                </div>
                              </td>
                              <td>
                                <div>
                                  {canManage ? (
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={rule.enabled}
                                      disabled={pending}
                                      className={`pill ${rule.enabled ? 'pill--ok' : 'pill--muted'}`}
                                      onClick={() => handleToggle(rule)}
                                      title={rule.enabled ? 'Mettre en pause' : 'Activer'}
                                    >
                                      {rule.enabled ? 'Actif' : 'Pause'}
                                    </button>
                                  ) : (
                                    <span className={`pill ${rule.enabled ? 'pill--ok' : 'pill--muted'}`}>
                                      {rule.enabled ? 'Actif' : 'Pause'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                <div className="tbl-actions" style={{ gap: 5 }}>
                                  {canManage ? (
                                    <>
                                      <button
                                        type="button"
                                        className="btn btn-ghost btn-sm"
                                        style={{ padding: '0 9px', height: 29, minHeight: 29 }}
                                        disabled={pending}
                                        onClick={() => openEditWorkflow(rule)}
                                      >
                                        Éditer
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-primary btn-sm"
                                        style={{ padding: '0 10px', height: 29, minHeight: 29 }}
                                        disabled={pending}
                                        onClick={() => handleRunRule(rule)}
                                      >
                                        {isThisRunning ? '...' : 'Exécuter'}
                                      </button>
                                      <RowMenu
                                        ariaLabel={`Actions pour ${rule.name}`}
                                        items={[
                                          {
                                            label: 'Modifier le flux',
                                            onClick: () => openEditWorkflow(rule),
                                          },
                                          {
                                            label: 'Dupliquer dans l’éditeur',
                                            onClick: () => openEditWorkflow(rule, true),
                                          },
                                          {
                                            label: rule.enabled ? 'Mettre en pause' : 'Activer',
                                            disabled: pending,
                                            onClick: () => handleToggle(rule),
                                          },
                                          {
                                            label: 'Supprimer',
                                            danger: true,
                                            disabled: pending,
                                            onClick: () => handleDelete(rule),
                                          },
                                        ]}
                                      />
                                    </>
                                  ) : (
                                    <span className="ds-muted">Lecture seule</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Historique des exécutions */}
          <div className="section-rule" style={{ margin: '6px 0 0' }}>
            <span className="section-rule-label">Historique des exécutions ({runs.length})</span>
          </div>

          {runs.length > 0 ? (
            <div className="ds-table-card">
              <div className="ds-scroll">
                <table className="ds-table" style={{ width: '100%', minWidth: 780, tableLayout: 'fixed' }}>
                  <thead>
                    <tr>
                      <th style={{ width: 146 }}>Horodatage</th>
                      <th style={{ width: 240 }}>Workflow</th>
                      <th style={{ width: 98 }}>Détections</th>
                      <th style={{ width: 92 }}>Actions</th>
                      <th style={{ width: 102 }}>Statut</th>
                      <th>Résumé</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => (
                      <tr key={run.id} style={{ cursor: 'default' }}>
                        <td className="ds-mono">{formatDateTime(run.executedAt)}</td>
                        <td>
                          <div
                            className="ds-primary"
                            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            title={run.ruleName}
                          >
                            {run.ruleName}
                          </div>
                        </td>
                        <td>
                          <div>
                            <span className="ds-chip">{run.matchedCount}</span>
                          </div>
                        </td>
                        <td>
                          <div>
                            <span className={`ds-chip ${run.actionsTaken > 0 ? 'accent' : ''}`}>
                              {run.actionsTaken}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div>
                            <span className={`pill ${run.status === 'erreur' ? 'pill--danger' : 'pill--ok'}`}>
                              {run.status === 'erreur' ? 'Erreur' : 'Succès'}
                            </span>
                          </div>
                        </td>
                        <td className="ds-muted" style={{ fontSize: 12 }}>
                          <div style={{ overflowWrap: 'anywhere' }}>
                            {run.summary || 'Exécution terminée.'}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="card" style={{ padding: 26, textAlign: 'center' }}>
              <p className="ds-muted" style={{ margin: 0 }}>
                Aucune exécution enregistrée pour le moment. Exécutez un workflow pour consulter les détections et actions générées en direct.
              </p>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
