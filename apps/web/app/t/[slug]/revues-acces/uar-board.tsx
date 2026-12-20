'use client';

import {
  UAR_DECISION_LABEL,
  computeUarProgress,
  parseAccessReviewCsv,
  type UarDecision,
} from '@toron/core';
import type {
  AccessReviewCampaignRow,
  AccessReviewItemRow,
  TenantMember,
} from '@toron/db';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { PageGuide } from '@/components/page-guide';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';

import {
  addManualUarAccountAction,
  createActionFromUarItemAction,
  createUarCampaignAction,
  decideUarItemAction,
  deleteUarCampaignAction,
  importCsvToUarAction,
  importToronMembersToUarAction,
  sealUarCampaignAction,
} from './uar-actions';

type FilterMode = 'tous' | 'en_attente' | 'privilegies' | 'actions';

const DECISION_PILL: Record<UarDecision, string> = {
  en_attente: 'pill pill--muted',
  maintenu: 'pill pill--ok',
  reduire: 'pill pill--warn',
  revoquer: 'pill pill--danger',
};

const CSV_SAMPLE = [
  'nom;email;role;privilegie;derniere_connexion',
  'Alice Martin;alice.martin@entreprise.fr;Admin Production;oui;2026-04-12',
  'Marc Lefevre;marc.lefevre@entreprise.fr;Developpeur;non;2026-04-10',
  'svc-backup-legacy;backup@entreprise.fr;Root S3;oui;2025-11-03',
  'Camille Bernard;camille.bernard@entreprise.fr;Lecture seule;non;2026-03-28',
].join('\n');

function accountInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]!}${parts[parts.length - 1]![0]!}`.toUpperCase();
}

function formatYmdFr(ymd: string | null | undefined): string {
  if (!ymd) return '-';
  const parts = ymd.slice(0, 10).split('-');
  if (parts.length !== 3) return ymd;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatTimestampFr(value: Date | string | null | undefined): string {
  if (!value) return '-';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return '-';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

export function UarBoard({
  slug,
  today,
  canEdit,
  currentUserId,
  campaigns,
  items,
  members,
}: {
  slug: string;
  today: string;
  canEdit: boolean;
  currentUserId: string;
  campaigns: AccessReviewCampaignRow[];
  items: AccessReviewItemRow[];
  members: TenantMember[];
}) {
  const router = useRouter();
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(
    campaigns[0]?.id ?? null,
  );
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('tous');
  const [feedback, setFeedback] = useState<{ text: string; linkHref?: string; linkLabel?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Dialog states
  const [createOpen, setCreateOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [sealOpen, setSealOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AccessReviewCampaignRow | null>(null);

  // Inline justification editor state
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteDecision, setNoteDecision] = useState<UarDecision>('maintenu');

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) ?? campaigns[0] ?? null,
    [campaigns, selectedCampaignId],
  );

  const itemsByCampaign = useMemo(() => {
    const map = new Map<string, AccessReviewItemRow[]>();
    for (const it of items) {
      const arr = map.get(it.campaignId);
      if (arr) arr.push(it);
      else map.set(it.campaignId, [it]);
    }
    return map;
  }, [items]);

  const activeItems = useMemo(
    () => (selectedCampaign ? itemsByCampaign.get(selectedCampaign.id) ?? [] : []),
    [itemsByCampaign, selectedCampaign],
  );

  const activeProgress = useMemo(() => computeUarProgress(activeItems), [activeItems]);

  const kpis = useMemo(() => {
    let openCampaigns = 0;
    let sealedCampaigns = 0;
    let pendingItems = 0;
    let privilegedPending = 0;
    for (const c of campaigns) {
      if (c.status === 'cloturee') {
        sealedCampaigns += 1;
      } else {
        openCampaigns += 1;
        pendingItems += Math.max(0, c.totalItems - c.decidedItems);
        privilegedPending += c.privilegedPending;
      }
    }
    return { openCampaigns, sealedCampaigns, pendingItems, privilegedPending };
  }, [campaigns]);

  const filterCounts = useMemo(() => {
    let enAttente = 0;
    let privilegies = 0;
    let actions = 0;
    for (const it of activeItems) {
      if (it.decision === 'en_attente') enAttente += 1;
      if (it.isPrivileged) privilegies += 1;
      if (it.decision === 'revoquer' || it.decision === 'reduire') actions += 1;
    }
    return {
      tous: activeItems.length,
      en_attente: enAttente,
      privilegies,
      actions,
    };
  }, [activeItems]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (filter === 'en_attente' && it.decision !== 'en_attente') return false;
      if (filter === 'privilegies' && !it.isPrivileged) return false;
      if (filter === 'actions' && it.decision !== 'revoquer' && it.decision !== 'reduire') {
        return false;
      }
      if (q) {
        const hay = `${it.accountName} ${it.accountEmail ?? ''} ${it.privilegeLevel} ${it.justification ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeItems, filter, query]);

  const csvPreview = useMemo(() => parseAccessReviewCsv(csvText), [csvText]);
  const csvPrivilegedPreview = useMemo(
    () => csvPreview.filter((p) => p.isPrivileged).length,
    [csvPreview],
  );

  const isSelectedOpen = selectedCampaign?.status === 'ouverte';
  const defaultDueDate = useMemo(() => addDaysYmd(today, 14), [today]);

  function clearMessages() {
    setError(null);
    setFeedback(null);
  }

  function handleCreateCampaign(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    clearMessages();
    startTransition(async () => {
      const res = await createUarCampaignAction(slug, fd);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      form.reset();
      setCreateOpen(false);
      setSelectedCampaignId(res.campaignId);
      setFilter('tous');
      setQuery('');
      setFeedback({
        text:
          res.importedCount > 0
            ? `Campagne créée avec ${res.importedCount} membre${res.importedCount > 1 ? 's' : ''} Toron pré-importé${res.importedCount > 1 ? 's' : ''}.`
            : 'Campagne de revue d’accès créée. Importez vos comptes pour commencer.',
      });
      router.refresh();
    });
  }

  function handleImportMembers() {
    if (!selectedCampaign) return;
    clearMessages();
    startTransition(async () => {
      const res = await importToronMembersToUarAction(slug, selectedCampaign.id);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      if (res.added === 0) {
        setFeedback({
          text: 'Tous les membres actuels de Toron figurent déjà dans cette campagne.',
        });
      } else {
        setFeedback({
          text: `${res.added} membre${res.added > 1 ? 's' : ''} Toron importé${res.added > 1 ? 's' : ''}${res.skipped > 0 ? ` (${res.skipped} déjà présent${res.skipped > 1 ? 's' : ''})` : ''}.`,
        });
      }
      router.refresh();
    });
  }

  function handleImportCsv(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedCampaign) return;
    clearMessages();
    startTransition(async () => {
      const res = await importCsvToUarAction(slug, selectedCampaign.id, csvText);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setCsvOpen(false);
      setCsvText('');
      setFeedback({
        text:
          res.added > 0
            ? `${res.added} compte${res.added > 1 ? 's' : ''} importé${res.added > 1 ? 's' : ''} depuis le CSV${res.skipped > 0 ? ` (${res.skipped} doublon${res.skipped > 1 ? 's' : ''} ignoré${res.skipped > 1 ? 's' : ''})` : ''}.`
            : 'Aucun nouveau compte ajouté (toutes les lignes étaient déjà présentes).',
      });
      router.refresh();
    });
  }

  function handleCsvFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function handleManualAdd(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedCampaign) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    clearMessages();
    startTransition(async () => {
      const res = await addManualUarAccountAction(slug, selectedCampaign.id, fd);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      form.reset();
      setManualOpen(false);
      setFeedback({ text: 'Compte ajouté à la campagne.' });
      router.refresh();
    });
  }

  function handleQuickDecision(item: AccessReviewItemRow, decision: UarDecision) {
    clearMessages();
    startTransition(async () => {
      const res = await decideUarItemAction(slug, item.id, decision, item.justification);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      if (editingNoteId === item.id) {
        setNoteDecision(decision);
      }
      router.refresh();
    });
  }

  function openNoteEditor(item: AccessReviewItemRow) {
    setEditingNoteId(item.id);
    setNoteDraft(item.justification ?? '');
    setNoteDecision(item.decision === 'en_attente' ? 'maintenu' : item.decision);
  }

  function saveNoteEditor(itemId: string) {
    clearMessages();
    startTransition(async () => {
      const res = await decideUarItemAction(slug, itemId, noteDecision, noteDraft);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setEditingNoteId(null);
      setNoteDraft('');
      setFeedback({ text: 'Décision et justification enregistrées.' });
      router.refresh();
    });
  }

  function handleCreateAction(item: AccessReviewItemRow) {
    clearMessages();
    startTransition(async () => {
      const res = await createActionFromUarItemAction(slug, item.id);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setFeedback({
        text: `Action corrective P1 créée pour ${item.accountName} (échéance 7 jours).`,
        linkHref: `/t/${slug}/plan-action`,
        linkLabel: 'Ouvrir le Plan d’action',
      });
      router.refresh();
    });
  }

  function handleSealCampaign() {
    if (!selectedCampaign) return;
    clearMessages();
    startTransition(async () => {
      const res = await sealUarCampaignAction(slug, selectedCampaign.id);
      if (!res.ok) {
        setError(res.message);
        setSealOpen(false);
        return;
      }
      setSealOpen(false);
      setEditingNoteId(null);
      setFeedback({
        text: `Campagne clôturée et scellée. Empreinte SHA-256 : ${res.sha256.slice(0, 16)}...`,
        linkHref: `/t/${slug}/preuves`,
        linkLabel: 'Voir la preuve au Coffre',
      });
      router.refresh();
    });
  }

  function handleDeleteCampaign() {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    const targetTitle = deleteTarget.title;
    clearMessages();
    startTransition(async () => {
      const res = await deleteUarCampaignAction(slug, targetId);
      if (!res.ok) {
        setError(res.message);
        setDeleteTarget(null);
        return;
      }
      setDeleteTarget(null);
      if (selectedCampaignId === targetId) {
        const next = campaigns.find((c) => c.id !== targetId);
        setSelectedCampaignId(next?.id ?? null);
      }
      setFeedback({ text: `Campagne « ${targetTitle} » supprimée.` });
      router.refresh();
    });
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {/* En-tete de page avec guide ISO 27001 / SOC 2 et bouton de creation */}
      <div className="page-head" style={{ marginBottom: 4 }}>
        <div>
          <h1>Revues d’accès utilisateurs</h1>
          <p className="sub">
            Recensez et réexaminez périodiquement les droits d’accès (ISO 27001 A.5.18 / A.8.2, SOC 2 CC6.2), déclenchez les actions de révocation P1 et scellez un rapport SHA-256 opposable.
          </p>
        </div>
        <div className="page-head-actions" style={{ alignItems: 'center' }}>
          <PageGuide
            id="revues-acces"
            title="Mener une revue d’accès (ISO 27001 A.5.18 / SOC 2 CC6.2)"
            summary="Quatre étapes pour auditer vos habilitations et produire une preuve SHA-256 prête pour l’auditeur."
            steps={[
              {
                title: '1. Créer une campagne ciblée',
                body: 'Choisissez le système audité (Toron, Active Directory, AWS, GitHub, ERP), le réviseur et l’échéance. Cochez l’import Toron pour pré-remplir immédiatement vos membres actifs.',
              },
              {
                title: '2. Alimenter la liste des comptes',
                body: 'Importez les membres Toron en 1 clic, collez un export CSV (5 colonnes : nom, e-mail, rôle, privilégié, dernière connexion) ou ajoutez un compte de service manuellement.',
                snippet: 'Alice Martin;alice@entreprise.fr;Admin Prod;oui;2026-04-12',
              },
              {
                title: '3. Trancher chaque habilitation et créer les actions P1',
                body: 'Passez d’abord en revue les comptes à privilèges. Cliquez Maintenir, Réduire ou Révoquer avec une justification, puis cliquez « + Action » pour ouvrir une tâche P1 à 7 jours dans le Plan d’action.',
              },
              {
                title: '4. Clôturer et sceller la preuve SHA-256',
                body: 'Une fois les comptes examinés, cliquez sur « Clôturer & sceller ». Toron fige la campagne et dépose le rapport JSON horodaté et son empreinte SHA-256 dans le Coffre de preuves.',
              },
            ]}
          />
          {canEdit ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setCreateOpen(true)}
            >
              + Nouvelle campagne
            </button>
          ) : null}
        </div>
      </div>

      {/* Bandeau KPI */}
      <div className="bcp-kpis" style={{ marginBottom: 0 }}>
        <div className="card kpi">
          <span className="kpi-label">Campagnes ouvertes</span>
          <span className="kpi-value">{kpis.openCampaigns}</span>
          <span className="kpi-sub">
            sur {campaigns.length} campagne{campaigns.length > 1 ? 's' : ''} au total
          </span>
        </div>
        <div className={`card kpi ${kpis.pendingItems > 0 ? 'kpi--warn' : 'kpi--ok'}`}>
          <span className="kpi-label">Comptes à décider</span>
          <span className="kpi-value">{kpis.pendingItems}</span>
          <span className="kpi-sub">en attente dans les revues ouvertes</span>
        </div>
        <div className={`card kpi ${kpis.privilegedPending > 0 ? 'kpi--danger' : 'kpi--ok'}`}>
          <span className="kpi-label">Privilèges en attente</span>
          <span className="kpi-value">{kpis.privilegedPending}</span>
          <span className="kpi-sub">comptes admin ou sensibles à prioriser</span>
        </div>
        <div className={`card kpi ${kpis.sealedCampaigns > 0 ? 'kpi--ok' : ''}`}>
          <span className="kpi-label">Campagnes scellées</span>
          <span className="kpi-value">{kpis.sealedCampaigns}</span>
          <span className="kpi-sub">rapports SHA-256 archivés au coffre</span>
        </div>
      </div>

      {/* Messages de retour */}
      {error ? (
        <div className="mut-band ent-alert--danger" style={{ marginTop: 0 }} role="alert">
          <p>{error}</p>
        </div>
      ) : null}
      {feedback ? (
        <div className="mut-band ent-alert--ok" style={{ marginTop: 0 }} role="status">
          <p>{feedback.text}</p>
          {feedback.linkHref && feedback.linkLabel ? (
            <a className="btn btn-ghost btn-sm mut-band-link" href={feedback.linkHref}>
              {feedback.linkLabel}
            </a>
          ) : null}
        </div>
      ) : null}

      {/* Etat vide global */}
      {campaigns.length === 0 ? (
        <div className="card ent-empty">
          <h3>Aucune campagne de revue d’accès</h3>
          <p>
            Démarrez votre première revue périodique des droits utilisateurs pour répondre aux exigences ISO 27001 A.5.18 et SOC 2 CC6.2. Vous pouvez importer les membres Toron en 1 clic ou charger un export CSV.
          </p>
          {canEdit ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setCreateOpen(true)}
            >
              + Lancer une première campagne
            </button>
          ) : null}
        </div>
      ) : (
        <>
          {/* Selecteur de campagnes */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
              gap: 12,
            }}
          >
            {campaigns.map((c) => {
              const isActive = selectedCampaign?.id === c.id;
              const pct = c.totalItems > 0 ? Math.round((c.decidedItems / c.totalItems) * 100) : 0;
              const isOverdue =
                c.status === 'ouverte' && Boolean(c.dueDate) && c.dueDate! < today;
              return (
                <button
                  key={c.id}
                  type="button"
                  className="card"
                  onClick={() => {
                    setSelectedCampaignId(c.id);
                    setEditingNoteId(null);
                    setFilter('tous');
                    setQuery('');
                  }}
                  style={{
                    padding: '14px 16px',
                    textAlign: 'left',
                    display: 'grid',
                    gap: 10,
                    alignContent: 'start',
                    borderColor: isActive ? 'var(--accent)' : undefined,
                    background: isActive
                      ? 'color-mix(in srgb, var(--accent) 5%, var(--surface))'
                      : undefined,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: 600,
                          color: 'var(--text)',
                          lineHeight: 1.3,
                        }}
                      >
                        {c.title}
                      </div>
                      <div className="ds-muted" style={{ marginTop: 3 }}>
                        {c.targetSystem}
                      </div>
                    </div>
                    <span className={`pill ${c.status === 'cloturee' ? 'pill--ok' : 'pill--info'}`}>
                      {c.status === 'cloturee' ? 'Scellée' : 'Ouverte'}
                    </span>
                  </div>

                  <div className="tooling">
                    <div className="tooling-track">
                      <div className="tooling-fill" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="tooling-pct">
                      {c.decidedItems}/{c.totalItems}
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 11,
                      color: 'var(--text-3)',
                    }}
                  >
                    <span>{c.reviewerName ? `Réviseur : ${c.reviewerName}` : 'Sans réviseur'}</span>
                    {c.dueDate ? (
                      <span
                        className="ds-mono"
                        style={{
                          marginLeft: 'auto',
                          color: isOverdue ? 'var(--danger)' : undefined,
                          fontWeight: isOverdue ? 600 : undefined,
                        }}
                      >
                        Éch. {formatYmdFr(c.dueDate)}
                      </span>
                    ) : null}
                  </div>

                  {c.status === 'ouverte' && (c.privilegedPending > 0 || c.revokeOrReduceCount > 0) ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {c.privilegedPending > 0 ? (
                        <span className="badge badge--danger">
                          {c.privilegedPending} privilège{c.privilegedPending > 1 ? 's' : ''} en attente
                        </span>
                      ) : null}
                      {c.revokeOrReduceCount > 0 ? (
                        <span className="badge badge--warn">
                          {c.revokeOrReduceCount} révoc. / réduc.
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Panneau detaille de la campagne selectionnee */}
          {selectedCampaign ? (
            <section style={{ display: 'grid', gap: 14 }}>
              {/* En-tete de la campagne active */}
              <div className="card" style={{ padding: '18px 20px', display: 'grid', gap: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 14,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                        {selectedCampaign.title}
                      </h2>
                      <span
                        className={`pill ${selectedCampaign.status === 'cloturee' ? 'pill--ok' : 'pill--info'}`}
                      >
                        {selectedCampaign.status === 'cloturee'
                          ? 'Clôturée & scellée SHA-256'
                          : 'Campagne ouverte'}
                      </span>
                      <span className="ds-chip">{selectedCampaign.targetSystem}</span>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '4px 16px',
                        fontSize: 12,
                        color: 'var(--text-2)',
                      }}
                    >
                      <span>
                        Réviseur : <strong>{selectedCampaign.reviewerName ?? 'Non assigné'}</strong>
                      </span>
                      <span>
                        Échéance :{' '}
                        <strong className="ds-mono">{formatYmdFr(selectedCampaign.dueDate)}</strong>
                      </span>
                      <span>
                        Créée le :{' '}
                        <strong className="ds-mono">
                          {formatTimestampFr(selectedCampaign.createdAt)}
                        </strong>
                      </span>
                      {selectedCampaign.closedAt ? (
                        <span>
                          Scellée le :{' '}
                          <strong className="ds-mono">
                            {formatTimestampFr(selectedCampaign.closedAt)}
                          </strong>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {selectedCampaign.sealedEvidenceId ? (
                      <a className="btn btn-ghost btn-sm" href={`/t/${slug}/preuves`}>
                        Preuve SHA-256 : {selectedCampaign.sealedEvidenceTitle ?? 'Ouvrir le coffre'}
                      </a>
                    ) : null}
                    {canEdit && isSelectedOpen ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={pending || activeItems.length === 0}
                        onClick={() => setSealOpen(true)}
                      >
                        Clôturer &amp; sceller la preuve SHA-256
                      </button>
                    ) : null}
                    {canEdit ? (
                      <RowMenu
                        ariaLabel={`Actions sur la campagne ${selectedCampaign.title}`}
                        items={[
                          ...(isSelectedOpen
                            ? [
                                {
                                  label: 'Importer les membres Toron',
                                  disabled: pending,
                                  onClick: handleImportMembers,
                                },
                                {
                                  label: 'Importer un fichier CSV',
                                  disabled: pending,
                                  onClick: () => setCsvOpen(true),
                                },
                                {
                                  label: 'Ajouter un compte manuellement',
                                  disabled: pending,
                                  onClick: () => setManualOpen(true),
                                },
                              ]
                            : []),
                          ...(selectedCampaign.sealedEvidenceId
                            ? [
                                {
                                  label: 'Ouvrir dans le Coffre de preuves',
                                  href: `/t/${slug}/preuves`,
                                },
                              ]
                            : []),
                          {
                            label: 'Supprimer la campagne',
                            danger: true,
                            disabled: pending,
                            onClick: () => setDeleteTarget(selectedCampaign),
                          },
                        ]}
                      />
                    ) : null}
                  </div>
                </div>

                {/* Barre de progression et ventilation */}
                <div style={{ display: 'grid', gap: 8 }}>
                  <div className="tooling">
                    <div className="tooling-track">
                      <div
                        className="tooling-fill"
                        style={{ width: `${activeProgress.pct}%` }}
                      />
                    </div>
                    <span className="tooling-pct" style={{ minWidth: 96 }}>
                      {activeProgress.decided}/{activeProgress.total} ({activeProgress.pct} %)
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <span className="ds-chip">
                      Total : {activeProgress.total}
                    </span>
                    <span className="pill pill--ok">
                      Maintenus : {activeItems.filter((i) => i.decision === 'maintenu').length}
                    </span>
                    <span className="pill pill--warn">
                      À réduire : {activeItems.filter((i) => i.decision === 'reduire').length}
                    </span>
                    <span className="pill pill--danger">
                      À révoquer : {activeItems.filter((i) => i.decision === 'revoquer').length}
                    </span>
                    <span className="pill pill--muted">
                      À décider : {activeProgress.total - activeProgress.decided}
                    </span>
                  </div>
                </div>
              </div>

              {/* Barre d'outils (hauteur 36px alignee) */}
              <div className="card ent-bar">
                <div className="ent-bar-group">
                  <div className="ds-search">
                    <svg
                      viewBox="0 0 24 24"
                      width="13"
                      height="13"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <circle cx="11" cy="11" r="7" />
                      <path d="M16.5 16.5 20.5 20.5" />
                    </svg>
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Rechercher compte, e-mail, rôle, justification..."
                    />
                  </div>

                  <div className="ds-legend" role="group" aria-label="Filtrer les comptes">
                    {(
                      [
                        { key: 'tous', label: `Tous (${filterCounts.tous})` },
                        { key: 'en_attente', label: `À décider (${filterCounts.en_attente})` },
                        { key: 'privilegies', label: `Privilégiés (${filterCounts.privilegies})` },
                        { key: 'actions', label: `Révoquer / Réduire (${filterCounts.actions})` },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className="ds-legend-item"
                        aria-pressed={filter === opt.key}
                        onClick={() => setFilter(opt.key)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {filter !== 'tous' || query.trim() ? (
                    <button
                      type="button"
                      className="ds-reset-btn"
                      onClick={() => {
                        setFilter('tous');
                        setQuery('');
                      }}
                    >
                      Réinitialiser · {filteredItems.length}/{activeItems.length}
                    </button>
                  ) : null}
                </div>

                {canEdit && isSelectedOpen ? (
                  <div className="ent-bar-group">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={pending}
                      onClick={handleImportMembers}
                    >
                      Importer membres Toron
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={pending}
                      onClick={() => setCsvOpen(true)}
                    >
                      Importer CSV
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={pending}
                      onClick={() => setManualOpen(true)}
                    >
                      + Ajouter un compte
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Tableau des comptes */}
              {activeItems.length === 0 ? (
                <div className="card ent-empty">
                  <h3>Aucun compte dans cette campagne</h3>
                  <p>
                    Importez vos membres Toron en 1 clic, collez un export CSV de votre annuaire ou ajoutez un compte manuellement.
                  </p>
                  {canEdit && isSelectedOpen ? (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={pending}
                        onClick={handleImportMembers}
                      >
                        Importer les membres Toron
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={pending}
                        onClick={() => setCsvOpen(true)}
                      >
                        Importer un CSV
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={pending}
                        onClick={() => setManualOpen(true)}
                      >
                        + Ajouter un compte
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="card ent-empty">
                  <h3>Aucun compte ne correspond aux filtres</h3>
                  <p>Modifiez votre recherche ou réinitialisez le filtre actif.</p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setFilter('tous');
                      setQuery('');
                    }}
                  >
                    Afficher tous les comptes ({activeItems.length})
                  </button>
                </div>
              ) : (
                <div className="ds-table-card">
                  <div className="ds-scroll">
                    <table
                      className="ds-table"
                      style={{ width: '100%', minWidth: 920, tableLayout: 'fixed' }}
                    >
                      <thead>
                        <tr>
                          <th>Compte</th>
                          <th style={{ width: 196 }}>Habilitation &amp; activité</th>
                          <th style={{ width: 215 }}>Décision &amp; justification</th>
                          {canEdit && isSelectedOpen ? (
                            <th style={{ width: 325, textAlign: 'right' }}>Actions</th>
                          ) : null}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredItems.map((item) => {
                          const needsAction =
                            item.decision === 'revoquer' || item.decision === 'reduire';
                          const isEditingNote = editingNoteId === item.id;
                          const compactActionBtn = {
                            padding: '0 7px',
                            minHeight: 28,
                            height: 28,
                            fontSize: 11,
                          } as const;
                          const menuItems: RowMenuItem[] = [];
                          if (canEdit && isSelectedOpen) {
                            menuItems.push({
                              label: item.justification
                                ? 'Modifier la justification'
                                : 'Ajouter une justification',
                              disabled: pending,
                              onClick: () => openNoteEditor(item),
                            });
                            if (needsAction && !item.linkedActionId) {
                              menuItems.push({
                                label: 'Créer une action corrective P1',
                                disabled: pending,
                                onClick: () => handleCreateAction(item),
                              });
                            }
                            if (item.linkedActionId) {
                              menuItems.push({
                                label: 'Ouvrir le Plan d’action',
                                href: `/t/${slug}/plan-action`,
                              });
                            }
                            if (item.decision !== 'en_attente') {
                              menuItems.push({
                                label: 'Remettre à décider',
                                disabled: pending,
                                onClick: () => handleQuickDecision(item, 'en_attente'),
                              });
                            }
                          }

                          return (
                            <tr key={item.id} style={{ cursor: 'default' }}>
                              <td>
                                <div className="ds-owner">
                                  <div className="ds-avatar" aria-hidden="true">
                                    {accountInitials(item.accountName)}
                                  </div>
                                  <div
                                    className="ds-primary"
                                    style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}
                                  >
                                    <div
                                      title={item.accountName}
                                      style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {item.accountName}
                                    </div>
                                    <small
                                      className="ds-mono"
                                      title={item.accountEmail ?? undefined}
                                      style={{
                                        display: 'block',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {item.accountEmail ?? 'Compte sans e-mail'}
                                    </small>
                                  </div>
                                </div>
                              </td>

                              <td>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                                  <span
                                    className="ds-chip"
                                    title={item.privilegeLevel}
                                    style={{
                                      maxWidth: '100%',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                    }}
                                  >
                                    {item.privilegeLevel}
                                  </span>
                                  {item.isPrivileged ? (
                                    <span className="badge badge--warn">Privilégié</span>
                                  ) : null}
                                </div>
                                {item.lastLoginAt ? (
                                  <div
                                    className="ds-muted ds-mono"
                                    title={item.lastLoginAt}
                                    style={{
                                      marginTop: 4,
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {item.lastLoginAt}
                                  </div>
                                ) : null}
                              </td>

                              <td>
                                <div style={{ display: 'grid', gap: 5, minWidth: 0 }}>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                                    <span className={DECISION_PILL[item.decision]}>
                                      {UAR_DECISION_LABEL[item.decision]}
                                    </span>
                                    {item.linkedActionId ? (
                                      <a
                                        href={`/t/${slug}/plan-action`}
                                        className="ds-chip accent"
                                      >
                                        Action P1 liée
                                      </a>
                                    ) : null}
                                  </div>

                                  {isEditingNote ? (
                                    <div
                                      style={{
                                        display: 'grid',
                                        gap: 6,
                                        marginTop: 4,
                                        padding: 8,
                                        borderRadius: 'var(--radius-m)',
                                        border: '1px solid var(--border-strong)',
                                        background: 'var(--surface-2)',
                                      }}
                                    >
                                      <select
                                        value={noteDecision}
                                        onChange={(e) =>
                                          setNoteDecision(e.target.value as UarDecision)
                                        }
                                        aria-label="Décision"
                                        style={{ minHeight: 30, fontSize: 12 }}
                                      >
                                        <option value="maintenu">Accès maintenu</option>
                                        <option value="reduire">Privilèges à réduire</option>
                                        <option value="revoquer">Accès à révoquer</option>
                                        <option value="en_attente">À décider</option>
                                      </select>
                                      <input
                                        type="text"
                                        value={noteDraft}
                                        onChange={(e) => setNoteDraft(e.target.value)}
                                        placeholder="Justification d’audit (ex. poste actif, départ collaborateur...)"
                                        maxLength={600}
                                        style={{ minHeight: 30, fontSize: 12 }}
                                      />
                                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                                        <button
                                          type="button"
                                          className="btn btn-ghost btn-sm"
                                          onClick={() => setEditingNoteId(null)}
                                        >
                                          Annuler
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-primary btn-sm"
                                          disabled={pending}
                                          onClick={() => saveNoteEditor(item.id)}
                                        >
                                          Enregistrer
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <>
                                      {item.justification ? (
                                        <div
                                          className="ds-muted"
                                          style={{ fontSize: 12, overflowWrap: 'anywhere' }}
                                        >
                                          {item.justification}
                                        </div>
                                      ) : null}
                                      {item.decidedByName ? (
                                        <div
                                          className="ds-muted ds-mono"
                                          title={`Par ${item.decidedByName}${item.decidedAt ? ` · ${formatTimestampFr(item.decidedAt)}` : ''}`}
                                          style={{
                                            fontSize: 10.5,
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          Par {item.decidedByName}
                                          {item.decidedAt
                                            ? ` · ${formatTimestampFr(item.decidedAt)}`
                                            : ''}
                                        </div>
                                      ) : null}
                                    </>
                                  )}
                                </div>
                              </td>

                              {canEdit && isSelectedOpen ? (
                                <td style={{ textAlign: 'right', paddingLeft: 10 }}>
                                  <div className="tbl-actions" style={{ gap: 4 }}>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      disabled={pending}
                                      aria-pressed={item.decision === 'maintenu'}
                                      onClick={() => handleQuickDecision(item, 'maintenu')}
                                      style={
                                        item.decision === 'maintenu'
                                          ? {
                                              ...compactActionBtn,
                                              borderColor: 'var(--ok)',
                                              color: 'var(--ok)',
                                              background:
                                                'color-mix(in srgb, var(--ok) 12%, transparent)',
                                            }
                                          : compactActionBtn
                                      }
                                    >
                                      Maintenir
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      disabled={pending}
                                      aria-pressed={item.decision === 'reduire'}
                                      onClick={() => handleQuickDecision(item, 'reduire')}
                                      style={
                                        item.decision === 'reduire'
                                          ? {
                                              ...compactActionBtn,
                                              borderColor: 'var(--warn)',
                                              color: 'var(--warn)',
                                              background:
                                                'color-mix(in srgb, var(--warn) 12%, transparent)',
                                            }
                                          : compactActionBtn
                                      }
                                    >
                                      Réduire
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      disabled={pending}
                                      aria-pressed={item.decision === 'revoquer'}
                                      onClick={() => handleQuickDecision(item, 'revoquer')}
                                      style={
                                        item.decision === 'revoquer'
                                          ? {
                                              ...compactActionBtn,
                                              borderColor: 'var(--danger)',
                                              color: 'var(--danger)',
                                              background:
                                                'color-mix(in srgb, var(--danger) 12%, transparent)',
                                            }
                                          : compactActionBtn
                                      }
                                    >
                                      Révoquer
                                    </button>
                                    {needsAction && !item.linkedActionId ? (
                                      <button
                                        type="button"
                                        className="btn btn-primary btn-sm"
                                        disabled={pending}
                                        onClick={() => handleCreateAction(item)}
                                        style={compactActionBtn}
                                        title="Créer une action corrective P1 dans le Plan d’action"
                                      >
                                        + Action
                                      </button>
                                    ) : null}
                                    <RowMenu
                                      ariaLabel={`Plus d’actions pour ${item.accountName}`}
                                      items={menuItems}
                                    />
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
              )}
            </section>
          ) : null}
        </>
      )}

      {/* Modale : Nouvelle campagne */}
      {createOpen ? (
        <Dialog
          title="Nouvelle campagne de revue d’accès"
          onClose={() => setCreateOpen(false)}
        >
          <form onSubmit={handleCreateCampaign} style={{ display: 'grid', gap: 12 }}>
            <label className="field" style={{ marginBottom: 0 }}>
              Intitulé de la campagne *
              <input
                name="title"
                required
                minLength={2}
                maxLength={180}
                placeholder="Ex. Revue trimestrielle des accès Q2 2026"
              />
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              Système ou périmètre audité *
              <input
                name="targetSystem"
                required
                minLength={2}
                maxLength={140}
                placeholder="Ex. Toron, Active Directory, AWS Production, GitHub..."
              />
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              Réviseur responsable
              <select name="reviewerUserId" defaultValue={currentUserId}>
                <option value="">Non assigné</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              Échéance de clôture
              <input name="dueDate" type="date" defaultValue={defaultDueDate} />
            </label>
            <label className="ent-inline-check">
              <input type="checkbox" name="importToronMembers" defaultChecked />
              <span>
                Pré-remplir immédiatement avec les membres actuels de l’espace Toron
              </span>
            </label>
            <div className="dialog-actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCreateOpen(false)}
              >
                Annuler
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Création…' : 'Créer la campagne'}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {/* Modale : Import CSV */}
      {csvOpen && selectedCampaign ? (
        <Dialog
          title={`Importer un CSV dans « ${selectedCampaign.title} »`}
          onClose={() => setCsvOpen(false)}
        >
          <form onSubmit={handleImportCsv} style={{ display: 'grid', gap: 12 }}>
            <p style={{ margin: 0 }}>
              Colonnes acceptées (séparateur point-virgule, virgule ou tabulation) :{' '}
              <code className="ds-mono">nom;email;role;privilegie;derniere_connexion</code>
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="file"
                accept=".csv,.tsv,.txt"
                onChange={handleCsvFileUpload}
                style={{ flex: 1, minWidth: 180 }}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCsvText(CSV_SAMPLE)}
              >
                Exemple CSV
              </button>
            </div>
            <label className="field" style={{ marginBottom: 0 }}>
              Contenu CSV
              <textarea
                rows={7}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={CSV_SAMPLE}
                style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="ds-chip">
                {csvPreview.length} compte{csvPreview.length > 1 ? 's' : ''} détecté
                {csvPreview.length > 1 ? 's' : ''}
              </span>
              {csvPrivilegedPreview > 0 ? (
                <span className="badge badge--warn">
                  {csvPrivilegedPreview} privilégié{csvPrivilegedPreview > 1 ? 's' : ''}
                </span>
              ) : null}
            </div>
            <div className="dialog-actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCsvOpen(false)}
              >
                Annuler
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={pending || csvPreview.length === 0}
              >
                {pending ? 'Import…' : `Importer (${csvPreview.length})`}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {/* Modale : Ajout manuel d'un compte */}
      {manualOpen && selectedCampaign ? (
        <Dialog
          title={`Ajouter un compte (${selectedCampaign.targetSystem})`}
          onClose={() => setManualOpen(false)}
        >
          <form onSubmit={handleManualAdd} style={{ display: 'grid', gap: 12 }}>
            <label className="field" style={{ marginBottom: 0 }}>
              Nom du compte ou collaborateur *
              <input
                name="accountName"
                required
                maxLength={160}
                placeholder="Ex. Claire Dupont ou svc-ci-deploy"
              />
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              Adresse e-mail (optionnel)
              <input
                name="accountEmail"
                type="email"
                maxLength={254}
                placeholder="claire.dupont@entreprise.fr"
              />
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              Niveau de privilège / Rôle *
              <input
                name="privilegeLevel"
                defaultValue="Utilisateur"
                maxLength={120}
                placeholder="Ex. Administrateur AWS, Mainteneur Git, Lecture seule"
              />
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              Dernière connexion ou observation (optionnel)
              <input
                name="lastLoginAt"
                maxLength={60}
                placeholder="Ex. 2026-04-12 ou Inactif > 90 j"
              />
            </label>
            <label className="ent-inline-check">
              <input type="checkbox" name="isPrivileged" />
              <span>Marquer comme compte à privilèges élevés</span>
            </label>
            <div className="dialog-actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setManualOpen(false)}
              >
                Annuler
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                {pending ? 'Ajout…' : 'Ajouter le compte'}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {/* Modale : Cloture & scellement SHA-256 */}
      {sealOpen && selectedCampaign ? (
        <Dialog
          title="Clôturer et sceller la preuve SHA-256"
          onClose={() => setSealOpen(false)}
        >
          <div style={{ display: 'grid', gap: 12 }}>
            <p style={{ margin: 0 }}>
              Cette opération fige la campagne <strong>{selectedCampaign.title}</strong> ({selectedCampaign.targetSystem}) en lecture seule et archive un rapport JSON complet scellé SHA-256 dans le Coffre de preuves.
            </p>

            <div
              style={{
                display: 'grid',
                gap: 6,
                padding: '10px 12px',
                borderRadius: 'var(--radius-m)',
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
                fontSize: 12.5,
              }}
            >
              <div>
                Comptes examinés :{' '}
                <strong className="ds-mono">
                  {activeProgress.decided} / {activeProgress.total} ({activeProgress.pct} %)
                </strong>
              </div>
              <div>
                Révoqués ou réduits :{' '}
                <strong className="ds-mono">{activeProgress.revokedOrReduced}</strong>
              </div>
              <div>
                Actions P1 liées :{' '}
                <strong className="ds-mono">
                  {activeItems.filter((i) => Boolean(i.linkedActionId)).length}
                </strong>
              </div>
            </div>

            {activeProgress.decided < activeProgress.total ? (
              <div className="mut-band ent-alert--danger" style={{ marginTop: 0 }}>
                <p>
                  Attention : {activeProgress.total - activeProgress.decided} compte
                  {activeProgress.total - activeProgress.decided > 1 ? 's' : ''} reste
                  {activeProgress.total - activeProgress.decided > 1 ? 'nt' : ''} au statut « À décider »
                  {activeProgress.privilegedPending > 0
                    ? ` (dont ${activeProgress.privilegedPending} compte${activeProgress.privilegedPending > 1 ? 's' : ''} à privilèges)`
                    : ''}
                  . Vous pouvez sceller l’état actuel ou terminer la revue avant clôture.
                </p>
              </div>
            ) : (
              <div className="mut-band ent-alert--ok" style={{ marginTop: 0 }}>
                <p>
                  Tous les comptes ont reçu une décision. Le rapport scellé SHA-256 sera valide 3 mois (récurrence trimestrielle).
                </p>
              </div>
            )}

            <div className="dialog-actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSealOpen(false)}
              >
                Annuler
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pending}
                onClick={handleSealCampaign}
              >
                {pending ? 'Scellement…' : 'Confirmer et sceller SHA-256'}
              </button>
            </div>
          </div>
        </Dialog>
      ) : null}

      {/* Modale : Suppression d'une campagne */}
      {deleteTarget ? (
        <Dialog
          title="Supprimer la campagne de revue"
          onClose={() => setDeleteTarget(null)}
        >
          <div style={{ display: 'grid', gap: 12 }}>
            <p style={{ margin: 0 }}>
              Confirmez-vous la suppression de la campagne <strong>{deleteTarget.title}</strong> ({deleteTarget.totalItems} compte{deleteTarget.totalItems > 1 ? 's' : ''}) ? Les éventuelles preuves déjà scellées au Coffre et actions déjà créées sont conservées.
            </p>
            <div className="dialog-actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setDeleteTarget(null)}
              >
                Annuler
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={pending}
                onClick={handleDeleteCampaign}
              >
                {pending ? 'Suppression…' : 'Supprimer définitivement'}
              </button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
