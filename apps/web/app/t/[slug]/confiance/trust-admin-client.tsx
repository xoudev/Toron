'use client';

import type { TrustCertification, TrustFaqItem } from '@toron/core';
import type { TrustAccessRequestRow, TrustCenterConfigRow } from '@toron/db';
import { useState, useTransition } from 'react';

import { copyToClipboard } from '@/lib/clipboard';

import { reviewTrustRequestAction, saveTrustCenterAction } from './trust-actions';

const STATUS_META: Record<TrustAccessRequestRow['status'], { label: string; cls: string }> = {
  en_attente: { label: 'En attente', cls: 'pill--warn' },
  approuvee: { label: 'Approuvée', cls: 'pill--ok' },
  refusee: { label: 'Refusée', cls: 'pill--danger' },
  revoquee: { label: 'Révoquée', cls: 'pill--muted' },
};

export function TrustAdminClient({
  slug,
  publicUrl,
  canConfigure,
  initialConfig,
  requests,
}: {
  slug: string;
  publicUrl: string;
  canConfigure: boolean;
  initialConfig: TrustCenterConfigRow;
  requests: TrustAccessRequestRow[];
}) {
  const [enabled, setEnabled] = useState(initialConfig.enabled);
  const [headline, setHeadline] = useState(initialConfig.headline);
  const [intro, setIntro] = useState(initialConfig.intro);
  const [securityEmail, setSecurityEmail] = useState(initialConfig.securityEmail ?? '');
  const [ndaText, setNdaText] = useState(initialConfig.ndaText);
  const [subprocessorsVisible, setSubprocessorsVisible] = useState(initialConfig.subprocessorsVisible);
  const [controlsVisible, setControlsVisible] = useState(initialConfig.controlsVisible);
  const [certs, setCerts] = useState<TrustCertification[]>(
    initialConfig.certifications.length > 0
      ? initialConfig.certifications
      : [{ id: 'cert-1', name: 'ISO/IEC 27001:2022', status: 'en_cours', issuer: 'Organisme accrédité', validUntil: '', scope: 'Système d’information & opérations' }],
  );
  const [faq, setFaq] = useState<TrustFaqItem[]>(
    initialConfig.faq.length > 0
      ? initialConfig.faq
      : [
          {
            id: 'faq-1',
            question: 'Où sont hébergées les données clients ?',
            answer: 'Toutes les données sont hébergées exclusivement en Union européenne avec chiffrement au repos (AES-256) et en transit (TLS 1.3).',
          },
        ],
  );
  const [approvedLink, setApprovedLink] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function copy(id: string, text: string) {
    if (await copyToClipboard(text)) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    }
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await saveTrustCenterAction(slug, {
        enabled,
        headline,
        intro,
        securityEmail,
        ndaText,
        subprocessorsVisible,
        controlsVisible,
        certifications: certs,
        faq,
      });
      if (!res.ok) setError(res.message);
      else setFeedback('Configuration du centre de confiance enregistrée.');
    });
  }

  const pendingCount = requests.filter((r) => r.status === 'en_attente').length;

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {error ? (
        <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div>
      ) : null}
      {feedback ? (
        <div className="mut-band ent-alert--ok" role="status"><p>{feedback}</p></div>
      ) : null}

      {/* Public link banner */}
      <article className="card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
        <div style={{ display: 'grid', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong>Adresse publique du Centre de confiance</strong>
            <span className={`pill ${enabled ? 'pill--ok' : 'pill--muted'}`}>{enabled ? 'Publié' : 'Hors ligne'}</span>
          </div>
          <code className="ds-mono ds-muted" style={{ fontSize: 12.5 }}>{publicUrl}</code>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy('public-url', publicUrl)}>
            {copiedId === 'public-url' ? 'Lien copié' : 'Copier le lien'}
          </button>
          {enabled ? (
            <a className="btn btn-primary btn-sm" href={`/confiance/${slug}`} target="_blank" rel="noreferrer">
              Prévisualiser
            </a>
          ) : null}
        </div>
      </article>

      {/* Incoming NDA Requests */}
      <article className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Demandes d’accès sous NDA ({requests.length})</h2>
            <p className="hint">
              Chaque prospect signe votre NDA (empreinte SHA-256 archivée). En approuvant, Toron génère un lien temporaire
              (30 jours) ouvrant le téléchargement PDF des documents marqués « Confidentiel ».
            </p>
          </div>
          <span className={`pill ${pendingCount > 0 ? 'pill--warn' : 'pill--muted'}`}>
            {pendingCount} en attente
          </span>
        </div>

        {approvedLink ? (
          <div className="secret-reveal" role="status">
            <strong>Lien d’accès NDA généré (valide 30 jours, affiché une seule fois) :</strong>
            <div className="secret-reveal-row">
              <code>{approvedLink}</code>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => copy('nda-link', approvedLink)}>
                {copiedId === 'nda-link' ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>
        ) : null}

        {requests.length > 0 ? (
          <div className="ds-table-card">
            <div className="ds-scroll">
              <table className="ds-table" style={{ minWidth: 740 }}>
                <thead>
                  <tr>
                    <th>Demandeur & société</th>
                    <th>Motif</th>
                    <th style={{ width: 125 }}>NDA signé le</th>
                    <th style={{ width: 115 }}>Statut</th>
                    {canConfigure ? <th style={{ width: 230, textAlign: 'right' }}>Décision</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => {
                    const st = STATUS_META[r.status];
                    return (
                      <tr key={r.id} style={{ cursor: 'default' }}>
                        <td>
                          <div className="ds-primary">
                            {r.requesterName} · {r.company}
                            <small className="ds-mono">{r.requesterEmail}</small>
                          </div>
                        </td>
                        <td className="ds-muted">{r.reason || '-'}</td>
                        <td className="ds-mono">{new Date(r.ndaAcceptedAt).toLocaleDateString('fr-FR')}</td>
                        <td><span className={`pill ${st.cls}`}>{st.label}</span></td>
                        {canConfigure ? (
                          <td style={{ textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: 6 }}>
                              {r.status === 'en_attente' ? (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={pending}
                                    onClick={() => startTransition(async () => {
                                      const res = await reviewTrustRequestAction(slug, r.id, 'approuvee', 30);
                                      if (res.ok && res.accessUrl) setApprovedLink(res.accessUrl);
                                    })}
                                  >
                                    Approuver
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-danger-ghost btn-sm"
                                    disabled={pending}
                                    onClick={() => startTransition(async () => { await reviewTrustRequestAction(slug, r.id, 'refusee'); })}
                                  >
                                    Refuser
                                  </button>
                                </>
                              ) : r.status === 'approuvee' ? (
                                <button
                                  type="button"
                                  className="btn btn-danger-ghost btn-sm"
                                  disabled={pending}
                                  onClick={() => startTransition(async () => { await reviewTrustRequestAction(slug, r.id, 'revoquee'); })}
                                >
                                  Révoquer l’accès
                                </button>
                              ) : null}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <p className="ds-muted" style={{ margin: 0 }}>Aucune demande NDA reçue pour le moment.</p>
        )}
      </article>

      {/* Configuration form */}
      <form onSubmit={handleSave} className="card settings-card">
        <div className="settings-card-head">
          <div>
            <h2>Configuration & contenu du portail</h2>
            <p className="hint">
              Le logo et la couleur d’accent proviennent automatiquement de Paramètres &gt; Organisation.
              Les documents publiés avec la classification « Public » sont directement accessibles ; ceux en « Confidentiel » exigent un NDA approuvé.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20 }}>
          <label className="ent-inline-check">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={!canConfigure} />
            <span>Activer le portail public <code className="ds-mono">/confiance/{slug}</code></span>
          </label>
          <label className="ent-inline-check">
            <input type="checkbox" checked={controlsVisible} onChange={(e) => setControlsVisible(e.target.checked)} disabled={!canConfigure} />
            <span>Afficher les contrôles de sécurité actifs</span>
          </label>
          <label className="ent-inline-check">
            <input type="checkbox" checked={subprocessorsVisible} onChange={(e) => setSubprocessorsVisible(e.target.checked)} disabled={!canConfigure} />
            <span>Afficher la liste des sous-traitants critiques</span>
          </label>
        </div>

        <div className="settings-grid">
          <label className="field">
            Titre principal *
            <input value={headline} onChange={(e) => setHeadline(e.target.value)} required disabled={!canConfigure} />
          </label>
          <label className="field">
            E-mail de contact sécurité
            <input type="email" value={securityEmail} onChange={(e) => setSecurityEmail(e.target.value)} placeholder="security@entreprise.fr" disabled={!canConfigure} />
          </label>
        </div>

        <label className="field">
          Message d’introduction
          <textarea rows={2} value={intro} onChange={(e) => setIntro(e.target.value)} disabled={!canConfigure} />
        </label>

        <label className="field">
          Texte de l’accord de confidentialité (Clickwrap NDA)
          <textarea rows={3} value={ndaText} onChange={(e) => setNdaText(e.target.value)} disabled={!canConfigure} />
        </label>

        {/* Certifications editor */}
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="drawer-section-label">Certifications & attestations affichées</span>
            {canConfigure ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCerts((prev) => [...prev, { id: `cert-${Date.now()}`, name: '', status: 'en_cours', issuer: '', validUntil: '', scope: '' }])}
              >
                + Ajouter une certification
              </button>
            ) : null}
          </div>
          {certs.map((c, idx) => (
            <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1.2fr 160px 1.4fr auto', gap: 8, alignItems: 'center' }}>
              <input
                placeholder="Ex. SOC 2 Type II, ISO 27001, HDS"
                value={c.name}
                disabled={!canConfigure}
                onChange={(e) => setCerts((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
              />
              <select
                value={c.status}
                disabled={!canConfigure}
                onChange={(e) => setCerts((prev) => prev.map((x, i) => (i === idx ? { ...x, status: e.target.value as TrustCertification['status'] } : x)))}
              >
                <option value="certifie">Certifié</option>
                <option value="conforme">Conforme</option>
                <option value="en_cours">En cours</option>
              </select>
              <input
                placeholder="Périmètre / organisme"
                value={c.scope ?? ''}
                disabled={!canConfigure}
                onChange={(e) => setCerts((prev) => prev.map((x, i) => (i === idx ? { ...x, scope: e.target.value } : x)))}
              />
              {canConfigure ? (
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  onClick={() => setCerts((prev) => prev.filter((_, i) => i !== idx))}
                >
                  Retirer
                </button>
              ) : null}
            </div>
          ))}
        </div>

        {/* FAQ editor */}
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="drawer-section-label">FAQ sécurité publique</span>
            {canConfigure ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setFaq((prev) => [...prev, { id: `faq-${Date.now()}`, question: '', answer: '' }])}
              >
                + Ajouter une question
              </button>
            ) : null}
          </div>
          {faq.map((item, idx) => (
            <div key={idx} style={{ display: 'grid', gap: 8, padding: 12, borderRadius: 'var(--radius-m)', border: '1px solid var(--border)', background: 'var(--surface-2)' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  style={{ flex: 1 }}
                  placeholder="Question fréquente"
                  value={item.question}
                  disabled={!canConfigure}
                  onChange={(e) => setFaq((prev) => prev.map((x, i) => (i === idx ? { ...x, question: e.target.value } : x)))}
                />
                {canConfigure ? (
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-sm"
                    onClick={() => setFaq((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    Retirer
                  </button>
                ) : null}
              </div>
              <textarea
                rows={2}
                placeholder="Réponse approuvée"
                value={item.answer}
                disabled={!canConfigure}
                onChange={(e) => setFaq((prev) => prev.map((x, i) => (i === idx ? { ...x, answer: e.target.value } : x)))}
              />
            </div>
          ))}
        </div>

        {canConfigure ? (
          <div className="settings-actions" style={{ justifyContent: 'flex-start' }}>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? 'Enregistrement…' : 'Enregistrer le centre de confiance'}
            </button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
