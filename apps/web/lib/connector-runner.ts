import 'server-only';

import { resolveMx, resolveTxt } from 'node:dns/promises';

import { validateWebhookUrl, type ConnectorCheckItem, type ConnectorKind } from '@toron/core';

export interface ConnectorExecutionResult {
  status: 'conforme' | 'derive' | 'erreur';
  summary: string;
  checks: ConnectorCheckItem[];
  driftCount: number;
}

function finalize(checks: ConnectorCheckItem[], label: string): ConnectorExecutionResult {
  const passed = checks.filter((c) => c.passed).length;
  const driftCount = checks.length - passed;
  const status = driftCount === 0 ? 'conforme' : 'derive';
  const summary =
    driftCount === 0
      ? `${label} : ${passed}/${checks.length} contrôles conformes.`
      : `${label} : ${driftCount} dérive${driftCount > 1 ? 's' : ''} détectée${driftCount > 1 ? 's' : ''} (${passed}/${checks.length} OK).`;
  return { status, summary, checks, driftCount };
}

/**
 * Executes a real, SSRF-guarded compliance check for the requested connector kind.
 */
export async function runComplianceConnector(input: {
  kind: ConnectorKind;
  target: string;
  secret?: string | null;
  allowLocal?: boolean;
}): Promise<ConnectorExecutionResult> {
  const target = input.target.trim();
  const allowLocal = Boolean(input.allowLocal);

  try {
    if (input.kind === 'http_tls') {
      const normalized = target.startsWith('http://') || target.startsWith('https://') ? target : `https://${target}`;
      const checkUrl = validateWebhookUrl(normalized, allowLocal);
      if (!checkUrl.ok) {
        return {
          status: 'erreur',
          summary: `URL cible refusée : ${checkUrl.reason}`,
          checks: [{ key: 'url', label: 'Validation URL', passed: false, detail: checkUrl.reason }],
          driftCount: 1,
        };
      }

      const res = await fetch(checkUrl.url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(8_000),
      });
      const hsts = res.headers.get('strict-transport-security');
      const nosniff = res.headers.get('x-content-type-options');
      const csp = res.headers.get('content-security-policy');
      const xfo = res.headers.get('x-frame-options');
      const isHttps = res.url.startsWith('https://');

      const checks: ConnectorCheckItem[] = [
        {
          key: 'https',
          label: 'Transport HTTPS actif',
          passed: isHttps && res.status < 400,
          detail: `HTTP ${res.status} (${res.url})`,
        },
        {
          key: 'hsts',
          label: 'En-tête HSTS (Strict-Transport-Security)',
          passed: Boolean(hsts && /max-age=\d+/i.test(hsts)),
          detail: hsts ? hsts.slice(0, 80) : 'Absent',
        },
        {
          key: 'nosniff',
          label: 'En-tête X-Content-Type-Options: nosniff',
          passed: nosniff?.toLowerCase().includes('nosniff') ?? false,
          detail: nosniff ?? 'Absent',
        },
        {
          key: 'frame_csp',
          label: 'Protection Clickjacking / XSS (CSP ou X-Frame-Options)',
          passed: Boolean(csp || xfo),
          detail: csp ? 'Content-Security-Policy présent' : xfo ? `X-Frame-Options: ${xfo}` : 'Aucun en-tête détecté',
        },
      ];
      return finalize(checks, 'HTTPS & En-têtes');
    }

    if (input.kind === 'dns_mail') {
      const domain = target.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
        return {
          status: 'erreur',
          summary: 'Nom de domaine invalide pour le contrôle DNS.',
          checks: [{ key: 'domain', label: 'Syntaxe domaine', passed: false, detail: domain }],
          driftCount: 1,
        };
      }

      let spfRecord: string | null = null;
      let dmarcRecord: string | null = null;
      let mxCount = 0;

      try {
        const txts = await resolveTxt(domain);
        const flat = txts.map((parts) => parts.join(''));
        spfRecord = flat.find((r) => /^v=spf1\b/i.test(r)) ?? null;
      } catch {
        spfRecord = null;
      }

      try {
        const dmarcs = await resolveTxt(`_dmarc.${domain}`);
        const flat = dmarcs.map((parts) => parts.join(''));
        dmarcRecord = flat.find((r) => /^v=DMARC1\b/i.test(r)) ?? null;
      } catch {
        dmarcRecord = null;
      }

      try {
        const mxs = await resolveMx(domain);
        mxCount = mxs.length;
      } catch {
        mxCount = 0;
      }

      const spfStrict = Boolean(spfRecord && !/\+all\b/i.test(spfRecord));
      const dmarcEnforced = Boolean(dmarcRecord && /\bp=(quarantine|reject)\b/i.test(dmarcRecord));

      const checks: ConnectorCheckItem[] = [
        {
          key: 'mx',
          label: 'Enregistrements MX publiés',
          passed: mxCount > 0,
          detail: mxCount > 0 ? `${mxCount} serveur(s) MX détecté(s)` : 'Aucun MX trouvé',
        },
        {
          key: 'spf',
          label: 'SPF présent et restrictif (sans +all)',
          passed: spfStrict,
          detail: spfRecord ? spfRecord.slice(0, 100) : 'Enregistrement SPF absent',
        },
        {
          key: 'dmarc',
          label: 'DMARC actif avec politique p=quarantine ou p=reject',
          passed: dmarcEnforced,
          detail: dmarcRecord ? dmarcRecord.slice(0, 100) : 'Enregistrement _dmarc absent',
        },
      ];
      return finalize(checks, `DNS ${domain}`);
    }

    if (input.kind === 'github') {
      const repo = target.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
        return {
          status: 'erreur',
          summary: 'Format attendu : organisation/depot (ex. xoudev/Toron).',
          checks: [{ key: 'repo', label: 'Format dépôt', passed: false, detail: target }],
          driftCount: 1,
        };
      }
      const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'Toron-GRC-Connector/1.0' };
      if (input.secret) headers['Authorization'] = `Bearer ${input.secret}`;
      const res = await fetch(`https://api.github.com/repos/${repo}`, { headers, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) {
        return {
          status: 'erreur',
          summary: `GitHub API HTTP ${res.status} pour ${repo}.`,
          checks: [{ key: 'api', label: 'Accès API GitHub', passed: false, detail: `HTTP ${res.status}` }],
          driftCount: 1,
        };
      }
      const data = (await res.json()) as {
        default_branch?: string;
        archived?: boolean;
        security_and_analysis?: { secret_scanning?: { status?: string }; dependabot_security_updates?: { status?: string } };
      };
      const defaultBranch = data.default_branch ?? 'main';
      let branchProtected = false;
      try {
        const bRes = await fetch(`https://api.github.com/repos/${repo}/branches/${encodeURIComponent(defaultBranch)}`, {
          headers,
          signal: AbortSignal.timeout(8_000),
        });
        if (bRes.ok) {
          const bData = (await bRes.json()) as { protected?: boolean };
          branchProtected = Boolean(bData.protected);
        }
      } catch {
        branchProtected = false;
      }

      const checks: ConnectorCheckItem[] = [
        { key: 'repo', label: 'Dépôt actif et accessible', passed: !data.archived, detail: `${repo} (branche ${defaultBranch})` },
        {
          key: 'branch_protection',
          label: `Protection de la branche par défaut (${defaultBranch})`,
          passed: branchProtected,
          detail: branchProtected ? 'Branche protégée' : 'Non protégée (ou droits insuffisants)',
        },
      ];
      return finalize(checks, `GitHub ${repo}`);
    }

    if (input.kind === 'entra_id') {
      const tenant = target.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      const url = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/v2.0/.well-known/openid-configuration`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) {
        return {
          status: 'erreur',
          summary: `Découverte Entra ID impossible (HTTP ${res.status}).`,
          checks: [{ key: 'oidc', label: 'Métadonnées OIDC Entra ID', passed: false, detail: `HTTP ${res.status}` }],
          driftCount: 1,
        };
      }
      const doc = (await res.json()) as { issuer?: string; jwks_uri?: string };
      const jwksOk = doc.jwks_uri ? (await fetch(doc.jwks_uri, { signal: AbortSignal.timeout(6_000) })).ok : false;
      const checks: ConnectorCheckItem[] = [
        { key: 'issuer', label: 'Tenant Entra ID résolu (OIDC v2)', passed: Boolean(doc.issuer), detail: doc.issuer ?? 'Inconnu' },
        { key: 'jwks', label: 'Clés de signature JWKS accessibles', passed: jwksOk, detail: doc.jwks_uri ?? 'Non publié' },
      ];
      return finalize(checks, 'Microsoft Entra ID');
    }

    // Generic authenticated HTTPS JSON / Health probe for GitLab, AWS IAM proxy, Trivy Server
    const urlCheck = validateWebhookUrl(target, allowLocal);
    if (!urlCheck.ok) {
      return {
        status: 'erreur',
        summary: `Cible refusée : ${urlCheck.reason}`,
        checks: [{ key: 'url', label: 'Validation URL', passed: false, detail: urlCheck.reason }],
        driftCount: 1,
      };
    }

    const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'Toron-GRC-Connector/1.0' };
    if (input.secret) {
      if (input.kind === 'gitlab') headers['PRIVATE-TOKEN'] = input.secret;
      else headers['Authorization'] = `Bearer ${input.secret}`;
    }

    const res = await fetch(urlCheck.url, { headers, signal: AbortSignal.timeout(8_000) });
    const okStatus = res.ok;
    const checks: ConnectorCheckItem[] = [
      {
        key: 'endpoint',
        label: 'Disponibilité de la cible API / Scanner',
        passed: okStatus,
        detail: `HTTP ${res.status} sur ${urlCheck.url}`,
      },
      {
        key: 'tls',
        label: 'Connexion chiffrée HTTPS',
        passed: urlCheck.url.startsWith('https://'),
        detail: urlCheck.url.startsWith('https://') ? 'TLS actif' : 'HTTP non chiffré',
      },
    ];
    return finalize(checks, input.kind.toUpperCase());
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur de connexion';
    return {
      status: 'erreur',
      summary: `Échec d’exécution : ${msg}`,
      checks: [{ key: 'exec', label: 'Exécution de la sonde', passed: false, detail: msg }],
      driftCount: 1,
    };
  }
}
