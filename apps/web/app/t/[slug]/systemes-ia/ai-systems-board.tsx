'use client';

import {
  AI_DEPLOYMENT_ROLE_LABEL,
  AI_RISK_LEVEL_LABEL,
  AI_RISK_LEVELS,
  AI_SYSTEM_DOMAINS,
  AI_SYSTEM_STATUS_LABEL,
  classifyEuAiActRisk,
  csvFileName,
  euAiActObligations,
  toCsv,
  type AiRiskLevel,
} from '@toron/core';
import type { AiSystemRow } from '@toron/db';
import { Dialog, Drawer } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { PageGuide } from '@/components/page-guide';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { refCode } from '@/lib/format';
import { useOpenItem } from '@/lib/use-open-item';

import {
  createAiComplianceActionAction,
  createAiSystemAction,
  deleteAiSystemAction,
  setAiSystemStatusAction,
  updateAiSystemAction,
} from './ai-systems-actions';

interface OptionRef {
  id: string;
  name: string;
}

type RiskFilter = 'tous' | AiRiskLevel;

const RISK_SHORT_LABEL: Record<AiRiskLevel, string> = {
  interdit: 'Interdit',
  haut_risque: 'Haut risque',
  gpai: 'GPAI',
  limite: 'Limité',
  minimal: 'Minimal',
};

const RISK_FILTER_ORDER: readonly RiskFilter[] = [
  'tous',
  'interdit',
  'haut_risque',
  'gpai',
  'limite',
  'minimal',
];

const RISK_SWATCH: Record<AiRiskLevel, string> = {
  interdit: 'var(--danger)',
  haut_risque: 'var(--risk-high)',
  gpai: 'var(--info)',
  limite: 'var(--warn)',
  minimal: 'var(--ok)',
};

const RISK_PILL_CLASS: Record<AiRiskLevel, string> = {
  interdit: 'pill pill--danger',
  haut_risque: 'pill pill--warn',
  gpai: 'pill pill--info',
  limite: 'pill pill--warn',
  minimal: 'pill pill--ok',
};

const ROLE_SHORT_LABEL: Record<AiSystemRow['deploymentRole'], string> = {
  deployer: 'Déployeur',
  provider: 'Fournisseur',
  importer: 'Importateur',
  distributor: 'Distributeur',
};

const STATUS_PILL_CLASS: Record<AiSystemRow['status'], string> = {
  en_evaluation: 'pill pill--info',
  approuve: 'pill pill--ok',
  surveillance: 'pill pill--warn',
  suspendu: 'pill pill--danger',
};

const ALL_STATUSES: readonly AiSystemRow['status'][] = [
  'en_evaluation',
  'approuve',
  'surveillance',
  'suspendu',
];

const RISK_BASIS_BY_LEVEL: Record<AiRiskLevel, string> = {
  interdit: 'Article 5 EU AI Act : pratique interdite dès février 2025 (suspension ou réarchitecture impérative).',
  haut_risque: 'Annexe III EU AI Act : système à haut risque (gestion des risques Art. 9, documentation Annexe IV, supervision humaine Art. 14, FRIA Art. 27).',
  gpai: 'Articles 53 et 55 EU AI Act : obligations GPAI (documentation modèle, droit d’auteur, évaluation des risques systémiques).',
  limite: 'Article 50 EU AI Act : obligation de transparence envers les utilisateurs et marquage des contenus générés.',
  minimal: 'Risque minimal : maîtrise de l’IA (Art. 4) et bonnes pratiques volontaires ISO/IEC 42001.',
};

function domainLabel(key: string): string {
  return AI_SYSTEM_DOMAINS.find((d) => d.key === key)?.label ?? key;
}

function safeInitials(name: string | null | undefined): string {
  if (!name) return '-';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '-';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function isDossierReady(s: AiSystemRow): boolean {
  return s.transparencyNotice && s.technicalDocReady && s.friaDone;
}

function riskPillStyle(level: AiRiskLevel): React.CSSProperties | undefined {
  if (level === 'haut_risque') {
    return {
      color: 'var(--risk-high)',
      borderColor: 'color-mix(in srgb, var(--risk-high) 42%, var(--border))',
      background: 'color-mix(in srgb, var(--risk-high) 12%, transparent)',
    };
  }
  return undefined;
}

export function AiSystemsBoard({
  slug,
  today,
  canManage,
  systems,
  members,
  suppliers,
  processing,
}: {
  slug: string;
  today: string;
  canManage: boolean;
  systems: AiSystemRow[];
  members: OptionRef[];
  suppliers: OptionRef[];
  processing: OptionRef[];
}) {
  const router = useRouter();
  const [openId, setOpenId] = useOpenItem(systems.map((s) => s.id));
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('tous');
  const [query, setQuery] = useState('');
  const [modalMode, setModalMode] = useState<{ kind: 'create' } | { kind: 'edit'; system: AiSystemRow } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AiSystemRow | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; actionLink?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const selected = systems.find((s) => s.id === openId) ?? null;

  const countsByRisk = useMemo(() => {
    const map: Record<AiRiskLevel, number> = {
      interdit: 0,
      haut_risque: 0,
      gpai: 0,
      limite: 0,
      minimal: 0,
    };
    for (const s of systems) map[s.riskLevel] = (map[s.riskLevel] ?? 0) + 1;
    return map;
  }, [systems]);

  const kpis = useMemo(() => {
    const total = systems.length;
    const prohibited = countsByRisk.interdit;
    const highRisk = countsByRisk.haut_risque;
    const highOrProhibited = prohibited + highRisk;
    const approved = systems.filter((s) => s.status === 'approuve').length;
    const compliant = systems.filter(isDossierReady).length;
    const compliantPct = total > 0 ? Math.round((compliant / total) * 100) : 0;
    const personalData = systems.filter((s) => s.usesPersonalData).length;
    const rgpdLinked = systems.filter((s) => s.usesPersonalData && Boolean(s.processingId)).length;
    const activeProhibited = systems.filter((s) => s.riskLevel === 'interdit' && s.status !== 'suspendu').length;
    return {
      total,
      prohibited,
      highRisk,
      highOrProhibited,
      approved,
      compliant,
      compliantPct,
      personalData,
      rgpdLinked,
      activeProhibited,
    };
  }, [systems, countsByRisk]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return systems.filter((s) => {
      if (riskFilter !== 'tous' && s.riskLevel !== riskFilter) return false;
      if (q) {
        const hay = [
          refCode('IA', s.id),
          s.name,
          s.provider,
          s.purpose,
          domainLabel(s.domain),
          s.ownerName ?? '',
          s.supplierName ?? '',
          s.processingName ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [systems, riskFilter, query]);

  function exportCsv() {
    const rowsToExport = filtered.length > 0 ? filtered : systems;
    const csv = toCsv(
      [
        { header: 'Référence', value: (r) => refCode('IA', r.id) },
        { header: 'Système IA', value: (r) => r.name },
        { header: 'Fournisseur / Éditeur', value: (r) => r.provider },
        { header: 'Domaine', value: (r) => domainLabel(r.domain) },
        { header: 'Finalité', value: (r) => r.purpose },
        { header: 'Rôle EU AI Act', value: (r) => AI_DEPLOYMENT_ROLE_LABEL[r.deploymentRole] ?? r.deploymentRole },
        { header: 'Niveau de risque', value: (r) => AI_RISK_LEVEL_LABEL[r.riskLevel] },
        { header: 'Statut', value: (r) => AI_SYSTEM_STATUS_LABEL[r.status] ?? r.status },
        { header: 'Données personnelles (RGPD)', value: (r) => r.usesPersonalData },
        { header: 'Traitement RGPD lié', value: (r) => r.processingName ?? '' },
        { header: 'Fournisseur tiers lié', value: (r) => r.supplierName ?? '' },
        { header: 'Transparence Art. 50', value: (r) => r.transparencyNotice },
        { header: 'Documentation Annexe IV', value: (r) => r.technicalDocReady },
        { header: 'FRIA Art. 27', value: (r) => r.friaDone },
        { header: 'Supervision humaine', value: (r) => r.humanOversight ?? '' },
        { header: 'Pilote', value: (r) => r.ownerName ?? '' },
        { header: 'Prochaine revue', value: (r) => r.nextReviewAt ?? '' },
      ],
      rowsToExport,
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = csvFileName(['toron', slug, 'systemes-ia'], today);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function handleStatusChange(id: string, status: AiSystemRow['status']) {
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await setAiSystemStatusAction(slug, id, status);
      if (!res.ok) setError(res.message);
      else {
        setFeedback({ text: `Statut mis à jour : ${AI_SYSTEM_STATUS_LABEL[status]}.` });
        router.refresh();
      }
    });
  }

  function handleComplianceAction(sys: AiSystemRow) {
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await createAiComplianceActionAction(slug, sys.id);
      if (!res.ok) setError(res.message);
      else {
        setFeedback({
          text: `Action de conformité EU AI Act créée dans le Plan d’action pour « ${sys.name} ».`,
          actionLink: true,
        });
        router.refresh();
      }
    });
  }

  function handleToggleReadiness(
    sys: AiSystemRow,
    field: 'transparencyNotice' | 'technicalDocReady' | 'friaDone',
    nextValue: boolean,
  ) {
    setError(null);
    setFeedback(null);
    const fd = new FormData();
    fd.set(field, String(nextValue));
    startTransition(async () => {
      const res = await updateAiSystemAction(slug, sys.id, fd);
      if (!res.ok) setError(res.message);
      else router.refresh();
    });
  }

  function handleDelete(sys: AiSystemRow) {
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await deleteAiSystemAction(slug, sys.id);
      if (!res.ok) {
        setError(res.message);
      } else {
        setConfirmDelete(null);
        if (openId === sys.id) setOpenId(null);
        setFeedback({ text: `Système IA « ${sys.name} » retiré du registre.` });
        router.refresh();
      }
    });
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Systèmes IA & Gouvernance</h1>
          <p className="sub">
            Inventoriez vos usages d’intelligence artificielle, qualifiez automatiquement leur niveau de risque
            au titre du Règlement UE 2024/1689 (EU AI Act) et suivez vos dossiers ISO/IEC 42001.
          </p>
        </div>
        <div className="page-head-actions" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <PageGuide
            id="systemes-ia"
            title="Guide EU AI Act (Règlement UE 2024/1689) & ISO/IEC 42001"
            summary="Structurez votre registre IA et vérifiez les obligations légales applicables selon le niveau de risque et votre rôle (déployeur ou fournisseur)."
            steps={[
              {
                title: '1. Recenser tous les systèmes IA',
                body: 'Déclarez les outils internes, SaaS métiers, chatbots, modèles locaux (Ollama) ou fonctionnalités IA embarquées chez vos fournisseurs.',
              },
              {
                title: '2. Vérifier les pratiques interdites (Art. 5) et le Haut risque (Annexe III)',
                body: 'Les pratiques interdites (notation sociale, biométrie temps réel non autorisée, manipulation subliminale) doivent être suspendues immédiatement. Les usages RH, crédit, santé, éducation et infrastructures critiques relèvent de l’Annexe III.',
              },
              {
                title: '3. Documenter Transparence (Art. 50), Annexe IV et FRIA (Art. 27)',
                body: 'Renseignez la notice d’information utilisateur, le dossier technique Annexe IV, la supervision humaine (Art. 14) et l’analyse d’impact sur les droits fondamentaux (FRIA).',
              },
              {
                title: '4. Relier RGPD, fournisseurs et Plan d’action',
                body: 'Associez chaque système traitant des données personnelles à sa fiche du Registre RGPD Art. 30, puis générez en 1 clic les actions correctives manquantes dans le Plan d’action.',
              },
            ]}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={exportCsv}
            disabled={systems.length === 0}
            title="Exporter le registre des systèmes IA au format CSV (Excel)"
          >
            <svg
              viewBox="0 0 24 24"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 4v11 M7.5 10.5 12 15l4.5-4.5 M5 19.5h14" />
            </svg>
            Exporter (CSV)
          </button>
          {canManage ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setModalMode({ kind: 'create' })}
            >
              + Déclarer un système IA
            </button>
          ) : null}
        </div>
      </div>

      {/* Bandeau KPI (4 indicateurs clés EU AI Act & RGPD) */}
      <div className="bcp-kpis ds-kpis">
        <div className="card kpi ds-kpi">
          <span className="kpi-label">Systèmes IA recensés</span>
          <span className="kpi-value">{kpis.total}</span>
          <span className="kpi-sub">
            {kpis.approved} approuvé{kpis.approved > 1 ? 's' : ''} · {kpis.total - kpis.approved} à suivre
          </span>
        </div>
        <div
          className={`card kpi ds-kpi ${
            kpis.prohibited > 0 ? 'kpi--danger' : kpis.highRisk > 0 ? 'kpi--warn' : 'kpi--ok'
          }`}
        >
          <span className="kpi-label">Haut risque / Interdits</span>
          <span className="kpi-value">{kpis.highOrProhibited}</span>
          <span className="kpi-sub">
            {kpis.prohibited} interdit{kpis.prohibited > 1 ? 's' : ''} (Art. 5) · {kpis.highRisk} haut risque (Ann. III)
          </span>
        </div>
        <div
          className={`card kpi ds-kpi ${
            kpis.total === 0 ? '' : kpis.compliant === kpis.total ? 'kpi--ok' : 'kpi--warn'
          }`}
        >
          <span className="kpi-label">Dossier conforme</span>
          <span className="kpi-value">
            {kpis.compliant}
            <span className="ds-muted" style={{ fontSize: 15, fontWeight: 500, marginLeft: 4 }}>
              /{kpis.total}
            </span>
          </span>
          <span className="kpi-sub">
            Transparence + Doc + FRIA ({kpis.compliantPct} %)
          </span>
        </div>
        <div
          className={`card kpi ds-kpi ${
            kpis.personalData > kpis.rgpdLinked ? 'kpi--warn' : kpis.personalData > 0 ? 'kpi--ok' : ''
          }`}
        >
          <span className="kpi-label">Données personnelles</span>
          <span className="kpi-value">{kpis.personalData}</span>
          <span className="kpi-sub">
            {kpis.rgpdLinked} lié{kpis.rgpdLinked > 1 ? 's' : ''} au registre RGPD Art. 30
          </span>
        </div>
      </div>

      {/* Alerte Art. 5 si pratique interdite non suspendue */}
      {kpis.activeProhibited > 0 ? (
        <div className="mut-band ent-alert--danger" style={{ marginBottom: 16 }} role="alert">
          <p>
            <b>
              {kpis.activeProhibited} système{kpis.activeProhibited > 1 ? 's' : ''} qualifié{kpis.activeProhibited > 1 ? 's' : ''} en pratique interdite (Art. 5 EU AI Act) non suspendu{kpis.activeProhibited > 1 ? 's' : ''}.
            </b>{' '}
            Suspendez l’usage ou réarchitecturez le dispositif avant tout déploiement en production.
          </p>
        </div>
      ) : null}

      {error ? (
        <div className="mut-band ent-alert--danger" style={{ marginBottom: 16 }} role="alert">
          <p>{error}</p>
        </div>
      ) : null}

      {feedback ? (
        <div className="mut-band ent-alert--ok" style={{ marginBottom: 16 }} role="status">
          <p>
            {feedback.text}{' '}
            {feedback.actionLink ? (
              <a href={`/t/${slug}/plan-action`}>Voir dans le Plan d’action</a>
            ) : null}
          </p>
        </div>
      ) : null}

      {/* Barre de filtres segmentés (36px) + recherche */}
      <div className="ds-toolbar">
        <div className="ds-legend" role="group" aria-label="Filtrer par niveau de risque EU AI Act">
          {RISK_FILTER_ORDER.map((key) => {
            const count = key === 'tous' ? systems.length : countsByRisk[key];
            const active = riskFilter === key;
            return (
              <button
                key={key}
                type="button"
                className="ds-legend-item"
                aria-pressed={active}
                onClick={() => setRiskFilter(key)}
              >
                {key !== 'tous' ? (
                  <span
                    className="ds-legend-swatch"
                    style={{ '--sw': RISK_SWATCH[key] } as React.CSSProperties}
                    aria-hidden="true"
                  />
                ) : null}
                <span>{key === 'tous' ? 'Tous' : RISK_SHORT_LABEL[key]}</span>
                <span className="ds-mono" style={{ fontSize: 10 }}>{count}</span>
              </button>
            );
          })}
        </div>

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
            placeholder="Rechercher un système IA, éditeur, domaine, pilote..."
            aria-label="Rechercher un système IA"
          />
        </div>

        {riskFilter !== 'tous' || query.trim() ? (
          <button
            type="button"
            className="ds-reset-btn"
            onClick={() => {
              setRiskFilter('tous');
              setQuery('');
            }}
          >
            Réinitialiser · {filtered.length}/{systems.length}
          </button>
        ) : null}
      </div>

      {/* Tableau principal ou état vide */}
      {systems.length === 0 ? (
        <div className="card ds-card ent-empty">
          <h3>Aucun système IA recensé</h3>
          <p>
            Commencez votre registre EU AI Act (Règlement UE 2024/1689) et ISO/IEC 42001 : assistants internes,
            modèles locaux Ollama, outils RH, scoring ou copilotes SaaS. Toron qualifie automatiquement le risque et liste
            vos obligations légales.
          </p>
          {canManage ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setModalMode({ kind: 'create' })}
            >
              + Déclarer un premier système IA
            </button>
          ) : null}
        </div>
      ) : filtered.length === 0 ? (
        <div className="card ds-card ent-empty">
          <h3>Aucun système IA ne correspond aux filtres</h3>
          <p>Ajustez le niveau de risque sélectionné ou votre recherche texte pour afficher vos systèmes recensés.</p>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setRiskFilter('tous');
              setQuery('');
            }}
          >
            Afficher tous les systèmes ({systems.length})
          </button>
        </div>
      ) : (
        <div className="ds-table-card">
          <div className="ds-scroll">
            <table className="ds-table" style={{ width: '100%', minWidth: 880, tableLayout: 'fixed' }}>
              <thead>
                <tr>
                  <th>Système IA & éditeur</th>
                  <th style={{ width: 124, paddingLeft: 8, paddingRight: 8 }}>Risque EU AI Act</th>
                  <th style={{ width: 94, paddingLeft: 8, paddingRight: 8 }}>Rôle</th>
                  <th style={{ width: 132, paddingLeft: 8, paddingRight: 8 }}>Conformité</th>
                  <th style={{ width: 116, paddingLeft: 8, paddingRight: 8 }}>RGPD & Tiers</th>
                  <th style={{ width: 116, paddingLeft: 8, paddingRight: 8 }}>Pilote</th>
                  <th style={{ width: 120, paddingLeft: 8, paddingRight: 8 }}>Statut</th>
                  <th style={{ width: 112, paddingLeft: 6, paddingRight: 14, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((sys) => {
                  const doneCount =
                    (sys.transparencyNotice ? 1 : 0) +
                    (sys.technicalDocReady ? 1 : 0) +
                    (sys.friaDone ? 1 : 0);
                  const menuItems: RowMenuItem[] = [
                    { label: 'Ouvrir le détail', onClick: () => setOpenId(sys.id) },
                  ];
                  if (canManage) {
                    menuItems.push({
                      label: 'Modifier la fiche',
                      onClick: () => setModalMode({ kind: 'edit', system: sys }),
                    });
                    menuItems.push({
                      label: 'Planifier action conformité',
                      disabled: pending,
                      onClick: () => handleComplianceAction(sys),
                    });
                    if (sys.status !== 'approuve') {
                      menuItems.push({
                        label: 'Marquer Approuvé',
                        disabled: pending,
                        onClick: () => handleStatusChange(sys.id, 'approuve'),
                      });
                    }
                    if (sys.status !== 'surveillance') {
                      menuItems.push({
                        label: 'Placer sous surveillance',
                        disabled: pending,
                        onClick: () => handleStatusChange(sys.id, 'surveillance'),
                      });
                    }
                    if (sys.status !== 'suspendu') {
                      menuItems.push({
                        label: 'Suspendre le système',
                        disabled: pending,
                        onClick: () => handleStatusChange(sys.id, 'suspendu'),
                      });
                    }
                    menuItems.push({
                      label: 'Supprimer',
                      danger: true,
                      disabled: pending,
                      onClick: () => setConfirmDelete(sys),
                    });
                  }

                  return (
                    <tr key={sys.id} onClick={() => setOpenId(sys.id)}>
                      <td style={{ overflow: 'hidden' }}>
                        <div className="ds-primary" style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                            <span className="ds-id" style={{ fontSize: 9.5, padding: '1px 5px', flexShrink: 0 }}>
                              {refCode('IA', sys.id)}
                            </span>
                            <span
                              style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                              title={sys.name}
                            >
                              {sys.name}
                            </span>
                          </div>
                          <small
                            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            title={`${sys.provider} · ${domainLabel(sys.domain)}`}
                          >
                            {sys.provider} · {domainLabel(sys.domain)}
                          </small>
                        </div>
                      </td>
                      <td style={{ paddingLeft: 8, paddingRight: 8 }}>
                        <span
                          className={`${RISK_PILL_CLASS[sys.riskLevel]} ds-pill`}
                          style={{ ...riskPillStyle(sys.riskLevel), maxWidth: '100%' }}
                          title={AI_RISK_LEVEL_LABEL[sys.riskLevel]}
                        >
                          {RISK_SHORT_LABEL[sys.riskLevel]}
                        </span>
                      </td>
                      <td style={{ paddingLeft: 8, paddingRight: 8 }}>
                        <span
                          className="ds-chip"
                          style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}
                          title={AI_DEPLOYMENT_ROLE_LABEL[sys.deploymentRole] ?? sys.deploymentRole}
                        >
                          {ROLE_SHORT_LABEL[sys.deploymentRole]}
                        </span>
                      </td>
                      <td style={{ paddingLeft: 8, paddingRight: 8 }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <ReadinessDot
                            short="T"
                            label="Transparence Art. 50"
                            done={sys.transparencyNotice}
                          />
                          <ReadinessDot
                            short="D"
                            label="Documentation technique Annexe IV"
                            done={sys.technicalDocReady}
                          />
                          <ReadinessDot
                            short="F"
                            label="Analyse FRIA Art. 27"
                            done={sys.friaDone}
                          />
                          <span className="ds-mono" style={{ fontSize: 10, marginLeft: 1 }}>
                            {doneCount}/3
                          </span>
                        </div>
                      </td>
                      <td style={{ paddingLeft: 8, paddingRight: 8, overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start', minWidth: 0, maxWidth: '100%' }}>
                          {sys.usesPersonalData ? (
                            sys.processingId && sys.processingName ? (
                              <a
                                href={`/t/${slug}/traitements?ouvrir=${sys.processingId}`}
                                className="ds-chip accent"
                                style={{ textDecoration: 'none', maxWidth: '100%', overflow: 'hidden' }}
                                title={`Traitement RGPD lié : ${sys.processingName}`}
                              >
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  RGPD : {sys.processingName}
                                </span>
                              </a>
                            ) : (
                              <span
                                className="pill pill--warn ds-pill"
                                title="Ce système traite des données personnelles mais n’est pas encore lié à une fiche Art. 30"
                              >
                                RGPD à lier
                              </span>
                            )
                          ) : null}
                          {sys.supplierId && sys.supplierName ? (
                            <a
                              href={`/t/${slug}/fournisseurs?ouvrir=${sys.supplierId}`}
                              className="ds-chip"
                              style={{ textDecoration: 'none', maxWidth: '100%', overflow: 'hidden' }}
                              title={`Fournisseur lié : ${sys.supplierName}`}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                Tiers : {sys.supplierName}
                              </span>
                            </a>
                          ) : !sys.usesPersonalData ? (
                            <span className="ds-muted">-</span>
                          ) : null}
                        </div>
                      </td>
                      <td style={{ paddingLeft: 8, paddingRight: 8, overflow: 'hidden' }}>
                        <div className="ds-owner" style={{ maxWidth: '100%' }}>
                          <span className="ds-avatar">{safeInitials(sys.ownerName)}</span>
                          <span title={sys.ownerName ?? 'Non attribué'}>{sys.ownerName ?? 'Non attribué'}</span>
                        </div>
                      </td>
                      <td style={{ paddingLeft: 8, paddingRight: 8, overflow: 'hidden' }}>
                        <span
                          className={`${STATUS_PILL_CLASS[sys.status]} ds-pill`}
                          style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}
                          title={AI_SYSTEM_STATUS_LABEL[sys.status] ?? sys.status}
                        >
                          {AI_SYSTEM_STATUS_LABEL[sys.status] ?? sys.status}
                        </span>
                      </td>
                      <td style={{ paddingLeft: 6, paddingRight: 14, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div className="tbl-actions" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '0 8px' }}
                            onClick={() => setOpenId(sys.id)}
                          >
                            Détail
                          </button>
                          <RowMenu items={menuItems} ariaLabel={`Actions pour ${sys.name}`} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tiroir de détail interactif */}
      {selected ? (
        <AiSystemDetailDrawer
          key={selected.id}
          slug={slug}
          today={today}
          system={selected}
          canManage={canManage}
          pending={pending}
          onClose={() => setOpenId(null)}
          onEdit={() => setModalMode({ kind: 'edit', system: selected })}
          onStatusChange={(st) => handleStatusChange(selected.id, st)}
          onToggleReadiness={(field, val) => handleToggleReadiness(selected, field, val)}
          onCreateAction={() => handleComplianceAction(selected)}
          onAskDelete={() => setConfirmDelete(selected)}
        />
      ) : null}

      {/* Modale de création / édition avec qualification EU AI Act en direct */}
      {modalMode ? (
        <AiSystemFormDialog
          key={modalMode.kind === 'edit' ? modalMode.system.id : 'create'}
          slug={slug}
          mode={modalMode}
          members={members}
          suppliers={suppliers}
          processing={processing}
          onClose={() => setModalMode(null)}
          onSaved={(msg) => {
            setModalMode(null);
            setError(null);
            setFeedback({ text: msg });
            router.refresh();
          }}
        />
      ) : null}

      {/* Modale de confirmation de suppression */}
      {confirmDelete ? (
        <Dialog
          title={`Supprimer « ${confirmDelete.name} » ?`}
          onClose={() => setConfirmDelete(null)}
        >
          <p>
            Cette fiche sera définitivement retirée du registre EU AI Act. Les actions déjà créées dans le Plan
            d’action ainsi que le journal d’audit restent conservés.
          </p>
          <div className="dialog-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setConfirmDelete(null)}
            >
              Annuler
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={pending}
              onClick={() => handleDelete(confirmDelete)}
            >
              {pending ? 'Suppression…' : 'Supprimer définitivement'}
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function ReadinessDot({
  short,
  label,
  done,
}: {
  short: string;
  label: string;
  done: boolean;
}) {
  return (
    <span
      title={`${label} : ${done ? 'Conforme' : 'À compléter'}`}
      aria-label={`${label} : ${done ? 'Conforme' : 'À compléter'}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        height: 22,
        padding: '0 5px',
        borderRadius: 5,
        fontFamily: 'var(--font-mono)',
        fontSize: 10,
        fontWeight: 600,
        border: done
          ? '1px solid color-mix(in srgb, var(--ok) 45%, var(--border))'
          : '1px solid var(--border)',
        background: done
          ? 'color-mix(in srgb, var(--ok) 12%, transparent)'
          : 'var(--surface-2)',
        color: done ? 'var(--ok)' : 'var(--text-3)',
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          background: done ? 'var(--ok)' : 'var(--border-strong)',
          flexShrink: 0,
        }}
        aria-hidden="true"
      />
      {short}
    </span>
  );
}

function AiSystemDetailDrawer({
  slug,
  today,
  system,
  canManage,
  pending,
  onClose,
  onEdit,
  onStatusChange,
  onToggleReadiness,
  onCreateAction,
  onAskDelete,
}: {
  slug: string;
  today: string;
  system: AiSystemRow;
  canManage: boolean;
  pending: boolean;
  onClose: () => void;
  onEdit: () => void;
  onStatusChange: (status: AiSystemRow['status']) => void;
  onToggleReadiness: (
    field: 'transparencyNotice' | 'technicalDocReady' | 'friaDone',
    next: boolean,
  ) => void;
  onCreateAction: () => void;
  onAskDelete: () => void;
}) {
  const obligations = useMemo(
    () => euAiActObligations(system.riskLevel, system.usesPersonalData),
    [system.riskLevel, system.usesPersonalData],
  );
  const autoQual = useMemo(
    () => classifyEuAiActRisk(system.domain, system.purpose),
    [system.domain, system.purpose],
  );
  const reviewOverdue = Boolean(system.nextReviewAt && system.nextReviewAt < today);
  const doneCount =
    (system.transparencyNotice ? 1 : 0) +
    (system.technicalDocReady ? 1 : 0) +
    (system.friaDone ? 1 : 0);

  const header = (
    <>
      <span className="ds-id" id="ai-drawer-title">
        {refCode('IA', system.id)}
      </span>
      <span
        className={`${RISK_PILL_CLASS[system.riskLevel]} ds-pill`}
        style={riskPillStyle(system.riskLevel)}
      >
        {RISK_SHORT_LABEL[system.riskLevel]}
      </span>
      <span className={`${STATUS_PILL_CLASS[system.status]} ds-pill`}>
        {AI_SYSTEM_STATUS_LABEL[system.status] ?? system.status}
      </span>
    </>
  );

  return (
    <Drawer header={header} labelId="ai-drawer-title" onClose={onClose}>
      <div className="drawer-wide" style={{ display: 'grid', gap: 18 }}>
        {/* En-tête identité */}
        <div>
          <h3 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 6px', color: 'var(--text)' }}>
            {system.name}
          </h3>
          <p className="ds-muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55 }}>
            {system.purpose || 'Aucune finalité renseignée pour ce système.'}
          </p>
        </div>

        {/* Métadonnées clés */}
        <dl className="bcp-facts">
          <div>
            <dt>Éditeur / Modèle</dt>
            <dd>{system.provider}</dd>
          </div>
          <div>
            <dt>Domaine d’usage</dt>
            <dd>{domainLabel(system.domain)}</dd>
          </div>
          <div>
            <dt>Rôle EU AI Act</dt>
            <dd>{AI_DEPLOYMENT_ROLE_LABEL[system.deploymentRole] ?? system.deploymentRole}</dd>
          </div>
          <div>
            <dt>Classification</dt>
            <dd>{AI_RISK_LEVEL_LABEL[system.riskLevel]}</dd>
          </div>
          <div>
            <dt>Pilote désigné</dt>
            <dd>{system.ownerName ?? 'Non attribué'}</dd>
          </div>
          <div>
            <dt>Prochaine revue</dt>
            <dd className={reviewOverdue ? 'bcp-sub--danger' : 'ds-mono'}>
              {fmtDate(system.nextReviewAt)}
              {reviewOverdue ? ' (en retard)' : ''}
            </dd>
          </div>
          <div>
            <dt>Supervision humaine</dt>
            <dd>{system.humanOversight || 'Non documentée (Art. 14)'}</dd>
          </div>
        </dl>

        {/* Statut rapide */}
        {canManage ? (
          <div>
            <p className="drawer-section-label">Statut de gouvernance</p>
            <div className="ds-legend" role="group" aria-label="Changer le statut du système IA">
              {ALL_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  className="ds-legend-item"
                  aria-pressed={system.status === st}
                  disabled={pending}
                  onClick={() => {
                    if (system.status !== st) onStatusChange(st);
                  }}
                >
                  {AI_SYSTEM_STATUS_LABEL[st]}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Dossier conformité interactif */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <p className="drawer-section-label" style={{ margin: 0 }}>
              Pièces du dossier ISO/IEC 42001 & EU AI Act
            </p>
            <span className="ds-mono" style={{ fontSize: 11 }}>
              {doneCount}/3 validées
            </span>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <ComplianceCheckRow
              title="Notice de transparence utilisateur (Art. 50)"
              hint="Information explicite d’interaction avec une IA et marquage des contenus générés."
              checked={system.transparencyNotice}
              disabled={!canManage || pending}
              onChange={(next) => onToggleReadiness('transparencyNotice', next)}
            />
            <ComplianceCheckRow
              title="Documentation technique Annexe IV"
              hint="Architecture, jeux de données, performances, limites d’usage et journalisation (Art. 11-12)."
              checked={system.technicalDocReady}
              disabled={!canManage || pending}
              onChange={(next) => onToggleReadiness('technicalDocReady', next)}
            />
            <ComplianceCheckRow
              title="Analyse d’impact droits fondamentaux FRIA (Art. 27)"
              hint="Évaluation préalable des impacts sur les personnes, biais et mesures d’atténuation."
              checked={system.friaDone}
              disabled={!canManage || pending}
              onChange={(next) => onToggleReadiness('friaDone', next)}
            />
          </div>
        </div>

        {/* Checklist automatique des obligations EU AI Act */}
        <div>
          <p className="drawer-section-label">
            Obligations légales applicables ({obligations.length})
          </p>
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-m)',
              border: '1px solid var(--border)',
              background: 'var(--surface-2)',
              display: 'grid',
              gap: 8,
            }}
          >
            <p className="ds-muted" style={{ margin: 0, fontSize: 12 }}>
              <strong style={{ color: 'var(--text)' }}>Base réglementaire :</strong>{' '}
              {autoQual.level === system.riskLevel ? autoQual.basis : RISK_BASIS_BY_LEVEL[system.riskLevel]}
            </p>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 5, fontSize: 12.5, color: 'var(--text)' }}>
              {obligations.map((ob) => (
                <li key={ob}>{ob}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Liaisons Fournisseur & Registre RGPD */}
        <div>
          <p className="drawer-section-label">Liaisons Tiers & Registre RGPD</p>
          <div style={{ display: 'grid', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 'var(--radius-m)',
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
              }}
            >
              <div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>Fournisseur / Éditeur tiers</div>
                <div className="ds-muted" style={{ fontSize: 11.5 }}>
                  {system.supplierName ?? 'Aucun fournisseur rattaché dans le registre Tiers'}
                </div>
              </div>
              {system.supplierId ? (
                <a className="btn btn-ghost btn-sm" href={`/t/${slug}/fournisseurs?ouvrir=${system.supplierId}`}>
                  Ouvrir
                </a>
              ) : null}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 'var(--radius-m)',
                border:
                  system.usesPersonalData && !system.processingId
                    ? '1px solid color-mix(in srgb, var(--warn) 45%, var(--border))'
                    : '1px solid var(--border)',
                background:
                  system.usesPersonalData && !system.processingId
                    ? 'color-mix(in srgb, var(--warn) 8%, var(--surface-2))'
                    : 'var(--surface-2)',
              }}
            >
              <div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>
                  Registre RGPD Art. 30 ({system.usesPersonalData ? 'Données personnelles : Oui' : 'Sans données personnelles'})
                </div>
                <div className="ds-muted" style={{ fontSize: 11.5 }}>
                  {system.processingName
                    ? system.processingName
                    : system.usesPersonalData
                      ? 'Liaison manquante : associez un traitement RGPD dans Modifier la fiche.'
                      : 'Aucun traitement RGPD lié.'}
                </div>
              </div>
              {system.processingId ? (
                <a className="btn btn-ghost btn-sm" href={`/t/${slug}/traitements?ouvrir=${system.processingId}`}>
                  Ouvrir
                </a>
              ) : null}
            </div>
          </div>
        </div>

        {/* Actions pied de tiroir */}
        <div className="dialog-actions" style={{ flexWrap: 'wrap' }}>
          {canManage ? (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pending}
                onClick={onCreateAction}
              >
                + Planifier action conformité
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onEdit}
              >
                Modifier
              </button>
              <button
                type="button"
                className="btn btn-danger-ghost btn-sm"
                disabled={pending}
                onClick={onAskDelete}
              >
                Supprimer
              </button>
            </>
          ) : null}
          <span className="spacer" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Fermer
          </button>
        </div>
      </div>
    </Drawer>
  );
}

function ComplianceCheckRow({
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 12px',
        borderRadius: 'var(--radius-m)',
        border: checked
          ? '1px solid color-mix(in srgb, var(--ok) 38%, var(--border))'
          : '1px solid var(--border)',
        background: checked
          ? 'color-mix(in srgb, var(--ok) 6%, var(--surface-2))'
          : 'var(--surface-2)',
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          style={{ marginTop: 2 }}
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)' }}>{title}</div>
          <div className="ds-muted" style={{ fontSize: 11.5, marginTop: 2 }}>{hint}</div>
        </div>
      </div>
      <span className={`pill ${checked ? 'pill--ok' : 'pill--muted'} ds-pill`} style={{ flexShrink: 0 }}>
        {checked ? 'Fait' : 'À faire'}
      </span>
    </label>
  );
}

function AiSystemFormDialog({
  slug,
  mode,
  members,
  suppliers,
  processing,
  onClose,
  onSaved,
}: {
  slug: string;
  mode: { kind: 'create' } | { kind: 'edit'; system: AiSystemRow };
  members: OptionRef[];
  suppliers: OptionRef[];
  processing: OptionRef[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const initial = mode.kind === 'edit' ? mode.system : null;
  const isEdit = initial !== null;

  const [name, setName] = useState(initial?.name ?? '');
  const [provider, setProvider] = useState(initial?.provider ?? 'Interne');
  const [domain, setDomain] = useState(initial?.domain ?? 'chatbot_copilot');
  const [purpose, setPurpose] = useState(initial?.purpose ?? '');
  const [deploymentRole, setDeploymentRole] = useState<AiSystemRow['deploymentRole']>(
    initial?.deploymentRole ?? 'deployer',
  );
  const [riskOverridden, setRiskOverridden] = useState(isEdit);
  const [manualRisk, setManualRisk] = useState<AiRiskLevel>(
    initial?.riskLevel ?? classifyEuAiActRisk(initial?.domain ?? 'chatbot_copilot', initial?.purpose ?? '').level,
  );
  const [status, setStatus] = useState<AiSystemRow['status']>(initial?.status ?? 'en_evaluation');
  const [usesPersonalData, setUsesPersonalData] = useState(initial?.usesPersonalData ?? false);
  const [humanOversight, setHumanOversight] = useState(initial?.humanOversight ?? '');
  const [transparencyNotice, setTransparencyNotice] = useState(initial?.transparencyNotice ?? false);
  const [technicalDocReady, setTechnicalDocReady] = useState(initial?.technicalDocReady ?? false);
  const [friaDone, setFriaDone] = useState(initial?.friaDone ?? false);
  const [ownerUserId, setOwnerUserId] = useState(initial?.ownerUserId ?? '');
  const [supplierId, setSupplierId] = useState(initial?.supplierId ?? '');
  const [processingId, setProcessingId] = useState(initial?.processingId ?? '');
  const [nextReviewAt, setNextReviewAt] = useState(initial?.nextReviewAt ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const liveQualification = useMemo(
    () => classifyEuAiActRisk(domain, purpose),
    [domain, purpose],
  );

  const effectiveRiskLevel: AiRiskLevel = riskOverridden ? manualRisk : liveQualification.level;

  const liveObligations = useMemo(
    () => euAiActObligations(effectiveRiskLevel, usesPersonalData),
    [effectiveRiskLevel, usesPersonalData],
  );

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set('name', name);
    fd.set('provider', provider);
    fd.set('domain', domain);
    fd.set('purpose', purpose);
    fd.set('deploymentRole', deploymentRole);
    fd.set('riskLevel', effectiveRiskLevel);
    fd.set('status', status);
    fd.set('usesPersonalData', String(usesPersonalData));
    fd.set('humanOversight', humanOversight);
    fd.set('transparencyNotice', String(transparencyNotice));
    fd.set('technicalDocReady', String(technicalDocReady));
    fd.set('friaDone', String(friaDone));
    fd.set('ownerUserId', ownerUserId);
    fd.set('supplierId', supplierId);
    fd.set('processingId', processingId);
    fd.set('nextReviewAt', nextReviewAt);

    startTransition(async () => {
      const res = isEdit
        ? await updateAiSystemAction(slug, initial.id, fd)
        : await createAiSystemAction(slug, fd);
      if (!res.ok) {
        setError(res.message);
      } else {
        onSaved(
          isEdit
            ? `Fiche « ${name.trim()} » mise à jour.`
            : `Système IA « ${name.trim()} » enregistré (${RISK_SHORT_LABEL[effectiveRiskLevel]}).`,
        );
      }
    });
  }

  return (
    <Dialog
      title={isEdit ? `Modifier « ${initial.name} »` : 'Déclarer un système IA'}
      onClose={onClose}
    >
      <form onSubmit={onSubmit} style={{ display: 'grid', gap: 11 }}>
        {/* Bannière de qualification EU AI Act automatique en temps réel */}
        <div
          aria-live="polite"
          style={{
            padding: '11px 13px',
            borderRadius: 'var(--radius-m)',
            border: `1px solid color-mix(in srgb, ${RISK_SWATCH[liveQualification.level]} 46%, var(--border))`,
            background: `color-mix(in srgb, ${RISK_SWATCH[liveQualification.level]} 9%, var(--surface-2))`,
            display: 'grid',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span className="drawer-section-label" style={{ margin: 0 }}>
              Qualification EU AI Act en direct
            </span>
            <span
              className={`${RISK_PILL_CLASS[liveQualification.level]} ds-pill`}
              style={riskPillStyle(liveQualification.level)}
            >
              {AI_RISK_LEVEL_LABEL[liveQualification.level]}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text)', lineHeight: 1.45 }}>
            {liveQualification.basis}
          </p>
          {riskOverridden && manualRisk !== liveQualification.level ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span className="ds-muted" style={{ fontSize: 11.5 }}>
                Niveau manuel retenu : <strong>{RISK_SHORT_LABEL[manualRisk]}</strong>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ minHeight: 24, height: 24, padding: '0 8px', fontSize: 11 }}
                onClick={() => {
                  setRiskOverridden(false);
                  setManualRisk(liveQualification.level);
                }}
              >
                Appliquer la suggestion
              </button>
            </div>
          ) : null}
          <ul style={{ margin: '2px 0 0', paddingLeft: 16, display: 'grid', gap: 3, fontSize: 11.5, color: 'var(--text-2)' }}>
            {liveObligations.slice(0, 4).map((ob) => (
              <li key={ob}>{ob}</li>
            ))}
            {liveObligations.length > 4 ? (
              <li className="ds-muted">+ {liveObligations.length - 4} autre(s) obligation(s)</li>
            ) : null}
          </ul>
        </div>

        <label className="field">
          Nom du système IA *
          <input
            name="name"
            required
            minLength={2}
            maxLength={180}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex. Copilote support, Scoring CV, Tori Ollama..."
          />
        </label>

        <div className="risk-form-grid">
          <label className="field">
            Éditeur / Fournisseur
            <input
              name="provider"
              maxLength={160}
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="Interne, Ollama, Mistral, OpenAI..."
            />
          </label>
          <label className="field">
            Rôle EU AI Act
            <select
              name="deploymentRole"
              value={deploymentRole}
              onChange={(e) => setDeploymentRole(e.target.value as AiSystemRow['deploymentRole'])}
            >
              {Object.entries(AI_DEPLOYMENT_ROLE_LABEL).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="field">
          Domaine d’usage (Annexe III / Art. 5 / Art. 50 / Art. 53)
          <select
            name="domain"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
          >
            {AI_SYSTEM_DOMAINS.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          Finalité métier & description
          <textarea
            name="purpose"
            rows={2}
            maxLength={4000}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Décrivez la finalité, les décisions assistées et les utilisateurs finaux..."
          />
        </label>

        <div className="risk-form-grid">
          <label className="field">
            Niveau de risque retenu
            <select
              name="riskLevel"
              value={effectiveRiskLevel}
              onChange={(e) => {
                setRiskOverridden(true);
                setManualRisk(e.target.value as AiRiskLevel);
              }}
            >
              {AI_RISK_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {AI_RISK_LEVEL_LABEL[lvl]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Statut
            <select
              name="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as AiSystemRow['status'])}
            >
              {ALL_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {AI_SYSTEM_STATUS_LABEL[st]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="risk-form-grid">
          <label className="field">
            Pilote interne
            <select
              name="ownerUserId"
              value={ownerUserId}
              onChange={(e) => setOwnerUserId(e.target.value)}
            >
              <option value="">Non attribué</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Prochaine revue
            <input
              type="date"
              name="nextReviewAt"
              value={nextReviewAt}
              onChange={(e) => setNextReviewAt(e.target.value)}
            />
          </label>
        </div>

        <div className="risk-form-grid">
          <label className="field">
            Fournisseur lié (Tiers)
            <select
              name="supplierId"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">Aucun fournisseur lié</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Traitement RGPD lié (Art. 30)
            <select
              name="processingId"
              value={processingId}
              onChange={(e) => setProcessingId(e.target.value)}
            >
              <option value="">Aucun traitement lié</option>
              {processing.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="field">
          Supervision humaine & droit d’arrêt (Art. 14)
          <input
            name="humanOversight"
            maxLength={2000}
            value={humanOversight}
            onChange={(e) => setHumanOversight(e.target.value)}
            placeholder="Ex. Revue humaine avant décision, désactivation immédiate possible..."
          />
        </label>

        <div style={{ display: 'grid', gap: 7, paddingTop: 2 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={usesPersonalData}
              onChange={(e) => setUsesPersonalData(e.target.checked)}
            />
            <span>Traite des données personnelles (liaison RGPD Art. 30 / AIPD Art. 35)</span>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={transparencyNotice}
              onChange={(e) => setTransparencyNotice(e.target.checked)}
            />
            <span>Notice de transparence utilisateur publiée (Art. 50)</span>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={technicalDocReady}
              onChange={(e) => setTechnicalDocReady(e.target.checked)}
            />
            <span>Documentation technique Annexe IV prête</span>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={friaDone}
              onChange={(e) => setFriaDone(e.target.checked)}
            />
            <span>Analyse d’impact sur les droits fondamentaux FRIA réalisée (Art. 27)</span>
          </label>
        </div>

        {error ? (
          <p className="form-error" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        ) : null}

        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
            {pending ? 'Enregistrement…' : isEdit ? 'Enregistrer' : 'Déclarer le système IA'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
