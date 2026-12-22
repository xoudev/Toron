// Exécution d'un connecteur de conformité : appels réseau ici, lecture des
// réponses dans @toron/core (connector-checks), pure et testée.

import { resolveMx, resolveTxt } from 'node:dns/promises';

import {
  oidcDiscoveryUrl,
  readGithubRepo,
  readGitlabProject,
  readHttpHeaders,
  readJsonReport,
  readMailDns,
  readOidcDiscovery,
  readVulnerabilityReport,
  type ConnectorCheckItem,
  type ConnectorKind,
  type ConnectorReading,
  trimTrailingSlashes,
} from '@toron/core';

import type { IntegrationRuntime } from './runtime.ts';
import { OutboundError, safeFetch, type SafeResponse } from './safe-fetch.ts';

export interface ConnectorExecutionResult {
  status: 'conforme' | 'derive' | 'erreur';
  summary: string;
  checks: ConnectorCheckItem[];
  driftCount: number;
}

export interface MailDnsResolver {
  resolveMx(domain: string): Promise<unknown[]>;
  resolveTxt(domain: string): Promise<string[][]>;
}

const USER_AGENT = 'Toron-GRC-Connector/1.0';

function failure(reason: string): ConnectorExecutionResult {
  return {
    status: 'erreur',
    summary: `Contrôle non exécuté : ${reason}`,
    checks: [{ key: 'execution', label: 'Exécution du contrôle', passed: false, detail: reason }],
    driftCount: 0,
  };
}

function conclude(checks: ConnectorCheckItem[], label: string): ConnectorExecutionResult {
  const driftCount = checks.filter((c) => !c.passed).length;
  const passed = checks.length - driftCount;
  return {
    status: driftCount === 0 ? 'conforme' : 'derive',
    summary: driftCount === 0
      ? `${label} : ${passed}/${checks.length} points conformes.`
      : `${label} : ${driftCount} écart${driftCount > 1 ? 's' : ''} sur ${checks.length} points.`,
    checks,
    driftCount,
  };
}

function fromReading(reading: ConnectorReading, label: string): ConnectorExecutionResult {
  return reading.ok ? conclude(reading.checks, label) : failure(reading.reason);
}

function httpFailure(service: string, res: SafeResponse): ConnectorExecutionResult {
  if (res.status === 401 || res.status === 403) return failure(`${service} refuse l’accès (HTTP ${res.status}) : vérifiez le jeton et ses droits.`);
  if (res.status === 404) return failure(`${service} ne trouve pas cette cible (HTTP 404) : vérifiez son nom et les droits du jeton.`);
  return failure(`${service} répond HTTP ${res.status}.`);
}

/** Nom sans enregistrement : liste vide. Toute autre erreur DNS remonte : elle ne prouve rien. */
async function orEmpty<T>(lookup: Promise<T[]>): Promise<T[]> {
  try {
    return await lookup;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENODATA' || code === 'ENOTFOUND') return [];
    throw new OutboundError('Résolution DNS momentanément impossible. Réessayez dans quelques minutes.');
  }
}

export async function runComplianceConnector(
  rt: Pick<IntegrationRuntime, 'policy'>,
  input: { kind: ConnectorKind; target: string; secret?: string | null },
  dns: MailDnsResolver = { resolveMx, resolveTxt },
): Promise<ConnectorExecutionResult> {
  const target = input.target.trim();
  const secret = input.secret?.trim() || null;
  const get = (url: string, headers: Record<string, string> = {}, redirect: 'error' | 'follow' = 'error') =>
    safeFetch(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...headers }, redirect }, rt.policy);

  try {
    switch (input.kind) {
      case 'http_tls': {
        const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
        const res = await get(url, { Accept: 'text/html,*/*' }, 'follow');
        return conclude(readHttpHeaders({ status: res.status, url: res.url, header: (name) => res.headers.get(name) }), 'HTTPS et en-têtes');
      }

      case 'dns_mail': {
        const domain = target.replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0]!.toLowerCase();
        if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(domain)) return failure('Nom de domaine invalide.');
        const [mx, txt, dmarc] = await Promise.all([
          orEmpty(dns.resolveMx(domain)),
          orEmpty(dns.resolveTxt(domain)),
          orEmpty(dns.resolveTxt(`_dmarc.${domain}`)),
        ]);
        const flat = (records: string[][]) => records.map((parts) => parts.join(''));
        return conclude(readMailDns({ mxCount: mx.length, txt: flat(txt), dmarcTxt: flat(dmarc) }), `Messagerie ${domain}`);
      }

      case 'github': {
        const repo = trimTrailingSlashes(target.replace(/^https?:\/\/github\.com\//i, '')).replace(/\.git$/, '');
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return failure('Format attendu : organisation/depot.');
        const headers = { Accept: 'application/vnd.github+json', ...(secret ? { Authorization: `Bearer ${secret}` } : {}) };
        const res = await get(`https://api.github.com/repos/${repo}`, headers);
        if (!res.ok) return httpFailure('GitHub', res);
        const name = (res.json as { default_branch?: unknown } | null)?.default_branch;
        const branch = typeof name === 'string'
          ? await get(`https://api.github.com/repos/${repo}/branches/${encodeURIComponent(name)}`, headers)
          : null;
        return fromReading(readGithubRepo({ repo: res.json, branch: branch?.ok ? branch.json : null }), `GitHub ${repo}`);
      }

      case 'gitlab': {
        const project = trimTrailingSlashes(target);
        const headers: Record<string, string> = secret ? { 'PRIVATE-TOKEN': secret } : {};
        const res = await get(project, headers);
        if (!res.ok) return httpFailure('GitLab', res);
        const name = (res.json as { default_branch?: unknown } | null)?.default_branch;
        const branch = typeof name === 'string'
          ? await get(`${project}/protected_branches/${encodeURIComponent(name)}`, headers)
          : null;
        return fromReading(readGitlabProject({ project: res.json, branchStatus: branch?.status ?? 0, branch: branch?.json ?? null }), 'GitLab');
      }

      case 'entra_id': {
        const url = oidcDiscoveryUrl(target);
        if (!url) return failure('Indiquez l’URL de l’émetteur OIDC ou l’identifiant du locataire Entra.');
        const res = await get(url);
        if (!res.ok) return httpFailure('Le fournisseur d’identité', res);
        const jwksUri = (res.json as { jwks_uri?: unknown } | null)?.jwks_uri;
        const jwks = typeof jwksUri === 'string' ? await get(jwksUri) : null;
        return fromReading(readOidcDiscovery({ document: res.json, jwks: jwks?.ok ? jwks.json : null }), 'Fournisseur d’identité');
      }

      case 'aws_iam':
      case 'trivy_api': {
        const res = await get(target, secret ? { Authorization: `Bearer ${secret}` } : {});
        if (!res.ok) return httpFailure('La source du rapport', res);
        return input.kind === 'aws_iam'
          ? fromReading(readJsonReport(res.json), 'Rapport d’audit cloud')
          : fromReading(readVulnerabilityReport(res.json), 'Rapport de vulnérabilités');
      }
    }
  } catch (err) {
    return failure(err instanceof OutboundError ? err.message : 'Erreur inattendue pendant le contrôle.');
  }
}
