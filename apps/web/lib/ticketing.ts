import 'server-only';

import {
  mapExternalStatusToActionStatus,
  validateWebhookUrl,
  type ActionStatus,
  type TicketProvider,
} from '@toron/core';

import { env } from '@/lib/env';
import { decryptSsoSecret } from '@/lib/oidc';

const REQUEST_TIMEOUT_MS = 10_000;
const USER_AGENT = 'Toron-GRC-Ticketing/1.0';

const ALWAYS_BLOCKED_HOST_RE =
  /^(0\.0\.0\.0|169\.254\.|100\.64\.|metadata\.google\.internal$|metadata\.goog$|\[?fd00:ec2::254\]?$|\[?::ffff:169\.254\.)/i;
const PRIVATE_HOST_RE =
  /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|\[::1\]$|\[?f[cd][0-9a-f]{2}:|\[?fe80:|\[?::ffff:|.*\.local$|.*\.internal$)/i;

export interface TicketIntegrationConfig {
  provider: TicketProvider;
  baseUrl: string;
  accountEmail?: string | null;
  secret?: string | null;
  secretEnc?: string | null;
  projectKey: string;
  issueType?: string;
  defaultLabels?: string;
}

export interface TicketTestResult {
  ok: boolean;
  message: string;
  actor?: string;
  projects?: { key: string; name: string }[];
}

export interface CreateExternalTicketInput {
  title: string;
  description?: string | null;
  priority?: 'p1' | 'p2' | 'p3';
  dueDate?: string | null;
  labels?: string[];
  issueType?: string;
  projectKey?: string;
  toronUrl?: string;
}

export type ExternalTicketResult =
  | { ok: true; provider: TicketProvider; key: string; url: string; status: string }
  | { ok: false; message: string };

export type ExternalTicketStatusResult =
  | {
      ok: true;
      key: string;
      status: string;
      mappedActionStatus: ActionStatus;
      url?: string;
      updatedAt?: string;
    }
  | { ok: false; message: string };

/** Validation anti-SSRF stricte pour les endpoints Jira, GitHub et Linear. */
export function validateTicketBaseUrl(
  raw: string,
  provider: TicketProvider,
): { ok: true; url: string } | { ok: false; reason: string } {
  const defaultUrl =
    provider === 'github_issues'
      ? 'https://api.github.com'
      : provider === 'linear'
        ? 'https://api.linear.app/graphql'
        : '';
  const trimmed = (raw.trim() || defaultUrl).replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, reason: 'URL de l’instance requise (ex. https://votre-entreprise.atlassian.net).' };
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
  if (parsed.protocol !== 'https:' && !(allowLocal && parsed.protocol === 'http:')) {
    return { ok: false, reason: 'Le connecteur ticketing exige HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (ALWAYS_BLOCKED_HOST_RE.test(host)) {
    return { ok: false, reason: 'Adresse de métadonnées cloud bloquée (protection anti-SSRF).' };
  }
  if (!allowLocal && PRIVATE_HOST_RE.test(host)) {
    return { ok: false, reason: 'Adresse locale ou réseau privé bloquée en production (anti-SSRF).' };
  }

  return { ok: true, url: trimmed };
}

function resolveSecret(config: Pick<TicketIntegrationConfig, 'secret' | 'secretEnc'>): string {
  const plain = config.secret?.trim();
  if (plain) return plain;
  if (config.secretEnc) {
    return decryptSsoSecret(config.secretEnc, env().BETTER_AUTH_SECRET);
  }
  return '';
}

function buildJiraAuthHeader(accountEmail: string | null | undefined, token: string): string {
  const email = accountEmail?.trim();
  if (email) {
    const b64 = Buffer.from(`${email}:${token}`, 'utf8').toString('base64');
    return `Basic ${b64}`;
  }
  return `Bearer ${token}`;
}

function parseLabels(defaultLabels?: string, extra?: string[]): string[] {
  const base = (defaultLabels ?? '')
    .split(',')
    .map((l) => l.trim())
    .filter(Boolean);
  const merged = [...base, ...(extra ?? []).map((l) => l.trim()).filter(Boolean)];
  return Array.from(new Set(merged)).slice(0, 12);
}

function buildJiraAdfDescription(description: string, toronUrl?: string): Record<string, unknown> {
  const paragraphs = description
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const content: Record<string, unknown>[] = [];
  for (const text of paragraphs.length > 0 ? paragraphs : ['Action créée depuis Toron GRC.']) {
    content.push({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    });
  }
  if (toronUrl) {
    content.push({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Lien Toron : ' },
        {
          type: 'text',
          text: toronUrl,
          marks: [{ type: 'link', attrs: { href: toronUrl } }],
        },
      ],
    });
  }
  return {
    type: 'doc',
    version: 1,
    content,
  };
}

function parseGithubRepo(projectKey: string): { owner: string; repo: string } | null {
  const clean = projectKey
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/');
  if (parts.length !== 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]!) || !/^[A-Za-z0-9_.-]+$/.test(parts[1]!)) {
    return null;
  }
  return { owner: parts[0]!, repo: parts[1]! };
}

function linearEndpoint(baseUrl: string): string {
  return baseUrl.endsWith('/graphql') ? baseUrl : `${baseUrl}/graphql`;
}

function linearAuthHeader(token: string): string {
  return token.startsWith('lin_api_') ? token : `Bearer ${token}`;
}

async function fetchJsonSafe(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; data: unknown; text: string }> {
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

function extractErrorDetail(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.errorMessages) && obj.errorMessages.length > 0) {
      return String(obj.errorMessages[0]);
    }
    if (obj.errors && typeof obj.errors === 'object' && !Array.isArray(obj.errors)) {
      const first = Object.entries(obj.errors as Record<string, unknown>)[0];
      if (first) return `${first[0]}: ${String(first[1])}`;
    }
    if (Array.isArray(obj.errors) && obj.errors.length > 0) {
      const first = obj.errors[0] as Record<string, unknown>;
      if (first && typeof first.message === 'string') return first.message;
    }
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  }
  return fallback;
}

/** Teste la connectivite, l'authentification et l'acces projet d'une integration ticketing. */
export async function testTicketIntegration(config: TicketIntegrationConfig): Promise<TicketTestResult> {
  const urlCheck = validateTicketBaseUrl(config.baseUrl, config.provider);
  if (!urlCheck.ok) {
    return { ok: false, message: urlCheck.reason };
  }

  let token: string;
  try {
    token = resolveSecret(config);
  } catch {
    return { ok: false, message: 'Impossible de déchiffrer le jeton API enregistré.' };
  }
  if (!token) {
    return { ok: false, message: 'Jeton API manquant pour tester la connexion.' };
  }

  try {
    if (config.provider === 'jira') {
      const headers = {
        Accept: 'application/json',
        Authorization: buildJiraAuthHeader(config.accountEmail, token),
        'User-Agent': USER_AGENT,
      };
      let me = await fetchJsonSafe(`${urlCheck.url}/rest/api/3/myself`, { method: 'GET', headers });
      let apiVer = '3';
      if (me.status === 404) {
        me = await fetchJsonSafe(`${urlCheck.url}/rest/api/2/myself`, { method: 'GET', headers });
        apiVer = '2';
      }
      if (!me.ok) {
        return {
          ok: false,
          message: `Authentification Jira refusée (HTTP ${me.status}) : ${extractErrorDetail(me.data, 'vérifiez l’e-mail et le jeton API.')}`,
        };
      }
      const meObj = (me.data ?? {}) as { displayName?: string; emailAddress?: string; name?: string };
      const actor = meObj.displayName || meObj.emailAddress || meObj.name || 'Utilisateur Jira';

      const projRes = await fetchJsonSafe(
        apiVer === '3'
          ? `${urlCheck.url}/rest/api/3/project/search?maxResults=25`
          : `${urlCheck.url}/rest/api/2/project`,
        { method: 'GET', headers },
      );
      const projects: { key: string; name: string }[] = [];
      if (projRes.ok && projRes.data) {
        const rawList = Array.isArray(projRes.data)
          ? projRes.data
          : Array.isArray((projRes.data as { values?: unknown[] }).values)
            ? (projRes.data as { values: unknown[] }).values
            : [];
        for (const p of rawList) {
          if (p && typeof p === 'object') {
            const po = p as { key?: string; name?: string };
            if (po.key) projects.push({ key: po.key, name: po.name || po.key });
          }
        }
      }

      const keyUpper = config.projectKey.trim().toUpperCase();
      const hasProject = keyUpper && projects.some((p) => p.key.toUpperCase() === keyUpper);
      const projNote = keyUpper
        ? hasProject
          ? `Projet ${keyUpper} vérifié.`
          : `Attention : projet ${keyUpper} non trouvé parmi ${projects.length} projet(s) visible(s).`
        : `${projects.length} projet(s) accessible(s).`;

      return {
        ok: true,
        actor,
        projects,
        message: `Connecté à Jira en tant que ${actor} (API v${apiVer}). ${projNote}`,
      };
    }

    if (config.provider === 'github_issues') {
      const headers = {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': USER_AGENT,
      };
      const userRes = await fetchJsonSafe(`${urlCheck.url}/user`, { method: 'GET', headers });
      if (!userRes.ok) {
        return {
          ok: false,
          message: `Authentification GitHub refusée (HTTP ${userRes.status}) : ${extractErrorDetail(userRes.data, 'jeton invalide.')}`,
        };
      }
      const userObj = (userRes.data ?? {}) as { login?: string; name?: string };
      const actor = userObj.login || userObj.name || 'GitHub';

      const parsedRepo = parseGithubRepo(config.projectKey);
      if (!parsedRepo) {
        return { ok: false, message: 'Format de dépôt attendu : organisation/depot (ex. acme/security-ops).' };
      }
      const repoRes = await fetchJsonSafe(`${urlCheck.url}/repos/${parsedRepo.owner}/${parsedRepo.repo}`, {
        method: 'GET',
        headers,
      });
      if (!repoRes.ok) {
        return {
          ok: false,
          message: `Dépôt ${parsedRepo.owner}/${parsedRepo.repo} inaccessible (HTTP ${repoRes.status}).`,
        };
      }
      return {
        ok: true,
        actor,
        projects: [{ key: `${parsedRepo.owner}/${parsedRepo.repo}`, name: `${parsedRepo.owner}/${parsedRepo.repo}` }],
        message: `Connecté à GitHub (@${actor}). Dépôt ${parsedRepo.owner}/${parsedRepo.repo} prêt pour la création d’issues.`,
      };
    }

    // Linear GraphQL
    const headers = {
      'Content-Type': 'application/json',
      Authorization: linearAuthHeader(token),
      'User-Agent': USER_AGENT,
    };
    const res = await fetchJsonSafe(linearEndpoint(urlCheck.url), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query: 'query { viewer { id name email } teams(first: 25) { nodes { id key name } } }',
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        message: `Authentification Linear refusée (HTTP ${res.status}) : ${extractErrorDetail(res.data, 'clé API invalide.')}`,
      };
    }
    const payload = (res.data ?? {}) as {
      errors?: { message?: string }[];
      data?: {
        viewer?: { name?: string; email?: string };
        teams?: { nodes?: { id: string; key: string; name: string }[] };
      };
    };
    if (payload.errors && payload.errors.length > 0) {
      return { ok: false, message: payload.errors[0]?.message || 'Erreur GraphQL Linear.' };
    }
    const actor = payload.data?.viewer?.name || payload.data?.viewer?.email || 'Linear';
    const teams = (payload.data?.teams?.nodes ?? []).map((t) => ({ key: t.key, name: t.name }));
    return {
      ok: true,
      actor,
      projects: teams,
      message: `Connecté à Linear (${actor}). ${teams.length} équipe(s) accessible(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Erreur réseau lors du test ticketing.',
    };
  }
}

/** Cree un ticket dans Jira, GitHub Issues ou Linear a partir d'une action Toron. */
export async function createExternalTicket(
  config: TicketIntegrationConfig,
  input: CreateExternalTicketInput,
): Promise<ExternalTicketResult> {
  const urlCheck = validateTicketBaseUrl(config.baseUrl, config.provider);
  if (!urlCheck.ok) {
    return { ok: false, message: urlCheck.reason };
  }

  let token: string;
  try {
    token = resolveSecret(config);
  } catch {
    return { ok: false, message: 'Impossible de déchiffrer le jeton API ticketing.' };
  }
  if (!token) {
    return { ok: false, message: 'Jeton API ticketing non configuré.' };
  }

  const projectKey = (input.projectKey || config.projectKey).trim();
  const issueType = (input.issueType || config.issueType || 'Task').trim();
  const labels = parseLabels(config.defaultLabels, input.labels);
  const title = input.title.trim().slice(0, 220);
  const description = (input.description ?? '').trim();

  try {
    if (config.provider === 'jira') {
      if (!projectKey) return { ok: false, message: 'Clé de projet Jira manquante.' };
      const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: buildJiraAuthHeader(config.accountEmail, token),
        'User-Agent': USER_AGENT,
      };
      const fieldsV3: Record<string, unknown> = {
        project: { key: projectKey },
        summary: title,
        issuetype: { name: issueType },
        description: buildJiraAdfDescription(description, input.toronUrl),
      };
      if (labels.length > 0) fieldsV3.labels = labels;
      if (input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) {
        fieldsV3.duedate = input.dueDate;
      }

      let res = await fetchJsonSafe(`${urlCheck.url}/rest/api/3/issue`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ fields: fieldsV3 }),
      });

      if (res.status === 404) {
        const plainDesc = input.toronUrl ? `${description}\n\nLien Toron : ${input.toronUrl}`.trim() : description;
        const fieldsV2 = { ...fieldsV3, description: plainDesc };
        res = await fetchJsonSafe(`${urlCheck.url}/rest/api/2/issue`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ fields: fieldsV2 }),
        });
      }

      if (!res.ok) {
        return {
          ok: false,
          message: `Création Jira échouée (HTTP ${res.status}) : ${extractErrorDetail(res.data, 'vérifiez le projet et le type de ticket.')}`,
        };
      }
      const data = (res.data ?? {}) as { key?: string; id?: string };
      const key = data.key || data.id || '';
      if (!key) return { ok: false, message: 'Réponse Jira sans clé de ticket.' };
      return {
        ok: true,
        provider: 'jira',
        key,
        url: `${urlCheck.url}/browse/${encodeURIComponent(key)}`,
        status: 'To Do',
      };
    }

    if (config.provider === 'github_issues') {
      const parsedRepo = parseGithubRepo(projectKey);
      if (!parsedRepo) {
        return { ok: false, message: 'Dépôt GitHub invalide (format attendu : organisation/depot).' };
      }
      const bodyText = [
        description || 'Action corrective créée depuis Toron GRC.',
        input.dueDate ? `\n**Échéance :** ${input.dueDate}` : '',
        input.priority ? `**Priorité :** ${input.priority.toUpperCase()}` : '',
        input.toronUrl ? `\n[Ouvrir dans Toron](${input.toronUrl})` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const res = await fetchJsonSafe(`${urlCheck.url}/repos/${parsedRepo.owner}/${parsedRepo.repo}/issues`, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({
          title,
          body: bodyText,
          ...(labels.length > 0 ? { labels } : {}),
        }),
      });
      if (!res.ok) {
        return {
          ok: false,
          message: `Création d’issue GitHub échouée (HTTP ${res.status}) : ${extractErrorDetail(res.data, 'droits insuffisants.')}`,
        };
      }
      const data = (res.data ?? {}) as { number?: number; html_url?: string; state?: string };
      if (!data.number || !data.html_url) {
        return { ok: false, message: 'Réponse GitHub incomplète lors de la création de l’issue.' };
      }
      return {
        ok: true,
        provider: 'github_issues',
        key: `#${data.number}`,
        url: data.html_url,
        status: data.state || 'open',
      };
    }

    // Linear GraphQL
    const endpoint = linearEndpoint(urlCheck.url);
    const headers = {
      'Content-Type': 'application/json',
      Authorization: linearAuthHeader(token),
      'User-Agent': USER_AGENT,
    };

    let teamId = projectKey;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(teamId);
    if (!isUuid) {
      const teamRes = await fetchJsonSafe(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: 'query { teams(first: 50) { nodes { id key name } } }' }),
      });
      const nodes = ((teamRes.data as { data?: { teams?: { nodes?: { id: string; key: string; name: string }[] } } })
        ?.data?.teams?.nodes ?? []);
      const found = nodes.find(
        (t) =>
          t.key.toLowerCase() === projectKey.toLowerCase() ||
          t.name.toLowerCase() === projectKey.toLowerCase(),
      );
      if (!found) {
        return { ok: false, message: `Équipe Linear "${projectKey}" introuvable.` };
      }
      teamId = found.id;
    }

    const linearPriority = input.priority === 'p1' ? 1 : input.priority === 'p2' ? 2 : 3;
    const linearDesc = [description, input.toronUrl ? `Lien Toron : ${input.toronUrl}` : ''].filter(Boolean).join('\n\n');

    const createRes = await fetchJsonSafe(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query:
          'mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier url state { name } } } }',
        variables: {
          input: {
            teamId,
            title,
            description: linearDesc || undefined,
            priority: linearPriority,
            ...(input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? { dueDate: input.dueDate } : {}),
          },
        },
      }),
    });
    if (!createRes.ok) {
      return {
        ok: false,
        message: `Création Linear échouée (HTTP ${createRes.status}) : ${extractErrorDetail(createRes.data, 'erreur API.')}`,
      };
    }
    const payload = (createRes.data ?? {}) as {
      errors?: { message?: string }[];
      data?: {
        issueCreate?: {
          success?: boolean;
          issue?: { identifier: string; url: string; state?: { name?: string } };
        };
      };
    };
    if (payload.errors?.length) {
      return { ok: false, message: payload.errors[0]?.message || 'Erreur GraphQL Linear.' };
    }
    const issue = payload.data?.issueCreate?.issue;
    if (!issue) return { ok: false, message: 'Réponse Linear sans ticket créé.' };
    return {
      ok: true,
      provider: 'linear',
      key: issue.identifier,
      url: issue.url,
      status: issue.state?.name || 'Backlog',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Erreur réseau lors de la création du ticket.',
    };
  }
}

/** Interroge le statut courant d'un ticket Jira, GitHub Issue ou Linear pour synchronisation bidirectionnelle. */
export async function fetchExternalTicketStatus(
  config: TicketIntegrationConfig,
  ticketKey: string,
): Promise<ExternalTicketStatusResult> {
  const urlCheck = validateTicketBaseUrl(config.baseUrl, config.provider);
  if (!urlCheck.ok) {
    return { ok: false, message: urlCheck.reason };
  }

  let token: string;
  try {
    token = resolveSecret(config);
  } catch {
    return { ok: false, message: 'Impossible de déchiffrer le jeton API ticketing.' };
  }
  if (!token) {
    return { ok: false, message: 'Jeton API ticketing non configuré.' };
  }

  const key = ticketKey.trim();
  if (!key) return { ok: false, message: 'Clé de ticket externe vide.' };

  try {
    if (config.provider === 'jira') {
      const headers = {
        Accept: 'application/json',
        Authorization: buildJiraAuthHeader(config.accountEmail, token),
        'User-Agent': USER_AGENT,
      };
      let res = await fetchJsonSafe(
        `${urlCheck.url}/rest/api/3/issue/${encodeURIComponent(key)}?fields=status,updated`,
        { method: 'GET', headers },
      );
      if (res.status === 404) {
        res = await fetchJsonSafe(
          `${urlCheck.url}/rest/api/2/issue/${encodeURIComponent(key)}?fields=status,updated`,
          { method: 'GET', headers },
        );
      }
      if (!res.ok) {
        return {
          ok: false,
          message: `Lecture statut Jira impossible (HTTP ${res.status}) : ${extractErrorDetail(res.data, 'ticket introuvable.')}`,
        };
      }
      const data = (res.data ?? {}) as {
        key?: string;
        fields?: { status?: { name?: string; statusCategory?: { key?: string } }; updated?: string };
      };
      const statusName = data.fields?.status?.name || data.fields?.status?.statusCategory?.key || 'To Do';
      return {
        ok: true,
        key: data.key || key,
        status: statusName,
        mappedActionStatus: mapExternalStatusToActionStatus(statusName),
        url: `${urlCheck.url}/browse/${encodeURIComponent(data.key || key)}`,
        updatedAt: data.fields?.updated,
      };
    }

    if (config.provider === 'github_issues') {
      const parsedRepo = parseGithubRepo(config.projectKey);
      if (!parsedRepo) return { ok: false, message: 'Dépôt GitHub invalide.' };
      const issueNum = key.replace(/^#/, '');
      if (!/^\d+$/.test(issueNum)) return { ok: false, message: `Numéro d’issue GitHub invalide : ${key}.` };
      const res = await fetchJsonSafe(
        `${urlCheck.url}/repos/${parsedRepo.owner}/${parsedRepo.repo}/issues/${issueNum}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': USER_AGENT,
          },
        },
      );
      if (!res.ok) {
        return {
          ok: false,
          message: `Lecture issue GitHub impossible (HTTP ${res.status}).`,
        };
      }
      const data = (res.data ?? {}) as { state?: string; html_url?: string; updated_at?: string };
      const statusName = data.state || 'open';
      return {
        ok: true,
        key: `#${issueNum}`,
        status: statusName,
        mappedActionStatus: mapExternalStatusToActionStatus(statusName),
        url: data.html_url,
        updatedAt: data.updated_at,
      };
    }

    // Linear GraphQL
    const res = await fetchJsonSafe(linearEndpoint(urlCheck.url), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: linearAuthHeader(token),
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({
        query: 'query IssueStatus($id: String!) { issue(id: $id) { identifier url updatedAt state { name type } } }',
        variables: { id: key },
      }),
    });
    if (!res.ok) {
      return { ok: false, message: `Lecture ticket Linear impossible (HTTP ${res.status}).` };
    }
    const payload = (res.data ?? {}) as {
      errors?: { message?: string }[];
      data?: {
        issue?: {
          identifier: string;
          url: string;
          updatedAt?: string;
          state?: { name?: string; type?: string };
        } | null;
      };
    };
    if (payload.errors?.length) {
      return { ok: false, message: payload.errors[0]?.message || 'Erreur GraphQL Linear.' };
    }
    const issue = payload.data?.issue;
    if (!issue) return { ok: false, message: `Ticket Linear ${key} introuvable.` };
    const statusName = issue.state?.name || issue.state?.type || 'Backlog';
    const mapped =
      issue.state?.type === 'completed' || issue.state?.type === 'canceled'
        ? 'termine'
        : mapExternalStatusToActionStatus(statusName);
    return {
      ok: true,
      key: issue.identifier,
      status: statusName,
      mappedActionStatus: mapped,
      url: issue.url,
      updatedAt: issue.updatedAt,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Erreur réseau lors de la synchronisation du ticket.',
    };
  }
}
