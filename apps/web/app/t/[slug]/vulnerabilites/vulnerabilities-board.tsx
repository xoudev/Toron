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
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { RowMenu, type RowMenuItem } from '@/components/row-menu';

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

const SEVERITY_BADGE: Record<VulnerabilitySeverity, string> = {
  critique: 'badge badge--danger',
  elevee: 'badge badge--warn',
  moyenne: 'badge badge--accent',
  faible: 'badge',
  info: 'badge',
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
  const router = useRouter();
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
        router.refresh();
      }
    });
  }

  function transitionStatus(id: string, status: VulnerabilityStatus) {
    setError(null);
    startTransition(async () => {
      const res = await updateVulnerabilityStatusAction(slug, { id, status });
      if (!res.ok) setError(res.message);
      else router.refresh();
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
      else {
        setFeedback('Action corrective créée dans le Plan d’action et reliée à cette vulnérabilité.');
        router.refresh();
      }
    });
  }

  function removeItem(id: string) {
    setError(null);
    startTransition(async () => {
      const res = await deleteVulnerabilityAction(slug, id);
      if (!res.ok) setError(res.message);
      else router.refresh();
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Barre de filtres + bouton d'ajout */}
      <div className="card ent-bar">
        <div className="ent-bar-group">
          <div className="ds-search">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 20.5 20.5" /></svg>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher CVE, constat, campagne, actif..."
            />
          </div>
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} aria-label="Filtrer par statut">
            <option value="ouvertes">Ouvertes & re-test</option>
            <option value="tous">Tous les statuts</option>
            {VULNERABILITY_STATUSES.map((s) => (
              <option key={s} value={s}>{VULNERABILITY_STATUS_LABEL[s]}</option>
            ))}
          </select>
          <select value={filterSeverity} onChange={(e) => setFilterSeverity(e.target.value)} aria-label="Filtrer par sévérité">
            <option value="toutes">Toutes sévérités</option>
            {VULNERABILITY_SEVERITIES.map((s) => (
              <option key={s} value={s}>{VULNERABILITY_SEVERITY_LABEL[s]}</option>
            ))}
          </select>
          {filterStatus !== 'ouvertes' || filterSeverity !== 'toutes' || query.trim() ? (
            <button
              type="button"
              className="ds-reset-btn"
              onClick={() => { setFilterStatus('ouvertes'); setFilterSeverity('toutes'); setQuery(''); }}
            >
              Réinitialiser · {filtered.length}/{rows.length}
            </button>
          ) : null}
        </div>
        {canManage ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setShowForm((v) => !v)}
          >
            {showForm ? 'Fermer le formulaire' : '+ Nouvelle vulnérabilité'}
          </button>
        ) : null}
      </div>

      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band ent-alert--ok" role="status"><p>{feedback}</p></div> : null}

      {showForm && canManage ? (
        <form className="card ent-form-card" onSubmit={onSubmit}>
          <div>
            <h2>Enregistrer une vulnérabilité ou un constat de pentest</h2>
            <p className="sub" style={{ margin: '4px 0 0' }}>
              L’échéance SLA est calculée automatiquement selon la sévérité si vous laissez la date vide (7 j critique, 30 j élevée, 90 j moyenne).
            </p>
          </div>
          <div className="ent-form-grid">
            <label className="field field--full">
              Intitulé du constat ou de la faille *
              <input name="title" required placeholder="Ex. Injection SQL sur /api/factures ou CVE-2026-XXXX OpenSSH" />
            </label>
            <label className="field">
              Source
              <select name="source" defaultValue="pentest">
                {VULNERABILITY_SOURCES.map((s: VulnerabilitySource) => (
                  <option key={s} value={s}>{VULNERABILITY_SOURCE_LABEL[s]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Sévérité
              <select name="severity" defaultValue="elevee">
                {VULNERABILITY_SEVERITIES.map((s) => (
                  <option key={s} value={s}>{VULNERABILITY_SEVERITY_LABEL[s]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Score CVSS (optionnel)
              <input name="cvssScore" type="number" step="0.1" min="0" max="10" placeholder="Ex. 8.6" />
            </label>
            <label className="field">
              Identifiant CVE / Réf. (optionnel)
              <input name="cveId" placeholder="Ex. CVE-2026-12345" />
            </label>
            <label className="field">
              Campagne / audit (optionnel)
              <input name="campaignName" placeholder="Ex. Pentest Web Q2 2026" />
            </label>
            <label className="field">
              Date de détection
              <input name="detectedAt" type="date" defaultValue={today} />
            </label>
            <label className="field">
              Échéance SLA (auto si vide)
              <input name="dueDate" type="date" />
            </label>
            <label className="field">
              Actif impacté
              <select name="affectedAssetId" defaultValue="">
                <option value="">Aucun actif lié</option>
                {assets.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </label>
            <label className="field">
              Risque associé
              <select name="linkedRiskId" defaultValue="">
                <option value="">Aucun risque lié</option>
                {risks.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </label>
            <label className="field">
              Responsable remédiation
              <select name="ownerUserId" defaultValue="">
                <option value="">Non assigné</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label className="field field--full">
              Description technique & recommandation
              <textarea name="description" rows={3} placeholder="Preuve de concept, composant vulnérable, version corrective attendue..." />
            </label>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowForm(false)}>Annuler</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              {pending ? 'Enregistrement…' : 'Enregistrer la vulnérabilité'}
            </button>
          </div>
        </form>
      ) : null}

      {/* Tableau principal */}
      {filtered.length === 0 ? (
        <div className="card ent-empty">
          <h3>Aucune vulnérabilité dans cette vue</h3>
          <p>
            Centralisez ici vos constats de pentests, scans Trivy/Qualys/Nuclei ou alertes CERT (manuellement ou via l’API REST <code className="ds-mono">POST /api/v1/vulnerabilities</code>).
          </p>
          {canManage ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}>
              + Ajouter une première vulnérabilité
            </button>
          ) : null}
        </div>
      ) : (
        <div className="ds-table-card">
          <div className="ds-scroll">
            <table className="ds-table" style={{ minWidth: 880 }}>
              <thead>
                <tr>
                  <th style={{ width: 145 }}>Sévérité / CVSS</th>
                  <th>Constat & source</th>
                  <th style={{ width: 190 }}>Actif / Responsable</th>
                  <th style={{ width: 130 }}>SLA</th>
                  <th style={{ width: 130 }}>Statut</th>
                  {canManage ? <th style={{ width: 168, textAlign: 'right' }}>Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const sla = vulnerabilitySlaState(row, today);
                  return (
                    <tr key={row.id} style={{ cursor: 'default' }}>
                      <td>
                        <span className={SEVERITY_BADGE[row.severity]}>
                          {VULNERABILITY_SEVERITY_LABEL[row.severity]}
                          {row.cvssScore !== null ? ` · ${row.cvssScore.toFixed(1)}` : ''}
                        </span>
                      </td>
                      <td>
                        <div className="ds-primary">
                          {row.title}
                          <small>
                            {VULNERABILITY_SOURCE_LABEL[row.source]}
                            {row.cveId ? ` · ${row.cveId}` : ''}
                            {row.campaignName ? ` · ${row.campaignName}` : ''}
                          </small>
                        </div>
                        {row.description ? (
                          <div className="ds-muted" style={{ fontSize: 12, marginTop: 4, maxWidth: 420 }}>
                            {row.description.slice(0, 140)}{row.description.length > 140 ? '…' : ''}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <div>{row.affectedAssetName ?? <span className="ds-muted">-</span>}</div>
                        <div className="ds-muted" style={{ fontSize: 12 }}>{row.ownerName ?? 'Non assigné'}</div>
                      </td>
                      <td className="ds-mono" style={{ whiteSpace: 'nowrap' }}>
                        <div>{row.dueDate ?? '-'}</div>
                        {sla === 'en_retard' ? (
                          <span className="badge badge--danger" style={{ marginTop: 4 }}>SLA dépassé</span>
                        ) : sla === 'bientot' ? (
                          <span className="badge badge--warn" style={{ marginTop: 4 }}>≤ 7 jours</span>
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
                        <td style={{ textAlign: 'right' }}>
                          {(() => {
                            const menuItems: RowMenuItem[] = [];
                            if (row.status === 'ouverte') {
                              menuItems.push({ label: 'Passer en cours', disabled: pending, onClick: () => transitionStatus(row.id, 'en_cours') });
                            }
                            if (row.status === 'en_cours') {
                              menuItems.push({ label: 'Passer en re-test', disabled: pending, onClick: () => transitionStatus(row.id, 'retest') });
                            }
                            if (!row.linkedActionId && isVulnerabilityOpen(row.status)) {
                              menuItems.push({ label: 'Créer une action corrective', disabled: pending, onClick: () => convertToAction(row) });
                            }
                            menuItems.push({ label: 'Supprimer', danger: true, disabled: pending, onClick: () => removeItem(row.id) });
                            return (
                              <div className="tbl-actions">
                                {isVulnerabilityOpen(row.status) ? (
                                  <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => transitionStatus(row.id, 'corrigee')}>
                                    Corrigée
                                  </button>
                                ) : null}
                                <RowMenu items={menuItems} ariaLabel={`Actions pour ${row.title}`} />
                              </div>
                            );
                          })()}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
