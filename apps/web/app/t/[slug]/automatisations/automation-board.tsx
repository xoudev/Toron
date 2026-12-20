'use client';

import {
  AUTOMATION_ACTIONS,
  AUTOMATION_ACTION_META,
  AUTOMATION_TRIGGERS,
  AUTOMATION_TRIGGER_META,
  STARTER_AUTOMATION_RULES,
  WEBHOOK_FORMATS,
  type AutomationAction,
  type AutomationTrigger,
  type WebhookFormat,
} from '@toron/core';
import type { AutomationRuleRow, AutomationRunRow } from '@toron/db';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { PageGuide } from '@/components/page-guide';
import { RowMenu } from '@/components/row-menu';

import {
  createAutomationRuleAction,
  deleteAutomationRuleAction,
  installStarterAutomationsAction,
  runAllActiveAutomationsAction,
  runAutomationRuleNowAction,
  toggleAutomationRuleAction,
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

function safeHostFromUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

interface LastRunBanner {
  title: string;
  matchedCount: number;
  actionsTaken: number;
  summary: string;
  isError: boolean;
}

type RuleFilter = 'toutes' | 'actives' | 'pause' | 'webhooks';

export function AutomationBoard({
  slug,
  canManage,
  rules,
  runs,
}: {
  slug: string;
  canManage: boolean;
  rules: AutomationRuleRow[];
  runs: AutomationRunRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [runningRuleId, setRunningRuleId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [triggerKind, setTriggerKind] = useState<AutomationTrigger>('vuln_critical_open');
  const [actionKind, setActionKind] = useState<AutomationAction>('create_action_p1');
  const [webhookFormat, setWebhookFormat] = useState<WebhookFormat>('slack');
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [filter, setFilter] = useState<RuleFilter>('toutes');
  const [query, setQuery] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<LastRunBanner | null>(null);

  const activeCount = useMemo(() => rules.filter((r) => r.enabled).length, [rules]);
  const totalRuns = useMemo(() => rules.reduce((acc, r) => acc + r.runCount, 0), [rules]);
  const totalActionsTaken = useMemo(
    () => runs.reduce((acc, r) => acc + r.actionsTaken, 0),
    [runs],
  );
  const latestRunAt = useMemo(() => {
    const timestamps: number[] = [];
    for (const r of rules) {
      if (r.lastRunAt) timestamps.push(new Date(r.lastRunAt).getTime());
    }
    for (const run of runs) {
      timestamps.push(new Date(run.executedAt).getTime());
    }
    if (timestamps.length === 0) return null;
    return new Date(Math.max(...timestamps));
  }, [rules, runs]);

  const recentErrorsCount = useMemo(
    () => runs.filter((r) => r.status === 'erreur').length,
    [runs],
  );

  const missingStartersCount = useMemo(() => {
    const existingKeys = new Set(rules.map((r) => `${r.triggerKind}::${r.actionKind}`));
    return STARTER_AUTOMATION_RULES.filter(
      (s) => !existingKeys.has(`${s.triggerKind}::${s.actionKind}`),
    ).length;
  }, [rules]);

  const filteredRules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rules.filter((r) => {
      if (filter === 'actives' && !r.enabled) return false;
      if (filter === 'pause' && r.enabled) return false;
      if (filter === 'webhooks' && r.actionKind !== 'send_webhook') return false;
      if (q) {
        const hay = [
          r.name,
          AUTOMATION_TRIGGER_META[r.triggerKind].label,
          AUTOMATION_ACTION_META[r.actionKind].label,
          WEBHOOK_FORMAT_LABEL[r.webhookFormat],
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rules, filter, query]);

  function openCreateDialog() {
    setDialogError(null);
    setTriggerKind('vuln_critical_open');
    setActionKind('create_action_p1');
    setWebhookFormat('slack');
    setShowCreate(true);
  }

  function handleInstallStarters() {
    setError(null);
    setNotice(null);
    setLastRun(null);
    startTransition(async () => {
      const res = await installStarterAutomationsAction(slug);
      if (!res.ok) {
        setError(res.message);
      } else {
        setNotice(
          res.createdCount > 0
            ? `${res.createdCount} règle(s) recommandée(s) chargée(s) et activée(s).`
            : 'Toutes les règles recommandées sont déjà installées.',
        );
        router.refresh();
      }
    });
  }

  function handleCreateSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setDialogError(null);
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await createAutomationRuleAction(slug, fd);
      if (!res.ok) {
        setDialogError(res.message);
      } else {
        form.reset();
        setShowCreate(false);
        setNotice('Règle d’automatisation créée. Cliquez sur « Exécuter » pour la tester sur vos données.');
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
        setNotice(`Règle « ${rule.name} » supprimée.`);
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
          title: `Exécution globale (${res.rulesRun} règle${res.rulesRun > 1 ? 's' : ''})`,
          matchedCount: res.matchedCount,
          actionsTaken: res.actionsTaken,
          summary: res.summary,
          isError: res.errorCount > 0,
        });
        router.refresh();
      }
    });
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="page-head" style={{ marginBottom: 4 }}>
        <div>
          <h1>Automatisations GRC</h1>
          <p className="sub">
            Règles Quand -&gt; Alors exécutées sur l’état réel de votre SMSI : escalade de vulnérabilités critiques,
            renouvellement des preuves, dérives de connecteurs et alertes Slack, Microsoft Teams ou Mattermost.
          </p>
        </div>
        <div className="page-head-actions">
          <PageGuide
            id="automatisations"
            title="Piloter les automatisations GRC"
            summary="Automatisez la création d’actions correctives et les alertes d’équipe sans risque de doublon."
            steps={[
              {
                title: '1. Définir une règle Quand -> Alors',
                body: 'Choisissez un signal métier réel (vulnérabilité critique ouverte, preuve à renouveler, dérive de connecteur, incident NIS 2, fournisseur insuffisant ou révocation UAR) puis l’action à déclencher.',
              },
              {
                title: '2. Connecter Slack, Microsoft Teams ou Mattermost',
                body: 'Sélectionnez l’action Webhook et choisissez le format natif de votre messagerie. Les adresses locales et métadonnées cloud sont bloquées en production par la protection anti-SSRF.',
                snippet: 'https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXX',
              },
              {
                title: '3. Protection anti-doublon intégrée',
                body: 'Avant de créer une action P1 (+7 j) ou P2 (+15 j), Toron vérifie les actions encore ouvertes ainsi que les liaisons existantes : relancer une règle ne crée jamais de doublon.',
              },
              {
                title: '4. Exécuter à la demande et auditer',
                body: 'Lancez une règle unitairement ou cliquez sur « Exécuter tout ». Chaque passage est consigné dans l’historique ci-dessous et dans le journal d’audit.',
              },
            ]}
          />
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
                onClick={openCreateDialog}
              >
                + Nouvelle règle
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* Bandeau KPI */}
      <div className="bcp-kpis" style={{ marginBottom: 0 }}>
        <div className={`card kpi ${activeCount > 0 ? 'kpi--ok' : ''}`}>
          <span className="kpi-label">Règles actives</span>
          <span className="kpi-value">{activeCount}</span>
          <span className="kpi-sub">
            sur {rules.length} règle{rules.length > 1 ? 's' : ''} configurée{rules.length > 1 ? 's' : ''}
          </span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Exécutions totales</span>
          <span className="kpi-value">{totalRuns}</span>
          <span className="kpi-sub">passages cumulés du moteur</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Dernière exécution</span>
          <span className="kpi-value" style={{ fontSize: 16, lineHeight: 1.45 }}>
            {latestRunAt ? formatDateTime(latestRunAt) : 'Aucune'}
          </span>
          <span className="kpi-sub">
            {latestRunAt ? 'horodatage Europe/Paris' : 'lancez une règle pour démarrer'}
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

      {/* Retours d'état et bannière live de la dernière exécution */}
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

      {lastRun ? (
        <div
          className={`mut-band ${lastRun.isError ? 'ent-alert--danger' : 'ent-alert--ok'}`}
          role="status"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}
        >
          <div style={{ display: 'grid', gap: 4 }}>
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
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setLastRun(null)}
            >
              Fermer
            </button>
          </div>
        </div>
      ) : null}

      {/* Bannière de démarrage rapide quand aucune règle n'existe */}
      {rules.length === 0 ? (
        <section className="card settings-card">
          <div className="settings-card-head">
            <div>
              <h2>Démarrez avec les 5 automatisations GRC recommandées</h2>
              <p className="hint">
                Activez en 1 clic les règles essentielles pour ne plus manquer aucune vulnérabilité critique,
                preuve expirée, dérive technique, incident NIS 2 ou révocation de compte.
              </p>
            </div>
            {canManage ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pending}
                onClick={handleInstallStarters}
              >
                {pending ? 'Chargement...' : 'Charger les 5 règles recommandées'}
              </button>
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
                  <span className="ds-chip">{AUTOMATION_TRIGGER_META[starter.triggerKind].label}</span>
                  <span className="ds-chip accent">{AUTOMATION_ACTION_META[starter.actionKind].label}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <>
          {/* Barre d'outils filtres + recherche */}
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
                placeholder="Rechercher une règle, un déclencheur..."
                aria-label="Rechercher une règle d’automatisation"
              />
            </div>

            <div className="ds-legend" role="group" aria-label="Filtrer les règles">
              {(
                [
                  ['toutes', `Toutes (${rules.length})`],
                  ['actives', `Actives (${activeCount})`],
                  ['pause', `En pause (${rules.length - activeCount})`],
                  ['webhooks', `Webhooks (${rules.filter((r) => r.actionKind === 'send_webhook').length})`],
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

            <div className="spacer" />

            {canManage && missingStartersCount > 0 ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={pending}
                onClick={handleInstallStarters}
              >
                + {missingStartersCount} règle{missingStartersCount > 1 ? 's' : ''} recommandée
                {missingStartersCount > 1 ? 's' : ''}
              </button>
            ) : null}
          </div>

          {/* Tableau des règles */}
          <div className="ds-table-card">
            <div className="ds-scroll">
              <table className="ds-table" style={{ minWidth: 820 }}>
                <thead>
                  <tr>
                    <th>Règle</th>
                    <th>Quand (déclencheur)</th>
                    <th>Alors (action)</th>
                    <th style={{ width: 175 }}>Exécutions</th>
                    <th style={{ width: 118 }}>Active</th>
                    <th style={{ width: 170, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRules.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="ds-empty">
                        Aucune règle ne correspond à vos filtres.
                      </td>
                    </tr>
                  ) : (
                    filteredRules.map((rule) => {
                      const triggerMeta = AUTOMATION_TRIGGER_META[rule.triggerKind];
                      const actionMeta = AUTOMATION_ACTION_META[rule.actionKind];
                      const host = safeHostFromUrl(rule.webhookUrl);
                      const isThisRunning = runningRuleId === rule.id;

                      return (
                        <tr key={rule.id} style={{ cursor: 'default' }}>
                          <td>
                            <div className="ds-primary">
                              {rule.name}
                              {rule.actionKind === 'send_webhook' && host ? (
                                <small className="ds-mono">Cible : {host}</small>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                              <span className="ds-chip">{triggerMeta.label}</span>
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                              <span className="ds-muted" style={{ color: 'var(--text)', fontSize: 12.5 }}>
                                {actionMeta.label}
                              </span>
                              {rule.actionKind === 'send_webhook' ? (
                                <span className="ds-chip accent">
                                  {WEBHOOK_FORMAT_LABEL[rule.webhookFormat]}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'grid', gap: 2 }}>
                              <span className="ds-mono" style={{ color: 'var(--text)' }}>
                                {rule.runCount} exécution{rule.runCount > 1 ? 's' : ''}
                              </span>
                              <span className="ds-muted" style={{ fontSize: 11.5 }}>
                                {rule.lastRunAt ? formatDateTime(rule.lastRunAt) : 'Jamais exécutée'}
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
                                  title={rule.enabled ? 'Mettre la règle en pause' : 'Activer la règle'}
                                >
                                  {rule.enabled ? 'Active' : 'En pause'}
                                </button>
                              ) : (
                                <span className={`pill ${rule.enabled ? 'pill--ok' : 'pill--muted'}`}>
                                  {rule.enabled ? 'Active' : 'En pause'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <div className="tbl-actions">
                              {canManage ? (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={pending}
                                    onClick={() => handleRunRule(rule)}
                                  >
                                    {isThisRunning ? 'En cours...' : 'Exécuter'}
                                  </button>
                                  <RowMenu
                                    ariaLabel={`Actions pour ${rule.name}`}
                                    items={[
                                      {
                                        label: rule.enabled ? 'Mettre en pause' : 'Activer la règle',
                                        disabled: pending,
                                        onClick: () => handleToggle(rule),
                                      },
                                      {
                                        label: 'Exécuter maintenant',
                                        disabled: pending,
                                        onClick: () => handleRunRule(rule),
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
            <table className="ds-table" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th style={{ width: 155 }}>Horodatage</th>
                  <th style={{ width: 240 }}>Règle</th>
                  <th style={{ width: 105 }}>Détections</th>
                  <th style={{ width: 100 }}>Actions</th>
                  <th style={{ width: 110 }}>Statut</th>
                  <th>Résumé</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id} style={{ cursor: 'default' }}>
                    <td className="ds-mono">{formatDateTime(run.executedAt)}</td>
                    <td>
                      <div className="ds-primary">{run.ruleName}</div>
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
                    <td className="ds-muted" style={{ fontSize: 12.5 }}>
                      {run.summary || 'Exécution terminée.'}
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
            Aucune exécution enregistrée pour le moment. Exécutez une règle pour voir les détections et actions générées en direct.
          </p>
        </div>
      )}

      {/* Dialogue de création de règle */}
      {showCreate && canManage ? (
        <Dialog title="Nouvelle règle d’automatisation" onClose={() => setShowCreate(false)}>
          <form onSubmit={handleCreateSubmit} style={{ display: 'grid', gap: 12 }}>
            {dialogError ? (
              <p className="form-error" role="alert" style={{ margin: 0 }}>
                {dialogError}
              </p>
            ) : null}

            <label className="field" style={{ marginBottom: 0 }}>
              Nom de la règle *
              <input
                name="name"
                required
                minLength={2}
                maxLength={160}
                placeholder="Ex. Alerte Slack sur vulnérabilité critique"
              />
            </label>

            <div style={{ display: 'grid', gap: 6 }}>
              <label className="field" style={{ marginBottom: 0 }}>
                Quand (déclencheur) *
                <select
                  name="triggerKind"
                  value={triggerKind}
                  onChange={(e) => setTriggerKind(e.target.value as AutomationTrigger)}
                >
                  {AUTOMATION_TRIGGERS.map((t) => (
                    <option key={t} value={t}>
                      {AUTOMATION_TRIGGER_META[t].label}
                    </option>
                  ))}
                </select>
              </label>
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-m)',
                  border: '1px solid var(--border)',
                  background: 'var(--surface-2)',
                  fontSize: 12,
                  color: 'var(--text-2)',
                  lineHeight: 1.45,
                }}
              >
                {AUTOMATION_TRIGGER_META[triggerKind].description}
              </div>
            </div>

            <div style={{ display: 'grid', gap: 6 }}>
              <label className="field" style={{ marginBottom: 0 }}>
                Alors (action) *
                <select
                  name="actionKind"
                  value={actionKind}
                  onChange={(e) => setActionKind(e.target.value as AutomationAction)}
                >
                  {AUTOMATION_ACTIONS.map((a) => (
                    <option key={a} value={a}>
                      {AUTOMATION_ACTION_META[a].label}
                    </option>
                  ))}
                </select>
              </label>
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-m)',
                  border: '1px solid var(--border)',
                  background: 'var(--surface-2)',
                  fontSize: 12,
                  color: 'var(--text-2)',
                  lineHeight: 1.45,
                }}
              >
                {AUTOMATION_ACTION_META[actionKind].description}
              </div>
            </div>

            {actionKind === 'send_webhook' ? (
              <div
                style={{
                  display: 'grid',
                  gap: 10,
                  padding: '12px',
                  borderRadius: 'var(--radius-m)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--surface-2)',
                }}
              >
                <label className="field" style={{ marginBottom: 0 }}>
                  Format du webhook *
                  <select
                    name="webhookFormat"
                    value={webhookFormat}
                    onChange={(e) => {
                      const val = e.target.value as WebhookFormat;
                      if ((WEBHOOK_FORMATS as readonly string[]).includes(val)) {
                        setWebhookFormat(val);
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
                    name="webhookUrl"
                    type="url"
                    required
                    placeholder={WEBHOOK_FORMAT_PLACEHOLDER[webhookFormat]}
                  />
                </label>

                <p className="ds-muted" style={{ margin: 0, fontSize: 11.5 }}>
                  Formatage natif {WEBHOOK_FORMAT_LABEL[webhookFormat]} avec délai max de 8 s et filtrage anti-SSRF
                  (HTTPS requis en production, adresses privées et métadonnées cloud bloquées).
                </p>
              </div>
            ) : null}

            <div className="dialog-actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowCreate(false)}
              >
                Annuler
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Création...' : 'Créer la règle'}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </div>
  );
}
