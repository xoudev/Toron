import { describe, expect, it } from 'vitest';

import {
  connectorDue,
  connectorEvidenceDue,
  oidcDiscoveryUrl,
  readGithubRepo,
  readGitlabProject,
  readHttpHeaders,
  readJsonReport,
  readMailDns,
  readOidcDiscovery,
  readVulnerabilityReport,
  type ConnectorReading,
} from './connector-checks.ts';
import type { ConnectorCheckItem } from './enterprise-suite.ts';

const failed = (r: ConnectorReading | ConnectorCheckItem[]): string[] | string =>
  Array.isArray(r) ? r.filter((c) => !c.passed).map((c) => c.key) : r.ok ? r.checks.filter((c) => !c.passed).map((c) => c.key) : r.reason;

describe('en-têtes HTTP', () => {
  const read = (h: Record<string, string>, status = 200, url = 'https://exemple.fr/') =>
    failed(readHttpHeaders({ status, url, header: (n) => h[n] ?? null }));
  const good = {
    'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'; frame-ancestors 'none'", 'referrer-policy': 'no-referrer',
  };
  it('conforme', () => expect(read(good)).toEqual([]));
  it('HSTS à zéro, CSP sans frame-ancestors, referrer permissif, page en erreur', () => {
    expect(read({ ...good, 'strict-transport-security': 'max-age=0', 'content-security-policy': "default-src 'self'", 'referrer-policy': 'unsafe-url' }, 503))
      .toEqual(['https', 'hsts', 'frame_csp', 'referrer']);
  });
});

describe('messagerie', () => {
  const read = (txt: string[], dmarcTxt: string[]) => failed(readMailDns({ mxCount: 1, txt, dmarcTxt }));
  it('SPF et DMARC stricts', () => expect(read(['autre', 'v=spf1 include:x -all'], ['v=DMARC1; p=quarantine; sp=none'])).toEqual([]));
  it('SPF ouvert, « all » implicite compris', () => {
    expect(read(['v=spf1 +all'], ['v=DMARC1; p=reject'])).toEqual(['spf']);
    expect(read(['v=spf1 mx all'], ['v=DMARC1; p=reject'])).toEqual(['spf']);
  });
  it('deux SPF, DMARC en observation ou seulement pour les sous-domaines', () => {
    expect(read(['v=spf1 -all', 'v=spf1 mx -all'], ['v=DMARC1; p=none'])).toEqual(['spf', 'dmarc']);
    expect(read(['v=spf1 -all'], ['v=DMARC1; sp=reject'])).toEqual(['dmarc']);
  });
});

describe('forges', () => {
  it('GitHub : recherche de secrets évaluée seulement si elle est renvoyée', () => {
    expect(failed(readGithubRepo({ repo: { default_branch: 'main' }, branch: { protected: true } }))).toEqual([]);
    expect(failed(readGithubRepo({ repo: { default_branch: 'main', security_and_analysis: { secret_scanning: { status: 'disabled' } } }, branch: null })))
      .toEqual(['branch_protection', 'secret_scanning']);
    expect(readGithubRepo({ repo: 'non', branch: null }).ok).toBe(false);
  });
  it('GitLab : 404 = non protégée, 403 = illisible', () => {
    const project = { default_branch: 'main' };
    expect(failed(readGitlabProject({ project, branchStatus: 200, branch: { allow_force_push: true } }))).toEqual(['force_push']);
    expect(failed(readGitlabProject({ project, branchStatus: 404, branch: null }))).toEqual(['branch_protection', 'force_push']);
    expect(failed(readGitlabProject({ project, branchStatus: 403, branch: null }))).toMatch(/read_api/);
  });
});

describe('fournisseur d’identité', () => {
  it('adresse de découverte', () => {
    expect(oidcDiscoveryUrl('https://idp.exemple.fr/realms/x/')).toBe('https://idp.exemple.fr/realms/x/.well-known/openid-configuration');
    expect(oidcDiscoveryUrl('contoso.onmicrosoft.com')).toBe('https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0/.well-known/openid-configuration');
    expect(oidcDiscoveryUrl('a b')).toBeNull();
  });
  it('clés absentes et algorithmes faibles', () => {
    const document = { issuer: 'https://idp', id_token_signing_alg_values_supported: ['RS256', 'none'] };
    expect(failed(readOidcDiscovery({ document, jwks: { keys: [] } }))).toEqual(['jwks', 'algorithmes']);
    expect(readOidcDiscovery({ document: {}, jwks: null }).ok).toBe(false);
  });
});

describe('rapports', () => {
  it('JSON : format strict, jamais conforme par défaut', () => {
    expect(failed(readJsonReport({ checks: [{ label: 'MFA', passed: true }] }))).toEqual([]);
    for (const bad of [null, {}, { checks: [] }, { checks: [{ label: 'MFA' }] }, { checks: [{ label: 'MFA', passed: 'oui' }] }]) {
      expect(readJsonReport(bad).ok).toBe(false);
    }
  });
  it('Trivy : distingue critique corrigeable et critique sans correctif', () => {
    const vuln = (id: string, fixed?: string) => ({ VulnerabilityID: id, Severity: 'CRITICAL', FixedVersion: fixed });
    const report = (...v: unknown[]) => ({ SchemaVersion: 2, Results: [{ Target: 'image', Vulnerabilities: v }, { Target: 'vide' }] });
    expect(failed(readVulnerabilityReport(report({ Severity: 'HIGH' })))).toEqual([]);
    expect(failed(readVulnerabilityReport(report(vuln('CVE-1'))))).toEqual(['critiques']);
    expect(failed(readVulnerabilityReport(report(vuln('CVE-1', '1.2'))))).toEqual(['critiques_corrigeables', 'critiques']);
  });
  it('DefectDojo : ignore les constats clos, refuse une page partielle', () => {
    expect(failed(readVulnerabilityReport({ results: [{ severity: 'Critical', is_mitigated: true }], next: null }))).toEqual([]);
    expect(readVulnerabilityReport({ results: [], next: 'https://x?offset=100' }).ok).toBe(false);
    expect(readVulnerabilityReport({ status: 'up' }).ok).toBe(false);
  });
});

describe('planification', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);
  it('échéance d’un connecteur', () => {
    expect(connectorDue({ schedule: 'daily', active: true, lastRunAt: null }, now)).toBe(true);
    expect(connectorDue({ schedule: 'daily', active: true, lastRunAt: ago(22) }, now)).toBe(false);
    expect(connectorDue({ schedule: 'daily', active: true, lastRunAt: ago(23) }, now)).toBe(true);
    expect(connectorDue({ schedule: 'weekly', active: true, lastRunAt: ago(100) }, now)).toBe(false);
    expect(connectorDue({ schedule: 'manual', active: true, lastRunAt: null }, now)).toBe(false);
    expect(connectorDue({ schedule: 'daily', active: false, lastRunAt: null }, now)).toBe(false);
  });
  it('preuve : jamais sur un écart, une par semaine en planifié', () => {
    const base = { status: 'conforme', autoEvidence: true, scheduled: true, lastEvidenceAt: null } as const;
    expect(connectorEvidenceDue(base, now)).toBe(true);
    expect(connectorEvidenceDue({ ...base, status: 'derive' }, now)).toBe(false);
    expect(connectorEvidenceDue({ ...base, autoEvidence: false }, now)).toBe(false);
    expect(connectorEvidenceDue({ ...base, lastEvidenceAt: ago(24) }, now)).toBe(false);
    expect(connectorEvidenceDue({ ...base, lastEvidenceAt: ago(24), scheduled: false }, now)).toBe(true);
    expect(connectorEvidenceDue({ ...base, lastEvidenceAt: ago(7 * 24) }, now)).toBe(true);
  });
});
