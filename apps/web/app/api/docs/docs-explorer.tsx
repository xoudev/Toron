'use client';

import { useMemo, useState } from 'react';

import { copyToClipboard } from '@/lib/clipboard';
import type { OpenApiEndpointSummary } from '@/lib/openapi-spec';

const METHOD_COLOR: Record<OpenApiEndpointSummary['method'], string> = {
  GET: 'pill--ok',
  POST: 'pill--info',
  PUT: 'pill--warn',
  PATCH: 'pill--warn',
  DELETE: 'pill--danger',
};

export function DocsExplorer({
  baseUrl,
  endpoints,
}: {
  baseUrl: string;
  endpoints: OpenApiEndpointSummary[];
}) {
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('Tous');
  const [token, setToken] = useState('');
  const [selected, setSelected] = useState<OpenApiEndpointSummary>(endpoints[0]!);
  const [liveStatus, setLiveStatus] = useState<{ status: number; body: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(false);

  const tags = useMemo(() => ['Tous', ...Array.from(new Set(endpoints.map((e) => e.tag)))], [endpoints]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return endpoints.filter((e) => {
      if (tag !== 'Tous' && e.tag !== tag) return false;
      if (!q) return true;
      return `${e.method} ${e.path} ${e.summary} ${e.description}`.toLowerCase().includes(q);
    });
  }, [endpoints, query, tag]);

  const curlCmd = useMemo(() => {
    const url = `${baseUrl}${selected.path.replace('{id}', '<USER_UUID>')}`;
    const lines = [`curl -X ${selected.method} "${url}"`];
    if (selected.auth.startsWith('Bearer')) {
      const placeholder = selected.auth.includes('SCIM') ? 'trn_scim_VOTRE_JETON' : 'trn_live_VOTRE_CLE';
      lines.push(`  -H "Authorization: Bearer ${token.trim() || placeholder}"`);
    }
    if (selected.sampleBody) {
      lines.push('  -H "Content-Type: application/json"');
      lines.push(`  -d '${JSON.stringify(selected.sampleBody)}'`);
    }
    return lines.join(' \\\n');
  }, [baseUrl, selected, token]);

  async function runLiveGet() {
    if (selected.method !== 'GET' || selected.path.includes('{')) return;
    setTesting(true);
    setLiveStatus(null);
    try {
      const headers: Record<string, string> = {};
      if (token.trim()) headers['Authorization'] = `Bearer ${token.trim()}`;
      const res = await fetch(selected.path, { headers });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Keep plain text (e.g. Prometheus /api/metrics)
      }
      setLiveStatus({ status: res.status, body: formatted.slice(0, 6000) });
    } catch (err) {
      setLiveStatus({ status: 0, body: err instanceof Error ? err.message : 'Erreur réseau' });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)', padding: '32px clamp(16px, 4vw, 48px)' }}>
      <div style={{ maxWidth: 1240, margin: '0 auto', display: 'grid', gap: 24 }}>
        <header
          className="card"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            padding: '22px 26px',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              <span className="pill pill--ok">OpenAPI 3.1.0</span>
              <span className="pill pill--muted">Auto-hébergé (zéro CDN externe)</span>
              <span className="pill pill--info">Rate-limit 120 req/min</span>
            </div>
            <h1 style={{ margin: 0, fontSize: 26, letterSpacing: '-0.02em' }}>Documentation API & SCIM 2.0 Toron</h1>
            <p className="ds-muted" style={{ margin: '6px 0 0' }}>
              Explorez les endpoints REST v1, le provisionnement SCIM 2.0 (Okta / Entra ID) et les sondes Kubernetes/Prometheus.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <a className="btn btn-ghost btn-sm" href="/api/openapi.json" target="_blank" rel="noreferrer">
              Télécharger openapi.json
            </a>
            <a className="btn btn-primary btn-sm" href="/">
              Retour à Toron
            </a>
          </div>
        </header>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 420px) minmax(0, 1fr)', gap: 20, alignItems: 'start' }}>
          {/* Left endpoint catalog */}
          <aside className="card" style={{ padding: 18, display: 'grid', gap: 14 }}>
            <input
              type="search"
              placeholder="Filtrer un endpoint (ex. scim, health, vulnerabilities)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {tags.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={tag === t ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
                  onClick={() => setTag(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gap: 6, maxHeight: '62vh', overflowY: 'auto' }}>
              {filtered.map((ep) => {
                const isSelected = ep.method === selected.method && ep.path === selected.path;
                return (
                  <button
                    key={`${ep.method}-${ep.path}`}
                    type="button"
                    onClick={() => {
                      setSelected(ep);
                      setLiveStatus(null);
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-m)',
                      border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border)'}`,
                      background: isSelected ? 'var(--surface-2)' : 'transparent',
                      cursor: 'pointer',
                      display: 'grid',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className={`pill ${METHOD_COLOR[ep.method]}`} style={{ fontSize: 10.5, minWidth: 52, justifyContent: 'center' }}>
                        {ep.method}
                      </span>
                      <code className="ds-mono" style={{ fontSize: 12, color: 'var(--text)' }}>{ep.path}</code>
                    </div>
                    <span className="ds-muted" style={{ fontSize: 12 }}>{ep.summary}</span>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right detail + live tester */}
          <section className="card" style={{ padding: 24, display: 'grid', gap: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className={`pill ${METHOD_COLOR[selected.method]}`}>{selected.method}</span>
                <code className="ds-mono" style={{ fontSize: 15, fontWeight: 600 }}>{selected.path}</code>
              </div>
              <span className="pill pill--muted">{selected.auth}</span>
            </div>

            <div>
              <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{selected.summary}</h2>
              <p className="ds-muted" style={{ margin: 0, lineHeight: 1.6 }}>{selected.description}</p>
            </div>

            {selected.auth.startsWith('Bearer') ? (
              <label className="field" style={{ marginBottom: 0 }}>
                Jeton Bearer pour tester en direct (facultatif, reste dans votre navigateur)
                <input
                  type="password"
                  placeholder={selected.auth.includes('SCIM') ? 'trn_scim_...' : 'trn_live_...'}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
            ) : null}

            <div style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="drawer-section-label">Exemple cURL prêt à copier</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    const ok = await copyToClipboard(curlCmd);
                    if (ok) {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }
                  }}
                >
                  {copied ? 'Copié' : 'Copier cURL'}
                </button>
              </div>
              <pre
                className="ds-mono"
                style={{
                  margin: 0,
                  padding: '14px 16px',
                  borderRadius: 'var(--radius-m)',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  overflowX: 'auto',
                  fontSize: 12,
                  lineHeight: 1.6,
                }}
              >
                {curlCmd}
              </pre>
            </div>

            {selected.sampleBody ? (
              <div style={{ display: 'grid', gap: 8 }}>
                <span className="drawer-section-label">Exemple de corps JSON</span>
                <pre
                  className="ds-mono"
                  style={{
                    margin: 0,
                    padding: '14px 16px',
                    borderRadius: 'var(--radius-m)',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    overflowX: 'auto',
                    fontSize: 12,
                    lineHeight: 1.55,
                  }}
                >
                  {JSON.stringify(selected.sampleBody, null, 2)}
                </pre>
              </div>
            ) : null}

            {selected.method === 'GET' && !selected.path.includes('{') ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <div>
                  <button type="button" className="btn btn-primary btn-sm" disabled={testing} onClick={runLiveGet}>
                    {testing ? 'Exécution en cours…' : `Exécuter GET ${selected.path}`}
                  </button>
                </div>
                {liveStatus ? (
                  <div style={{ display: 'grid', gap: 6 }}>
                    <span className={`pill ${liveStatus.status >= 200 && liveStatus.status < 300 ? 'pill--ok' : 'pill--danger'}`} style={{ width: 'fit-content' }}>
                      HTTP {liveStatus.status}
                    </span>
                    <pre
                      className="ds-mono"
                      style={{
                        margin: 0,
                        padding: '14px 16px',
                        borderRadius: 'var(--radius-m)',
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border)',
                        overflowX: 'auto',
                        maxHeight: 340,
                        fontSize: 12,
                      }}
                    >
                      {liveStatus.body}
                    </pre>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
