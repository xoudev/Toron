import { createHash, randomBytes } from 'node:crypto';

// ── 1. Trust Center public & certifications ─────────────────────────────

export const TRUST_CERT_STATUSES = ['certifie', 'conforme', 'en_cours'] as const;
export type TrustCertStatus = (typeof TRUST_CERT_STATUSES)[number];

export const TRUST_CERT_STATUS_LABEL: Record<TrustCertStatus, string> = {
  certifie: 'Certifié',
  conforme: 'Conforme',
  en_cours: 'En cours de certification',
};

export interface TrustCertification {
  id: string;
  name: string;
  status: TrustCertStatus;
  issuer: string;
  validUntil: string;
  scope: string;
}

export interface TrustFaqItem {
  id: string;
  question: string;
  answer: string;
}

export function generateAccessToken(): { plaintext: string; hash: string } {
  const plaintext = `trtc_${randomBytes(24).toString('base64url')}`;
  const hash = createHash('sha256').update(plaintext).digest('hex');
  return { plaintext, hash };
}

export const generateTrustAccessToken = generateAccessToken;

export function hashToken(plaintext: string): string {
  return createHash('sha256').update(plaintext.trim()).digest('hex');
}

export const hashTrustToken = hashToken;
export const hashScimToken = hashToken;

// ── 2. Questionnaires de sécurité (RFP / SIG / CAIQ) — Auto-Matcher ─────

export interface MatchCandidate {
  id: string;
  sourceKind: 'kb' | 'controle' | 'document';
  sourceLabel: string;
  text: string;
  answer: string;
}

export interface QuestionMatchResult {
  answer: string;
  sourceLabel: string;
  confidence: number; // 0..100
}

const FR_EN_STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'et', 'ou', 'en', 'au', 'aux', 'pour', 'par', 'sur', 'dans',
  'avec', 'sans', 'est', 'sont', 'vous', 'votre', 'vos', 'nous', 'notre', 'nos', 'que', 'qui', 'quoi', 'comment',
  'the', 'a', 'an', 'of', 'to', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'is', 'are', 'do', 'does', 'your', 'you',
  'we', 'our', 'how', 'what', 'which', 'that', 'this', 'have', 'has', 'be', 'or', 'and', 'as', 'if',
]);

function tokenizeForMatch(raw: string): string[] {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !FR_EN_STOPWORDS.has(w));
}

/**
 * Moteur déterministe d'appariement de questions de sécurité clients (RFP/SIG)
 * contre la Base de connaissances validée, les contrôles internes et les politiques.
 * Pondère les termes rares (IDF léger) + recouvrement de bigrammes.
 */
export function matchQuestionToSources(
  question: string,
  candidates: readonly MatchCandidate[],
): QuestionMatchResult | null {
  const qTokens = tokenizeForMatch(question);
  if (qTokens.length === 0 || candidates.length === 0) return null;
  const qSet = new Set(qTokens);

  const docFreq = new Map<string, number>();
  const candTokenSets = candidates.map((c) => {
    const set = new Set(tokenizeForMatch(`${c.text} ${c.answer.slice(0, 240)}`));
    for (const t of set) docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
    return set;
  });

  const N = candidates.length;
  let bestScore = 0;
  let bestCand: MatchCandidate | null = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i]!;
    const cSet = candTokenSets[i]!;
    let matchedWeight = 0;
    let totalWeight = 0;
    for (const qt of qSet) {
      const df = docFreq.get(qt) ?? 0;
      const idf = Math.log(1 + N / (1 + df)) + 0.5;
      totalWeight += idf;
      if (cSet.has(qt)) {
        matchedWeight += idf;
      } else {
        // Correspondance par préfixe (ex. "chiffrer" / "chiffrement")
        for (const ct of cSet) {
          if (qt.length >= 5 && ct.length >= 5 && (ct.startsWith(qt.slice(0, 5)) || qt.startsWith(ct.slice(0, 5)))) {
            matchedWeight += idf * 0.65;
            break;
          }
        }
      }
    }
    const baseRatio = totalWeight > 0 ? matchedWeight / totalWeight : 0;
    const kindBoost = c.sourceKind === 'kb' ? 1.15 : c.sourceKind === 'controle' ? 1.0 : 0.9;
    const score = Math.min(0.99, baseRatio * kindBoost);
    if (score > bestScore) {
      bestScore = score;
      bestCand = c;
    }
  }

  if (!bestCand || bestScore < 0.22) return null;
  return {
    answer: bestCand.answer,
    sourceLabel: bestCand.sourceLabel,
    confidence: Math.min(99, Math.max(25, Math.round(bestScore * 100))),
  };
}

// ── 3. Connecteurs de conformité continue ───────────────────────────────

export const CONNECTOR_KINDS = ['http_tls', 'dns_mail', 'github', 'gitlab', 'entra_id', 'aws_iam', 'trivy_api'] as const;
export type ConnectorKind = (typeof CONNECTOR_KINDS)[number];

export const CONNECTOR_META: Record<ConnectorKind, {
  label: string;
  category: string;
  targetLabel: string;
  targetPlaceholder: string;
  needsSecret: boolean;
  secretLabel: string;
  description: string;
}> = {
  http_tls: {
    label: 'HTTPS / TLS & En-têtes sécurité',
    category: 'Infrastructure Web',
    targetLabel: 'URL HTTPS cible',
    targetPlaceholder: 'https://www.mon-entreprise.fr',
    needsSecret: false,
    secretLabel: '',
    description: 'Vérifie en direct HTTPS, HSTS, CSP, X-Frame-Options, X-Content-Type-Options et Referrer-Policy (ISO 27001 A.8.20 / A.8.24).',
  },
  dns_mail: {
    label: 'DNS Messagerie (SPF & DMARC)',
    category: 'Messagerie & Anti-phishing',
    targetLabel: 'Domaine de messagerie',
    targetPlaceholder: 'mon-entreprise.fr',
    needsSecret: false,
    secretLabel: '',
    description: 'Interroge les enregistrements DNS TXT en direct pour contrôler SPF et DMARC (p=quarantine / reject) contre l’usurpation.',
  },
  github: {
    label: 'GitHub (dépôts & protection branches)',
    category: 'DevSecOps / Code',
    targetLabel: 'Organisation ou propriétaire/dépôt',
    targetPlaceholder: 'mon-org/mon-repo',
    needsSecret: true,
    secretLabel: 'Personal Access Token (read-only repo)',
    description: 'Vérifie la visibilité, la protection de la branche par défaut et les alertes de sécurité GitHub (A.8.25 / A.8.32).',
  },
  gitlab: {
    label: 'GitLab (projets & branches protégées)',
    category: 'DevSecOps / Code',
    targetLabel: 'URL API projet GitLab',
    targetPlaceholder: 'https://gitlab.com/api/v4/projects/12345',
    needsSecret: true,
    secretLabel: 'Project Access Token (read_api)',
    description: 'Vérifie la protection des branches et les règles d’approbation Merge Request GitLab.',
  },
  entra_id: {
    label: 'Microsoft Entra ID / OIDC Discovery',
    category: 'Identités & Accès',
    targetLabel: 'Issuer URL Entra ID / IdP',
    targetPlaceholder: 'https://login.microsoftonline.com/<TENANT_ID>/v2.0',
    needsSecret: false,
    secretLabel: '',
    description: 'Contrôle la disponibilité OIDC, la publication des clés JWKS et les algorithmes de signature IdP (A.8.5).',
  },
  aws_iam: {
    label: 'Cloud / Point d’audit JSON (AWS / Scaleway / Azure)',
    category: 'Cloud souverain',
    targetLabel: 'Endpoint webhook / rapport JSON',
    targetPlaceholder: 'https://audit-cloud.interne.fr/compliance.json',
    needsSecret: true,
    secretLabel: 'Jeton Bearer (facultatif)',
    description: 'Collecte un état de conformité cloud (chiffrement buckets, MFA IAM, logs CloudTrail) via endpoint JSON.',
  },
  trivy_api: {
    label: 'Scanner vulnérabilités (Trivy / DefectDojo / JSON)',
    category: 'Vulnérabilités',
    targetLabel: 'URL rapport JSON / API',
    targetPlaceholder: 'https://secops.interne.fr/trivy/latest.json',
    needsSecret: true,
    secretLabel: 'Jeton API (facultatif)',
    description: 'Vérifie l’absence de CVE critiques non corrigées dans les rapports de scan continus (A.8.8).',
  },
};

export interface ConnectorCheckItem {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

// ── 4. Salle de données Auditeur (PBC) ──────────────────────────────────

export const PBC_STATUSES = ['demandee', 'en_cours', 'fournie', 'validee', 'rejetee'] as const;
export type PbcStatus = (typeof PBC_STATUSES)[number];

export const PBC_STATUS_LABEL: Record<PbcStatus, string> = {
  demandee: 'Demandée',
  en_cours: 'En préparation',
  fournie: 'Fournie (à valider)',
  validee: 'Validée auditeur',
  rejetee: 'Complément requis',
};

// ── 5. SCIM 2.0, Expiration d'accès & @mentions ─────────────────────────

export function generateScimToken(): { plaintext: string; prefix: string; hash: string } {
  const plaintext = `trn_scim_${randomBytes(24).toString('base64url')}`;
  return {
    plaintext,
    prefix: plaintext.slice(0, 17),
    hash: createHash('sha256').update(plaintext).digest('hex'),
  };
}

export function isMembershipExpired(expiresAt: Date | string | null | undefined, now = new Date()): boolean {
  if (!expiresAt) return false;
  const d = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  return Number.isFinite(d.getTime()) && d.getTime() <= now.getTime();
}

/** Extrait les userId mentionnés via `@Prenom` ou `@email` dans un commentaire. */
export function extractMentionedUserIds(
  body: string,
  members: readonly { userId: string; name: string; email?: string }[],
): string[] {
  const lower = body.toLowerCase();
  const ids = new Set<string>();
  for (const m of members) {
    const first = m.name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const full = m.name.trim().toLowerCase();
    const email = m.email?.trim().toLowerCase() ?? '';
    if (
      (full && lower.includes(`@${full}`)) ||
      (first.length >= 3 && new RegExp(`@${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(body)) ||
      (email && lower.includes(`@${email}`))
    ) {
      ids.add(m.userId);
    }
  }
  return Array.from(ids);
}

// ── 6. Import massif de référentiels personnalisés (CSV / JSON) ─────────

export interface ParsedCustomRequirement {
  ref: string;
  title: string;
  guidance: string | null;
  parentRef: string | null;
}

/**
 * Parse un fichier CSV/TSV (`ref;titre;guide;parent_ref`) ou JSON (`[{ref, title, guidance, parentRef}]`)
 * pour importer en 1 clic n'importe quel référentiel sectoriel (PCI-DSS, NIST CSF, ISO 42001, LPM...).
 */
export function parseCustomRequirementsImport(raw: string): ParsedCustomRequirement[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { requirements?: unknown }).requirements)
        ? (parsed as { requirements: unknown[] }).requirements
        : [];
    const out: ParsedCustomRequirement[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const ref = String(r.ref ?? r.refId ?? r.code ?? '').trim();
      const title = String(r.title ?? r.intitule ?? r.name ?? '').trim();
      if (!ref || !title) continue;
      const guidance = r.guidance ?? r.guide ?? r.description;
      const parentRef = r.parentRef ?? r.parent ?? null;
      out.push({
        ref: ref.slice(0, 40),
        title: title.slice(0, 240),
        guidance: guidance ? String(guidance).trim().slice(0, 2000) : null,
        parentRef: parentRef ? String(parentRef).trim().slice(0, 40) : null,
      });
    }
    return out;
  }

  // Format CSV / TSV / point-virgule
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const first = lines[0]!;
  const sep = first.includes('\t') ? '\t' : first.includes(';') ? ';' : ',';
  const startIdx = /^(ref|code|clause|id)/i.test(first) ? 1 : 0;

  const out: ParsedCustomRequirement[] = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const cols = lines[i]!.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const ref = cols[0] ?? '';
    const title = cols[1] ?? '';
    if (!ref || !title) continue;
    out.push({
      ref: ref.slice(0, 40),
      title: title.slice(0, 240),
      guidance: cols[2] ? cols[2].slice(0, 2000) : null,
      parentRef: cols[3] ? cols[3].slice(0, 40) : null,
    });
  }
  return out;
}
