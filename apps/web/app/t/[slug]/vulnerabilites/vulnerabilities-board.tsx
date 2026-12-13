'use client';

import {
  VULNERABILITY_SEVERITIES,
  VULNERABILITY_SEVERITY_LABEL,
  VULNERABILITY_SOURCES,
  VULNERABILITY_SOURCE_LABEL,
  VULNERABILITY_STATUSES,
  VULNERABILITY_STATUS_LABEL,
  isVulnerabilityOpen,
  vulnerabilitySlaState,
  type VulnerabilitySeverity,
  type VulnerabilitySource,
  type VulnerabilityStatus,
} from '@toron/core';
import type { VulnerabilityRow } from '@toron/db';
import { useMemo, useState, useTransition } from 'react';

import {
  createActionFromVulnerability,
  createVulnerabilityAction,
  deleteVulnerabilityAction,
  updateVulnerabilityStatusAction,
} from './actions';

interface OptionItem {
  id: string;
  label: string;
}

const SEVERITY_STYLE: Record<VulnerabilitySeverity, { color: string; bg: string }> = {
  critique: { color: '#ff5d73', bg: 'rgba(255, 93, 115, 0.14)' },
  elevee: { color: '#ffb020', bg: 'rgba(255, 176, 32, 0.14)' },
  moyenne: { color: '#d4f34a', bg: 'rgba(212, 243, 74, 0.12)' },
  faible: { color: '#8ea4c8', bg: 'rgba(142, 164, 200, 0.14)' },
  info: { color: '#9ca3af', bg: 'rgba(156, 163, 175, 0.12)' },
};

export function VulnerabilitiesBoard({
  slug,
  today,
  canManage,
  rows,
  assets,
  risks,
  members,
}: {
  slug: string;
  today: string;
  canManage: boolean;
  rows: VulnerabilityRow[];
  assets: OptionItem[];
  risks: OptionItem[];
  members: { id: string; name: string }[];
}) {
  const [showForm, setShowForm] = useState(false);
  const [filterSeverity, setFilterSeverity] = useState<string>('toutes');
  const [filterStatus, setFilterStatus] = useState<string>('ouvertes');
  const [query, setQuery] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterStatus === 'ouvertes' && !isVulnerabilityOpen(r.status)) return false;
      if (filterStatus !== 'tous' && filterStatus !== 'ouvertes' && r.status !== filterStatus) return false;
      if (filterSeverity !== 'toutes' && r.severity !== filterSeverity) return false;
      if (q) {
        const hay = `${r.title} ${r.cveId ?? ''} ${r.campaignName ?? ''} ${r.affectedAssetName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, filterSeverity, filterStatus, query]);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await createVulnerabilityAction(slug, fd);
      if (!res.ok) {
        setError(res.message);
      } else {
        form.reset();
        setShowForm(false);
        setFeedback('Vulnérabilité enregistrée avec son échéance SLA.');
      }
    });
  }

  function transitionStatus(id: string, status: VulnerabilityStatus) {
    setError(null);
    startTransition(async () => {
      const res = await updateVulnerabilityStatusAction(slug, { id, status });
      if (!res.ok) setError(res.message);
    });
  }

  function convertToAction(row: VulnerabilityRow) {
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await createActionFromVulnerability(slug, {
        vulnerabilityId: row.id,
        title: row.title,
        severity: row.severity,
        dueDate: row.dueDate,
        ownerUserId: row.ownerUserId,
      });
      if (!res.ok) setError(res.message);
      else setFeedback('Action corrective créée dans le Plan d’action et reliée à cette vulnérabilité.');
    });
  }

  function removeItem(id: string) {
    setError(null);
    startTransition(async () => {
      const res = await deleteVulnerabilityAction(slug, id);
      if (!res.ok) setError(res.message);
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Barre de filtres + bouton d'ajout */}
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher CVE, constat, campagne, actif..."
            className="input"
            style={{ minWidth: 240 }}
          />
          <select className="input" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
            <option value="ouvertes">Ouvertes & re-test</option>
            <option value="tous">Tous les statuts</option>
            {VULNERABILITY_STATUSES.map((s) => (
              <option key={s} value={s}>{VULNERABILITY_STATUS_LABEL[s]}</option>
            ))}
          </select>
          <select className="input" value={filterSeverity} onChange={(e) => setFilterSeverity(e.target.value)}>
            <option value="toutes">Toutes sévérités</option>
            {VULNERABILITY_SEVERITIES.map((s) => (
              <option key={s} value={s}>{VULNERABILITY_SEVERITY_LABEL[s]}</option>
            ))}
          </select>
        </div>
        {canManage ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowForm((v) => !v)}
          >
            {showForm ? 'Fermer le formulaire' : '+ Nouvelle vulnérabilité / constat'}
          </button>
        ) : null}
      </div>

      {error ? <div className="mut-band" style={{ borderColor: '#ff5d73' }}><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band"><p>{feedback}</p></div> : null}

      {showForm && canManage ? (
        <form className="card" onSubmit={onSubmit} style={{ display: 'grid', gap: 14 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Enregistrer une vulnérabilité ou un constat de pentest</h2>
          <p className="sub" style={{ margin: 0 }}>
            L’échéance SLA est calculée automatiquement selon la sévérité si vous laissez la date vide (7 j critique, 30 j élevée, 90 j moyenne).
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Intitulé du constat ou de la faille *</span>
              <input name="title" className="input" required placeholder="Ex. Injection SQL sur /api/factures ou CVE-2026-XXXX OpenSSH" />
            </label>
            <label className="field">
              <span>Source</span>
              <select name="source" className="input" defaultValue="pentest">
                {VULNERABILITY_SOURCES.map((s: VulnerabilitySource) => (
                  <option key={s} value={s}>{VULNERABILITY_SOURCE_LABEL[s]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Sévérité</span>
              <select name="severity" className="input" defaultValue="elevee">
                {VULNERABILITY_SEVERITIES.map((s) => (
                  <option key={s} value={s}>{VULNERABILITY_SEVERITY_LABEL[s]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Score CVSS (optionnel)</span>
              <input name="cvssScore" type="number" step="0.1" min="0" max="10" className="input" placeholder="Ex. 8.6" />
            </label>
            <label className="field">
              <span>Identifiant CVE / Réf. (optionnel)</span>
              <input name="cveId" className="input" placeholder="Ex. CVE-2026-12345" />
            </label>
            <label className="field">
              <span>Campagne / audit (optionnel)</span>
              <input name="campaignName" className="input" placeholder="Ex. Pentest Web Q2 2026" />
            </label>
            <label className="field">
              <span>Date de détection</span>
              <input name="detectedAt" type="date" className="input" defaultValue={today} />
            </label>
            <label className="field">
              <span>Échéance SLA (auto si vide)</span>
              <input name="dueDate" type="date" className="input" />
            </label>
            <label className="field">
              <span>Actif impacté</span>
              <select name="affectedAssetId" className="input" defaultValue="">
                <option value="">Aucun actif lié</option>
                {assets.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Risque associé</span>
              <select name="linkedRiskId" className="input" defaultValue="">
                <option value="">Aucun risque lié</option>
                {risks.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Responsable remédiation</span>
              <select name="ownerUserId" className="input" defaultValue="">
                <option value="">Non assigné</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Description technique & recommandation</span>
              <textarea name="description" className="input" rows={3} placeholder="Preuve de concept, composant vulnérable, version corrective attendue..." />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Annuler</button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? 'Enregistrement...' : 'Enregistrer la vulnérabilité'}
            </button>
          </div>
        </form>
      ) : null}

      {/* Tableau principal */}
      {filtered.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '40px 24px' }}>
          <h3 style={{ margin: '0 0 8px' }}>Aucune vulnérabilité dans cette vue</h3>
          <p className="sub" style={{ margin: '0 auto 16px', maxWidth: 520 }}>
            Centralisez ici vos constats de pentests, scans Trivy/Qualys/Nuclei ou alertes CERT (manuellement ou via l’API REST <code>POST /api/v1/vulnerabilities</code>).
          </p>
          {canManage ? (
            <button type="button" className="btn btn-primary" onClick={() => setShowForm(true)}>
              + Ajouter une première vulnérabilité
            </button>
          ) : null}
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Sévérité / CVSS</th>
                <th>Constat & source</th>
                <th>Actif / Responsable</th>
                <th>SLA</th>
                <th>Statut</th>
                {canManage ? <th style={{ textAlign: 'right' }}>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const sla = vulnerabilitySlaState(row, today);
                const sevStyle = SEVERITY_STYLE[row.severity];
                return (
                  <tr key={row.id}>
                    <td>
                      <span
                        className="badge"
                        style={{ color: sevStyle.color, background: sevStyle.bg, borderColor: sevStyle.color }}
                      >
                        {VULNERABILITY_SEVERITY_LABEL[row.severity]}
                        {row.cvssScore !== null ? ` · ${row.cvssScore.toFixed(1)}` : ''}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{row.title}</div>
                      <div className="sub" style={{ fontSize: 12, marginTop: 2 }}>
                        {VULNERABILITY_SOURCE_LABEL[row.source]}
                        {row.cveId ? ` · ${row.cveId}` : ''}
                        {row.campaignName ? ` · ${row.campaignName}` : ''}
                      </div>
                      {row.description ? (
                        <div className="sub" style={{ fontSize: 12, marginTop: 4, maxWidth: 420 }}>
                          {row.description.slice(0, 140)}{row.description.length > 140 ? '…' : ''}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div>{row.affectedAssetName ?? <span className="sub">—</span>}</div>
                      <div className="sub" style={{ fontSize: 12 }}>{row.ownerName ?? 'Non assigné'}</div>
                    </td>
                    <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      <div>{row.dueDate ?? '—'}</div>
                      {sla === 'en_retard' ? (
                        <span className="badge" style={{ color: '#ff5d73', borderColor: '#ff5d73', marginTop: 4 }}>SLA dépassé</span>
                      ) : sla === 'bientot' ? (
                        <span className="badge" style={{ color: '#ffb020', borderColor: '#ffb020', marginTop: 4 }}>≤ 7 jours</span>
                      ) : null}
                    </td>
                    <td>
                      <span className="badge">{VULNERABILITY_STATUS_LABEL[row.status]}</span>
                      {row.linkedActionId ? (
                        <div style={{ marginTop: 4 }}>
                          <a href={`/t/${slug}/plan-action`} style={{ fontSize: 12 }}>Action liée</a>
                        </div>
                      ) : null}
                    </td>
                    {canManage ? (
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {row.status === 'ouverte' ? (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => transitionStatus(row.id, 'en_cours')}>
                              Traiter
                            </button>
                          ) : null}
                          {row.status === 'en_cours' ? (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => transitionStatus(row.id, 'retest')}>
                              Re-test
                            </button>
                          ) : null}
                          {isVulnerabilityOpen(row.status) ? (
                            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => transitionStatus(row.id, 'corrigee')}>
                              Corrigée
                            </button>
                          ) : null}
                          {!row.linkedActionId && isVulnerabilityOpen(row.status) ? (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => convertToAction(row)}>
                              + Action
                            </button>
                          ) : null}
                          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => removeItem(row.id)} title="Supprimer">
                            ×
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
