'use client';

import { AUDIT_ACTION_FILTERS, auditActionLabel, auditObjectLabel } from '@toron/core';
import { useRouter } from 'next/navigation';
import { Fragment, useMemo, useState, useTransition } from 'react';

import { verifyJournalAction, type JournalCheck } from './actions';
import type { JournalPage } from './parametres-client';

function fmt(d: Date): string {
  return new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const shortHash = (h: string): string => `${h.slice(0, 14)}…`;

const QUICK_CATEGORIES = [
  { prefix: '', label: 'Tous' },
  { prefix: 'membership.', label: 'Membres & Rôles' },
  { prefix: 'document.', label: 'Documents' },
  { prefix: 'evidence.', label: 'Preuves' },
  { prefix: 'risk.', label: 'Risques' },
  { prefix: 'supplier.', label: 'Fournisseurs' },
  { prefix: 'export.', label: 'Exports' },
  { prefix: 'sso.', label: 'SSO & Auth' },
  { prefix: 'organisation.', label: 'Organisation' },
] as const;

function ChainPanel({ slug, head }: { slug: string; head: JournalPage['head'] }) {
  const router = useRouter();
  const [check, setCheck] = useState<JournalCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function verify() {
    setError(null);
    start(async () => {
      const res = await verifyJournalAction(slug);
      if (res.ok) { setCheck(res.data); router.refresh(); } else setError(res.error.message);
    });
  }

  return (
    <section className={`journal-chain${check ? (check.intact ? ' is-ok' : ' is-broken') : ''}`} aria-label="Intégrité du journal">
      <div className="journal-chain-head">
        <div>
          <b>Chaîne d’intégrité SHA-256</b>
          <p className="hint">
            {head ? (
              <>Dernière entrée n° {head.seq.toLocaleString('fr-FR')} · empreinte <code className="ds-mono" title={head.hash}>{shortHash(head.hash)}</code></>
            ) : 'Aucune entrée pour l’instant.'}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={verify} disabled={pending || !head}>
          {pending ? 'Vérification…' : 'Vérifier la chaîne'}
        </button>
      </div>
      {check ? (
        <div className="journal-chain-result" role="status">
          <span className={`pill ${check.intact ? 'pill--ok' : 'pill--danger'}`}>{check.title}</span>
          <p>{check.detail}</p>
          <p className="hint">
            Vérifiée le {fmt(new Date(check.checkedAt))}
            {check.headHash ? <> sur <code className="ds-mono" title={check.headHash}>{shortHash(check.headHash)}</code></> : null}.
          </p>
        </div>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </section>
  );
}

export function SectionJournal({ slug, journal }: { slug: string; journal: JournalPage }) {
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const pages = Math.max(1, Math.ceil(journal.total / journal.pageSize));
  const base = `/t/${slug}/parametres?section=journal`;
  const withFilter = (page: number, prefix = journal.filtre) =>
    `${base}${prefix ? `&filtre=${encodeURIComponent(prefix)}` : ''}${page > 1 ? `&page=${page}` : ''}`;
  const csv = `/t/${slug}/parametres/journal${journal.filtre ? `?filtre=${encodeURIComponent(journal.filtre)}` : ''}`;

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return journal.rows;
    return journal.rows.filter((a) => {
      const hay = `${a.seq} ${a.actorName ?? 'système'} ${a.action} ${auditActionLabel(a.action)} ${a.objectType} ${a.ip ?? ''} ${JSON.stringify(a.after ?? '')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [journal.rows, search]);

  function exportJson() {
    const payload = visibleRows.map((a) => ({
      seq: a.seq,
      at: new Date(a.at).toISOString(),
      actor: a.actorName ?? 'system',
      action: a.action,
      objectType: a.objectType,
      objectId: a.objectId,
      ip: a.ip,
      userAgent: a.userAgent,
      hash: a.hash,
      prevHash: a.prevHash,
      before: a.before,
      after: a.after,
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `toron-audit-${slug}-p${journal.page}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Journal d’audit immuable ({journal.total})</h2>
          <p className="hint">
            Traçabilité en écriture seule chaînée par empreinte SHA-256. Cliquez une ligne pour inspecter le détail Avant / Après et les métadonnées.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={exportJson}>Exporter JSON (SIEM)</button>
          <a className="btn btn-ghost btn-sm" href={csv} download>Exporter CSV</a>
        </div>
      </div>

      <ChainPanel slug={slug} head={journal.head} />

      {/* Filtres rapides par catégorie */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {QUICK_CATEGORIES.map((c) => (
          <a
            key={c.prefix || 'all'}
            href={withFilter(1, c.prefix)}
            className={`ds-chip${journal.filtre === c.prefix ? ' accent' : ''}`}
            style={{ textDecoration: 'none' }}
          >
            {c.label}
          </a>
        ))}
      </div>

      {/* Barre recherche + filtre complet */}
      <div className="ds-toolbar" style={{ marginBottom: 0 }}>
        <div className="ds-search">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 20.5 20.5" /></svg>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrer cette page (acteur, action, IP, JSON)..."
            aria-label="Rechercher dans le journal"
          />
        </div>
        <form method="get" action={`/t/${slug}/parametres`} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <input type="hidden" name="section" value="journal" />
          <select name="filtre" defaultValue={journal.filtre} aria-label="Toutes les catégories d’actions" onChange={(e) => e.currentTarget.form?.requestSubmit()}>
            {AUDIT_ACTION_FILTERS.map((f) => <option key={f.prefix} value={f.prefix}>{f.label}</option>)}
          </select>
        </form>
        {search.trim() || journal.filtre ? (
          <a className="ds-reset-btn" href={withFilter(1, '')} onClick={() => setSearch('')} style={{ textDecoration: 'none' }}>
            Réinitialiser
          </a>
        ) : null}
        <span className="spacer" />
        <span className="ds-muted">{visibleRows.length} affichée{visibleRows.length > 1 ? 's' : ''} / {journal.total}</span>
      </div>

      <div className="ds-table-card"><div className="ds-scroll">
        <table className="ds-table" style={{ width: '100%', minWidth: 0, tableLayout: 'fixed' }}>
          <thead>
            <tr>
              <th style={{ width: 44, paddingLeft: 12, paddingRight: 6 }}>N°</th>
              <th style={{ width: 120, paddingLeft: 8, paddingRight: 8 }}>Date</th>
              <th style={{ width: 112, paddingLeft: 8, paddingRight: 8 }}>Acteur</th>
              <th style={{ paddingLeft: 8, paddingRight: 8 }}>Action</th>
              <th style={{ width: 96, paddingLeft: 8, paddingRight: 8 }}>Objet</th>
              <th style={{ width: 96, paddingLeft: 8, paddingRight: 8 }}>IP</th>
              <th style={{ width: 66, paddingLeft: 6, paddingRight: 12, textAlign: 'right' }}>Détail</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr><td colSpan={7} className="ds-empty">Aucune entrée pour ce filtre.</td></tr>
            ) : visibleRows.map((a) => {
              const isOpen = expandedId === a.id;
              return (
                <Fragment key={a.id}>
                  <tr
                    onClick={() => setExpandedId(isOpen ? null : a.id)}
                    style={{ background: isOpen ? 'var(--surface-2)' : undefined }}
                  >
                    <td className="ds-mono" style={{ paddingLeft: 12, paddingRight: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`Empreinte ${a.hash}`}>{a.seq}</td>
                    <td className="ds-mono" style={{ paddingLeft: 8, paddingRight: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={fmt(a.at)}>{fmt(a.at)}</td>
                    <td style={{ paddingLeft: 8, paddingRight: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.actorName ?? 'Système'}>
                      {a.actorName ?? <span className="ds-muted">Système</span>}
                    </td>
                    <td style={{ paddingLeft: 8, paddingRight: 8 }} title={`${auditActionLabel(a.action)} (${a.action})`}>
                      <div className="ds-primary" style={{ minWidth: 0, overflow: 'hidden' }}>
                        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {auditActionLabel(a.action)}
                        </span>
                        <small className="ds-mono" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {a.action}
                        </small>
                      </div>
                    </td>
                    <td className="ds-muted" style={{ paddingLeft: 8, paddingRight: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.objectType}>
                      {auditObjectLabel(a.objectType)}
                    </td>
                    <td className="ds-mono" style={{ paddingLeft: 8, paddingRight: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.ip ?? undefined}>
                      {a.ip ?? '-'}
                    </td>
                    <td style={{ paddingLeft: 6, paddingRight: 12, textAlign: 'right' }}>
                      <div className="tbl-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedId(isOpen ? null : a.id);
                          }}
                        >
                          {isOpen ? 'Masquer' : 'Voir'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr style={{ cursor: 'default', background: 'var(--surface-2)' }}>
                      <td colSpan={7} style={{ padding: '12px 16px', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                        <div style={{ display: 'grid', gap: 10, fontSize: 12, maxWidth: '100%' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, color: 'var(--text-2)', overflowWrap: 'anywhere' }}>
                            <span><b>Objet ID :</b> <code className="ds-mono">{a.objectId ?? '-'}</code></span>
                            <span><b>SHA-256 :</b> <code className="ds-mono" style={{ wordBreak: 'break-all' }}>{a.hash}</code></span>
                            <span><b>Précédent :</b> <code className="ds-mono">{shortHash(a.prevHash)}</code></span>
                          </div>
                          {a.userAgent ? (
                            <div className="ds-muted" style={{ wordBreak: 'break-word' }}><b>User-Agent :</b> {a.userAgent}</div>
                          ) : null}
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                            <div style={{ minWidth: 0 }}>
                              <span className="drawer-section-label" style={{ display: 'block', marginBottom: 4 }}>Avant</span>
                              <pre className="ds-mono" style={{ margin: 0, padding: 10, borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', fontSize: 11.5, maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                                {a.before ? JSON.stringify(a.before, null, 2) : 'Aucune donnée'}
                              </pre>
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <span className="drawer-section-label" style={{ display: 'block', marginBottom: 4 }}>Après</span>
                              <pre className="ds-mono" style={{ margin: 0, padding: 10, borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', fontSize: 11.5, maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                                {a.after ? JSON.stringify(a.after, null, 2) : 'Aucune donnée'}
                              </pre>
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div></div>

      <div className="journal-pager">
        <span>Page {journal.page} sur {pages}</span>
        <nav aria-label="Pagination du journal">
          {journal.page > 1 ? <a className="btn btn-ghost btn-sm" href={withFilter(journal.page - 1)}>Précédente</a> : null}
          {journal.page < pages ? <a className="btn btn-ghost btn-sm" href={withFilter(journal.page + 1)}>Suivante</a> : null}
        </nav>
      </div>
    </article>
  );
}
