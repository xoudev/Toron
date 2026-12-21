import 'server-only';

import dns from 'node:dns/promises';

import {
  inferAssetCategoryAndCriticality,
  parseDockerComposeAssets,
  parseGenericCmdbJson,
  parseKubernetesYamlAssets,
  parseTerraformStateAssets,
  validateWebhookUrl,
  type AssetSyncKind,
  type CmdbFieldMapping,
  type DiscoveredAsset,
} from '@toron/core';

import { env } from '@/lib/env';

const REQUEST_TIMEOUT_MS = 12_000;
const USER_AGENT = 'Toron-GRC-AssetSync/1.0';
const MAX_CT_HOSTS = 60;
const MAX_CMDB_ITEMS = 250;

const ALWAYS_BLOCKED_HOST_RE =
  /^(0\.0\.0\.0|169\.254\.|100\.64\.|metadata\.google\.internal$|metadata\.goog$|\[?fd00:ec2::254\]?$|\[?::ffff:169\.254\.)/i;
const PRIVATE_HOST_RE =
  /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|\[::1\]$|\[?f[cd][0-9a-f]{2}:|\[?fe80:|\[?::ffff:|.*\.local$|.*\.internal$)/i;

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
const COMMON_SUBDOMAINS = [
  'www',
  'api',
  'app',
  'portal',
  'auth',
  'sso',
  'login',
  'mail',
  'webmail',
  'vpn',
  'admin',
  'status',
  'docs',
  'cdn',
  'git',
  'staging',
  'dev',
];

export type IaCImportFormat = 'docker_compose' | 'kubernetes' | 'terraform' | 'cmdb_json';

export interface AssetDiscoveryInput {
  kind: AssetSyncKind;
  target: string;
  secret?: string | null;
  configJson?: Record<string, unknown>;
}

export type AssetDiscoveryOutcome =
  | {
      ok: true;
      assets: DiscoveredAsset[];
      summary: string;
      warnings: string[];
    }
  | {
      ok: false;
      message: string;
    };

/** Validation anti-SSRF stricte pour toute URL externe interrogee lors d'une synchro d'actifs. */
export function validateDiscoveryUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL cible requise.' };
  }

  const allowLocal = env().TORON_ENV === 'local';
  const baseCheck = validateWebhookUrl(trimmed, allowLocal);
  if (!baseCheck.ok) return baseCheck;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL invalide.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Les identifiants dans l’URL ne sont pas autorisés.' };
  }
  if (parsed.protocol !== 'https:' && !(allowLocal && parsed.protocol === 'http:')) {
    return { ok: false, reason: 'Le connecteur d’actifs exige HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (ALWAYS_BLOCKED_HOST_RE.test(host)) {
    return { ok: false, reason: 'Adresse de métadonnées cloud bloquée (protection anti-SSRF).' };
  }
  if (!allowLocal && PRIVATE_HOST_RE.test(host)) {
    return { ok: false, reason: 'Adresse locale ou réseau privé bloquée en production (anti-SSRF).' };
  }

  return { ok: true, url: parsed.toString() };
}

/** Normalise et valide un nom de domaine public pour la decouverte CT / DNS. */
export function normalizeDiscoveryDomain(
  raw: string,
): { ok: true; domain: string } | { ok: false; reason: string } {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^\*\./, '')
    .replace(/\.$/, '');

  if (!cleaned || cleaned.length > 253) {
    return { ok: false, reason: 'Indiquez un nom de domaine valide (ex. entreprise.fr).' };
  }
  if (IPV4_RE.test(cleaned) || cleaned.includes(':')) {
    return { ok: false, reason: 'Indiquez un nom de domaine et non une adresse IP.' };
  }
  if (ALWAYS_BLOCKED_HOST_RE.test(cleaned) || PRIVATE_HOST_RE.test(cleaned)) {
    return { ok: false, reason: 'Les domaines locaux ou internes ne sont pas éligibles.' };
  }
  if (!DOMAIN_RE.test(cleaned)) {
    return { ok: false, reason: 'Format de domaine invalide (ex. meridiane.fr).' };
  }
  return { ok: true, domain: cleaned };
}

async function fetchJsonSafe(
  url: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; data: unknown; text: string }> {
  const res = await fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: 'no-store',
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data, text };
}

function extractApiError(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
    if (obj.error && typeof obj.error === 'object') {
      const errObj = obj.error as Record<string, unknown>;
      if (typeof errObj.message === 'string' && errObj.message.trim()) return errObj.message.trim();
    }
    if (Array.isArray(obj.errors) && obj.errors.length > 0) {
      const first = obj.errors[0];
      if (first && typeof first === 'object' && typeof (first as { message?: unknown }).message === 'string') {
        return String((first as { message: string }).message);
      }
    }
  }
  return fallback;
}

function extractCmdbMapping(configJson?: Record<string, unknown>): CmdbFieldMapping | undefined {
  const raw = configJson?.mapping;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const pick = (k: string): string | undefined => {
    const v = obj[k];
    return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;
  };
  const mapping: CmdbFieldMapping = {
    itemsPath: pick('itemsPath'),
    idField: pick('idField'),
    nameField: pick('nameField'),
    categoryField: pick('categoryField'),
    descriptionField: pick('descriptionField'),
    criticalityField: pick('criticalityField'),
  };
  return Object.values(mapping).some(Boolean) ? mapping : undefined;
}

/** Parse un manifeste IaC (Docker Compose, Kubernetes, Terraform State) ou un export JSON CMDB. */
export function parseIaCContent(
  format: IaCImportFormat,
  rawContent: string,
  mapping?: CmdbFieldMapping,
): DiscoveredAsset[] {
  const trimmed = rawContent.trim();
  if (!trimmed) return [];
  if (format === 'docker_compose') return parseDockerComposeAssets(trimmed);
  if (format === 'kubernetes') return parseKubernetesYamlAssets(trimmed);
  if (format === 'terraform') return parseTerraformStateAssets(trimmed);
  return parseGenericCmdbJson(trimmed, mapping);
}

async function dnsFallbackDiscover(domain: string): Promise<string[]> {
  const found = new Set<string>();
  const checks = [domain, ...COMMON_SUBDOMAINS.map((prefix) => `${prefix}.${domain}`)];

  await Promise.all(
    checks.map(async (host) => {
      try {
        const res = await Promise.race([
          dns.lookup(host, { all: false }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
        ]);
        if (res && typeof res === 'object' && 'address' in res) {
          found.add(host);
        }
      } catch {
        // Host does not resolve: ignore.
      }
    }),
  );

  try {
    const mx = await Promise.race([
      dns.resolveMx(domain),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
    ]);
    if (Array.isArray(mx)) {
      for (const rec of mx) {
        const ex = rec.exchange.toLowerCase().replace(/\.$/, '');
        if (ex && DOMAIN_RE.test(ex) && (ex === domain || ex.endsWith(`.${domain}`))) {
          found.add(ex);
        }
      }
    }
  } catch {
    // Ignore MX failure.
  }

  return Array.from(found).slice(0, MAX_CT_HOSTS);
}

async function discoverCtSubdomains(target: string): Promise<AssetDiscoveryOutcome> {
  const norm = normalizeDiscoveryDomain(target);
  if (!norm.ok) return { ok: false, message: norm.reason };
  const domain = norm.domain;

  const warnings: string[] = [];
  const hosts = new Set<string>();
  let usedDnsFallback = false;

  const ctUrl = `https://crt.sh/?q=%25.${encodeURIComponent(domain)}&output=json`;
  try {
    const res = await fetchJsonSafe(ctUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    });

    if (res.ok && Array.isArray(res.data)) {
      for (const entry of res.data) {
        if (!entry || typeof entry !== 'object') continue;
        const row = entry as { name_value?: unknown; common_name?: unknown };
        const rawNames = [
          typeof row.name_value === 'string' ? row.name_value : '',
          typeof row.common_name === 'string' ? row.common_name : '',
        ]
          .join('\n')
          .split(/\r?\n/);

        for (const candidate of rawNames) {
          const clean = candidate
            .trim()
            .toLowerCase()
            .replace(/^\*\./, '')
            .replace(/\.$/, '');
          if (!clean || clean.includes('*') || clean.includes('@') || clean.includes(' ')) continue;
          if (clean !== domain && !clean.endsWith(`.${domain}`)) continue;
          if (!DOMAIN_RE.test(clean)) continue;
          hosts.add(clean);
          if (hosts.size >= MAX_CT_HOSTS) break;
        }
        if (hosts.size >= MAX_CT_HOSTS) break;
      }
    } else {
      warnings.push(
        `crt.sh temporairement indisponible ou limité (HTTP ${res.status}) : bascule automatique sur la résolution DNS.`,
      );
      usedDnsFallback = true;
    }
  } catch {
    warnings.push('crt.sh injoignable dans le délai imparti : bascule automatique sur la résolution DNS.');
    usedDnsFallback = true;
  }

  if (hosts.size === 0) {
    const dnsHosts = await dnsFallbackDiscover(domain);
    for (const h of dnsHosts) hosts.add(h);
    if (dnsHosts.length > 0 && !usedDnsFallback) {
      warnings.push('Aucun certificat CT récent renvoyé par crt.sh : complété par résolution DNS directe.');
    }
  }

  const sortedHosts = Array.from(hosts).sort((a, b) => a.localeCompare(b)).slice(0, MAX_CT_HOSTS);
  const assets: DiscoveredAsset[] = sortedHosts.map((host) => {
    const inferred = inferAssetCategoryAndCriticality(host, 'subdomain dns https certificate');
    const isApex = host === domain;
    return {
      externalId: `ct:${host}`,
      name: host,
      category: inferred.category,
      description: isApex
        ? `Domaine racine découvert publiquement (${usedDnsFallback ? 'DNS' : 'Certificate Transparency'}).`
        : `Sous-domaine public rattaché à ${domain} (${usedDnsFallback ? 'résolution DNS' : 'Certificate Transparency crt.sh'}).`,
      dicp: inferred.dicp,
      metadata: {
        domain,
        source: usedDnsFallback ? 'dns' : 'crt.sh',
      },
    };
  });

  if (assets.length === 0) {
    return {
      ok: true,
      assets: [],
      summary: `Aucun sous-domaine public détecté pour ${domain}.`,
      warnings,
    };
  }

  return {
    ok: true,
    assets,
    summary: `${assets.length} hôte(s) public(s) découvert(s) pour ${domain}${usedDnsFallback ? ' (via DNS)' : ' (via crt.sh)'}.`,
    warnings,
  };
}

async function discoverGithubRepos(target: string, secret?: string | null): Promise<AssetDiscoveryOutcome> {
  const handle = target
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')[0];

  if (!handle || !/^[A-Za-z0-9_.-]+$/.test(handle)) {
    return { ok: false, message: 'Nom d’organisation ou d’utilisateur GitHub invalide (ex. acme-corp).' };
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': USER_AGENT,
  };
  if (secret?.trim()) {
    headers.Authorization = `Bearer ${secret.trim()}`;
  }

  let res = await fetchJsonSafe(
    `https://api.github.com/orgs/${encodeURIComponent(handle)}/repos?per_page=100&sort=updated`,
    { method: 'GET', headers },
  );
  if (res.status === 404) {
    res = await fetchJsonSafe(
      `https://api.github.com/users/${encodeURIComponent(handle)}/repos?per_page=100&sort=updated`,
      { method: 'GET', headers },
    );
  }
  if (!res.ok) {
    return {
      ok: false,
      message: `API GitHub refusée (HTTP ${res.status}) : ${extractApiError(res.data, 'vérifiez l’organisation ou le jeton PAT.')}`,
    };
  }
  if (!Array.isArray(res.data)) {
    return { ok: false, message: 'Réponse GitHub inattendue.' };
  }

  interface GhRepo {
    id?: number;
    name?: string;
    full_name?: string;
    description?: string | null;
    archived?: boolean;
    private?: boolean;
    language?: string | null;
    topics?: string[];
    html_url?: string;
    default_branch?: string;
  }

  const assets: DiscoveredAsset[] = [];
  for (const item of res.data as GhRepo[]) {
    if (!item || typeof item !== 'object' || item.archived) continue;
    const name = (item.full_name || item.name || '').trim();
    if (!name) continue;
    const topics = Array.isArray(item.topics) ? item.topics.join(' ') : '';
    const hint = `${item.description ?? ''} ${topics} ${item.language ?? ''} ${item.private ? 'private' : 'public'}`;
    const inferred = inferAssetCategoryAndCriticality(name, hint);
    const metaParts = [
      item.private ? 'Dépôt privé' : 'Dépôt public',
      item.language ? `Langage : ${item.language}` : '',
      item.description ? item.description.trim() : '',
      item.html_url ? `(${item.html_url})` : '',
    ].filter(Boolean);

    assets.push({
      externalId: `github:${item.id ?? name}`,
      name,
      category: 'logiciel',
      description: metaParts.join(' · ').slice(0, 2000) || null,
      dicp: inferred.dicp,
      metadata: {
        visibility: item.private ? 'private' : 'public',
        language: item.language ?? null,
      },
    });
  }

  return {
    ok: true,
    assets,
    summary: `${assets.length} dépôt(s) GitHub actif(s) découvert(s) pour ${handle}.`,
    warnings: [],
  };
}

async function discoverGitlabProjects(
  target: string,
  secret?: string | null,
  configJson?: Record<string, unknown>,
): Promise<AssetDiscoveryOutcome> {
  const raw = target.trim();
  if (!raw) {
    return { ok: false, message: 'Indiquez un groupe GitLab ou une URL d’API GitLab.' };
  }

  let endpointUrl: string;
  if (/^https?:\/\//i.test(raw)) {
    const checked = validateDiscoveryUrl(raw);
    if (!checked.ok) return { ok: false, message: checked.reason };
    const parsed = new URL(checked.url);
    if (parsed.pathname.includes('/api/v4/')) {
      endpointUrl = checked.url;
    } else {
      const groupPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
      if (!groupPath) {
        return { ok: false, message: 'Précisez le chemin du groupe GitLab dans l’URL.' };
      }
      endpointUrl = `${parsed.origin}/api/v4/groups/${encodeURIComponent(groupPath)}/projects?per_page=100&include_subgroups=true&archived=false`;
    }
  } else {
    const baseRaw =
      typeof configJson?.baseUrl === 'string' && configJson.baseUrl.trim()
        ? configJson.baseUrl.trim()
        : 'https://gitlab.com';
    const checked = validateDiscoveryUrl(baseRaw);
    if (!checked.ok) return { ok: false, message: checked.reason };
    const base = checked.url.replace(/\/+$/, '');
    const groupPath = raw.replace(/^\/+|\/+$/g, '');
    endpointUrl = `${base}/api/v4/groups/${encodeURIComponent(groupPath)}/projects?per_page=100&include_subgroups=true&archived=false`;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': USER_AGENT,
  };
  if (secret?.trim()) {
    headers['PRIVATE-TOKEN'] = secret.trim();
  }

  const res = await fetchJsonSafe(endpointUrl, { method: 'GET', headers });
  if (!res.ok) {
    return {
      ok: false,
      message: `API GitLab refusée (HTTP ${res.status}) : ${extractApiError(res.data, 'vérifiez le groupe et le PRIVATE-TOKEN.')}`,
    };
  }
  if (!Array.isArray(res.data)) {
    return { ok: false, message: 'Réponse GitLab inattendue (tableau de projets attendu).' };
  }

  interface GlProject {
    id?: number;
    name?: string;
    path_with_namespace?: string;
    description?: string | null;
    archived?: boolean;
    visibility?: string;
    topics?: string[];
    web_url?: string;
  }

  const assets: DiscoveredAsset[] = [];
  for (const item of res.data as GlProject[]) {
    if (!item || typeof item !== 'object' || item.archived) continue;
    const name = (item.path_with_namespace || item.name || '').trim();
    if (!name) continue;
    const topics = Array.isArray(item.topics) ? item.topics.join(' ') : '';
    const inferred = inferAssetCategoryAndCriticality(name, `${item.description ?? ''} ${topics}`);
    const desc = [
      item.visibility ? `Visibilité : ${item.visibility}` : '',
      item.description ? item.description.trim() : '',
      item.web_url ? `(${item.web_url})` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    assets.push({
      externalId: `gitlab:${item.id ?? name}`,
      name,
      category: 'logiciel',
      description: desc ? desc.slice(0, 2000) : null,
      dicp: inferred.dicp,
    });
  }

  return {
    ok: true,
    assets,
    summary: `${assets.length} projet(s) GitLab actif(s) synchronisé(s).`,
    warnings: [],
  };
}

async function discoverEntraApps(target: string, secret?: string | null): Promise<AssetDiscoveryOutcome> {
  const token = secret?.trim();
  if (!token) {
    return { ok: false, message: 'Un jeton Bearer Microsoft Graph (Application.Read.All) est requis.' };
  }

  const url =
    'https://graph.microsoft.com/v1.0/servicePrincipals?$top=99&$select=id,appId,displayName,servicePrincipalType,tags,homepage,accountEnabled';
  const res = await fetchJsonSafe(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
      'User-Agent': USER_AGENT,
    },
  });

  if (!res.ok) {
    return {
      ok: false,
      message: `API Microsoft Graph refusée (HTTP ${res.status}) : ${extractApiError(res.data, 'jeton expiré ou droits insuffisants.')}`,
    };
  }

  const body = (res.data ?? {}) as { value?: unknown[] };
  const list = Array.isArray(body.value) ? body.value : [];

  interface EntraSp {
    id?: string;
    appId?: string;
    displayName?: string;
    servicePrincipalType?: string;
    tags?: string[];
    homepage?: string | null;
    accountEnabled?: boolean;
  }

  const assets: DiscoveredAsset[] = [];
  for (const raw of list as EntraSp[]) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.accountEnabled === false) continue;
    const name = (raw.displayName || '').trim();
    if (!name) continue;
    const tags = Array.isArray(raw.tags) ? raw.tags.join(' ') : '';
    const inferred = inferAssetCategoryAndCriticality(
      name,
      `entra id sso application ${raw.servicePrincipalType ?? ''} ${tags}`,
    );
    const desc = [
      `Application Entra ID (${target.trim() || 'annuaire'})`,
      raw.servicePrincipalType ? `Type : ${raw.servicePrincipalType}` : '',
      raw.homepage ? `URL : ${raw.homepage}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    assets.push({
      externalId: `entra:${raw.appId || raw.id || name}`,
      name,
      category: 'logiciel',
      description: desc.slice(0, 2000),
      dicp: inferred.dicp,
    });
  }

  return {
    ok: true,
    assets,
    summary: `${assets.length} application(s) Entra ID active(s) recensée(s).`,
    warnings: [],
  };
}

async function discoverCloudflareDns(target: string, secret?: string | null): Promise<AssetDiscoveryOutcome> {
  const token = secret?.trim();
  if (!token) {
    return { ok: false, message: 'Un jeton API Cloudflare (Zone:Read / DNS:Read) est requis.' };
  }

  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'User-Agent': USER_AGENT,
  };

  const trimmed = target.trim();
  let zoneIds: string[] = [];

  if (trimmed && !trimmed.includes('.') && /^[A-Za-z0-9_-]{12,64}$/.test(trimmed)) {
    zoneIds = [trimmed];
  } else {
    const query = trimmed ? `?name=${encodeURIComponent(trimmed)}&per_page=20` : '?per_page=20';
    const zonesRes = await fetchJsonSafe(`https://api.cloudflare.com/client/v4/zones${query}`, {
      method: 'GET',
      headers,
    });
    if (!zonesRes.ok) {
      return {
        ok: false,
        message: `API Cloudflare zones refusée (HTTP ${zonesRes.status}) : ${extractApiError(zonesRes.data, 'jeton invalide.')}`,
      };
    }
    const zBody = (zonesRes.data ?? {}) as { result?: { id?: string; name?: string }[] };
    zoneIds = (zBody.result ?? [])
      .map((z) => z.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
      .slice(0, 3);
    if (zoneIds.length === 0) {
      return { ok: false, message: 'Aucune zone Cloudflare accessible pour ce jeton ou ce domaine.' };
    }
  }

  interface CfRecord {
    id?: string;
    type?: string;
    name?: string;
    content?: string;
    proxied?: boolean;
  }

  const assets: DiscoveredAsset[] = [];
  const seenNames = new Set<string>();

  for (const zoneId of zoneIds) {
    const recRes = await fetchJsonSafe(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/dns_records?per_page=100`,
      { method: 'GET', headers },
    );
    if (!recRes.ok) {
      return {
        ok: false,
        message: `Lecture DNS Cloudflare refusée (HTTP ${recRes.status}) : ${extractApiError(recRes.data, 'vérifiez Zone ID et DNS:Read.')}`,
      };
    }
    const rBody = (recRes.data ?? {}) as { result?: CfRecord[] };
    for (const rec of rBody.result ?? []) {
      if (!rec.name) continue;
      const rType = (rec.type ?? '').toUpperCase();
      if (!['A', 'AAAA', 'CNAME', 'MX', 'SRV'].includes(rType)) continue;
      const cleanName = rec.name.trim().toLowerCase();
      if (!cleanName || seenNames.has(cleanName)) continue;
      seenNames.add(cleanName);

      const inferred = inferAssetCategoryAndCriticality(
        cleanName,
        `cloudflare dns ${rType} ${rec.proxied ? 'waf cdn proxied' : ''}`,
      );
      assets.push({
        externalId: `cf:${rec.id || cleanName}`,
        name: cleanName,
        category: inferred.category,
        description: `Enregistrement Cloudflare ${rType} vers ${rec.content ?? '?'} (${rec.proxied ? 'proxy WAF actif' : 'DNS direct'}).`,
        dicp: inferred.dicp,
      });
      if (assets.length >= 100) break;
    }
    if (assets.length >= 100) break;
  }

  return {
    ok: true,
    assets,
    summary: `${assets.length} point(s) d’entrée DNS Cloudflare synchronisé(s) sur ${zoneIds.length} zone(s).`,
    warnings: [],
  };
}

async function discoverCmdbRest(
  target: string,
  secret?: string | null,
  configJson?: Record<string, unknown>,
): Promise<AssetDiscoveryOutcome> {
  const checked = validateDiscoveryUrl(target);
  if (!checked.ok) return { ok: false, message: checked.reason };

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': USER_AGENT,
  };

  const token = secret?.trim();
  const customAuthHeader =
    typeof configJson?.authHeader === 'string' && configJson.authHeader.trim()
      ? configJson.authHeader.trim()
      : '';

  if (token) {
    if (customAuthHeader) {
      if (!HEADER_NAME_RE.test(customAuthHeader)) {
        return { ok: false, message: 'Nom d’en-tête d’authentification personnalisé invalide.' };
      }
      if (customAuthHeader.toLowerCase() === 'authorization' && !/^(Bearer|Basic|Token)\s/i.test(token)) {
        headers.Authorization = `Bearer ${token}`;
      } else {
        headers[customAuthHeader] = token;
      }
    } else {
      headers.Authorization = /^(Bearer|Basic|Token)\s/i.test(token) ? token : `Bearer ${token}`;
    }
  }

  const res = await fetchJsonSafe(checked.url, { method: 'GET', headers });
  if (!res.ok) {
    return {
      ok: false,
      message: `Endpoint CMDB inaccessible (HTTP ${res.status}) : ${extractApiError(res.data, 'vérifiez l’URL et l’en-tête d’authentification.')}`,
    };
  }
  if (res.data === null) {
    return { ok: false, message: 'La réponse de l’endpoint CMDB n’est pas un JSON valide.' };
  }

  const mapping = extractCmdbMapping(configJson);
  const assets = parseGenericCmdbJson(res.data, mapping).slice(0, MAX_CMDB_ITEMS);
  return {
    ok: true,
    assets,
    summary: `${assets.length} actif(s) extrait(s) depuis l’API CMDB.`,
    warnings:
      assets.length === 0
        ? ['Aucun actif détecté : vérifiez le chemin JSON (itemsPath) ou le champ nom (nameField).']
        : [],
  };
}

function discoverIaCSource(
  target: string,
  configJson?: Record<string, unknown>,
): AssetDiscoveryOutcome {
  const rawContent = typeof configJson?.rawContent === 'string' ? configJson.rawContent : '';
  if (!rawContent.trim()) {
    return {
      ok: false,
      message: 'Aucun manifeste IaC enregistré sur cette source : utilisez l’onglet Import Architecture instantané.',
    };
  }

  const declaredFormat = configJson?.format;
  let format: IaCImportFormat;
  if (
    declaredFormat === 'docker_compose' ||
    declaredFormat === 'kubernetes' ||
    declaredFormat === 'terraform' ||
    declaredFormat === 'cmdb_json'
  ) {
    format = declaredFormat;
  } else {
    const trimmed = rawContent.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      format = trimmed.includes('"resources"') && trimmed.includes('"terraform_version"') ? 'terraform' : 'cmdb_json';
    } else if (/^\s*apiVersion:/m.test(trimmed) && /^\s*kind:/m.test(trimmed)) {
      format = 'kubernetes';
    } else {
      format = 'docker_compose';
    }
  }

  const assets = parseIaCContent(format, rawContent, extractCmdbMapping(configJson));
  return {
    ok: true,
    assets,
    summary: `${assets.length} actif(s) analysé(s) depuis ${target || format}.`,
    warnings: [],
  };
}

/** Execute une decouverte d'actifs reelle pour l'un des 7 connecteurs supportes. */
export async function runAssetDiscovery(input: AssetDiscoveryInput): Promise<AssetDiscoveryOutcome> {
  try {
    switch (input.kind) {
      case 'ct_subdomains':
        return await discoverCtSubdomains(input.target);
      case 'github_repos':
        return await discoverGithubRepos(input.target, input.secret);
      case 'gitlab_projects':
        return await discoverGitlabProjects(input.target, input.secret, input.configJson);
      case 'entra_apps':
        return await discoverEntraApps(input.target, input.secret);
      case 'cloudflare_dns':
        return await discoverCloudflareDns(input.target, input.secret);
      case 'cmdb_rest':
        return await discoverCmdbRest(input.target, input.secret, input.configJson);
      case 'iac_import':
        return discoverIaCSource(input.target, input.configJson);
      default:
        return { ok: false, message: 'Type de connecteur inconnu.' };
    }
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Délai dépassé (12 s) lors de la connexion à la source distante.'
        : err instanceof Error
          ? err.message
          : 'Erreur réseau lors de la découverte d’actifs.';
    return { ok: false, message: msg };
  }
}
