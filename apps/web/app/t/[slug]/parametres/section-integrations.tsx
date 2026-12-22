'use client';

import {
  API_KEY_SCOPES,
  API_KEY_SCOPE_LABEL,
  MEMBERSHIP_ROLES,
  MEMBERSHIP_ROLE_LABEL,
  SSO_PRESET_META,
  SSO_PROVIDER_PRESETS,
  TICKET_PROVIDERS,
  TICKET_PROVIDER_META,
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABEL,
  type ApiKeyScope,
  type MembershipRole,
  type SsoProviderPreset,
  type TicketProvider,
  type WebhookEvent,
} from '@toron/core';
import type { ApiKeyRow, ScimTokenRow, TenantSsoConfigRow, TicketIntegrationRow, WebhookRow } from '@toron/db';
import { useState, useTransition } from 'react';

import { PageGuide } from '@/components/page-guide';
import { copyToClipboard } from '@/lib/clipboard';

import {
  createApiKeyAction,
  createScimTokenAction,
  createWebhookAction,
  deleteTenantSsoAction,
  deleteWebhookAction,
  revokeApiKeyAction,
  revokeScimTokenAction,
  saveTenantSsoAction,
  testTenantSsoAction,
  testWebhookAction,
  toggleWebhookAction,
} from './integrations-actions';
import type { Viewer } from './parametres-client';
import {
  deleteTicketIntegrationAction,
  saveTicketIntegrationAction,
  testTicketIntegrationAction,
} from './ticketing-actions';

export interface InfraIntegrationsStatus {
  oidcEnabled: boolean;
  oidcProviderName: string | null;
  s3Enabled: boolean;
  s3Bucket: string | null;
  baseUrl: string;
}

export function SectionIntegrations({
  slug,
  viewer,
  apiKeys,
  scimTokens,
  webhooks,
  ticketIntegrations,
  ssoConfig,
  infra,
}: {
  slug: string;
  viewer: Viewer;
  apiKeys: ApiKeyRow[];
  scimTokens: ScimTokenRow[];
  webhooks: WebhookRow[];
  ticketIntegrations: TicketIntegrationRow[];
  ssoConfig: TenantSsoConfigRow | null;
  infra: InfraIntegrationsStatus;
}) {
  const [newKey, setNewKey] = useState<{ plaintext: string; name: string } | null>(null);
  const [newScim, setNewScim] = useState<{ plaintext: string; name: string } | null>(null);
  const [newHookSecret, setNewHookSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ssoPreset, setSsoPreset] = useState<SsoProviderPreset>(ssoConfig?.providerPreset ?? 'entra');
  const [ssoIssuer, setSsoIssuer] = useState(ssoConfig?.issuerUrl ?? '');
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null);
  const [ticketProvider, setTicketProvider] = useState<TicketProvider>('jira');
  const [ticketName, setTicketName] = useState('Jira SecOps');
  const [ticketBaseUrl, setTicketBaseUrl] = useState('');
  const [ticketEmail, setTicketEmail] = useState('');
  const [ticketProjectKey, setTicketProjectKey] = useState('SEC');
  const [ticketIssueType, setTicketIssueType] = useState('Task');
  const [ticketLabels, setTicketLabels] = useState('toron,grc');
  const [ticketEnabled, setTicketEnabled] = useState(true);
  const [ticketProjects, setTicketProjects] = useState<{ key: string; name: string }[]>([]);
  const [pending, startTransition] = useTransition();

  const editingTicketRow = editingTicketId
    ? ticketIntegrations.find((t) => t.id === editingTicketId) ?? null
    : ticketIntegrations.find((t) => t.provider === ticketProvider) ?? null;

  function selectTicketProvider(next: TicketProvider) {
    setTicketProvider(next);
    setEditingTicketId(null);
    const existing = ticketIntegrations.find((t) => t.provider === next);
    if (existing) {
      loadTicketRowForEdit(existing);
      return;
    }
    setTicketName(
      next === 'jira' ? 'Jira SecOps' : next === 'github_issues' ? 'GitHub Security Issues' : 'Linear Security',
    );
    setTicketBaseUrl(
      next === 'github_issues'
        ? 'https://api.github.com'
        : next === 'linear'
          ? 'https://api.linear.app/graphql'
          : '',
    );
    setTicketEmail('');
    setTicketProjectKey(next === 'github_issues' ? 'organisation/depot' : 'SEC');
    setTicketIssueType(TICKET_PROVIDER_META[next].defaultIssueType);
    setTicketLabels('toron,grc');
    setTicketEnabled(true);
  }

  function loadTicketRowForEdit(row: TicketIntegrationRow) {
    setEditingTicketId(row.id);
    setTicketProvider(row.provider);
    setTicketName(row.name);
    setTicketBaseUrl(row.baseUrl);
    setTicketEmail(row.accountEmail ?? '');
    setTicketProjectKey(row.projectKey);
    setTicketIssueType(row.issueType);
    setTicketLabels(row.defaultLabels);
    setTicketEnabled(row.enabled);
  }

  function onSaveTicket(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (editingTicketId) fd.set('id', editingTicketId);
    setError(null);
    setFeedback(null);
    setTicketProjects([]);
    startTransition(async () => {
      const res = await saveTicketIntegrationAction(slug, fd);
      if (!res.ok) setError(res.message);
      else {
        setFeedback(res.message);
        const secretInput = form.elements.namedItem('secret') as HTMLInputElement | null;
        if (secretInput) secretInput.value = '';
      }
    });
  }

  function onCreateKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await createApiKeyAction(slug, fd);
      if (!res.ok) setError(res.message);
      else {
        setNewKey({ plaintext: res.plaintext, name: res.name });
        form.reset();
      }
    });
  }

  function onCreateWebhook(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await createWebhookAction(slug, fd);
      if (!res.ok) setError(res.message);
      else {
        setNewHookSecret(res.secret);
        form.reset();
      }
    });
  }

  async function copy(id: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    }
  }

  return (
    <>
      {error ? (
        <div className="mut-band ent-alert--danger" role="alert">
          <p>{error}</p>
        </div>
      ) : null}
      {feedback ? (
        <div className="mut-band ent-alert--ok" role="status">
          <p>{feedback}</p>
        </div>
      ) : null}

      {/* 1. Clés API REST v1 */}
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Clés API REST (<code className="ds-mono">/api/v1/*</code>)</h2>
            <p className="hint">
              Automatisez la collecte de preuves (CI/CD, cloud), l’import de vulnérabilités (Trivy, Nuclei, Qualys),
              la création d’incidents (SIEM/SOAR) ou la synchronisation Jira/GitLab. Les clés sont hachées SHA-256 en base.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <a className="btn btn-ghost btn-sm" href="/api/docs" target="_blank" rel="noreferrer">
              Docs API (OpenAPI 3.1)
            </a>
            <span className="pill pill--muted">{apiKeys.filter((k) => !k.revokedAt).length} active{apiKeys.filter((k) => !k.revokedAt).length > 1 ? 's' : ''}</span>
          </div>
        </div>

        {newKey ? (
          <div className="secret-reveal" role="status">
            <strong>Clé API générée pour « {newKey.name} » (affichée une seule fois) :</strong>
            <div className="secret-reveal-row">
              <code>{newKey.plaintext}</code>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => copy('api-key', newKey.plaintext)}>
                {copiedId === 'api-key' ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>
        ) : null}

        {viewer.canConfigure ? (
          <form onSubmit={onCreateKey} style={{ display: 'grid', gap: 14 }}>
            <label className="field" style={{ marginBottom: 0 }}>
              Nom de l’intégration *
              <input name="name" required placeholder="Ex. GitHub Actions CI, SIEM Wazuh, Scanner Trivy..." />
            </label>
            <div style={{ display: 'grid', gap: 8 }}>
              <span className="drawer-section-label">Permissions accordées</span>
              <div className="check-card-grid">
                {API_KEY_SCOPES.map((s: ApiKeyScope) => (
                  <label key={s} className="check-card">
                    <input type="checkbox" name="scopes" value={s} defaultChecked={s === 'read:all'} />
                    <span>
                      <code className="ds-mono" style={{ fontSize: 11.5 }}>{s}</code>
                      <span className="ds-muted" style={{ display: 'block', fontSize: 11.5 }}>{API_KEY_SCOPE_LABEL[s]}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="settings-actions" style={{ marginTop: 2 }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Création…' : '+ Générer une clé API'}
              </button>
            </div>
          </form>
        ) : null}

        {apiKeys.length > 0 ? (
          <div className="ds-table-card">
            <div className="ds-scroll">
              <table className="ds-table" style={{ minWidth: 680 }}>
                <thead>
                  <tr>
                    <th>Nom & préfixe</th>
                    <th>Permissions</th>
                    <th style={{ width: 130 }}>Dernier usage</th>
                    <th style={{ width: 110 }}>Statut</th>
                    {viewer.canConfigure ? <th style={{ width: 120, textAlign: 'right' }}>Action</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {apiKeys.map((k) => (
                    <tr key={k.id} style={{ cursor: 'default' }}>
                      <td>
                        <div className="ds-primary">
                          {k.name}
                          <small className="ds-mono">{k.keyPrefix}…</small>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {k.scopes.map((sc) => (
                            <span key={sc} className="ds-chip">{sc}</span>
                          ))}
                        </div>
                      </td>
                      <td className="ds-mono">{k.lastUsedAt ? k.lastUsedAt.toLocaleDateString('fr-FR') : 'Jamais'}</td>
                      <td>
                        <span className={`pill ${k.revokedAt ? 'pill--muted' : 'pill--ok'}`}>
                          {k.revokedAt ? 'Révoquée' : 'Active'}
                        </span>
                      </td>
                      {viewer.canConfigure ? (
                        <td style={{ textAlign: 'right' }}>
                          {!k.revokedAt ? (
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              disabled={pending}
                              onClick={() => startTransition(async () => { await revokeApiKeyAction(slug, k.id); })}
                            >
                              Révoquer
                            </button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <details>
          <summary>Exemples d’appels API (curl)</summary>
          <pre
            className="ds-mono"
            style={{
              marginTop: 8,
              padding: '12px 14px',
              borderRadius: 'var(--radius-m)',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              overflowX: 'auto',
              fontSize: 12,
              lineHeight: 1.6,
            }}
          >
{`# État global conformité / risques / vulnérabilités
curl -H "Authorization: Bearer trn_live_VOTRE_CLE" ${infra.baseUrl}/api/v1/status

# Pousser une vulnérabilité depuis un scanner CI/CD
curl -X POST -H "Authorization: Bearer trn_live_VOTRE_CLE" -H "Content-Type: application/json" \\
  -d '{"title":"CVE-2026-1234 OpenSSL","source":"scan","cvssScore":8.1,"cveId":"CVE-2026-1234"}' \\
  ${infra.baseUrl}/api/v1/vulnerabilities`}
          </pre>
        </details>
      </article>

      {/* 2. Webhooks sortants */}
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Webhooks sortants signés (HMAC-SHA256)</h2>
            <p className="hint">
              Notifiez Slack, Microsoft Teams, Jira, ServiceNow ou votre SIEM à chaque incident, vulnérabilité critique,
              demande DSAR ou publication de politique. Signature vérifiable dans l’en-tête <code className="ds-mono">X-Toron-Signature-256</code>.
            </p>
          </div>
          <span className="pill pill--muted">{webhooks.filter((w) => w.active).length} actif{webhooks.filter((w) => w.active).length > 1 ? 's' : ''}</span>
        </div>

        {newHookSecret ? (
          <div className="secret-reveal" role="status">
            <strong>Secret de signature HMAC du webhook créé (affiché une seule fois) :</strong>
            <div className="secret-reveal-row">
              <code>{newHookSecret}</code>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => copy('hook-secret', newHookSecret)}>
                {copiedId === 'hook-secret' ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>
        ) : null}

        {viewer.canConfigure ? (
          <form onSubmit={onCreateWebhook} style={{ display: 'grid', gap: 14 }}>
            <div className="settings-grid">
              <label className="field">
                Nom du webhook *
                <input name="name" required placeholder="Ex. Alerte Slack RSSI / Jira SecOps" />
              </label>
              <label className="field">
                URL cible (HTTPS) *
                <input name="url" type="url" required placeholder="https://hooks.exemple.fr/toron" />
              </label>
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              <span className="drawer-section-label">Événements déclencheurs</span>
              <div className="check-card-grid">
                {WEBHOOK_EVENTS.filter((e) => e !== 'webhook.test').map((ev: WebhookEvent) => (
                  <label key={ev} className="check-card">
                    <input
                      type="checkbox"
                      name="events"
                      value={ev}
                      defaultChecked={ev === 'incident.created' || ev === 'vulnerability.critical'}
                    />
                    <span>{WEBHOOK_EVENT_LABEL[ev]}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="settings-actions" style={{ marginTop: 2 }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Enregistrement…' : '+ Ajouter un webhook'}
              </button>
            </div>
          </form>
        ) : null}

        {webhooks.length > 0 ? (
          <div className="ds-table-card">
            <div className="ds-scroll">
              <table className="ds-table" style={{ minWidth: 740 }}>
                <thead>
                  <tr>
                    <th>Webhook & cible</th>
                    <th>Événements</th>
                    <th style={{ width: 155 }}>Dernière livraison</th>
                    {viewer.canConfigure ? <th style={{ width: 250, textAlign: 'right' }}>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {webhooks.map((w) => (
                    <tr key={w.id} style={{ cursor: 'default' }}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span className="ds-primary">{w.name}</span>
                          <span className={`pill ${w.active ? 'pill--ok' : 'pill--muted'}`}>
                            {w.active ? 'Actif' : 'Inactif'}
                          </span>
                        </div>
                        <div className="ds-muted ds-mono" style={{ fontSize: 11.5, marginTop: 2, wordBreak: 'break-all' }}>{w.url}</div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {w.events.map((ev) => (
                            <span key={ev} className="ds-chip">{ev}</span>
                          ))}
                        </div>
                      </td>
                      <td className="ds-mono" style={{ fontSize: 12 }}>
                        {w.lastDeliveredAt
                          ? `${w.lastOk ? 'OK' : 'Échec'} (HTTP ${w.lastStatus ?? '-'})`
                          : 'Jamais envoyé'}
                      </td>
                      {viewer.canConfigure ? (
                        <td style={{ textAlign: 'right' }}>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={pending}
                              onClick={() => startTransition(async () => {
                                const res = await testWebhookAction(slug, w.id);
                                if (res.ok) setFeedback(res.message);
                                else setError(res.message);
                              })}
                            >
                              Tester
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={pending}
                              onClick={() => startTransition(async () => { await toggleWebhookAction(slug, w.id, !w.active); })}
                            >
                              {w.active ? 'Désactiver' : 'Activer'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              disabled={pending}
                              onClick={() => startTransition(async () => { await deleteWebhookAction(slug, w.id); })}
                            >
                              Supprimer
                            </button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </article>

      {/* 3. Ticketing externe : Jira Cloud / Server, GitHub Issues & Linear */}
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Ticketing : Jira Cloud / Server, GitHub Issues &amp; Linear</h2>
            <p className="hint">
              Créez des tickets en 1 clic depuis le Plan d’action ou automatiquement depuis vos Workflows GRC,
              puis synchronisez leur statut d’avancement. Les jetons API sont chiffrés AES-256-GCM en base.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <PageGuide
              id="ticketing-jira"
              label="Guide Jira / GitHub / Linear"
              title="Connecter Jira Cloud, GitHub Issues ou Linear"
              summary="Reliez votre outil de ticketing en 4 étapes pour créer et synchroniser les actions correctives."
              steps={[
                {
                  title: '1. Créer un jeton API Jira Cloud (Atlassian)',
                  body: 'Ouvrez id.atlassian.com/manage-profile/security/api-tokens, cliquez sur Create API token, puis copiez le jeton ainsi que votre adresse e-mail Atlassian.',
                  snippet: 'https://id.atlassian.com/manage-profile/security/api-tokens',
                },
                {
                  title: '2. Renseigner l’instance et la clé de projet',
                  body: 'Indiquez votre URL Jira (ex. https://votre-entreprise.atlassian.net), la clé du projet cible (ex. SEC ou IT) et le type de ticket par défaut (Task, Bug ou Incident). Pour Jira Server/Data Center, laissez l’e-mail vide pour utiliser un Personal Access Token en Bearer.',
                },
                {
                  title: '3. GitHub Issues ou Linear (alternative)',
                  body: 'Pour GitHub, créez un Personal Access Token (scope repo ou issues:write) et saisissez le dépôt au format organisation/depot. Pour Linear, créez une clé API personnelle et renseignez la clé de votre équipe (ex. SEC).',
                },
                {
                  title: '4. Tester et activer la synchronisation',
                  body: 'Cliquez sur Tester pour vérifier la connexion et lister vos projets accessibles. Vous pourrez ensuite pousser chaque action en 1 clic depuis Plan d’action ou chaîner une étape Créer un ticket Jira dans Automatisations.',
                },
              ]}
            />
            <span className={`pill ${ticketIntegrations.some((t) => t.enabled) ? 'pill--ok' : 'pill--muted'}`}>
              {ticketIntegrations.filter((t) => t.enabled).length} actif{ticketIntegrations.filter((t) => t.enabled).length > 1 ? 's' : ''}
            </span>
          </div>
        </div>

        {ticketProjects.length > 0 ? (
          <div className="secret-reveal" role="status">
            <strong>Projets / équipes détectés ({ticketProjects.length}) :</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {ticketProjects.slice(0, 12).map((p) => (
                <button
                  key={p.key}
                  type="button"
                  className="ds-chip"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setTicketProjectKey(p.key)}
                  title={`Utiliser ${p.key}`}
                >
                  <code className="ds-mono">{p.key}</code> · {p.name}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {ticketIntegrations.length > 0 ? (
          <div className="ds-table-card">
            <div className="ds-scroll">
              <table className="ds-table" style={{ minWidth: 740 }}>
                <thead>
                  <tr>
                    <th>Connecteur &amp; instance</th>
                    <th style={{ width: 150 }}>Projet / cible</th>
                    <th style={{ width: 155 }}>Dernier test</th>
                    {viewer.canConfigure ? <th style={{ width: 255, textAlign: 'right' }}>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {ticketIntegrations.map((t) => (
                    <tr key={t.id} style={{ cursor: 'default' }}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span className="ds-primary">{t.name}</span>
                          <span className="ds-chip accent">{TICKET_PROVIDER_META[t.provider].label}</span>
                          <span className={`pill ${t.enabled ? 'pill--ok' : 'pill--muted'}`}>
                            {t.enabled ? 'Actif' : 'Inactif'}
                          </span>
                        </div>
                        <div className="ds-muted ds-mono" style={{ fontSize: 11.5, marginTop: 2, wordBreak: 'break-all' }}>
                          {t.baseUrl}
                          {t.accountEmail ? ` · ${t.accountEmail}` : ''}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'grid', gap: 2 }}>
                          <span className="ds-mono" style={{ fontWeight: 600 }}>{t.projectKey}</span>
                          <span className="ds-muted" style={{ fontSize: 11.5 }}>{t.issueType}</span>
                        </div>
                      </td>
                      <td>
                        <div>
                          {t.lastTestedAt ? (
                            <span className={`pill ${t.lastTestOk ? 'pill--ok' : 'pill--danger'}`}>
                              {t.lastTestOk ? 'Testé OK' : 'Échec'}
                            </span>
                          ) : (
                            <span className="pill pill--muted">Non testé</span>
                          )}
                        </div>
                      </td>
                      {viewer.canConfigure ? (
                        <td style={{ textAlign: 'right' }}>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={pending}
                              onClick={() => {
                                setError(null);
                                setFeedback(null);
                                setTicketProjects([]);
                                startTransition(async () => {
                                  const res = await testTicketIntegrationAction(slug, t.id);
                                  if (res.ok) {
                                    setFeedback(res.message);
                                    if (res.projects.length > 0) setTicketProjects(res.projects);
                                  } else {
                                    setError(res.message);
                                  }
                                });
                              }}
                            >
                              Tester
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={pending}
                              onClick={() => loadTicketRowForEdit(t)}
                            >
                              Modifier
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              disabled={pending}
                              onClick={() => {
                                setError(null);
                                setFeedback(null);
                                startTransition(async () => {
                                  const res = await deleteTicketIntegrationAction(slug, t.id);
                                  if (res.ok) {
                                    if (editingTicketId === t.id) setEditingTicketId(null);
                                    setFeedback('Connecteur ticketing supprimé.');
                                  } else {
                                    setError(res.message);
                                  }
                                });
                              }}
                            >
                              Supprimer
                            </button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {viewer.canConfigure ? (
          <form onSubmit={onSaveTicket} style={{ display: 'grid', gap: 14 }}>
            <div className="settings-grid">
              <label className="field">
                Fournisseur de ticketing
                <select
                  name="provider"
                  value={ticketProvider}
                  onChange={(e) => selectTicketProvider(e.target.value as TicketProvider)}
                >
                  {TICKET_PROVIDERS.map((p) => (
                    <option key={p} value={p}>{TICKET_PROVIDER_META[p].label}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Nom du connecteur *
                <input
                  name="name"
                  value={ticketName}
                  onChange={(e) => setTicketName(e.target.value)}
                  required
                  placeholder="Ex. Jira SecOps, GitHub Security..."
                />
              </label>
              <label className="field">
                {TICKET_PROVIDER_META[ticketProvider].baseUrlLabel} *
                <input
                  name="baseUrl"
                  type="url"
                  value={ticketBaseUrl}
                  onChange={(e) => setTicketBaseUrl(e.target.value)}
                  required={ticketProvider === 'jira'}
                  placeholder={TICKET_PROVIDER_META[ticketProvider].baseUrlPlaceholder}
                />
              </label>
              {TICKET_PROVIDER_META[ticketProvider].needsEmail ? (
                <label className="field">
                  E-mail du compte Atlassian (Cloud)
                  <input
                    name="accountEmail"
                    type="email"
                    value={ticketEmail}
                    onChange={(e) => setTicketEmail(e.target.value)}
                    placeholder="rssi@entreprise.fr (vide si PAT Jira Server)"
                  />
                </label>
              ) : null}
              <label className="field">
                {TICKET_PROVIDER_META[ticketProvider].secretLabel}{' '}
                {editingTicketRow?.hasSecret ? '(déjà enregistré : laisser vide pour conserver)' : '*'}
                <input
                  name="secret"
                  type="password"
                  autoComplete="new-password"
                  required={!editingTicketRow?.hasSecret}
                  placeholder={editingTicketRow?.hasSecret ? '••••••••••••••••' : 'Jeton API / Personal Access Token'}
                />
              </label>
              <label className="field">
                {TICKET_PROVIDER_META[ticketProvider].projectKeyLabel} *
                <input
                  name="projectKey"
                  value={ticketProjectKey}
                  onChange={(e) => setTicketProjectKey(e.target.value)}
                  required
                  placeholder={TICKET_PROVIDER_META[ticketProvider].projectKeyPlaceholder}
                />
              </label>
              <label className="field">
                Type de ticket
                <input
                  name="issueType"
                  value={ticketIssueType}
                  onChange={(e) => setTicketIssueType(e.target.value)}
                  placeholder={TICKET_PROVIDER_META[ticketProvider].defaultIssueType}
                />
              </label>
              <label className="field">
                Labels par défaut (séparés par virgule)
                <input
                  name="defaultLabels"
                  value={ticketLabels}
                  onChange={(e) => setTicketLabels(e.target.value)}
                  placeholder="toron,grc"
                />
              </label>
            </div>

            <p className="hint" style={{ margin: 0 }}>{TICKET_PROVIDER_META[ticketProvider].description}</p>

            <label className="ent-inline-check" style={{ minHeight: 30 }}>
              <input
                type="checkbox"
                name="enabled"
                checked={ticketEnabled}
                onChange={(e) => setTicketEnabled(e.target.checked)}
              />
              <span>Activer ce connecteur dans le Plan d’action et les Workflows GRC</span>
            </label>

            <div className="settings-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending
                  ? 'Enregistrement…'
                  : editingTicketId
                    ? 'Mettre à jour le connecteur'
                    : 'Enregistrer le connecteur ticketing'}
              </button>
              {editingTicketId ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setEditingTicketId(null)}
                >
                  Annuler
                </button>
              ) : null}
            </div>
          </form>
        ) : null}
      </article>

      {/* 4. SSO d'entreprise (OIDC configurable par organisation) */}
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>SSO d’entreprise (OpenID Connect / PKCE S256)</h2>
            <p className="hint">
              Connectez directement Microsoft Entra ID, Google Workspace, Okta, Keycloak ou Authentik. Le secret client est
              chiffré AES-256-GCM en base, les jetons ID sont vérifiés par JWKS et le provisionnement JIT est optionnel.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PageGuide
              id="sso-oidc"
              label="Guide SSO & SCIM"
              title="Configurer le SSO OIDC et SCIM 2.0"
              summary="Connectez Microsoft Entra ID, Keycloak, Okta ou Google Workspace en 4 étapes."
              steps={[
                {
                  title: '1. Créer une application OIDC dans votre IdP',
                  body: 'Dans Entra ID (App Registrations), Keycloak (Clients) ou Okta, créez une application Web / Confidential Client et ajoutez l’URI de redirection exacte ci-dessous.',
                  snippet: `${infra.baseUrl}/api/auth/sso/callback`,
                },
                {
                  title: '2. Copier l’Issuer URL, Client ID et Client Secret',
                  body: 'L’Issuer URL doit exposer /.well-known/openid-configuration (ex. https://login.microsoftonline.com/<TENANT_ID>/v2.0 ou https://idp.domaine.fr/realms/entreprise).',
                },
                {
                  title: '3. Tester la découverte OIDC',
                  body: 'Enregistrez puis cliquez sur « Tester la découverte OIDC ». Toron vérifie en direct les endpoints authorization, token et JWKS de votre fournisseur.',
                },
                {
                  title: '4. Provisionnement SCIM 2.0 (facultatif)',
                  body: 'Générez un jeton Bearer SCIM plus bas puis configurez l’URL SCIM ci-dessous dans Entra ID ou Okta pour synchroniser automatiquement arrivées et départs.',
                  snippet: `${infra.baseUrl}/api/scim/v2`,
                },
              ]}
            />
            <span className={`pill ${ssoConfig?.enabled ? 'pill--ok' : infra.oidcEnabled ? 'pill--ok' : 'pill--muted'}`}>
              {ssoConfig?.enabled ? `Actif · ${ssoConfig.providerName}` : infra.oidcEnabled ? `Global · ${infra.oidcProviderName}` : 'Non configuré'}
            </span>
          </div>
        </div>

        <div className="secret-reveal">
          <span className="ds-muted" style={{ fontSize: 12 }}>URI de redirection OAuth 2.0 / OIDC à copier dans votre IdP :</span>
          <div className="secret-reveal-row">
            <code>{infra.baseUrl}/api/auth/sso/callback</code>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy('sso-cb', `${infra.baseUrl}/api/auth/sso/callback`)}>
              {copiedId === 'sso-cb' ? 'Copié' : 'Copier l’URI'}
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            setFeedback(null);
            const fd = new FormData(e.currentTarget);
            startTransition(async () => {
              const res = await saveTenantSsoAction(slug, fd);
              if (res.ok) setFeedback(res.message);
              else setError(res.message);
            });
          }}
          style={{ display: 'grid', gap: 14 }}
        >
          <div className="settings-grid">
            <label className="field">
              Fournisseur d’identité
              <select
                name="providerPreset"
                value={ssoPreset}
                disabled={!viewer.canManageMembers}
                onChange={(e) => setSsoPreset(e.target.value as SsoProviderPreset)}
              >
                {SSO_PROVIDER_PRESETS.map((p) => (
                  <option key={p} value={p}>{SSO_PRESET_META[p].label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Libellé affiché sur la page de connexion *
              <input
                name="providerName"
                defaultValue={ssoConfig?.providerName ?? SSO_PRESET_META[ssoPreset].label}
                required
                disabled={!viewer.canManageMembers}
                placeholder="Ex. SSO Meridiane (Entra ID)"
              />
            </label>
            <label className="field">
              URL d’émetteur OIDC (Issuer URL) *
              <input
                name="issuerUrl"
                value={ssoIssuer}
                onChange={(e) => setSsoIssuer(e.target.value)}
                required
                disabled={!viewer.canManageMembers}
                placeholder={SSO_PRESET_META[ssoPreset].issuerPlaceholder}
              />
            </label>
            <label className="field">
              Client ID *
              <input
                name="clientId"
                defaultValue={ssoConfig?.clientId ?? ''}
                required
                disabled={!viewer.canManageMembers}
                placeholder="Ex. 4f8c9a12-..."
              />
            </label>
            <label className="field">
              Client Secret {ssoConfig?.hasClientSecret ? '(déjà enregistré : laisser vide pour conserver)' : '*'}
              <input
                name="clientSecret"
                type="password"
                autoComplete="new-password"
                required={!ssoConfig?.hasClientSecret}
                disabled={!viewer.canManageMembers}
                placeholder={ssoConfig?.hasClientSecret ? '••••••••••••••••' : 'Secret client OIDC'}
              />
            </label>
            <label className="field">
              Domaines e-mail associés (séparés par virgule)
              <input
                name="emailDomains"
                defaultValue={ssoConfig?.emailDomains.join(', ') ?? ''}
                disabled={!viewer.canManageMembers}
                placeholder="Ex. mon-entreprise.fr, filiale.com"
              />
            </label>
            <label className="field">
              Scopes OIDC
              <input
                name="scopes"
                defaultValue={ssoConfig?.scopes ?? 'openid email profile'}
                disabled={!viewer.canManageMembers}
              />
            </label>
            <label className="field">
              Rôle par défaut (si provisionnement JIT)
              <select name="defaultRole" defaultValue={ssoConfig?.defaultRole ?? 'lecteur'} disabled={!viewer.canManageMembers}>
                {MEMBERSHIP_ROLES.filter((r) => r !== 'owner').map((r: MembershipRole) => (
                  <option key={r} value={r}>{MEMBERSHIP_ROLE_LABEL[r]}</option>
                ))}
              </select>
            </label>
          </div>

          <p className="hint" style={{ margin: 0 }}>{SSO_PRESET_META[ssoPreset].hint}</p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
            <label className="ent-inline-check" style={{ minHeight: 30 }}>
              <input type="checkbox" name="enabled" defaultChecked={ssoConfig?.enabled ?? false} disabled={!viewer.canManageMembers} />
              <span>Activer le SSO OIDC pour cette organisation</span>
            </label>
            <label className="ent-inline-check" style={{ minHeight: 30 }}>
              <input type="checkbox" name="jitProvisioning" defaultChecked={ssoConfig?.jitProvisioning ?? false} disabled={!viewer.canManageMembers} />
              <span>Création automatique des comptes à la première connexion (JIT)</span>
            </label>
          </div>

          {ssoConfig?.lastTestedAt ? (
            <p className="ds-muted" style={{ margin: 0 }}>
              Dernier test de découverte OIDC : {ssoConfig.lastTestOk ? 'Succès' : 'Échec'} ({new Date(ssoConfig.lastTestedAt).toLocaleString('fr-FR')}).
            </p>
          ) : null}

          {viewer.canManageMembers ? (
            <div className="settings-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Enregistrement…' : 'Enregistrer le SSO'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={pending || !ssoIssuer.trim()}
                onClick={() => {
                  setError(null);
                  setFeedback(null);
                  startTransition(async () => {
                    const res = await testTenantSsoAction(slug, ssoIssuer);
                    if (res.ok) setFeedback(res.message);
                    else setError(res.message);
                  });
                }}
              >
                Tester la connexion OIDC
              </button>
              {ssoConfig ? (
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    setFeedback(null);
                    startTransition(async () => {
                      const res = await deleteTenantSsoAction(slug);
                      if (res.ok) setFeedback('Configuration SSO supprimée.');
                      else setError(res.message);
                    });
                  }}
                >
                  Supprimer le SSO
                </button>
              ) : null}
            </div>
          ) : null}
        </form>
      </article>

      {/* 4. Provisionnement SCIM 2.0 (Okta / Entra ID / JumpCloud) */}
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Provisionnement SCIM 2.0 (<code className="ds-mono">/api/scim/v2/*</code>)</h2>
            <p className="hint">
              Synchronisez automatiquement l’arrivée et le départ (offboarding instantané) de vos collaborateurs
              depuis Microsoft Entra ID, Okta ou JumpCloud.
            </p>
          </div>
          <span className="pill pill--muted">
            {scimTokens.filter((t) => !t.revokedAt).length} jeton{scimTokens.filter((t) => !t.revokedAt).length > 1 ? 's' : ''} actif{scimTokens.filter((t) => !t.revokedAt).length > 1 ? 's' : ''}
          </span>
        </div>

        <div className="secret-reveal" style={{ background: 'var(--surface-2)', borderColor: 'var(--border)' }}>
          <strong style={{ color: 'var(--text)' }}>URL de base SCIM 2.0 (Tenant URL) :</strong>
          <div className="secret-reveal-row">
            <code>{`${infra.baseUrl}/api/scim/v2`}</code>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy('scim-url', `${infra.baseUrl}/api/scim/v2`)}>
              {copiedId === 'scim-url' ? 'Copié' : 'Copier'}
            </button>
          </div>
        </div>

        {newScim ? (
          <div className="secret-reveal" role="status">
            <strong>Jeton SCIM généré pour « {newScim.name} » (affiché une seule fois) :</strong>
            <div className="secret-reveal-row">
              <code>{newScim.plaintext}</code>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => copy('scim-tok', newScim.plaintext)}>
                {copiedId === 'scim-tok' ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>
        ) : null}

        {viewer.canManageMembers ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              setError(null);
              setFeedback(null);
              startTransition(async () => {
                const res = await createScimTokenAction(slug, fd);
                if (!res.ok) setError(res.message);
                else {
                  setNewScim({ plaintext: res.plaintext, name: res.name });
                  form.reset();
                }
              });
            }}
            style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}
          >
            <label className="field" style={{ flex: '1 1 260px', marginBottom: 0 }}>
              Nom du connecteur IdP *
              <input name="name" required placeholder="Ex. Microsoft Entra ID Prod, Okta Corporate..." />
            </label>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              {pending ? 'Génération…' : '+ Générer un jeton SCIM'}
            </button>
          </form>
        ) : null}

        {scimTokens.length > 0 ? (
          <div className="ds-table-card">
            <div className="ds-scroll">
              <table className="ds-table" style={{ minWidth: 560 }}>
                <thead>
                  <tr>
                    <th>Jeton</th>
                    <th style={{ width: 140 }}>Dernier usage</th>
                    <th style={{ width: 110 }}>Statut</th>
                    {viewer.canManageMembers ? <th style={{ width: 120, textAlign: 'right' }}>Action</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {scimTokens.map((t) => (
                    <tr key={t.id} style={{ cursor: 'default' }}>
                      <td>
                        <div className="ds-primary">
                          {t.name}
                          <small className="ds-mono">{t.tokenPrefix}…</small>
                        </div>
                      </td>
                      <td className="ds-mono">{t.lastUsedAt ? t.lastUsedAt.toLocaleDateString('fr-FR') : 'Jamais'}</td>
                      <td>
                        <span className={`pill ${t.revokedAt ? 'pill--muted' : 'pill--ok'}`}>
                          {t.revokedAt ? 'Révoqué' : 'Actif'}
                        </span>
                      </td>
                      {viewer.canManageMembers ? (
                        <td style={{ textAlign: 'right' }}>
                          {!t.revokedAt ? (
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              disabled={pending}
                              onClick={() => startTransition(async () => { await revokeScimTokenAction(slug, t.id); })}
                            >
                              Révoquer
                            </button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </article>

      {/* 5. Stockage objet S3 / MinIO */}
      <article className="card infra-card">
        <div className="infra-card-head">
          <strong>Stockage objet S3 / MinIO</strong>
          <span className={`pill ${infra.s3Enabled ? 'pill--ok' : 'pill--muted'}`}>
            {infra.s3Enabled ? `S3 · ${infra.s3Bucket}` : 'PostgreSQL intégré'}
          </span>
        </div>
        <p className="hint" style={{ margin: 0 }}>
          Pour externaliser de gros volumes de preuves sur MinIO, AWS S3, Scaleway ou OVH, définissez{' '}
          <code className="ds-mono">S3_ENDPOINT</code>, <code className="ds-mono">S3_BUCKET</code>,{' '}
          <code className="ds-mono">S3_ACCESS_KEY_ID</code> et <code className="ds-mono">S3_SECRET_ACCESS_KEY</code>.
        </p>
      </article>
    </>
  );
}
