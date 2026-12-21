'use client';

import {
  ASSET_SYNC_META,
  assetSensitivity,
  parseDockerComposeAssets,
  parseGenericCmdbJson,
  parseKubernetesYamlAssets,
  parseTerraformStateAssets,
  type AssetCategory,
  type AssetSyncKind,
  type DiscoveredAsset,
} from '@toron/core';
import type { AssetSyncSourceRow } from '@toron/db';
import { Drawer } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { PageGuide, type GuideStep } from '@/components/page-guide';

import {
  createAssetSyncSourceAction,
  deleteAssetSyncSourceAction,
  instantDomainDiscoveryAction,
  instantIaCImportAction,
  syncAssetSourceNowAction,
} from './asset-sync-actions';

type TabKey = 'sources' | 'iac' | 'domain';
type IaCFormat = 'docker_compose' | 'kubernetes' | 'terraform' | 'cmdb_json';

const CONNECTOR_KINDS: AssetSyncKind[] = [
  'github_repos',
  'gitlab_projects',
  'entra_apps',
  'cloudflare_dns',
  'cmdb_rest',
  'ct_subdomains',
];

const CATEGORY_LABEL: Record<AssetCategory, string> = {
  materiel: 'Matériel',
  logiciel: 'Logiciel',
  donnees: 'Données',
  flux: 'Flux',
};

const KIND_SHORT_LABEL: Record<AssetSyncKind, string> = {
  github_repos: 'GitHub',
  gitlab_projects: 'GitLab',
  entra_apps: 'Entra ID',
  cloudflare_dns: 'Cloudflare',
  cmdb_rest: 'CMDB REST',
  ct_subdomains: 'CT / DNS',
  iac_import: 'IaC',
};

const KIND_HELP_HINTS: Record<AssetSyncKind, { title: string; body: string }> = {
  github_repos: {
    title: 'GitHub (Org ou Utilisateur)',
    body: 'Indiquez simplement le nom de l’organisation (ex. acme-corp). Aucun jeton requis pour les dépôts publics ; ajoutez un PAT en lecture seule (repo:read) pour inclure les dépôts privés.',
  },
  gitlab_projects: {
    title: 'GitLab SaaS ou auto-hébergé',
    body: 'Saisissez un chemin de groupe (ex. acme/infra) ou une URL complète d’API v4. Créez un jeton personnel ou de groupe avec la portée read_api.',
  },
  entra_apps: {
    title: 'Microsoft Entra ID (Graph API)',
    body: 'Renseignez votre domaine ou Tenant ID (ex. acme.onmicrosoft.com) et un jeton Bearer Graph disposant de la permission Application.Read.All.',
  },
  cloudflare_dns: {
    title: 'Cloudflare DNS & Edge',
    body: 'Indiquez un Zone ID Cloudflare ou un nom de domaine (laisse vide pour lister toutes vos zones accessibles). Utilisez un jeton API avec Zone:Read et DNS:Read.',
  },
  cmdb_rest: {
    title: 'GLPI, iTop, Snipe-IT, NetBox, ServiceNow ou API JSON',
    body: 'Renseignez l’URL HTTPS de votre endpoint JSON (ex. https://glpi.entreprise.fr/apirest.php/Computer). Définissez l’en-tête d’authentification si besoin (ex. Session-Token, App-Token, X-API-Key) et le mapping JSON optionnel.',
  },
  ct_subdomains: {
    title: 'Surface d’attaque publique (0 secret)',
    body: 'Saisissez votre domaine racine (ex. meridiane.fr). Toron interroge les journaux publics Certificate Transparency (crt.sh) avec bascule DNS automatique, sans aucune clé API.',
  },
  iac_import: {
    title: 'Import Architecture IaC',
    body: 'Utilisez l’onglet Import Architecture instantané pour coller un fichier Docker Compose, Kubernetes YAML ou Terraform State JSON.',
  },
};

const IAC_FORMAT_OPTIONS: { key: IaCFormat; label: string; defaultSource: string }[] = [
  { key: 'docker_compose', label: 'Docker Compose YAML', defaultSource: 'Docker Compose' },
  { key: 'kubernetes', label: 'Kubernetes YAML', defaultSource: 'Kubernetes' },
  { key: 'terraform', label: 'Terraform State JSON', defaultSource: 'Terraform' },
  { key: 'cmdb_json', label: 'JSON CMDB', defaultSource: 'CMDB JSON' },
];

const IAC_EXAMPLES: Record<IaCFormat, string> = {
  docker_compose: `services:
  edge-gateway-nginx:
    image: nginx:1.27-alpine
    ports:
      - "443:443"
  auth-keycloak-prod:
    image: quay.io/keycloak/keycloak:26.0
  erp-core-api:
    image: registry.meridiane.fr/erp-api:4.2
  postgres-prod-billing:
    image: postgres:18-alpine
  redis-session-cache:
    image: redis:7-alpine
  backup-minio-s3:
    image: minio/minio:latest`,
  kubernetes: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: portal-web-prod
  namespace: production
spec:
  template:
    spec:
      containers:
        - name: web
          image: ghcr.io/meridiane/portal:3.4
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: postgres-primary-db
  namespace: production
spec:
  template:
    spec:
      containers:
        - name: postgres
          image: postgres:18
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: api-gateway-ingress
  namespace: production`,
  terraform: JSON.stringify(
    {
      version: 4,
      terraform_version: '1.9.5',
      resources: [
        {
          type: 'aws_db_instance',
          name: 'postgres_prod_erp',
          instances: [{ attributes: { id: 'rds-erp-prod-01', identifier: 'postgres-prod-erp', engine: 'postgres' } }],
        },
        {
          type: 'aws_s3_bucket',
          name: 'documents_clients_archive',
          instances: [{ attributes: { id: 'meridiane-docs-clients-prod', bucket: 'meridiane-docs-clients-prod' } }],
        },
        {
          type: 'aws_lb',
          name: 'edge_alb_public',
          instances: [{ attributes: { id: 'alb-edge-eu-west', name: 'edge-alb-public' } }],
        },
        {
          type: 'aws_instance',
          name: 'bastion_admin_prod',
          instances: [{ attributes: { id: 'i-0987654321abcdef', tags: { Name: 'bastion-admin-prod' } } }],
        },
      ],
    },
    null,
    2,
  ),
  cmdb_json: JSON.stringify(
    {
      items: [
        {
          id: 'GLPI-101',
          hostname: 'srv-ad-dc01.meridiane.fr',
          type: 'hardware',
          description: 'Contrôleur de domaine Active Directory principal',
        },
        {
          id: 'GLPI-102',
          name: 'ERP-Sage-Finance-Prod',
          category: 'software',
          description: 'Progiciel comptabilité et facturation',
        },
        {
          id: 'GLPI-103',
          name: 'NAS-Backup-Veeam-Lyon',
          category: 'data',
          description: 'Baie de sauvegarde immuable hors ligne',
        },
        {
          id: 'GLPI-104',
          name: 'FW-Fortigate-Edge-Paris',
          category: 'network',
          description: 'Pare-feu périmétrique et terminaison VPN IPsec',
        },
      ],
    },
    null,
    2,
  ),
};

const ASSET_SYNC_GUIDE_STEPS: readonly GuideStep[] = [
  {
    title: 'Importer votre stack en 30 secondes (IaC)',
    body: 'Ouvrez l’onglet Import Architecture (IaC), sélectionnez Docker Compose, Kubernetes, Terraform ou JSON CMDB puis collez votre manifeste. Toron déduit automatiquement la catégorie (Matériel, Logiciel, Données, Flux) et la cotation DICP initiale sans créer de doublons lors des ré-imports.',
    snippet: 'kubectl get deploy,sts,ing -A -o yaml > stack-k8s.yaml',
  },
  {
    title: 'Connecter GitHub, GitLab ou Entra ID',
    body: 'Dans l’onglet Sources connectées, cliquez sur « + Connecter une source ». Les jetons API sont chiffrés en AES-256-GCM côté serveur. Pour GitHub public, aucun jeton n’est nécessaire.',
  },
  {
    title: 'Brancher votre CMDB existante (GLPI, iTop, NetBox, Snipe-IT)',
    body: 'Choisissez le connecteur API CMDB REST / JSON, saisissez l’URL HTTPS de votre inventaire et l’en-tête d’authentification (ex. Session-Token pour GLPI ou Authorization pour NetBox/ServiceNow). Ajustez le mapping JSON si vos champs sont personnalisés.',
    snippet: 'https://cmdb.entreprise.fr/api/v1/assets',
  },
  {
    title: 'Cartographier la surface publique sans secret',
    body: 'Dans Découverte Web / Domaine, saisissez votre domaine (ex. meridiane.fr) : Toron découvre automatiquement vos sous-domaines exposés via Certificate Transparency (crt.sh) avec repli DNS.',
  },
];

function formatSyncDate(value: Date | string | null): string {
  if (!value) return 'Jamais synchronisée';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'Jamais synchronisée';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function previewIaC(format: IaCFormat, raw: string): DiscoveredAsset[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    if (format === 'docker_compose') return parseDockerComposeAssets(trimmed);
    if (format === 'kubernetes') return parseKubernetesYamlAssets(trimmed);
    if (format === 'terraform') return parseTerraformStateAssets(trimmed);
    return parseGenericCmdbJson(trimmed);
  } catch {
    return [];
  }
}

export function AssetSyncPanel({
  slug,
  canManage,
  sources,
}: {
  slug: string;
  canManage: boolean;
  sources: AssetSyncSourceRow[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<TabKey>('sources');

  // Etat onglet 1 : Sources connectees
  const [showCreateForm, setShowCreateForm] = useState(sources.length === 0);
  const [kind, setKind] = useState<AssetSyncKind>('github_repos');
  const [showAdvancedCmdb, setShowAdvancedCmdb] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<{
    sourceId: string;
    ok: boolean;
    message: string;
    warnings?: string[];
  } | null>(null);
  const [pendingCreate, startCreate] = useTransition();

  // Etat onglet 2 : Import IaC
  const [iacFormat, setIacFormat] = useState<IaCFormat>('docker_compose');
  const [iacSourceLabel, setIacSourceLabel] = useState('Docker Compose');
  const [iacContent, setIacContent] = useState('');
  const [iacError, setIacError] = useState<string | null>(null);
  const [iacResult, setIacResult] = useState<{
    created: number;
    updated: number;
    skipped: number;
    total: number;
  } | null>(null);
  const [pendingIaC, startIaC] = useTransition();

  // Etat onglet 3 : Decouverte Domaine
  const [domainInput, setDomainInput] = useState('');
  const [domainError, setDomainError] = useState<string | null>(null);
  const [domainResult, setDomainResult] = useState<{
    domain: string;
    created: number;
    updated: number;
    skipped: number;
    totalFound: number;
    summary: string;
    warnings: string[];
    assets: DiscoveredAsset[];
  } | null>(null);
  const [pendingDomain, startDomain] = useTransition();

  const iacPreview = useMemo(() => previewIaC(iacFormat, iacContent), [iacFormat, iacContent]);
  const selectedMeta = ASSET_SYNC_META[kind];
  const selectedHint = KIND_HELP_HINTS[kind];

  function handleSelectIaCFormat(next: IaCFormat) {
    setIacFormat(next);
    const opt = IAC_FORMAT_OPTIONS.find((o) => o.key === next);
    if (opt) setIacSourceLabel(opt.defaultSource);
    setIacError(null);
    setIacResult(null);
  }

  function handleLoadExample() {
    setIacContent(IAC_EXAMPLES[iacFormat]);
    setIacError(null);
    setIacResult(null);
  }

  function handleCreateSource(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);
    const form = e.currentTarget;
    const fd = new FormData(form);
    fd.set('kind', kind);

    startCreate(async () => {
      const res = await createAssetSyncSourceAction(slug, fd);
      if (res.ok) {
        form.reset();
        setShowCreateForm(false);
        setShowAdvancedCmdb(false);
        setFormSuccess('Source enregistrée. Cliquez sur « Synchroniser » pour lancer l’import.');
        router.refresh();
      } else {
        setFormError(res.error);
      }
    });
  }

  async function handleSyncSource(sourceId: string) {
    setSyncingId(sourceId);
    setSyncFeedback(null);
    try {
      const res = await syncAssetSourceNowAction(slug, sourceId);
      if (res.ok) {
        setSyncFeedback({
          sourceId,
          ok: true,
          message: res.summary,
          warnings: res.warnings,
        });
        router.refresh();
      } else {
        setSyncFeedback({
          sourceId,
          ok: false,
          message: res.error,
        });
        router.refresh();
      }
    } finally {
      setSyncingId(null);
    }
  }

  async function handleDeleteSource(sourceId: string) {
    setDeletingId(sourceId);
    setSyncFeedback(null);
    try {
      const res = await deleteAssetSyncSourceAction(slug, sourceId);
      if (res.ok) {
        router.refresh();
      } else {
        setSyncFeedback({ sourceId, ok: false, message: res.error });
      }
    } finally {
      setDeletingId(null);
    }
  }

  function handleImportIaC() {
    setIacError(null);
    setIacResult(null);
    startIaC(async () => {
      const res = await instantIaCImportAction(slug, iacFormat, iacContent, iacSourceLabel);
      if (res.ok) {
        setIacResult({
          created: res.created,
          updated: res.updated,
          skipped: res.skipped,
          total: res.preview.length,
        });
        router.refresh();
      } else {
        setIacError(res.error);
      }
    });
  }

  function handleDomainScan(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setDomainError(null);
    setDomainResult(null);
    startDomain(async () => {
      const res = await instantDomainDiscoveryAction(slug, domainInput);
      if (res.ok) {
        setDomainResult(res);
        router.refresh();
      } else {
        setDomainError(res.error);
      }
    });
  }

  const drawerHeader = (
    <>
      <span id="asset-sync-drawer-title" style={{ fontWeight: 700, fontSize: 14 }}>
        Sync auto &amp; CMDB
      </span>
      <span className="badge badge--info">{sources.length} source{sources.length > 1 ? 's' : ''}</span>
      <PageGuide
        id="actifs-sync-cmdb"
        title="Guide : Synchronisation CMDB & Découverte d’actifs"
        summary="Connectez vos outils techniques ou importez vos manifestes IaC en 30 secondes pour maintenir une cartographie DICP à jour sans doublons."
        steps={ASSET_SYNC_GUIDE_STEPS}
      />
    </>
  );

  return (
    <>
      <button
        type="button"
        className="btn btn-primary"
        style={{
          height: 'var(--ctrl-h, 36px)',
          minHeight: 'var(--ctrl-h, 36px)',
          padding: '0 14px',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          whiteSpace: 'nowrap',
        }}
        onClick={() => setOpen(true)}
      >
        <svg
          viewBox="0 0 24 24"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
          <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
          <path d="M16 16h5v5" />
        </svg>
        Sync auto &amp; CMDB
        {sources.length > 0 ? (
          <span
            style={{
              fontFamily: 'var(--font-mono, ui-monospace, monospace)',
              fontSize: 10.5,
              padding: '1px 6px',
              borderRadius: 999,
              background: 'color-mix(in srgb, currentColor 18%, transparent)',
            }}
          >
            {sources.length}
          </span>
        ) : null}
      </button>

      {open ? (
        <Drawer header={drawerHeader} labelId="asset-sync-drawer-title" onClose={() => setOpen(false)}>
          <div className="drawer-wide">
            <div className="ds-tabs" role="tablist" aria-label="Modes de synchronisation d’actifs">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'sources'}
                className={`ds-tab${tab === 'sources' ? ' is-active' : ''}`}
                onClick={() => setTab('sources')}
              >
                Sources connectées
                <span className="ds-tab-count">{sources.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'iac'}
                className={`ds-tab${tab === 'iac' ? ' is-active' : ''}`}
                onClick={() => setTab('iac')}
              >
                Import Architecture (IaC)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'domain'}
                className={`ds-tab${tab === 'domain' ? ' is-active' : ''}`}
                onClick={() => setTab('domain')}
              >
                Découverte Domaine
              </button>
            </div>

            {tab === 'sources' ? (
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 12,
                  }}
                >
                  <p className="drawer-section-label" style={{ margin: 0 }}>
                    Connecteurs CMDB &amp; Cloud ({sources.length})
                  </p>
                  {canManage ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        setShowCreateForm((v) => !v);
                        setFormError(null);
                        setFormSuccess(null);
                      }}
                    >
                      {showCreateForm ? 'Masquer le formulaire' : '+ Connecter une source'}
                    </button>
                  ) : null}
                </div>

                {formSuccess ? (
                  <div
                    style={{
                      padding: '8px 10px',
                      marginBottom: 12,
                      borderRadius: 7,
                      border: '1px solid color-mix(in srgb, var(--ok) 45%, var(--border))',
                      background: 'color-mix(in srgb, var(--ok) 10%, transparent)',
                      color: 'var(--ok)',
                      fontSize: 12,
                    }}
                  >
                    {formSuccess}
                  </div>
                ) : null}

                {canManage && showCreateForm ? (
                  <form
                    onSubmit={handleCreateSource}
                    style={{
                      padding: 14,
                      marginBottom: 16,
                      borderRadius: 10,
                      border: '1px solid var(--border-strong)',
                      background: 'var(--surface-2)',
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>
                      Connecter une source d’actifs
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: 10,
                      }}
                    >
                      <label className="field">
                        Type de connecteur
                        <select
                          name="kind"
                          value={kind}
                          onChange={(e) => {
                            setKind(e.target.value as AssetSyncKind);
                            setFormError(null);
                          }}
                        >
                          {CONNECTOR_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {ASSET_SYNC_META[k].label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        Nom affiché dans Toron
                        <input
                          name="name"
                          required
                          minLength={2}
                          maxLength={120}
                          placeholder={`ex. ${KIND_SHORT_LABEL[kind]} Production`}
                        />
                      </label>
                    </div>

                    <div
                      style={{
                        margin: '8px 0 10px',
                        padding: '8px 10px',
                        borderRadius: 7,
                        border: '1px solid var(--border)',
                        background: 'var(--surface)',
                        fontSize: 11.5,
                        lineHeight: 1.45,
                        color: 'var(--text-2)',
                      }}
                    >
                      <strong style={{ color: 'var(--text)', display: 'block', marginBottom: 2 }}>
                        {selectedHint.title}
                      </strong>
                      {selectedHint.body}
                    </div>

                    <label className="field">
                      {selectedMeta.targetLabel}
                      <input
                        name="target"
                        required
                        placeholder={selectedMeta.targetPlaceholder}
                      />
                    </label>

                    {kind === 'gitlab_projects' ? (
                      <label className="field">
                        URL instance GitLab (optionnel, défaut https://gitlab.com)
                        <input name="baseUrl" placeholder="https://gitlab.entreprise.fr" />
                      </label>
                    ) : null}

                    {kind !== 'ct_subdomains' ? (
                      <label className="field">
                        {selectedMeta.secretLabel ?? 'Jeton API'}
                        <input
                          name="secret"
                          type="password"
                          autoComplete="new-password"
                          required={selectedMeta.requiresSecret}
                          placeholder={selectedMeta.requiresSecret ? 'Requis (chiffré AES-256-GCM)' : 'Optionnel (chiffré AES-256-GCM)'}
                        />
                      </label>
                    ) : null}

                    {kind === 'cmdb_rest' ? (
                      <div style={{ marginTop: 6 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '0 8px', height: 26, fontSize: 11 }}
                          onClick={() => setShowAdvancedCmdb((v) => !v)}
                        >
                          {showAdvancedCmdb
                            ? 'Masquer les options d’en-tête & mapping JSON'
                            : 'Options avancées (en-tête auth & mapping JSON)'}
                        </button>

                        {showAdvancedCmdb ? (
                          <div
                            style={{
                              marginTop: 8,
                              display: 'grid',
                              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                              gap: 8,
                              padding: 10,
                              borderRadius: 8,
                              border: '1px solid var(--border)',
                              background: 'var(--surface)',
                            }}
                          >
                            <label className="field">
                              En-tête d’auth personnalisé
                              <input name="authHeader" placeholder="ex. Session-Token ou X-API-Key" />
                            </label>
                            <label className="field">
                              Chemin liste JSON (itemsPath)
                              <input name="itemsPath" placeholder="ex. data.items ou results" />
                            </label>
                            <label className="field">
                              Champ nom (nameField)
                              <input name="nameField" placeholder="ex. hostname ou name" />
                            </label>
                            <label className="field">
                              Champ catégorie (categoryField)
                              <input name="categoryField" placeholder="ex. type ou category" />
                            </label>
                            <label className="field">
                              Champ identifiant (idField)
                              <input name="idField" placeholder="ex. id ou serial" />
                            </label>
                            <label className="field">
                              Champ description
                              <input name="descriptionField" placeholder="ex. comment ou description" />
                            </label>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {formError ? (
                      <p className="form-error" role="alert" style={{ marginTop: 8 }}>
                        {formError}
                      </p>
                    ) : null}

                    <div className="dialog-actions" style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setShowCreateForm(false)}
                      >
                        Annuler
                      </button>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={pendingCreate}>
                        {pendingCreate ? 'Enregistrement…' : 'Enregistrer la source'}
                      </button>
                    </div>
                  </form>
                ) : null}

                {sources.length === 0 ? (
                  <div
                    style={{
                      padding: '20px 14px',
                      borderRadius: 10,
                      border: '1px dashed var(--border-strong)',
                      textAlign: 'center',
                      color: 'var(--text-2)',
                      fontSize: 12.5,
                    }}
                  >
                    Aucune source configurée pour l’instant. Connectez GitHub, GitLab, Entra ID, Cloudflare,
                    une CMDB REST ou testez l’import IaC en un clic.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {sources.map((src) => {
                      const isSyncing = syncingId === src.id;
                      const isDeleting = deletingId === src.id;
                      const fb = syncFeedback?.sourceId === src.id ? syncFeedback : null;
                      const statusClass =
                        src.lastStatus === 'ok'
                          ? 'badge--ok'
                          : src.lastStatus === 'error'
                            ? 'badge--danger'
                            : 'badge--info';
                      const statusText =
                        src.lastStatus === 'ok'
                          ? 'OK'
                          : src.lastStatus === 'error'
                            ? 'Erreur'
                            : 'En attente';

                      return (
                        <div
                          key={src.id}
                          style={{
                            padding: 12,
                            borderRadius: 10,
                            border: '1px solid var(--border)',
                            background: 'var(--surface)',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              flexWrap: 'wrap',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 13 }}>{src.name}</strong>
                              <span className="badge badge--accent">
                                {KIND_SHORT_LABEL[src.kind] ?? src.kind}
                              </span>
                              <span className={`badge ${statusClass}`}>{statusText}</span>
                              {src.hasSecret ? (
                                <span className="badge" title="Secret chiffré AES-256-GCM">
                                  Chiffré
                                </span>
                              ) : null}
                            </div>

                            {canManage ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={isSyncing || isDeleting}
                                  onClick={() => handleSyncSource(src.id)}
                                >
                                  {isSyncing ? 'Synchro…' : 'Synchroniser'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  disabled={isSyncing || isDeleting}
                                  onClick={() => handleDeleteSource(src.id)}
                                >
                                  {isDeleting ? '…' : 'Supprimer'}
                                </button>
                              </div>
                            ) : null}
                          </div>

                          <div
                            className="ds-mono"
                            style={{
                              fontSize: 11,
                              color: 'var(--text-3)',
                              marginTop: 6,
                              wordBreak: 'break-all',
                            }}
                          >
                            Cible : {src.target}
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 12,
                              flexWrap: 'wrap',
                              marginTop: 6,
                              fontSize: 11.5,
                              color: 'var(--text-2)',
                            }}
                          >
                            <span>Dernière synchro : {formatSyncDate(src.lastSyncedAt)}</span>
                            <span className="ds-mono">
                              {src.assetsSynced} actif{src.assetsSynced > 1 ? 's' : ''}
                            </span>
                          </div>

                          {src.lastSummary ? (
                            <p
                              style={{
                                margin: '6px 0 0',
                                fontSize: 11.5,
                                color: src.lastStatus === 'error' ? 'var(--danger)' : 'var(--text-2)',
                                lineHeight: 1.4,
                              }}
                            >
                              {src.lastSummary}
                            </p>
                          ) : null}

                          {fb ? (
                            <div
                              style={{
                                marginTop: 8,
                                padding: '7px 9px',
                                borderRadius: 7,
                                fontSize: 11.5,
                                border: `1px solid color-mix(in srgb, ${fb.ok ? 'var(--ok)' : 'var(--danger)'} 42%, var(--border))`,
                                background: `color-mix(in srgb, ${fb.ok ? 'var(--ok)' : 'var(--danger)'} 10%, transparent)`,
                                color: fb.ok ? 'var(--ok)' : 'var(--danger)',
                              }}
                            >
                              <div>{fb.message}</div>
                              {fb.warnings && fb.warnings.length > 0 ? (
                                <div style={{ marginTop: 4, color: 'var(--warn)' }}>
                                  {fb.warnings.join(' ')}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            {tab === 'iac' ? (
              <div>
                <p className="ds-muted" style={{ margin: '0 0 10px', fontSize: 12.5, lineHeight: 1.45 }}>
                  Collez un fichier d’infrastructure ou un export CMDB JSON pour prévisualiser les actifs
                  détectés, leur catégorie et leur cotation DICP avant import. Les ré-imports mettent à jour
                  les actifs existants sans créer de doublons.
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  {IAC_FORMAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={`btn btn-sm ${iacFormat === opt.key ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => handleSelectIaCFormat(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'space-between',
                    gap: 10,
                    marginBottom: 8,
                  }}
                >
                  <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                    Libellé de source (badge affiché dans le registre)
                    <input
                      value={iacSourceLabel}
                      onChange={(e) => setIacSourceLabel(e.target.value)}
                      maxLength={120}
                      placeholder="ex. Docker Compose Prod"
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ height: 34, whiteSpace: 'nowrap' }}
                    onClick={handleLoadExample}
                  >
                    Charger un exemple
                  </button>
                </div>

                <label className="field">
                  Contenu {IAC_FORMAT_OPTIONS.find((o) => o.key === iacFormat)?.label}
                  <textarea
                    rows={8}
                    value={iacContent}
                    onChange={(e) => {
                      setIacContent(e.target.value);
                      setIacError(null);
                      setIacResult(null);
                    }}
                    placeholder="Collez votre YAML ou JSON ici, ou cliquez sur « Charger un exemple »…"
                    style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: 11.5 }}
                  />
                </label>

                {iacPreview.length > 0 ? (
                  <div style={{ marginTop: 10 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: 6,
                      }}
                    >
                      <span className="drawer-section-label" style={{ margin: 0 }}>
                        Aperçu avant import ({iacPreview.length} actif{iacPreview.length > 1 ? 's' : ''} détecté
                        {iacPreview.length > 1 ? 's' : ''})
                      </span>
                      <span className="badge badge--ok">Catégorie &amp; DICP déduits</span>
                    </div>

                    <div
                      className="card asset-table-card"
                      style={{ maxHeight: 230, overflowY: 'auto', marginBottom: 10 }}
                    >
                      <table className="asset-table" style={{ fontSize: 12 }}>
                        <thead>
                          <tr>
                            <th>Actif</th>
                            <th>Catégorie</th>
                            <th>DICP</th>
                            <th>Sens.</th>
                          </tr>
                        </thead>
                        <tbody>
                          {iacPreview.slice(0, 50).map((item) => {
                            const sens = assetSensitivity(item.dicp);
                            return (
                              <tr key={item.externalId}>
                                <td>
                                  <div style={{ fontWeight: 600 }}>{item.name}</div>
                                  {item.description ? (
                                    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>
                                      {item.description}
                                    </div>
                                  ) : null}
                                </td>
                                <td>
                                  <span className="cat-tag">{CATEGORY_LABEL[item.category]}</span>
                                </td>
                                <td>
                                  <span className="dicp">
                                    {(['d', 'i', 'c', 'p'] as const).map((k) => (
                                      <span className="dicp-axis" key={k}>
                                        <b className={`lvl${item.dicp[k]}`}>{item.dicp[k]}</b>
                                      </span>
                                    ))}
                                  </span>
                                </td>
                                <td>
                                  <span className={`sens-badge lvl${sens}`}>{sens}</span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : iacContent.trim().length > 0 ? (
                  <p className="form-error" style={{ marginTop: 6 }}>
                    Aucun actif reconnu pour le format sélectionné. Vérifiez la syntaxe ou changez de format.
                  </p>
                ) : null}

                {iacError ? (
                  <p className="form-error" role="alert" style={{ marginTop: 6 }}>
                    {iacError}
                  </p>
                ) : null}

                {iacResult ? (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '9px 11px',
                      borderRadius: 8,
                      border: '1px solid color-mix(in srgb, var(--ok) 42%, var(--border))',
                      background: 'color-mix(in srgb, var(--ok) 10%, transparent)',
                      color: 'var(--ok)',
                      fontSize: 12,
                    }}
                  >
                    Import terminé ({iacResult.total} analysé{iacResult.total > 1 ? 's' : ''}) : +
                    {iacResult.created} créé{iacResult.created > 1 ? 's' : ''}, {iacResult.updated} mis à jour,{' '}
                    {iacResult.skipped} inchangé{iacResult.skipped > 1 ? 's' : ''}.
                  </div>
                ) : null}

                <div className="dialog-actions" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!canManage || pendingIaC || iacPreview.length === 0}
                    onClick={handleImportIaC}
                  >
                    {pendingIaC
                      ? 'Import en cours…'
                      : `Importer dans le registre (${iacPreview.length})`}
                  </button>
                </div>
              </div>
            ) : null}

            {tab === 'domain' ? (
              <div>
                <p className="ds-muted" style={{ margin: '0 0 12px', fontSize: 12.5, lineHeight: 1.45 }}>
                  Découvrez instantanément la surface d’attaque publique de votre organisation sans aucune
                  clé API. Toron interroge Certificate Transparency (crt.sh) avec repli DNS automatique,
                  déduplique les sous-domaines et calcule leur sensibilité DICP initiale.
                </p>

                <form onSubmit={handleDomainScan}>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
                    <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                      Nom de domaine racine
                      <input
                        value={domainInput}
                        onChange={(e) => setDomainInput(e.target.value)}
                        placeholder="ex. meridiane.fr"
                        required
                      />
                    </label>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      style={{ height: 36, minHeight: 36, whiteSpace: 'nowrap' }}
                      disabled={!canManage || pendingDomain || domainInput.trim().length < 3}
                    >
                      {pendingDomain ? 'Scan en cours…' : 'Scanner & importer'}
                    </button>
                  </div>
                </form>

                {domainError ? (
                  <p className="form-error" role="alert" style={{ marginTop: 10 }}>
                    {domainError}
                  </p>
                ) : null}

                {domainResult ? (
                  <div style={{ marginTop: 14 }}>
                    <div
                      style={{
                        padding: '9px 11px',
                        borderRadius: 8,
                        border: '1px solid color-mix(in srgb, var(--ok) 42%, var(--border))',
                        background: 'color-mix(in srgb, var(--ok) 10%, transparent)',
                        color: 'var(--ok)',
                        fontSize: 12,
                        marginBottom: 10,
                      }}
                    >
                      <div>{domainResult.summary}</div>
                      <div style={{ marginTop: 3 }}>
                        Registre mis à jour : +{domainResult.created} créé{domainResult.created > 1 ? 's' : ''},{' '}
                        {domainResult.updated} mis à jour, {domainResult.skipped} inchangé
                        {domainResult.skipped > 1 ? 's' : ''}.
                      </div>
                    </div>

                    {domainResult.warnings.length > 0 ? (
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid color-mix(in srgb, var(--warn) 45%, var(--border))',
                          background: 'color-mix(in srgb, var(--warn) 10%, transparent)',
                          color: 'var(--warn)',
                          fontSize: 11.5,
                          marginBottom: 10,
                        }}
                      >
                        {domainResult.warnings.join(' ')}
                      </div>
                    ) : null}

                    {domainResult.assets.length > 0 ? (
                      <div
                        className="card asset-table-card"
                        style={{ maxHeight: 280, overflowY: 'auto' }}
                      >
                        <table className="asset-table" style={{ fontSize: 12 }}>
                          <thead>
                            <tr>
                              <th>Sous-domaine</th>
                              <th>Catégorie</th>
                              <th>Sens.</th>
                            </tr>
                          </thead>
                          <tbody>
                            {domainResult.assets.map((a) => {
                              const sens = assetSensitivity(a.dicp);
                              return (
                                <tr key={a.externalId}>
                                  <td className="ds-mono">{a.name}</td>
                                  <td>
                                    <span className="cat-tag">{CATEGORY_LABEL[a.category]}</span>
                                  </td>
                                  <td>
                                    <span className={`sens-badge lvl${sens}`}>{sens}</span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </Drawer>
      ) : null}
    </>
  );
}
