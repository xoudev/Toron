'use client';

import type { PublicTrustCenterPayload } from '@toron/db';
import { useState } from 'react';

const CERT_BADGE: Record<string, string> = {
  certifie: 'pill--ok',
  conforme: 'pill--info',
  en_cours: 'pill--warn',
};

const CERT_LABEL: Record<string, string> = {
  certifie: 'Certifié / Attesté',
  conforme: 'Conforme',
  en_cours: 'En cours d’audit',
};

export function TrustPublicClient({
  center,
  token,
  grantedAccess,
  tokenInvalid,
}: {
  center: PublicTrustCenterPayload;
  token: string | null;
  grantedAccess: { requesterName: string; company: string; expiresAt: string | null } | null;
  tokenInvalid: boolean;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [reason, setReason] = useState('');
  const [ndaAccepted, setNdaAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [showNdaForm, setShowNdaForm] = useState(false);

  const brandAccent = center.brandColor || 'var(--accent)';
  const publicDocs = center.documents.filter((d) => d.classification === 'public');
  const gatedDocs = center.documents.filter((d) => d.classification !== 'public');

  async function submitNdaRequest(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setResult(null);
    try {
      const res = await fetch(`/api/trust/${center.slug}/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, company, reason, ndaAccepted }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok) {
        setResult({ ok: false, message: data.error ?? 'Impossible d’envoyer la demande.' });
      } else {
        setResult({ ok: true, message: data.message ?? 'Demande envoyée.' });
        setName('');
        setEmail('');
        setCompany('');
        setReason('');
        setNdaAccepted(false);
      }
    } catch {
      setResult({ ok: false, message: 'Erreur réseau. Réessayez.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)' }}>
      {/* Top branded header */}
      <header
        style={{
          borderBottom: '1px solid var(--border)',
          background: 'var(--surface)',
          padding: '18px clamp(16px, 5vw, 56px)',
        }}
      >
        <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {center.logoDataUrl ? (
              <img
                src={center.logoDataUrl}
                alt={center.tenantName}
                style={{ height: 34, maxWidth: 160, objectFit: 'contain' }}
              />
            ) : (
              <span
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 8,
                  background: brandAccent,
                  color: 'var(--on-accent)',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {center.tenantName.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div>
              <strong style={{ fontSize: 16, display: 'block' }}>{center.tenantName}</strong>
              <span className="ds-muted" style={{ fontSize: 12 }}>Centre de confiance & transparence sécurité</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {center.securityEmail ? (
              <a className="btn btn-ghost btn-sm" href={`mailto:${center.securityEmail}`}>
                Contacter l’équipe sécurité
              </a>
            ) : null}
            {!grantedAccess ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNdaForm((v) => !v)}>
                Accès dossier confidentiel (NDA)
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main style={{ maxWidth: 1120, margin: '0 auto', padding: '36px clamp(16px, 5vw, 56px) 72px', display: 'grid', gap: 28 }}>
        {/* NDA Status banners */}
        {grantedAccess ? (
          <div className="mut-band ent-alert--ok" role="status">
            <p style={{ margin: 0 }}>
              <strong>Accès NDA actif</strong> pour {grantedAccess.requesterName} ({grantedAccess.company}).
              {grantedAccess.expiresAt ? ` Valide jusqu’au ${new Date(grantedAccess.expiresAt).toLocaleDateString('fr-FR')}.` : ''}{' '}
              Les documents confidentiels ci-dessous sont débloqués en téléchargement PDF.
            </p>
          </div>
        ) : null}

        {tokenInvalid ? (
          <div className="mut-band ent-alert--danger" role="alert">
            <p style={{ margin: 0 }}>Ce lien d’accès NDA est invalide, révoqué ou expiré. Vous pouvez soumettre une nouvelle demande ci-dessous.</p>
          </div>
        ) : null}

        {/* Hero summary */}
        <section className="card" style={{ padding: '28px 30px', borderTop: `3px solid ${brandAccent}`, display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <span className="pill pill--ok">Vérifié en continu</span>
            {center.sector ? <span className="pill pill--muted">{center.sector}</span> : null}
            <span className="pill pill--muted">{center.controls.length} contrôles de sécurité publiés</span>
          </div>
          <h1 style={{ margin: 0, fontSize: 'clamp(24px, 3vw, 34px)', letterSpacing: '-0.025em' }}>{center.headline}</h1>
          {center.intro ? (
            <p className="ds-muted" style={{ margin: 0, fontSize: 15, lineHeight: 1.65, maxWidth: 820 }}>{center.intro}</p>
          ) : null}
        </section>

        {/* NDA Request Form (expandable or triggered) */}
        {showNdaForm && !grantedAccess ? (
          <section className="card" style={{ padding: 26, display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>Demande d’accès au dossier de sécurité sous NDA</h2>
                <p className="ds-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  Une fois approuvée par l’équipe RSSI de {center.tenantName}, vous recevrez un lien personnel temporaire.
                </p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowNdaForm(false)}>Fermer</button>
            </div>

            {result ? (
              <div className={`mut-band ${result.ok ? 'ent-alert--ok' : 'ent-alert--danger'}`} role="status">
                <p style={{ margin: 0 }}>{result.message}</p>
              </div>
            ) : null}

            <form onSubmit={submitNdaRequest} style={{ display: 'grid', gap: 14 }}>
              <div className="settings-grid">
                <label className="field">
                  Nom complet *
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Claire Laurent" />
                </label>
                <label className="field">
                  E-mail professionnel *
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="claire@client.fr" />
                </label>
                <label className="field">
                  Organisation *
                  <input required value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Ex. Groupe Client SA" />
                </label>
                <label className="field">
                  Contexte de l’évaluation
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. Due diligence fournisseur / appel d’offres" />
                </label>
              </div>

              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: 'var(--radius-m)',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  fontSize: 12.5,
                  lineHeight: 1.6,
                  maxHeight: 150,
                  overflowY: 'auto',
                }}
              >
                <strong style={{ display: 'block', marginBottom: 4 }}>Accord de confidentialité (Clickwrap NDA)</strong>
                {center.ndaText}
              </div>

              <label className="ent-inline-check">
                <input type="checkbox" checked={ndaAccepted} onChange={(e) => setNdaAccepted(e.target.checked)} required />
                <span>Je déclare accepter les termes de l’accord de confidentialité ci-dessus au nom de mon organisation.</span>
              </label>

              <div>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Envoi en cours…' : 'Signer le NDA et demander l’accès'}
                </button>
              </div>
            </form>
          </section>
        ) : null}

        {/* Certifications & Active Frameworks */}
        <section style={{ display: 'grid', gap: 14 }}>
          <h2 style={{ margin: 0, fontSize: 19 }}>Certifications & référentiels couverts</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
            {center.certifications.map((c, idx) => (
              <article key={`${c.name}-${idx}`} className="card" style={{ padding: 18, display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong>{c.name}</strong>
                  <span className={`pill ${CERT_BADGE[c.status] ?? 'pill--muted'}`}>{CERT_LABEL[c.status] ?? c.status}</span>
                </div>
                {c.scope ? <p className="ds-muted" style={{ margin: 0, fontSize: 12.5 }}>{c.scope}</p> : null}
                {c.validUntil ? <span className="ds-mono ds-muted" style={{ fontSize: 11.5 }}>Valide jusqu’au {c.validUntil}</span> : null}
              </article>
            ))}
            {center.frameworks.map((f) => (
              <article key={f.code} className="card" style={{ padding: 18, display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong>{f.name}</strong>
                  <span className="pill pill--ok">Actif</span>
                </div>
                <span className="ds-mono ds-muted" style={{ fontSize: 12 }}>{f.code} · {f.version}</span>
              </article>
            ))}
            {center.certifications.length === 0 && center.frameworks.length === 0 ? (
              <p className="ds-muted">Les référentiels suivis sont publiés dès leur activation dans le SMSI.</p>
            ) : null}
          </div>
        </section>

        {/* Documents Library */}
        <section style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 19 }}>Bibliothèque documentaire & rapports</h2>
            {gatedDocs.length > 0 && !grantedAccess ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowNdaForm(true)}>
                Débloquer {gatedDocs.length} document{gatedDocs.length > 1 ? 's' : ''} sous NDA
              </button>
            ) : null}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
            {[...publicDocs, ...gatedDocs].map((doc) => {
              const isPublic = doc.classification === 'public';
              const canDownload = isPublic || Boolean(token);
              const href = `/confiance/${center.slug}/document/${doc.versionId}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
              return (
                <article key={doc.id} className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                  <div style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="ds-chip">{doc.type.toUpperCase()}</span>
                      <span className={`pill ${isPublic ? 'pill--ok' : 'pill--warn'}`}>
                        {isPublic ? 'Accès public' : 'Sous NDA'}
                      </span>
                    </div>
                    <strong style={{ fontSize: 15 }}>{doc.title}</strong>
                    <span className="ds-muted ds-mono" style={{ fontSize: 11.5 }}>
                      Version {doc.semver}{doc.publishedAt ? ` · publié le ${new Date(doc.publishedAt).toLocaleDateString('fr-FR')}` : ''}
                    </span>
                  </div>
                  <div>
                    {canDownload ? (
                      <a className="btn btn-primary btn-sm" href={href}>
                        Télécharger PDF
                      </a>
                    ) : (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowNdaForm(true)}>
                        Demander l’accès NDA
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
            {center.documents.length === 0 ? (
              <p className="ds-muted">Aucun document public ou NDA n’est encore publié pour ce portail.</p>
            ) : null}
          </div>
        </section>

        {/* Controls & Subprocessors two-column */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
          {center.controls.length > 0 ? (
            <section className="card" style={{ padding: 22, display: 'grid', gap: 12, alignContent: 'start' }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>Mesures & contrôles de sécurité ({center.controls.length})</h2>
              <div style={{ display: 'grid', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
                {center.controls.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-s)',
                      background: 'var(--surface-2)',
                    }}
                  >
                    <span style={{ fontSize: 13 }}>{c.title}</span>
                    <span className="pill pill--ok" style={{ flexShrink: 0 }}>En place</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {center.subprocessors.length > 0 ? (
            <section className="card" style={{ padding: 22, display: 'grid', gap: 12, alignContent: 'start' }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>Sous-traitants critiques & hébergeurs ({center.subprocessors.length})</h2>
              <div style={{ display: 'grid', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
                {center.subprocessors.map((s, idx) => (
                  <div
                    key={`${s.name}-${idx}`}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-s)',
                      background: 'var(--surface-2)',
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: 13, display: 'block' }}>{s.name}</strong>
                      {s.service ? <span className="ds-muted" style={{ fontSize: 12 }}>{s.service}</span> : null}
                    </div>
                    <span className="pill pill--muted" style={{ textTransform: 'capitalize' }}>{s.tier}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* FAQ */}
        {center.faq.length > 0 ? (
          <section className="card" style={{ padding: 24, display: 'grid', gap: 14 }}>
            <h2 style={{ margin: 0, fontSize: 19 }}>Questions fréquentes sécurité</h2>
            <div style={{ display: 'grid', gap: 10 }}>
              {center.faq.map((f, idx) => (
                <details
                  key={idx}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 'var(--radius-m)',
                    border: '1px solid var(--border)',
                    background: 'var(--surface-2)',
                  }}
                >
                  <summary style={{ fontWeight: 600, cursor: 'pointer' }}>{f.question}</summary>
                  <p className="ds-muted" style={{ margin: '10px 0 0', lineHeight: 1.6 }}>{f.answer}</p>
                </details>
              ))}
            </div>
          </section>
        ) : null}

        <footer style={{ borderTop: '1px solid var(--border)', paddingTop: 18, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, fontSize: 12 }} className="ds-muted">
          <span>{center.legalMention || `© ${new Date().getFullYear()} ${center.tenantName}`}</span>
          <span>Portail de confiance propulsé par Toron (auto-hébergé)</span>
        </footer>
      </main>
    </div>
  );
}
