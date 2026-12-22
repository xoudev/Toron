// Lecture des réponses des connecteurs de conformité. Fonctions pures : le
// réseau est dans @toron/integrations. Une réponse illisible n'est jamais
// comptée comme conforme : elle renvoie une erreur expliquée.

import type { ConnectorCheckItem } from './enterprise-suite.ts';
import { trimTrailingSlashes } from './outbound.ts';

export type ConnectorReading = { ok: true; checks: ConnectorCheckItem[] } | { ok: false; reason: string };

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
}

const short = (text: string, max = 160): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

export function readHttpHeaders(input: { status: number; url: string; header: (name: string) => string | null }): ConnectorCheckItem[] {
  const hsts = input.header('strict-transport-security');
  const maxAge = Number(/max-age="?(\d+)/i.exec(hsts ?? '')?.[1] ?? 0);
  const nosniff = input.header('x-content-type-options');
  const csp = input.header('content-security-policy');
  const xfo = input.header('x-frame-options');
  const referrer = input.header('referrer-policy');
  return [
    {
      key: 'https',
      label: 'Site accessible en HTTPS',
      passed: input.url.startsWith('https://') && input.status > 0 && input.status < 400,
      detail: short(`HTTP ${input.status} (${input.url})`),
    },
    { key: 'hsts', label: 'HSTS actif (Strict-Transport-Security)', passed: maxAge > 0, detail: hsts ? short(hsts) : 'Absent' },
    {
      key: 'nosniff',
      label: 'X-Content-Type-Options: nosniff',
      passed: nosniff?.trim().toLowerCase() === 'nosniff',
      detail: nosniff ? short(nosniff) : 'Absent',
    },
    {
      key: 'frame_csp',
      label: 'Protection contre l’affichage dans un cadre (CSP frame-ancestors ou X-Frame-Options)',
      passed: /(^|;)\s*frame-ancestors\s/i.test(csp ?? '') || /^(deny|sameorigin)$/i.test(xfo?.trim() ?? ''),
      detail: xfo ? short(`X-Frame-Options: ${xfo}`) : csp ? short(csp) : 'Aucun en-tête',
    },
    {
      key: 'referrer',
      label: 'Referrer-Policy définie',
      passed: Boolean(referrer) && !/unsafe-url/i.test(referrer!),
      detail: referrer ? short(referrer) : 'Absent',
    },
  ];
}

export function readGithubRepo(input: { repo: unknown; branch: unknown }): ConnectorReading {
  const repo = asObject(input.repo);
  if (!repo || typeof repo.default_branch !== 'string') return { ok: false, reason: 'Réponse GitHub inattendue.' };
  const branch = asObject(input.branch);
  const checks: ConnectorCheckItem[] = [
    { key: 'repo', label: 'Dépôt actif (non archivé)', passed: repo.archived !== true, detail: `Branche par défaut : ${short(repo.default_branch, 80)}` },
    {
      key: 'branch_protection',
      label: 'Branche par défaut protégée',
      passed: branch?.protected === true,
      detail: branch === null ? 'Branche illisible : vérifiez les droits du jeton' : branch.protected === true ? 'Protégée' : 'Non protégée',
    },
  ];
  // GitHub ne renvoie ce bloc qu'à un jeton administrateur du dépôt : absent, le point n'est pas évalué.
  const scanning = asObject(asObject(repo.security_and_analysis)?.secret_scanning);
  if (scanning) {
    checks.push({
      key: 'secret_scanning',
      label: 'Recherche de secrets active',
      passed: scanning.status === 'enabled',
      detail: scanning.status === 'enabled' ? 'Active' : 'Inactive',
    });
  }
  return { ok: true, checks };
}

/** `branchStatus` : code HTTP de GET …/protected_branches/:branche (404 : non protégée). */
export function readGitlabProject(input: { project: unknown; branchStatus: number; branch: unknown }): ConnectorReading {
  const project = asObject(input.project);
  if (!project || typeof project.default_branch !== 'string') {
    return { ok: false, reason: 'Réponse GitLab inattendue : indiquez l’URL d’API du projet (…/api/v4/projects/12345).' };
  }
  if (input.branchStatus !== 200 && input.branchStatus !== 404) {
    return { ok: false, reason: `Branches protégées illisibles (HTTP ${input.branchStatus}) : le jeton doit avoir la portée read_api.` };
  }
  const branch = asObject(input.branch);
  return {
    ok: true,
    checks: [
      { key: 'repo', label: 'Projet actif (non archivé)', passed: project.archived !== true, detail: `Branche par défaut : ${short(project.default_branch, 80)}` },
      {
        key: 'branch_protection',
        label: 'Branche par défaut protégée',
        passed: input.branchStatus === 200,
        detail: input.branchStatus === 200 ? 'Protégée' : 'Non protégée',
      },
      {
        key: 'force_push',
        label: 'Réécriture d’historique interdite sur la branche par défaut',
        passed: input.branchStatus === 200 && branch?.allow_force_push !== true,
        detail: input.branchStatus !== 200 ? 'Branche non protégée' : branch?.allow_force_push === true ? 'Push forcé autorisé' : 'Push forcé interdit',
      },
    ],
  };
}

/** Adresse de découverte OIDC depuis un émetteur complet ou un identifiant de locataire Entra. */
export function oidcDiscoveryUrl(target: string): string | null {
  const text = trimTrailingSlashes(target.trim());
  if (/^https?:\/\//i.test(text)) {
    return text.endsWith('/.well-known/openid-configuration') ? text : `${text}/.well-known/openid-configuration`;
  }
  return /^[a-z0-9][a-z0-9.-]*$/i.test(text)
    ? `https://login.microsoftonline.com/${text}/v2.0/.well-known/openid-configuration`
    : null;
}

export function readOidcDiscovery(input: { document: unknown; jwks: unknown }): ConnectorReading {
  const doc = asObject(input.document);
  if (!doc || typeof doc.issuer !== 'string') return { ok: false, reason: 'Document de découverte OIDC illisible : vérifiez l’URL de l’émetteur.' };
  const jwks = asObject(input.jwks);
  const keys = Array.isArray(jwks?.keys) ? jwks.keys.length : 0;
  const algorithms = Array.isArray(doc.id_token_signing_alg_values_supported)
    ? doc.id_token_signing_alg_values_supported.filter((a): a is string => typeof a === 'string')
    : [];
  const weak = algorithms.filter((a) => /^(none|HS\d+)$/i.test(a));
  return {
    ok: true,
    checks: [
      { key: 'issuer', label: 'Émetteur OIDC publié', passed: true, detail: short(doc.issuer) },
      { key: 'jwks', label: 'Clés de signature publiées (JWKS)', passed: keys > 0, detail: `${keys} clé(s)` },
      {
        key: 'algorithmes',
        label: 'Jetons signés par clé asymétrique uniquement',
        passed: algorithms.length > 0 && weak.length === 0,
        detail: algorithms.length === 0 ? 'Algorithmes non publiés' : short(algorithms.join(', ')),
      },
    ],
  };
}

/**
 * Rapport JSON d'un outil interne ou d'un script d'audit cloud. Format attendu :
 * { "checks": [{ "key": "mfa", "label": "MFA des administrateurs", "passed": true, "detail": "12/12" }] }
 */
export function readJsonReport(payload: unknown): ConnectorReading {
  const rows = asObject(payload)?.checks;
  const reason = 'Rapport illisible : attendu { "checks": [{ "label": "…", "passed": true }] }.';
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 100) return { ok: false, reason };
  const checks: ConnectorCheckItem[] = [];
  for (const [i, raw] of rows.entries()) {
    const row = asObject(raw);
    if (!row || typeof row.label !== 'string' || !row.label.trim() || typeof row.passed !== 'boolean') return { ok: false, reason };
    checks.push({
      key: typeof row.key === 'string' && row.key.trim() ? short(row.key.trim(), 60) : `point-${i + 1}`,
      label: short(row.label.trim()),
      passed: row.passed,
      detail: typeof row.detail === 'string' ? short(row.detail) : row.passed ? 'Conforme' : 'Non conforme',
    });
  }
  return { ok: true, checks };
}

/** Rapport de scan : JSON natif de Trivy, ou liste de constats de l'API DefectDojo. */
export function readVulnerabilityReport(payload: unknown): ConnectorReading {
  const root = asObject(payload);
  let critical: { id: string; fixable: boolean }[] | null = null;

  if (Array.isArray(root?.Results)) {
    critical = root.Results.flatMap((r) => {
      const vulns = asObject(r)?.Vulnerabilities;
      return Array.isArray(vulns) ? vulns : [];
    })
      .map(asObject)
      .filter((v): v is Json => v !== null && String(v.Severity).toUpperCase() === 'CRITICAL')
      .map((v) => ({ id: String(v.VulnerabilityID ?? 'sans identifiant'), fixable: typeof v.FixedVersion === 'string' && v.FixedVersion !== '' }));
  } else if (root && Array.isArray(root.results)) {
    // Page partielle : des constats critiques pourraient se trouver sur la suivante.
    if (typeof root.next === 'string') {
      return { ok: false, reason: 'Rapport DefectDojo paginé : filtrez l’URL (?severity=Critical&active=true&limit=1000).' };
    }
    critical = root.results
      .map(asObject)
      .filter((v): v is Json => v !== null && String(v.severity).toLowerCase() === 'critical' && v.active !== false && v.is_mitigated !== true)
      .map((v) => ({ id: String(v.cve ?? v.title ?? v.id ?? 'sans identifiant'), fixable: true }));
  }
  if (critical === null) return { ok: false, reason: 'Rapport de scan non reconnu : attendu un JSON Trivy ou une liste DefectDojo.' };

  const fixable = critical.filter((c) => c.fixable);
  const names = (list: { id: string }[]): string => short([...new Set(list.map((c) => c.id))].slice(0, 5).join(', '));
  return {
    ok: true,
    checks: [
      {
        key: 'critiques_corrigeables',
        label: 'Aucune vulnérabilité critique avec correctif disponible',
        passed: fixable.length === 0,
        detail: fixable.length === 0 ? 'Aucune' : `${fixable.length} : ${names(fixable)}`,
      },
      {
        key: 'critiques',
        label: 'Aucune vulnérabilité critique',
        passed: critical.length === 0,
        detail: critical.length === 0 ? 'Aucune' : `${critical.length} : ${names(critical)}`,
      },
    ],
  };
}

export type ConnectorSchedule = 'manual' | 'daily' | 'weekly';

const SCHEDULE_HOURS: Record<Exclude<ConnectorSchedule, 'manual'>, number> = { daily: 24, weekly: 7 * 24 };

/** Une heure de marge : sans elle, un contrôle quotidien glisserait un peu plus tard chaque jour. */
export function connectorDue(input: { schedule: ConnectorSchedule; active: boolean; lastRunAt: Date | null }, now: Date): boolean {
  if (!input.active || input.schedule === 'manual') return false;
  if (input.lastRunAt === null) return true;
  return now.getTime() - input.lastRunAt.getTime() >= (SCHEDULE_HOURS[input.schedule] - 1) * 3_600_000;
}

/** Délai entre deux preuves automatiques d'un même connecteur exécuté par le planificateur. */
const EVIDENCE_EVERY_DAYS = 7;

/**
 * Une dérive ou une erreur n'est pas une preuve de conformité : seul un
 * résultat conforme en produit une. En exécution planifiée, au plus une par
 * semaine, pour ne pas noyer le registre.
 */
export function connectorEvidenceDue(input: {
  status: 'conforme' | 'derive' | 'erreur';
  autoEvidence: boolean;
  scheduled: boolean;
  lastEvidenceAt: Date | null;
}, now: Date): boolean {
  if (!input.autoEvidence || input.status !== 'conforme') return false;
  if (!input.scheduled || input.lastEvidenceAt === null) return true;
  return now.getTime() - input.lastEvidenceAt.getTime() >= EVIDENCE_EVERY_DAYS * 86_400_000;
}

/** Enregistrements DNS de messagerie déjà résolus (tableau vide : aucun enregistrement). */
export function readMailDns(input: { mxCount: number; txt: readonly string[]; dmarcTxt: readonly string[] }): ConnectorCheckItem[] {
  const spf = input.txt.filter((r) => /^v=spf1(\s|$)/i.test(r));
  const dmarc = input.dmarcTxt.filter((r) => /^v=DMARC1\s*(;|$)/i.test(r));
  // « all » sans qualificatif vaut « +all » : tout expéditeur est accepté.
  const spfOpen = /(^|\s)\+?all(\s|$)/i.test(spf[0] ?? '');
  const policy = /(?:^|;)\s*p\s*=\s*(\w+)/i.exec(dmarc[0] ?? '')?.[1]?.toLowerCase();
  return [
    { key: 'mx', label: 'Enregistrements MX publiés', passed: input.mxCount > 0, detail: input.mxCount > 0 ? `${input.mxCount} serveur(s)` : 'Aucun' },
    {
      key: 'spf',
      label: 'SPF publié et restrictif',
      // Deux enregistrements SPF : la RFC 7208 impose au destinataire de rendre une erreur.
      passed: spf.length === 1 && !spfOpen,
      detail: spf.length === 0 ? 'Absent' : spf.length > 1 ? `${spf.length} enregistrements SPF : un seul est permis` : short(spf[0]!),
    },
    {
      key: 'dmarc',
      label: 'DMARC en quarantaine ou en rejet',
      passed: dmarc.length === 1 && (policy === 'quarantine' || policy === 'reject'),
      detail: dmarc.length === 0 ? 'Absent' : dmarc.length > 1 ? `${dmarc.length} enregistrements DMARC : un seul est permis` : short(dmarc[0]!),
    },
  ];
}
