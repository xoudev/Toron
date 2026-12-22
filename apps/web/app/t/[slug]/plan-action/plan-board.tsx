'use client';

import { KANBAN_COLUMNS, type ActionEffectiveStatus, type ActionOrigin, type ActionStatus } from '@toron/core';
import type { ActionDetail, ActionSummary, TenantMember, TicketIntegrationRow } from '@toron/db';
import { Dialog, Drawer } from '@toron/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition, type KeyboardEvent } from 'react';

import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { initials, refCode } from '@/lib/format';
import { keepValues } from '@/lib/forms';
import { useOpenItem } from '@/lib/use-open-item';

import {
  addCommentAction,
  addSubtaskAction,
  bulkStatusAction,
  createActionAction,
  getActionDetailAction,
  setActionStatusAction,
  toggleSubtaskAction,
  updateActionAction,
} from './action-actions';
import { pushActionToTicketAction, syncActionTicketStatusAction } from './ticket-actions';

function ticketProviderShort(provider: string | null | undefined): string {
  if (provider === 'github_issues') return 'GitHub';
  if (provider === 'linear') return 'Linear';
  return 'Jira';
}

const STATUS_LABEL: Record<ActionEffectiveStatus, string> = {
  planifie: 'Planifiée',
  en_cours: 'En cours',
  en_retard: 'En retard',
  verification: 'Vérification',
  termine: 'Terminée',
};
const STORED_STATUSES: ActionStatus[] = ['planifie', 'en_cours', 'verification', 'termine'];
const PRIORITY_LABEL: Record<string, string> = { p1: 'P1', p2: 'P2', p3: 'P3' };
const ORIGIN_LABEL: Record<string, string> = {
  risk: 'Risque', assessment: 'Écart', nc: 'NC', finding: 'Constat', incident: 'Incident', review: 'Revue', manual: 'Manuel', supplier: 'Fournisseur', control: 'Contrôle', exercise: 'Exercice', vulnerability: 'Vulnérabilité',
} satisfies Record<ActionOrigin, string>;
/** Écran qui sait ouvrir l'objet d'origine (`?ouvrir=`), pour revenir à la source d'une action. */
const ORIGIN_SCREEN: Partial<Record<string, string>> = {
  risk: 'risques', supplier: 'fournisseurs', nc: 'non-conformites', control: 'controles', exercise: 'continuite',
};

function fmtDate(d: string | null): string {
  if (!d) return '-';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}
function StatusTag({ status }: { status: ActionEffectiveStatus }) {
  return <span className={`status-tag st--${status}`}>{STATUS_LABEL[status]}</span>;
}
// Ignore les touches venues d'un élément interne (case de sélection de la ligne).
function onEnter(e: KeyboardEvent<HTMLElement>, open: () => void) {
  if (e.target !== e.currentTarget) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    open();
  }
}

// Filtres rapides : « ouvertes » par défaut, initialisables depuis l'URL
// (?statut=en_retard, ?responsable=moi) pour les liens du tableau de bord.
const STATUS_FILTERS = [
  { key: 'ouvertes', label: 'Ouvertes' },
  { key: 'en_retard', label: 'En retard' },
  { key: 'planifie', label: 'Planifiées' },
  { key: 'en_cours', label: 'En cours' },
  { key: 'verification', label: 'En vérification' },
  { key: 'termine', label: 'Terminées' },
  { key: 'toutes', label: 'Toutes' },
] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number]['key'];

function matchesStatus(a: ActionSummary, f: StatusFilter): boolean {
  if (f === 'toutes') return true;
  if (f === 'ouvertes') return a.status !== 'termine';
  if (f === 'en_retard') return a.effectiveStatus === 'en_retard';
  return a.status === f;
}

export function PlanBoard({
  slug,
  canManage,
  risksEnabled,
  actions,
  members,
  viewerId,
  ticketIntegrations = [],
}: {
  slug: string;
  canManage: boolean;
  risksEnabled: boolean;
  actions: ActionSummary[];
  members: TenantMember[];
  viewerId: string;
  ticketIntegrations?: TicketIntegrationRow[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const initialStatus = STATUS_FILTERS.find((f) => f.key === params.get('statut'))?.key ?? 'ouvertes';
  const [view, setView] = useState<'table' | 'kanban'>('table');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatus);
  const [owner, setOwner] = useState<string>(params.get('responsable') === 'moi' ? viewerId : '');
  const [priority, setPriority] = useState<string>('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useOpenItem(actions.map((x) => x.id));
  const [ticketFeedback, setTicketFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [ticketBusyId, setTicketBusyId] = useState<string | null>(null);

  const activeTicketIntegrations = useMemo(
    () => ticketIntegrations.filter((t) => t.enabled),
    [ticketIntegrations],
  );
  const primaryTicket = activeTicketIntegrations[0] ?? null;

  async function handlePushTicket(actionId: string, integrationId?: string) {
    setTicketFeedback(null);
    setTicketBusyId(actionId);
    try {
      const res = await pushActionToTicketAction(slug, actionId, integrationId);
      if (res.ok) {
        setTicketFeedback({ kind: 'ok', text: res.message });
        router.refresh();
      } else {
        setTicketFeedback({ kind: 'err', text: res.message });
      }
    } finally {
      setTicketBusyId(null);
    }
  }

  async function handleSyncTicket(actionId: string) {
    setTicketFeedback(null);
    setTicketBusyId(actionId);
    try {
      const res = await syncActionTicketStatusAction(slug, actionId);
      if (res.ok) {
        setTicketFeedback({ kind: 'ok', text: res.message });
        router.refresh();
      } else {
        setTicketFeedback({ kind: 'err', text: res.message });
      }
    } finally {
      setTicketBusyId(null);
    }
  }

  const toggleSel = (id: string) => setSelected((s) => { const c = new Set(s); if (c.has(id)) c.delete(id); else c.add(id); return c; });
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return actions.filter((a) => {
      if (!matchesStatus(a, statusFilter)) return false;
      if (owner === '__none' && a.ownerUserId) return false;
      if (owner && owner !== '__none' && a.ownerUserId !== owner) return false;
      if (priority && a.priority !== priority) return false;
      if (
        q &&
        !(
          a.title.toLowerCase().includes(q) ||
          refCode('ACT', a.id).toLowerCase().includes(q) ||
          (a.externalTicketKey?.toLowerCase().includes(q) ?? false)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [actions, query, statusFilter, owner, priority]);
  const filtered = statusFilter !== 'ouvertes' || owner !== '' || priority !== '' || query.trim() !== '';
  const open = openId ? actions.find((a) => a.id === openId) ?? null : null;

  return (
    <>
      {ticketFeedback ? (
        <div
          className={`mut-band ${ticketFeedback.kind === 'err' ? 'ent-alert--danger' : 'ent-alert--ok'}`}
          style={{ marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
          role={ticketFeedback.kind === 'err' ? 'alert' : 'status'}
        >
          <p style={{ margin: 0 }}>{ticketFeedback.text}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTicketFeedback(null)}>
            Fermer
          </button>
        </div>
      ) : null}

      <div className="ds-toolbar">
        <div className="ds-search">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 20.5 20.5" /></svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher ACT-142 ou intitulé..." />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} aria-label="Filtrer par statut">
          {STATUS_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Filtrer par responsable" style={{ maxWidth: 190 }}>
          <option value="">Tous les responsables</option>
          <option value={viewerId}>Mes actions</option>
          <option value="__none">Non attribuées</option>
          {members.filter((m) => m.userId !== viewerId).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filtrer par priorité">
          <option value="">Toutes priorités</option>
          <option value="p1">P1 : haute</option>
          <option value="p2">P2 : moyenne</option>
          <option value="p3">P3 : basse</option>
        </select>
        {filtered ? (
          <button type="button" className="ds-reset-btn" onClick={() => { setStatusFilter('ouvertes'); setOwner(''); setPriority(''); setQuery(''); }}>
            Réinitialiser · {shown.length}/{actions.length}
          </button>
        ) : null}
        <div className="view-toggle" role="group" aria-label="Affichage">
          <button aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</button>
          <button aria-pressed={view === 'kanban'} onClick={() => setView('kanban')}>Kanban</button>
        </div>
        <span className="spacer" />
        {canManage ? <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>+ Nouvelle action</button> : null}
      </div>

      {view === 'table' ? (
        <TableView
          slug={slug}
          risksEnabled={risksEnabled}
          actions={shown}
          canManage={canManage}
          selected={selected}
          onToggleSel={toggleSel}
          onOpen={setOpenId}
          filtered={filtered}
          primaryTicket={primaryTicket}
          ticketBusyId={ticketBusyId}
          onPushTicket={handlePushTicket}
          onSyncTicket={handleSyncTicket}
        />
      ) : (
        <KanbanView actions={shown} onOpen={setOpenId} />
      )}

      {canManage && selected.size > 0 ? (
        <BulkBar slug={slug} count={selected.size} ids={[...selected]} onDone={() => setSelected(new Set())} />
      ) : null}

      {creating ? <ActionCreateDialog slug={slug} risksEnabled={risksEnabled} members={members} onClose={() => setCreating(false)} /> : null}
      {open ? (
        <ActionDrawer
          slug={slug}
          members={members}
          action={open}
          canManage={canManage}
          activeTicketIntegrations={activeTicketIntegrations}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

function TableView({
  slug,
  risksEnabled,
  actions,
  canManage,
  selected,
  onToggleSel,
  onOpen,
  filtered,
  primaryTicket,
  ticketBusyId,
  onPushTicket,
  onSyncTicket,
}: {
  slug: string;
  risksEnabled: boolean;
  actions: ActionSummary[];
  canManage: boolean;
  selected: Set<string>;
  onToggleSel: (id: string) => void;
  onOpen: (id: string) => void;
  filtered: boolean;
  primaryTicket: TicketIntegrationRow | null;
  ticketBusyId: string | null;
  onPushTicket: (actionId: string, integrationId?: string) => void;
  onSyncTicket: (actionId: string) => void;
}) {
  if (actions.length === 0) {
    return filtered
      ? <div className="empty-state"><h2>Aucune action ne correspond</h2><p>Élargissez les filtres ou réinitialisez-les.</p></div>
      : (
        <div className="empty-state">
          <h2>Aucune action</h2>
          <p>
            {canManage && risksEnabled
              ? <>Pour traiter un risque, ouvrez-le dans le <a href={`/t/${slug}/risques`}>Registre des risques</a> et utilisez « + Planifier une action » : l’action y restera liée. Vous pouvez aussi créer ici une action libre.</>
              : `Elles naîtront de vos évaluations, audits et incidents${canManage ? ' : ou créez-en une' : ''}.`}
          </p>
        </div>
      );
  }
  return (
    <div className="ds-table-card">
      <div className="ds-scroll">
        <table className="ds-table" style={{ width: '100%', minWidth: 880, tableLayout: 'fixed' }}>
          <thead>
            <tr>
              {canManage ? <th style={{ width: 34 }}></th> : null}
              <th style={{ width: 74 }}>ID</th>
              <th>Action</th>
              <th style={{ width: 86 }}>Origine</th>
              <th style={{ width: 52 }}>Prio</th>
              <th style={{ width: 138 }}>Responsable</th>
              <th style={{ width: 92 }}>Échéance</th>
              <th style={{ width: 76 }}>Avanc.</th>
              <th style={{ width: 112 }}>Statut</th>
              {canManage ? <th style={{ width: 46, textAlign: 'right' }}></th> : null}
            </tr>
          </thead>
          <tbody>
            {actions.map((a) => {
              const busy = ticketBusyId === a.id;
              const menuItems: RowMenuItem[] = [
                { label: 'Ouvrir le détail', onClick: () => onOpen(a.id) },
              ];
              if (a.externalTicketKey) {
                if (a.externalTicketUrl) {
                  menuItems.push({
                    label: `Ouvrir ${a.externalTicketKey} (${ticketProviderShort(a.externalTicketProvider)})`,
                    href: a.externalTicketUrl,
                  });
                }
                menuItems.push({
                  label: busy ? 'Synchronisation...' : `Synchroniser le statut (${ticketProviderShort(a.externalTicketProvider)})`,
                  disabled: busy,
                  onClick: () => onSyncTicket(a.id),
                });
              } else if (primaryTicket) {
                menuItems.push({
                  label: busy ? 'Création du ticket...' : `Créer ticket ${ticketProviderShort(primaryTicket.provider)}`,
                  disabled: busy,
                  onClick: () => onPushTicket(a.id, primaryTicket.id),
                });
              } else {
                menuItems.push({
                  label: 'Configurer Jira / GitHub / Linear',
                  href: `/t/${slug}/parametres?section=integrations`,
                });
              }

              return (
                <tr key={a.id} tabIndex={0} onClick={() => onOpen(a.id)} onKeyDown={(e) => onEnter(e, () => onOpen(a.id))}>
                  {canManage ? <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={selected.has(a.id)} onChange={() => onToggleSel(a.id)} aria-label={`Sélectionner ${a.title}`} /></td> : null}
                  <td className="ds-id">{refCode('ACT', a.id)}</td>
                  <td>
                    <div className="ds-primary" style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.title}>
                        {a.title}
                      </span>
                      {a.externalTicketKey ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                          {a.externalTicketUrl ? (
                            <a
                              href={a.externalTicketUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="ds-chip accent"
                              style={{ textDecoration: 'none', fontSize: 10.5 }}
                              onClick={(e) => e.stopPropagation()}
                              title={`Ouvrir ${a.externalTicketKey}`}
                            >
                              {ticketProviderShort(a.externalTicketProvider)} · {a.externalTicketKey} ↗
                            </a>
                          ) : (
                            <span className="ds-chip accent" style={{ fontSize: 10.5 }}>
                              {ticketProviderShort(a.externalTicketProvider)} · {a.externalTicketKey}
                            </span>
                          )}
                          {a.externalTicketStatus ? (
                            <span className="ds-muted" style={{ fontSize: 10.5 }}>
                              {a.externalTicketStatus}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td><span className="ds-chip">{ORIGIN_LABEL[a.originType] ?? a.originType}</span></td>
                  <td><span className={`prio prio--${a.priority}`}>{PRIORITY_LABEL[a.priority]}</span></td>
                  <td>
                    <div className="ds-owner" style={{ minWidth: 0 }}>
                      <span className="ds-avatar" title={a.ownerName ?? undefined}>{initials(a.ownerName)}</span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.ownerName ?? '-'}</span>
                    </div>
                  </td>
                  <td className="ds-mono" style={{ color: a.effectiveStatus === 'en_retard' ? 'var(--danger)' : undefined, fontWeight: a.effectiveStatus === 'en_retard' ? 600 : undefined }}>{fmtDate(a.dueDate)}</td>
                  <td className="ds-mono">{a.subtaskTotal > 0 ? `${a.subtaskDone}/${a.subtaskTotal}` : '-'}</td>
                  <td><StatusTag status={a.effectiveStatus} /></td>
                  {canManage ? (
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div className="tbl-actions">
                        <RowMenu ariaLabel={`Actions pour ${a.title}`} items={menuItems} />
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
  );
}

function KanbanView({ actions, onOpen }: { actions: ActionSummary[]; onOpen: (id: string) => void }) {
  return (
    <div className="kanban">
      {KANBAN_COLUMNS.map((col) => {
        const items = actions.filter((a) => a.effectiveStatus === col);
        return (
          <div className="kanban-col" key={col}>
            <div className="kanban-col-head"><StatusTag status={col} /><span className="kanban-col-count">{items.length}</span></div>
            {items.map((a) => (
              <div className={`action-card st--${a.effectiveStatus}`} key={a.id} role="button" tabIndex={0} onClick={() => onOpen(a.id)} onKeyDown={(e) => onEnter(e, () => onOpen(a.id))}>
                <div className="action-card-title">{a.title}</div>
                <div className="action-card-meta">
                  <span className="ds-id">{refCode('ACT', a.id)}</span>
                  <span className={`prio prio--${a.priority}`}>{PRIORITY_LABEL[a.priority]}</span>
                  <span className="origin-tag">{ORIGIN_LABEL[a.originType] ?? a.originType}</span>
                  {a.externalTicketKey ? (
                    <span className="ds-chip accent" style={{ fontSize: 10 }}>
                      {ticketProviderShort(a.externalTicketProvider)} · {a.externalTicketKey}
                    </span>
                  ) : null}
                </div>
                <div className="action-card-foot"><span className="ds-avatar" title={a.ownerName ?? undefined}>{initials(a.ownerName)}</span>{a.subtaskTotal > 0 ? <span className="mini-progress" title={`${a.subtaskDone}/${a.subtaskTotal}`}><span style={{ width: `${Math.round((a.subtaskDone / a.subtaskTotal) * 100)}%` }} /></span> : null}<span className="ds-mono">{fmtDate(a.dueDate)}</span></div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function BulkBar({ slug, count, ids, onDone }: { slug: string; count: number; ids: string[]; onDone: () => void }) {
  const router = useRouter();
  const [status, setStatus] = useState<ActionStatus>('en_cours');
  const [justification, setJustification] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function apply() {
    setError(null);
    start(async () => { const res = await bulkStatusAction(slug, { actionIds: ids, status, justification }); if (res.ok) { onDone(); router.refresh(); } else setError(res.error.message); });
  }
  return (
    <div className="bulk-bar">
      <b>{count} sélectionnée{count > 1 ? 's' : ''}</b>
      <select value={status} onChange={(e) => setStatus(e.target.value as ActionStatus)} aria-label="Nouveau statut">{STORED_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
      <input placeholder="Justification (obligatoire)" value={justification} onChange={(e) => setJustification(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
      <button className="btn btn-primary btn-sm" disabled={pending || justification.trim().length < 5} onClick={apply}>{pending ? 'Application…' : 'Appliquer'}</button>
      {error ? <span className="form-error" style={{ margin: 0 }}>{error}</span> : null}
    </div>
  );
}

function ActionCreateDialog({ slug, risksEnabled, members, onClose }: { slug: string; risksEnabled: boolean; members: TenantMember[]; onClose: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await createActionAction(slug, { title: String(fd.get('title') ?? ''), description: String(fd.get('description') ?? '') || null, ownerUserId: String(fd.get('ownerUserId') ?? '') || null, dueDate: String(fd.get('dueDate') ?? '') || null, priority: String(fd.get('priority') ?? 'p2'), originType: 'manual' });
      if (res.ok) { onClose(); router.refresh(); } else setError(res.error.message);
    });
  }
  return (
    <Dialog title="Nouvelle action" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <label className="field">Intitulé<input name="title" minLength={2} required placeholder="Corriger l’écart…" /></label>
        <label className="field">Description<textarea name="description" rows={2} /></label>
        <div className="risk-form-grid">
          <label className="field">Responsable<select name="ownerUserId" defaultValue=""><option value="">- Non attribuée -</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
          <label className="field">Priorité<select name="priority" defaultValue="p2"><option value="p1">P1 : haute</option><option value="p2">P2 : moyenne</option><option value="p3">P3 : basse</option></select></label>
          <label className="field">Échéance<input type="date" name="dueDate" /></label>
        </div>
        {/* Après les champs : le lien ne doit pas prendre le focus initial du Dialog. */}
        {risksEnabled ? (
          <p className="risk-mut-hint">Action libre, rattachée à aucun risque. Pour traiter un risque, ouvrez-le dans le <a href={`/t/${slug}/risques`}>Registre des risques</a> et utilisez « + Planifier une action » : l’action y restera liée.</p>
        ) : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="dialog-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button><button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Création…' : 'Créer l’action'}</button></div>
      </form>
    </Dialog>
  );
}

function ActionDrawer({
  slug,
  members,
  action,
  canManage,
  activeTicketIntegrations,
  onClose,
}: {
  slug: string;
  members: TenantMember[];
  action: ActionSummary;
  canManage: boolean;
  activeTicketIntegrations: TicketIntegrationRow[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ticketNotice, setTicketNotice] = useState<string | null>(null);
  const [selectedTicketIntegrationId, setSelectedTicketIntegrationId] = useState<string>(
    activeTicketIntegrations[0]?.id ?? '',
  );
  const [pending, start] = useTransition();
  const [detail, setDetail] = useState<ActionDetail | null>(null);

  useEffect(() => {
    let alive = true;
    getActionDetailAction(slug, action.id).then((res) => { if (alive && res.ok) setDetail(res.data); });
    return () => { alive = false; };
  }, [slug, action.id]);

  function run(fn: () => Promise<{ ok: boolean; error?: { message: string } }>, refreshDetail = false) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res.ok) { router.refresh(); if (refreshDetail) { const d = await getActionDetailAction(slug, action.id); if (d.ok) setDetail(d.data); } }
      else setError(res.error?.message ?? 'Action refusée.');
    });
  }
  function saveDetails(fd: FormData) {
    run(() => updateActionAction(slug, { actionId: action.id, title: String(fd.get('title') ?? ''), description: String(fd.get('description') ?? '') || null, ownerUserId: String(fd.get('ownerUserId') ?? '') || null, dueDate: String(fd.get('dueDate') ?? '') || null, priority: String(fd.get('priority') ?? 'p2') }));
  }

  function handlePushTicket() {
    setError(null);
    setTicketNotice(null);
    start(async () => {
      const res = await pushActionToTicketAction(slug, action.id, selectedTicketIntegrationId || undefined);
      if (res.ok) {
        setTicketNotice(res.message);
        router.refresh();
        const d = await getActionDetailAction(slug, action.id);
        if (d.ok) setDetail(d.data);
      } else {
        setError(res.message);
      }
    });
  }

  function handleSyncTicket() {
    setError(null);
    setTicketNotice(null);
    start(async () => {
      const res = await syncActionTicketStatusAction(slug, action.id);
      if (res.ok) {
        setTicketNotice(res.message);
        router.refresh();
        const d = await getActionDetailAction(slug, action.id);
        if (d.ok) setDetail(d.data);
      } else {
        setError(res.message);
      }
    });
  }

  const chosenIntegration =
    activeTicketIntegrations.find((t) => t.id === selectedTicketIntegrationId) ?? activeTicketIntegrations[0] ?? null;

  const header = (
    <>
      <span className="ds-id" id="act-drawer-title">{refCode('ACT', action.id)}</span>
      <StatusTag status={action.effectiveStatus} />
      {action.originId && ORIGIN_SCREEN[action.originType] ? (
        <a className="ds-chip" href={`/t/${slug}/${ORIGIN_SCREEN[action.originType]}?ouvrir=${action.originId}`} title="Ouvrir l’origine de cette action">
          {ORIGIN_LABEL[action.originType] ?? action.originType} ↗
        </a>
      ) : (
        <span className="ds-chip">{ORIGIN_LABEL[action.originType] ?? action.originType}</span>
      )}
    </>
  );

  return (
    <Drawer header={header} labelId="act-drawer-title" onClose={onClose}>
      <form onSubmit={keepValues(saveDetails)} className="drawer-section">
        <label className="field">Intitulé<input name="title" defaultValue={action.title} minLength={2} required disabled={!canManage} /></label>
        <label className="field">Description<textarea name="description" defaultValue={action.description ?? ''} rows={2} disabled={!canManage} /></label>
        <div className="risk-form-grid">
          <label className="field">Responsable<select name="ownerUserId" defaultValue={action.ownerUserId ?? ''} disabled={!canManage}><option value="">- Non attribuée -</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
          <label className="field">Priorité<select name="priority" defaultValue={action.priority} disabled={!canManage}><option value="p1">P1 : haute</option><option value="p2">P2 : moyenne</option><option value="p3">P3 : basse</option></select></label>
          <label className="field">Échéance<input type="date" name="dueDate" defaultValue={action.dueDate?.slice(0, 10) ?? ''} disabled={!canManage} /></label>
        </div>
        {canManage ? <button type="submit" className="btn btn-ghost btn-sm" disabled={pending} style={{ marginTop: 8 }}>{pending ? 'Enregistrement…' : 'Enregistrer'}</button> : null}
      </form>

      <div className="drawer-section">
        <p className="drawer-section-label">Statut</p>
        <div className="status-flow">
          {STORED_STATUSES.map((s) => (
            <button key={s} className={`btn btn-ghost btn-sm st--${s}`} aria-pressed={action.status === s} disabled={!canManage || pending} onClick={() => run(() => setActionStatusAction(slug, { actionId: action.id, status: s }))}>{STATUS_LABEL[s]}</button>
          ))}
        </div>
      </div>

      <div className="drawer-section">
        <p className="drawer-section-label">Ticketing externe</p>
        {action.externalTicketKey ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {action.externalTicketUrl ? (
                <a
                  href={action.externalTicketUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ds-chip accent"
                  style={{ textDecoration: 'none' }}
                >
                  {ticketProviderShort(action.externalTicketProvider)} · {action.externalTicketKey} ↗
                </a>
              ) : (
                <span className="ds-chip accent">
                  {ticketProviderShort(action.externalTicketProvider)} · {action.externalTicketKey}
                </span>
              )}
              {action.externalTicketStatus ? (
                <span className="pill pill--info">{action.externalTicketStatus}</span>
              ) : null}
              {canManage ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={pending}
                  onClick={handleSyncTicket}
                >
                  {pending ? 'Synchronisation...' : 'Synchroniser le statut'}
                </button>
              ) : null}
            </div>
            {action.externalTicketSyncedAt ? (
              <span className="ds-muted" style={{ fontSize: 11.5 }}>
                Dernière synchronisation : {new Date(action.externalTicketSyncedAt).toLocaleString('fr-FR')}
              </span>
            ) : null}
          </div>
        ) : activeTicketIntegrations.length > 0 && canManage ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {activeTicketIntegrations.length > 1 ? (
              <select
                value={selectedTicketIntegrationId}
                onChange={(e) => setSelectedTicketIntegrationId(e.target.value)}
                aria-label="Connecteur ticketing"
              >
                {activeTicketIntegrations.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({ticketProviderShort(t.provider)} · {t.projectKey})
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending}
              onClick={handlePushTicket}
            >
              {pending
                ? 'Création du ticket...'
                : `Créer ticket ${ticketProviderShort(chosenIntegration?.provider)}`}
            </button>
          </div>
        ) : (
          <p className="risk-mut-hint" style={{ margin: 0 }}>
            Aucun outil de ticketing connecté.{' '}
            <a href={`/t/${slug}/parametres?section=integrations`}>
              Configurer Jira / GitHub / Linear dans Paramètres &gt; Intégrations &amp; API
            </a>
            .
          </p>
        )}
        {ticketNotice ? (
          <p className="ds-muted" style={{ margin: '6px 0 0', color: 'var(--ok)', fontSize: 12 }} role="status">
            {ticketNotice}
          </p>
        ) : null}
      </div>

      {detail && detail.links.length > 0 ? (
        <div className="drawer-section">
          <p className="drawer-section-label">Exigences & contrôles liés</p>
          <div className="ds-refchips" style={{ gap: 6 }}>{detail.links.map((l) => <span className="ds-refchip" key={`${l.targetType}-${l.targetId}`}><span className="dot" />{l.label}</span>)}</div>
        </div>
      ) : null}

      <Subtasks slug={slug} actionId={action.id} detail={detail} canManage={canManage} onChanged={() => run(async () => ({ ok: true }), true)} />
      <Comments slug={slug} actionId={action.id} detail={detail} canManage={canManage} onChanged={() => run(async () => ({ ok: true }), true)} />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </Drawer>
  );
}

function Subtasks({ slug, actionId, detail, canManage, onChanged }: { slug: string; actionId: string; detail: ActionDetail | null; canManage: boolean; onChanged: () => void }) {
  const [title, setTitle] = useState('');
  const [pending, start] = useTransition();
  return (
    <div className="drawer-section">
      <p className="drawer-section-label">Sous-tâches</p>
      {detail === null ? <p className="risk-mut-hint">Chargement…</p> : (
        <div className="action-subtasks">
          {detail.subtasks.map((s) => (
            <div className={`subtask-row${s.done ? ' done' : ''}`} key={s.id}>
              <input type="checkbox" checked={s.done} disabled={!canManage || pending} onChange={(e) => start(async () => { await toggleSubtaskAction(slug, { subtaskId: s.id, done: e.target.checked }); onChanged(); })} />
              <label>{s.title}</label>
            </div>
          ))}
          {detail.subtasks.length === 0 ? <p className="risk-mut-hint">Aucune sous-tâche.</p> : null}
        </div>
      )}
      {canManage ? (
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input placeholder="Ajouter une sous-tâche…" value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1 }} />
          <button className="btn btn-ghost btn-sm" disabled={pending || title.trim().length === 0} onClick={() => start(async () => { await addSubtaskAction(slug, { actionId, title: title.trim() }); setTitle(''); onChanged(); })}>Ajouter</button>
        </div>
      ) : null}
    </div>
  );
}

function Comments({ slug, actionId, detail, canManage, onChanged }: { slug: string; actionId: string; detail: ActionDetail | null; canManage: boolean; onChanged: () => void }) {
  const [body, setBody] = useState('');
  const [pending, start] = useTransition();
  return (
    <div className="drawer-section">
      <p className="drawer-section-label">Commentaires</p>
      {detail === null ? <p className="risk-mut-hint">Chargement…</p> : (
        <div className="comment-thread">
          {detail.comments.map((c) => (
            <div className="comment" key={c.id}><div className="comment-head"><span>{c.authorName ?? 'Utilisateur'}</span><span>{new Date(c.createdAt).toLocaleDateString('fr-FR')}</span></div>{c.body}</div>
          ))}
          {detail.comments.length === 0 ? <p className="risk-mut-hint">Aucun commentaire.</p> : null}
        </div>
      )}
      {canManage ? (
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input placeholder="Ajouter un commentaire…" value={body} onChange={(e) => setBody(e.target.value)} style={{ flex: 1 }} />
          <button className="btn btn-ghost btn-sm" disabled={pending || body.trim().length === 0} onClick={() => start(async () => { await addCommentAction(slug, { actionId, body: body.trim() }); setBody(''); onChanged(); })}>Publier</button>
        </div>
      ) : null}
    </div>
  );
}
