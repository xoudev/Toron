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

/**
 * `word` présent dans `text` sans lettre ni chiffre à sa suite. Raisonne en
 * Unicode : `\b` ignore les accents et manquait « @José » ou « @Zoé ».
 */
function includesWholeWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (!/^[\p{L}\p{N}_]/u.test(text.slice(at + word.length))) return true;
  }
  return false;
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
      (first.length >= 3 && includesWholeWord(lower, `@${first}`)) ||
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

// ── 7. Modèles prêts à l'emploi de questionnaires (fournisseurs & audits) ──

export interface QuestionnaireTemplateQuestionDef {
  id: string;
  section: string;
  label: string;
  help?: string;
}

export interface BuiltinQuestionnaireTemplate {
  key: string;
  title: string;
  category: 'Sécurité classique' | 'ISO 27001' | 'Conformité & RGPD' | 'Droits des travailleurs & ESG' | 'Cloud & Continuité' | 'NIS 2';
  description: string;
  questions: readonly QuestionnaireTemplateQuestionDef[];
}

export const BUILTIN_QUESTIONNAIRE_TEMPLATES: readonly BuiltinQuestionnaireTemplate[] = [
  {
    key: 'securite_classique',
    title: 'Sécurité informatique classique (PME / ETI)',
    category: 'Sécurité classique',
    description: 'Socle d’hygiène cyber essentiel (ANSSI) : MFA, sauvegardes, mises à jour, chiffrement, accès distants et incidents.',
    questions: [
      { id: 'sec_01', section: 'Identités & Accès', label: 'L’authentification multifacteur (MFA) est-elle activée sur la messagerie, le VPN et les comptes administrateurs ?' },
      { id: 'sec_02', section: 'Identités & Accès', label: 'Les comptes sont-ils nominatifs et révoqués dès le départ d’un collaborateur ou prestataire ?' },
      { id: 'sec_03', section: 'Identités & Accès', label: 'Les comptes d’administration sont-ils séparés des comptes bureautiques quotidiens ?' },
      { id: 'sec_04', section: 'Postes & Serveurs', label: 'Les postes de travail et serveurs sont-ils protégés par un antivirus/EDR centralisé et à jour ?' },
      { id: 'sec_05', section: 'Postes & Serveurs', label: 'Les correctifs de sécurité critiques sont-ils appliqués dans un délai maîtrisé (inférieur à 30 jours) ?' },
      { id: 'sec_06', section: 'Données & Chiffrement', label: 'Les disques des ordinateurs portables et les échanges réseau (HTTPS/TLS) sont-ils chiffrés ?' },
      { id: 'sec_07', section: 'Sauvegardes', label: 'Des sauvegardes régulières sont-elles stockées hors ligne ou immuables (règle 3-2-1) ?' },
      { id: 'sec_08', section: 'Sauvegardes', label: 'La restauration complète des sauvegardes a-t-elle été testée au cours des 12 derniers mois ?' },
      { id: 'sec_09', section: 'Réseau', label: 'Les accès d’administration à distance passent-ils uniquement par un VPN chiffré ou un bastion ?' },
      { id: 'sec_10', section: 'Détection', label: 'Les journaux d’accès et d’administration sont-ils conservés et surveillés ?' },
      { id: 'sec_11', section: 'Humain', label: 'Les collaborateurs reçoivent-ils une sensibilisation annuelle à la cybersécurité et au phishing ?' },
      { id: 'sec_12', section: 'Incidents', label: 'Disposez-vous d’une procédure d’alerte et d’un contact sécurité joignable en cas d’incident ?' },
    ],
  },
  {
    key: 'iso27001',
    title: 'Conformité ISO/IEC 27001:2022',
    category: 'ISO 27001',
    description: 'Évaluation alignée sur les domaines organisationnels, humains, physiques et technologiques de l’Annexe A 2022.',
    questions: [
      { id: 'iso_01', section: 'Gouvernance (A.5)', label: 'Disposez-vous d’une Politique de Sécurité des Systèmes d’Information (PSSI) approuvée par la direction et revue annuellement ?' },
      { id: 'iso_02', section: 'Gouvernance (A.5)', label: 'Un responsable sécurité (RSSI ou équivalent) est-il formellement nommé avec des responsabilités documentées ?' },
      { id: 'iso_03', section: 'Risques & Actifs (A.5)', label: 'Un inventaire des actifs et une appréciation des risques SSI sont-ils mis à jour au moins une fois par an ?' },
      { id: 'iso_04', section: 'Classification (A.5)', label: 'Les informations clients sont-elles classifiées et manipulées selon des règles de confidentialité documentées ?' },
      { id: 'iso_05', section: 'Ressources humaines (A.6)', label: 'Les contrats de travail et de sous-traitance comportent-ils des clauses de confidentialité et de sécurité ?' },
      { id: 'iso_06', section: 'Sécurité physique (A.7)', label: 'L’accès physique aux locaux sensibles et salles serveurs est-il contrôlé et tracé ?' },
      { id: 'iso_07', section: 'Contrôle d’accès (A.8)', label: 'Une revue périodique des habilitations et des comptes à privilèges est-elle réalisée et documentée ?' },
      { id: 'iso_08', section: 'Vulnérabilités (A.8)', label: 'Réalisez-vous des scans de vulnérabilités réguliers et un test d’intrusion annuel indépendant ?' },
      { id: 'iso_09', section: 'Développement sûr (A.8)', label: 'Les environnements de développement, test et production sont-ils cloisonnés avec revue de code avant mise en production ?' },
      { id: 'iso_10', section: 'Journalisation (A.8)', label: 'Les journaux d’audit sont-ils centralisés, protégés contre l’altération et synchronisés sur une source de temps fiable ?' },
      { id: 'iso_11', section: 'Continuité (A.5.30)', label: 'La préparation TIC à la continuité d’activité (PCA/PRA) est-elle formalisée et testée chaque année ?' },
      { id: 'iso_12', section: 'Audits & Tiers (A.5)', label: 'Êtes-vous certifié ISO/IEC 27001 ou soumis à des audits de sécurité indépendants (SOC 2, audit interne) ?' },
    ],
  },
  {
    key: 'rgpd_dpa',
    title: 'RGPD & Sous-traitance (DPA Art. 28)',
    category: 'Conformité & RGPD',
    description: 'Vérification complète des obligations d’un sous-traitant de données personnelles au sens du RGPD.',
    questions: [
      { id: 'rgpd_01', section: 'Gouvernance', label: 'Un Délégué à la Protection des Données (DPO) ou référent RGPD est-il désigné et joignable ?' },
      { id: 'rgpd_02', section: 'Registre', label: 'Tenez-vous à jour un registre des catégories d’activités de traitement réalisées pour vos clients (art. 30.2) ?' },
      { id: 'rgpd_03', section: 'Localisation', label: 'Les données personnelles confiées sont-elles hébergées et traitées exclusivement au sein de l’Espace Économique Européen ?' },
      { id: 'rgpd_04', section: 'Transferts hors UE', label: 'En cas de transfert hors UE, des garanties appropriées (Clauses Contractuelles Types, décision d’adéquation, TIA) sont-elles en place ?' },
      { id: 'rgpd_05', section: 'Sous-traitance ultérieure', label: 'Maintenez-vous une liste transparente de vos sous-traitants ultérieurs avec préavis contractuel avant tout changement ?' },
      { id: 'rgpd_06', section: 'Sécurité (Art. 32)', label: 'Les données personnelles sont-elles chiffrées en transit et au repos avec un cloisonnement strict par client ?' },
      { id: 'rgpd_07', section: 'Violations (Art. 33)', label: 'Vous engagez-vous à notifier toute violation de données personnelles dans un délai maximal de 24 à 48 heures ?' },
      { id: 'rgpd_08', section: 'Droits des personnes', label: 'Êtes-vous en mesure d’assister le responsable de traitement pour répondre aux demandes d’accès, rectification ou effacement (DSAR) ?' },
      { id: 'rgpd_09', section: 'Durées de conservation', label: 'Des mécanismes automatisés ou documentés garantissent-ils la purge des données à l’expiration de la durée convenue ?' },
      { id: 'rgpd_10', section: 'Réversibilité', label: 'En fin de contrat, fournissez-vous la restitution des données puis un certificat de destruction sécurisée ?' },
    ],
  },
  {
    key: 'droits_travailleurs_esg',
    title: 'Droits des travailleurs, Éthique & ESG',
    category: 'Droits des travailleurs & ESG',
    description: 'Évaluation sociale, respect des conventions OIT, conditions de travail, éthique des affaires et responsabilité environnementale.',
    questions: [
      { id: 'esg_01', section: 'Droits fondamentaux', label: 'Votre organisation interdit-elle strictement le travail des enfants, le travail forcé et toute forme d’exploitation (conventions OIT) ?' },
      { id: 'esg_02', section: 'Conditions de travail', label: 'Les contrats de travail, durées légales, repos hebdomadaires et rémunérations minimales sont-ils pleinement respectés sur l’ensemble des sites ?' },
      { id: 'esg_03', section: 'Santé & Sécurité', label: 'Disposez-vous d’une politique documentée de santé et sécurité au travail (DUERP, équipements de protection, suivi des accidents) ?' },
      { id: 'esg_04', section: 'Égalité & Inclusion', label: 'Avez-vous mis en place une politique de non-discrimination, d’égalité professionnelle et de prévention du harcèlement ?' },
      { id: 'esg_05', section: 'Dialogue social', label: 'La liberté d’association et le droit à la représentation collective des salariés sont-ils garantis conformément à la loi ?' },
      { id: 'esg_06', section: 'Alerte éthique', label: 'Les collaborateurs et tiers disposent-ils d’un canal de signalement confidentiel et protégé contre les représailles (lanceurs d’alerte) ?' },
      { id: 'esg_07', section: 'Éthique & Anticorruption', label: 'Une charte éthique ou un programme de lutte contre la corruption et les conflits d’intérêts (type Sapin II) est-il appliqué ?' },
      { id: 'esg_08', section: 'Chaîne d’approvisionnement', label: 'Exigez-vous de vos propres fournisseurs le respect de standards équivalents en matière de droits humains et sociaux ?' },
      { id: 'esg_09', section: 'Environnement', label: 'Mesurez-vous votre empreinte environnementale (bilan carbone, consommation énergétique, gestion des déchets DEEE) ?' },
      { id: 'esg_10', section: 'Démarche durable', label: 'Possédez-vous une évaluation ou certification RSE reconnue (EcoVadis, ISO 14001, ISO 45001, B Corp ou équivalent) ?' },
    ],
  },
  {
    key: 'continuite_cloud',
    title: 'Continuité d’activité & Résilience Cloud',
    category: 'Cloud & Continuité',
    description: 'Disponibilité, engagements RTO/RPO, tests de reprise, isolation cloud et réversibilité des prestations critiques.',
    questions: [
      { id: 'cld_01', section: 'Disponibilité', label: 'L’infrastructure repose-t-elle sur une architecture redondante multi-zones de disponibilité (Multi-AZ) avec SLA contractualisé ?' },
      { id: 'cld_02', section: 'Objectifs PRA', label: 'Les objectifs de durée maximale d’interruption (RTO) et de perte de données maximale (RPO) sont-ils formalisés et mesurés ?' },
      { id: 'cld_03', section: 'Tests PRA', label: 'Un exercice de bascule ou de restauration sur site de secours est-il mené au moins une fois par an avec compte rendu ?' },
      { id: 'cld_04', section: 'Isolation', label: 'Les données et traitements des différents clients sont-ils strictement cloisonnés (base, stockage, clés de chiffrement) ?' },
      { id: 'cld_05', section: 'Hébergeur', label: 'Votre hébergeur dispose-t-il de certifications reconnues (ISO 27001, HDS, SecNumCloud ou Tier III/IV) ?' },
      { id: 'cld_06', section: 'Supervision', label: 'Une supervision continue 24/7 avec astreinte et page de statut publique est-elle opérationnelle ?' },
      { id: 'cld_07', section: 'Changements', label: 'Les mises en production suivent-elles un processus maîtrisé avec fenêtres de maintenance et procédure de retour arrière (rollback) ?' },
      { id: 'cld_08', section: 'DDoS & Résilience', label: 'Des protections anti-DDoS et pare-feu applicatifs (WAF) protègent-ils les services exposés ?' },
      { id: 'cld_09', section: 'Gestion de crise', label: 'Une cellule de crise et un plan de communication client sont-ils définis en cas d’indisponibilité majeure ?' },
      { id: 'cld_10', section: 'Réversibilité', label: 'Un plan de réversibilité documenté permet-il d’exporter intégralement les données dans un format standard ouvert ?' },
    ],
  },
  {
    key: 'nis2_supply_chain',
    title: 'NIS 2 : Sécurité de la chaîne d’approvisionnement',
    category: 'NIS 2',
    description: 'Exigences issues de l’article 21(2)(d) de la directive NIS 2 et du référentiel ReCyF de l’ANSSI pour les prestataires critiques.',
    questions: [
      { id: 'nis_01', section: 'Notification 24 h', label: 'Vous engagez-vous à nous notifier sous 24 heures tout incident cyber significatif susceptible d’affecter notre service ?' },
      { id: 'nis_02', section: 'Accès privilégiés', label: 'Les accès techniques à nos environnements utilisent-ils une authentification forte résistante au phishing et un principe de moindre privilège ?' },
      { id: 'nis_03', section: 'Vulnérabilités & SBOM', label: 'Assurez-vous une veille active des vulnérabilités (CVE/CERT-FR) et le suivi des composants logiciels tiers (SBOM) ?' },
      { id: 'nis_04', section: 'Chiffrement', label: 'Les algorithmes cryptographiques utilisés sont-ils conformes aux recommandations ANSSI (TLS 1.2+, AES-256, SHA-256+) ?' },
      { id: 'nis_05', section: 'Sauvegardes hors ligne', label: 'Les sauvegardes des systèmes supportant la prestation sont-elles isolées contre les rançongiciels ?' },
      { id: 'nis_06', section: 'Formation', label: 'Les équipes intervenant sur la prestation suivent-elles des formations sécurité adaptées à leur fonction ?' },
      { id: 'nis_07', section: 'Sous-traitants rang 2', label: 'Évaluez-vous la posture de cybersécurité de vos propres fournisseurs et hébergeurs critiques ?' },
      { id: 'nis_08', section: 'Détection & Réponse', label: 'Disposez-vous de capacités de détection d’intrusion (SIEM/SOC/EDR) avec conservation des traces d’au moins 6 mois ?' },
      { id: 'nis_09', section: 'Droit d’audit', label: 'Le contrat prévoit-il un droit d’audit sécurité ou la communication annuelle de rapports d’audit indépendants ?' },
      { id: 'nis_10', section: 'Durcissement', label: 'Vos serveurs et équipements sont-ils durcis selon des guides reconnus (CIS Benchmarks / ANSSI) ?' },
    ],
  },
] as const;

export const QUESTIONNAIRE_TEMPLATE_CATEGORIES = [
  'Sécurité classique',
  'ISO 27001',
  'Conformité & RGPD',
  'Droits des travailleurs & ESG',
  'Cloud & Continuité',
  'NIS 2',
  'Personnalisé',
] as const;
