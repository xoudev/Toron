'use client';

import {
  API_KEY_SCOPES,
  API_KEY_SCOPE_LABEL,
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABEL,
  type ApiKeyScope,
  type WebhookEvent,
} from '@toron/core';
import type { ApiKeyRow, WebhookRow } from '@toron/db';
import { useState, useTransition } from 'react';

import { copyToClipboard } from '@/lib/clipboard';

import {
  createApiKeyAction,
  createWebhookAction,
  deleteWebhookAction,
  revokeApiKeyAction,
  testWebhookAction,
  toggleWebhookAction,
} from './integrations-actions';
import type { Viewer } from './parametres-client';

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
  webhooks,
  infra,
}: {
  slug: string;
  viewer: Viewer;
  apiKeys: ApiKeyRow[];
  webhooks: WebhookRow[];
  infra: InfraIntegrationsStatus;
}) {
  const [newKey, setNewKey] = useState<{ plaintext: string; name: string } | null>(null);
  const [newHookSecret, setNewHookSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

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

  async function copy(text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {error ? <div className="mut-band" style={{ borderColor: '#ff5d73' }}><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band"><p>{feedback}</p></div> : null}

      {/* 1. Clés API REST v1 */}
      <section className="card" style={{ display: 'grid', gap: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Clés API REST (`/api/v1/*`)</h2>
          <p className="sub" style={{ margin: '4px 0 0' }}>
            Automatisez la collecte de preuves (CI/CD, cloud), l’import de vulnérabilités (Trivy, Nuclei, Qualys),
            la création d’incidents (SIEM/SOAR) ou la synchronisation Jira/GitLab. Les clés sont hachées SHA-256 en base.
          </p>
        </div>

        {newKey ? (
          <div className="mut-band" style={{ borderColor: 'var(--accent)', display: 'grid', gap: 8 }}>
            <strong>Clé API générée pour « {newKey.name} » (affichée une seule fois) :</strong>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <code style={{ padding: '6px 10px', background: 'var(--bg)', borderRadius: 6, wordBreak: 'break-all' }}>
                {newKey.plaintext}
              </code>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => copy(newKey.plaintext)}>
                {copied ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>
        ) : null}

        {viewer.canConfigure ? (
          <form onSubmit={onCreateKey} style={{ display: 'grid', gap: 10 }}>
            <label className="field">
              <span>Nom de l’intégration *</span>
              <input name="name" className="input" required placeholder="Ex. GitHub Actions CI, SIEM Wazuh, Scanner Trivy..." />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 6 }}>
              {API_KEY_SCOPES.map((s: ApiKeyScope) => (
                <label key={s} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                  <input type="checkbox" name="scopes" value={s} defaultChecked={s === 'read:all'} />
                  <span><code>{s}</code> · {API_KEY_SCOPE_LABEL[s]}</span>
                </label>
              ))}
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Création...' : '+ Générer une clé API'}
              </button>
            </div>
          </form>
        ) : null}

        {apiKeys.length > 0 ? (
          <table className="table">
            <thead>
              <tr>
                <th>Nom & préfixe</th>
                <th>Permissions</th>
                <th>Dernier usage</th>
                <th>Statut</th>
                {viewer.canConfigure ? <th style={{ textAlign: 'right' }}>Action</th> : null}
              </tr>
            </thead>
            <tbody>
              {apiKeys.map((k) => (
                <tr key={k.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{k.name}</div>
                    <code style={{ fontSize: 12 }}>{k.keyPrefix}…</code>
                  </td>
                  <td style={{ fontSize: 12 }}>{k.scopes.join(', ')}</td>
                  <td style={{ fontSize: 12 }}>{k.lastUsedAt ? k.lastUsedAt.toLocaleDateString('fr-FR') : 'Jamais'}</td>
                  <td><span className="badge">{k.revokedAt ? 'Révoquée' : 'Active'}</span></td>
                  {viewer.canConfigure ? (
                    <td style={{ textAlign: 'right' }}>
                      {!k.revokedAt ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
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
        ) : null}

        <details>
          <summary style={{ cursor: 'pointer', fontSize: 13 }}>Exemples d’appels API (`curl`)</summary>
          <pre style={{ marginTop: 8, padding: 12, borderRadius: 8, background: 'var(--bg)', overflowX: 'auto', fontSize: 12 }}>
{`# État global conformité / risques / vulnérabilités
curl -H "Authorization: Bearer trn_live_VOTRE_CLE" ${infra.baseUrl}/api/v1/status

# Pousser une vulnérabilité depuis un scanner CI/CD
curl -X POST -H "Authorization: Bearer trn_live_VOTRE_CLE" -H "Content-Type: application/json" \\
  -d '{"title":"CVE-2026-1234 OpenSSL","source":"scan","cvssScore":8.1,"cveId":"CVE-2026-1234"}' \\
  ${infra.baseUrl}/api/v1/vulnerabilities`}
          </pre>
        </details>
      </section>

      {/* 2. Webhooks sortants */}
      <section className="card" style={{ display: 'grid', gap: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Webhooks sortants signés (HMAC-SHA256)</h2>
          <p className="sub" style={{ margin: '4px 0 0' }}>
            Notifiez Slack, Microsoft Teams, Jira, ServiceNow ou votre SIEM à chaque incident, vulnérabilité critique,
            demande DSAR ou publication de politique. Signature vérifiable dans l’en-tête <code>X-Toron-Signature-256</code>.
          </p>
        </div>

        {newHookSecret ? (
          <div className="mut-band" style={{ borderColor: 'var(--accent)', display: 'grid', gap: 6 }}>
            <strong>Secret de signature HMAC du webhook créé :</strong>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <code>{newHookSecret}</code>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(newHookSecret)}>Copier</button>
            </div>
          </div>
        ) : null}

        {viewer.canConfigure ? (
          <form onSubmit={onCreateWebhook} style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <label className="field">
                <span>Nom du webhook *</span>
                <input name="name" className="input" required placeholder="Ex. Alerte Slack RSSI / Jira SecOps" />
              </label>
              <label className="field">
                <span>URL cible (HTTPS) *</span>
                <input name="url" type="url" className="input" required placeholder="https://hooks.exemple.fr/toron" />
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6 }}>
              {WEBHOOK_EVENTS.filter((e) => e !== 'webhook.test').map((ev: WebhookEvent) => (
                <label key={ev} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                  <input type="checkbox" name="events" value={ev} defaultChecked={ev === 'incident.created' || ev === 'vulnerability.critical'} />
                  <span>{WEBHOOK_EVENT_LABEL[ev]}</span>
                </label>
              ))}
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Enregistrement...' : '+ Ajouter un webhook'}
              </button>
            </div>
          </form>
        ) : null}

        {webhooks.length > 0 ? (
          <table className="table">
            <thead>
              <tr>
                <th>Webhook & cible</th>
                <th>Événements</th>
                <th>Dernière livraison</th>
                {viewer.canConfigure ? <th style={{ textAlign: 'right' }}>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {webhooks.map((w) => (
                <tr key={w.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{w.name} {!w.active ? <span className="badge">Inactif</span> : null}</div>
                    <div className="sub" style={{ fontSize: 12, wordBreak: 'break-all' }}>{w.url}</div>
                  </td>
                  <td style={{ fontSize: 12 }}>{w.events.join(', ')}</td>
                  <td style={{ fontSize: 12 }}>
                    {w.lastDeliveredAt
                      ? `${w.lastOk ? 'OK' : 'Échec'} (HTTP ${w.lastStatus ?? '—'})`
                      : 'Jamais envoyé'}
                  </td>
                  {viewer.canConfigure ? (
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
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
                          className="btn btn-ghost btn-sm"
                          disabled={pending}
                          onClick={() => startTransition(async () => { await deleteWebhookAction(slug, w.id); })}
                        >
                          ×
                        </button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>

      {/* 3. SSO OIDC & Stockage objet S3 / MinIO */}
      <section className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
        <div>
          <h3 style={{ margin: '0 0 6px', fontSize: 15 }}>SSO d’entreprise (OIDC)</h3>
          <p className="sub" style={{ margin: '0 0 8px', fontSize: 13 }}>
            Statut : <b>{infra.oidcEnabled ? `Actif (${infra.oidcProviderName})` : 'Non configuré (connexion e-mail + TOTP)'}</b>
          </p>
          <p className="sub" style={{ margin: 0, fontSize: 12 }}>
            Compatible Microsoft Entra ID, Keycloak, Okta, Authentik et Google Workspace. Renseignez{' '}
            <code>OIDC_ISSUER_URL</code>, <code>OIDC_CLIENT_ID</code>, <code>OIDC_CLIENT_SECRET</code> dans{' '}
            <code>infra/.env.selfhost</code>. URL de redirection : <code>{infra.baseUrl}/api/auth/sso/callback</code>.
          </p>
        </div>
        <div>
          <h3 style={{ margin: '0 0 6px', fontSize: 15 }}>Stockage objet S3 / MinIO</h3>
          <p className="sub" style={{ margin: '0 0 8px', fontSize: 13 }}>
            Statut : <b>{infra.s3Enabled ? `Actif (bucket ${infra.s3Bucket})` : 'PostgreSQL intégré (bytea)'}</b>
          </p>
          <p className="sub" style={{ margin: 0, fontSize: 12 }}>
            Pour externaliser de gros volumes de preuves sur MinIO, AWS S3, Scaleway ou OVH, définissez{' '}
            <code>S3_ENDPOINT</code>, <code>S3_BUCKET</code>, <code>S3_ACCESS_KEY_ID</code> et <code>S3_SECRET_ACCESS_KEY</code>.
          </p>
        </div>
      </section>
    </div>
  );
}
