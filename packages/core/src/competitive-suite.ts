import type { ActionStatus } from './actions.ts';
import type { AssetCategory, Dicp } from './assets.ts';

// ── 1. Moteur RAG Souverain & Base de Documentation Toron (Tori) ────────

export type RagSourceType =
  | 'doc_app'
  | 'org'
  | 'document'
  | 'risk'
  | 'control'
  | 'evidence'
  | 'action'
  | 'vulnerability'
  | 'supplier'
  | 'incident'
  | 'ai_system'
  | 'asset'
  | 'kb'
  | 'framework';

export interface RagChunk {
  id: string;
  sourceType: RagSourceType;
  refCode: string;
  title: string;
  content: string;
  href: string;
  routeHint?: string;
}

export interface RagHit {
  chunk: RagChunk;
  score: number;
  snippet: string;
}

export interface RagCitation {
  refCode: string;
  title: string;
  sourceType: RagSourceType;
  href: string;
  excerpt: string;
}

export interface LiveTenantSnapshot {
  tenantName: string;
  compliancePct: number | null;
  risksTotal: number;
  risksCritical: number;
  risksHigh: number;
  actionsOpen: number;
  actionsOverdue: number;
  evidencesTotal: number;
  evidencesExpiring: number;
  vulnsOpen: number;
  vulnsCritical: number;
  suppliersTotal: number;
  documentsTotal: number;
  aiSystemsTotal: number;
  uarOpen: number;
  // Profil structure et listes temps reel pour reponses 100 % factuelles
  sector?: string | null;
  employeeCount?: number | null;
  sitesSummary?: string[];
  frameworksActive?: string[];
  overdueActionsList?: { ref: string; title: string; dueDate: string | null; owner: string | null }[];
  topRisksList?: { ref: string; title: string; band: string }[];
  openVulnsList?: { ref: string; title: string; severity: string }[];
  openIncidentsList?: { ref: string; title: string; nis2: boolean }[];
}

const STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'et', 'ou', 'en', 'au', 'aux', 'pour', 'par', 'sur', 'dans',
  'avec', 'sans', 'est', 'sont', 'etre', 'avoir', 'vous', 'votre', 'vos', 'nous', 'notre', 'nos', 'je', 'tu', 'il', 'elle',
  'que', 'qui', 'quoi', 'comment', 'pourquoi', 'quand', 'quel', 'quelle', 'quels', 'quelles', 'mon', 'ma', 'mes', 'ce',
  'cet', 'cette', 'ces', 'tout', 'tous', 'toute', 'toutes', 'plus', 'moins', 'fait', 'faire', 'peut', 'peux', 'faut',
  'bonjour', 'bonsoir', 'salut', 'coucou', 'merci', 'svp', 'stp', 'oui', 'non', 'ok', 'ca', 'cest', 'donne', 'dis', 'moi',
  'the', 'a', 'an', 'of', 'to', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'is', 'are', 'be', 'do', 'does', 'how',
  'what', 'which', 'that', 'this', 'have', 'has', 'can', 'my', 'our', 'your', 'and', 'or', 'not',
  'hello', 'hi', 'hey', 'thanks', 'thank', 'please', 'yes', 'no',
]);

export function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function chunkPlainText(text: string, maxChars = 650, overlap = 90): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const lastBreak = Math.max(clean.lastIndexOf('\n', end), clean.lastIndexOf('. ', end), clean.lastIndexOf(' ', end));
      if (lastBreak > start + maxChars * 0.55) end = lastBreak + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function normalizeAsciiLower(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function tokenizeRag(raw: string): string[] {
  return normalizeAsciiLower(raw)
    .replace(/[^a-z0-9-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

interface QueryIntentFlags {
  actionOverdue: boolean;
  orgProfile: boolean;
  appPurpose: boolean;
  risk: boolean;
  vuln: boolean;
  incident: boolean;
  supplier: boolean;
  evidence: boolean;
  aiSystem: boolean;
  asset: boolean;
  document: boolean;
}

function detectRagIntents(normalizedQuery: string): QueryIntentFlags {
  return {
    actionOverdue: /(retard|retar|action|tache|taches|echeance|priorit|plan d action|plan action|remediat|overdue|task)/i.test(normalizedQuery),
    orgProfile: /(secteur|entreprise|organisation|societe|boite|effectif|salarie|employe|site|sites|siege|implantation|profil|activite|company|sector|headcount|office)/i.test(normalizedQuery),
    appPurpose: /(but|plateforme|toron|quoi sert|a quoi|comment fonctionne|fonctionnalit|module|presentation|outil|purpose|what is toron|platform)/i.test(normalizedQuery),
    risk: /(risque|ebios|gravite|vraisemblance|matrice|risk)/i.test(normalizedQuery),
    vuln: /(vuln|cve|cvss|faille|patch|correctif|trivy)/i.test(normalizedQuery),
    incident: /(incident|nis2|nis 2|anssi|cnil|breach|violation)/i.test(normalizedQuery),
    supplier: /(fournisseur|tiers|prestataire|sous-traitant|vendor|supplier)/i.test(normalizedQuery),
    evidence: /(preuve|coffre|sha|evidence|expir)/i.test(normalizedQuery),
    aiSystem: /(ia|ai act|fria|modele|llm|ollama|systemes ia)/i.test(normalizedQuery),
    asset: /(actif|cmdb|serveur|asset|infra|docker|kube|terraform)/i.test(normalizedQuery),
    document: /(pssi|politique|procedure|charte|document|pca|pra)/i.test(normalizedQuery),
  };
}

/**
 * Moteur de recherche hybride BM25 + similarite cosinus optionnelle + boost exact sur les codes
 * de reference (`DOC-113`, `RSK-085`, `FRN-193`), boost d'intention metier et filtrage strict du bruit.
 */
export function retrieveRagChunks(
  query: string,
  corpus: readonly RagChunk[],
  opts: {
    topK?: number;
    currentRoute?: string;
    queryVector?: readonly number[] | null;
    chunkVectors?: ReadonlyMap<string, readonly number[]>;
  } = {},
): RagHit[] {
  const topK = Math.min(Math.max(opts.topK ?? 6, 1), 16);
  const qNorm = normalizeAsciiLower(query);
  const qTokens = tokenizeRag(query);
  const intents = detectRagIntents(qNorm);
  const hasExplicitIntent = intents.actionOverdue || intents.orgProfile || intents.appPurpose;
  if ((qTokens.length === 0 && !hasExplicitIntent) || corpus.length === 0) return [];
  const qLower = query.toLowerCase();

  const N = corpus.length;
  const df = new Map<string, number>();
  const docTokens = corpus.map((c) => {
    const titleToks = tokenizeRag(`${c.refCode} ${c.title}`);
    const bodyToks = tokenizeRag(c.content);
    const all = [...titleToks, ...bodyToks];
    const unique = new Set(all);
    for (const t of unique) df.set(t, (df.get(t) ?? 0) + 1);
    return { titleToks, bodyToks, len: Math.max(1, all.length) };
  });
  const avgLen = docTokens.reduce((s, d) => s + d.len, 0) / Math.max(1, N);

  const k1 = 1.4;
  const b = 0.65;
  const scored: RagHit[] = [];

  for (let i = 0; i < corpus.length; i += 1) {
    const chunk = corpus[i]!;
    const dt = docTokens[i]!;
    const tfBody = new Map<string, number>();
    const tfTitle = new Map<string, number>();
    for (const t of dt.bodyToks) tfBody.set(t, (tfBody.get(t) ?? 0) + 1);
    for (const t of dt.titleToks) tfTitle.set(t, (tfTitle.get(t) ?? 0) + 1);

    let score = 0;
    for (const qt of qTokens) {
      const freq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - freq + 0.5) / (freq + 0.5));
      const fTitle = tfTitle.get(qt) ?? 0;
      const fBody = tfBody.get(qt) ?? 0;
      let weightedTf = fTitle * 2.4 + fBody;
      if (weightedTf === 0 && qt.length >= 5) {
        const prefix = qt.slice(0, 5);
        for (const [term, count] of tfTitle) {
          if (term.startsWith(prefix)) { weightedTf += count * 1.4; break; }
        }
        for (const [term, count] of tfBody) {
          if (term.startsWith(prefix)) { weightedTf += count * 0.6; break; }
        }
      }
      if (weightedTf > 0) {
        score += idf * ((weightedTf * (k1 + 1)) / (weightedTf + k1 * (1 - b + b * (dt.len / avgLen))));
      }
    }

    // Boost exact sur le code de reference (ex. DOC-113, RSK-085)
    if (chunk.refCode && qLower.includes(chunk.refCode.toLowerCase())) {
      score += 10;
    }

    // Boosts d'intention metier (action/retard, org/secteur/site, doc_app/plateforme Toron)
    if (intents.actionOverdue && chunk.sourceType === 'action') {
      const contentNorm = normalizeAsciiLower(`${chunk.title} ${chunk.content}`);
      const isOverdueChunk = /(en_retard|retard|overdue)/i.test(contentNorm);
      if (score > 0) score *= 1.55;
      if (isOverdueChunk && /(retard|retar|overdue|echeance)/i.test(qNorm)) {
        score += 2.6;
      } else if (score === 0 && /(tache|action|plan)/i.test(qNorm)) {
        score += 1.5;
      }
    }
    if (intents.orgProfile && chunk.sourceType === 'org') {
      score = score > 0 ? score * 1.65 + 2.4 : 2.6;
    }
    if (intents.appPurpose && chunk.sourceType === 'doc_app') {
      if (score > 0) score *= 1.45;
      if (chunk.id === 'appdoc-overview') {
        score += 2.4;
      }
    }

    // Boosts secondaires sur les domaines metier (uniquement si deja pertinent)
    if (score > 0) {
      if (intents.risk && chunk.sourceType === 'risk') score *= 1.25;
      if (intents.vuln && chunk.sourceType === 'vulnerability') score *= 1.25;
      if (intents.incident && chunk.sourceType === 'incident') score *= 1.25;
      if (intents.supplier && chunk.sourceType === 'supplier') score *= 1.25;
      if (intents.evidence && chunk.sourceType === 'evidence') score *= 1.25;
      if (intents.aiSystem && chunk.sourceType === 'ai_system') score *= 1.25;
      if (intents.asset && chunk.sourceType === 'asset') score *= 1.25;
      if (intents.document && chunk.sourceType === 'document') score *= 1.2;
    }

    // Leger boost contextuel si le chunk concerne l'ecran ouvert
    if (opts.currentRoute && chunk.routeHint && opts.currentRoute.includes(chunk.routeHint) && score > 0) {
      score *= 1.15;
    }
    // Hybridation semantique si des vecteurs Ollama sont fournis
    if (opts.queryVector && opts.chunkVectors) {
      const cv = opts.chunkVectors.get(chunk.id);
      if (cv) {
        const sim = cosineSimilarity(opts.queryVector, cv);
        if (sim > 0.35) score += sim * 6.5;
      }
    }

    if (score > 0.35) {
      scored.push({
        chunk,
        score,
        snippet: chunk.content.length > 260 ? `${chunk.content.slice(0, 257).trim()}...` : chunk.content,
      });
    }
  }

  if (scored.length === 0) return [];
  scored.sort((aHit, bHit) => bHit.score - aHit.score);

  // Filtrage anti-bruit strict : aucune citation hors sujet n'est rattachee
  const topScore = scored[0]!.score;
  const minThreshold = Math.max(1.2, topScore * 0.32);
  return scored.filter((h) => h.score >= minThreshold).slice(0, topK);
}

/** Validation anti-SSRF pour l'URL du moteur IA local (autorise loopback + LAN prive, bloque metadonnees cloud). */
export function validateLocalAiEndpoint(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim().replace(/\/$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL de serveur IA invalide (ex. http://127.0.0.1:11434).' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Protocole HTTP ou HTTPS requis.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'L’URL ne doit pas contenir d’identifiants intégrés.' };
  }
  if (/^(169\.254\.|100\.64\.|metadata\.google\.internal|0\.0\.0\.0)/i.test(parsed.hostname)) {
    return { ok: false, reason: 'Hôte métadonnées cloud bloqué par la protection anti-SSRF.' };
  }
  return { ok: true, url: trimmed };
}

/** Base documentaire complete integree de Toron (toujours indexee dans le RAG de Tori). */
export function buildToronAppDocsCorpus(slug: string): RagChunk[] {
  const base = `/t/${slug}`;
  return [
    {
      id: 'appdoc-overview',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-01',
      title: 'Prise en main de Toron et organisation en 5 domaines',
      href: base,
      content:
        'Toron est une plateforme GRC (Gouvernance, Risque et Conformité), SMSI (Système de Management de la Sécurité de l’Information ISO 27001) et QMS (Système de Management de la Qualité ISO 9001) 100 % auto-hébergée avec isolation PostgreSQL RLS. Elle sert à piloter la conformité multi-référentiels (ISO 27001, NIS 2, RGPD, SOC 2, HDS, EU AI Act, ISO 9001), gérer les risques et ateliers EBIOS RM, centraliser les politiques et preuves scellées SHA-256, automatiser la remédiation et préparer les audits. La navigation regroupe 5 domaines : Pilotage (Tableau de bord, Mon travail, Analytique 12 mois, Calendrier, Rapport direction, Plan d’action), Conformité & Preuves (Référentiels, Contrôles, Documents, Preuves, Audits & PBC, Revues d’accès, Obligations, Traitements RGPD, Systèmes IA), Risques & Cyber (Risques, EBIOS RM, Vulnérabilités, Incidents, Continuité, Actifs & CMDB), Tiers & Confiance (Fournisseurs, Questionnaires, Trust Center) et Qualité & Système (Processus, Non-conformités, Satisfaction, Sensibilisation, Revue de direction, Connecteurs, Automatisations, Import Excel, Paramètres).',
    },
    {
      id: 'appdoc-risks',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-02',
      title: 'Matrice des risques personnalisable et registre des risques',
      href: `${base}/risques`,
      routeHint: '/risques',
      content:
        'Dans Risques & Cyber > Registre des risques, chaque organisation peut définir sa propre matrice (3x3, 4x4 EBIOS RM ou 5x5 ISO 27005) via le bouton Configurer la matrice. Vous pouvez renommer les niveaux de Gravité et Vraisemblance et cliquer sur chaque case pour ajuster son seuil (Faible, Moyen, Élevé, Critique). Cliquez une case de la matrice pour filtrer les risques correspondants, reliez vos contrôles atténuants et planifiez des actions directement dans le Plan d’action.',
    },
    {
      id: 'appdoc-ebios',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-03',
      title: 'Méthode ANSSI EBIOS Risk Manager en 5 ateliers réversibles',
      href: `${base}/ebios`,
      routeHint: '/ebios',
      content:
        'Le module Ateliers EBIOS RM couvre les 5 ateliers ANSSI : A1 Cadrage, valeurs métier, biens supports et événements redoutés ; A2 Sources de risque et objectifs visés ; A3 Écosystème et scénarios stratégiques ; A4 Scénarios opérationnels (Kill Chain MITRE ATT&CK : Connaître, Rentrer, Trouver, Exploiter) avec calcul automatique de vraisemblance ; A5 Traitement et versement direct dans le Registre des risques. Tous les ajouts sont modifiables et réversibles, et le dossier PDF scellé SHA-256 se génère instantanément.',
    },
    {
      id: 'appdoc-documents',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-04',
      title: 'Studio documentaire A4, Charte uniforme et contrôle d’accès',
      href: `${base}/documents`,
      routeHint: '/documents',
      content:
        'Le Studio documentaire intégré (TipTap A4) permet de rédiger politiques (PSSI), procédures et fiches processus avec tableaux éditables, sommaire, historique traçable des versions, comparaison diff, approbation et empreinte SHA-256. Dans Paramètres > Organisation, importez votre logo d’entreprise et réglez la Charte documentaire uniforme (mise en page, police, taille, marges, logo) puis cliquez sur Appliquer à tous les documents existants : le Studio, les exports Word (.docx) et les exports PDF sont 100 % identiques. La classification (Public, Interne, Confidentiel, Restreint) contrôle réellement qui peut lire le document.',
    },
    {
      id: 'appdoc-evidences',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-05',
      title: 'Coffre de preuves SHA-256 et visionneuse intégrée',
      href: `${base}/preuves`,
      routeHint: '/preuves',
      content:
        'Le Coffre de preuves calcule l’empreinte SHA-256 de chaque fichier déposé, suit sa date d’expiration et sa récurrence, et journalise chaque consultation ou téléchargement. Cliquez une preuve pour ouvrir le tiroir et la visualiser directement dans l’application (PDF, images PNG/JPG/WebP, JSON, CSV, TXT) ou en plein écran sans quitter Toron. Une preuve reliée à un contrôle mutualisé couvre simultanément tous les référentiels associés.',
    },
    {
      id: 'appdoc-questionnaires',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-06',
      title: 'Questionnaires fournisseurs (lien public) et RFP clients',
      href: `${base}/questionnaires`,
      routeHint: '/questionnaires',
      content:
        'Toron distingue deux flux dans Questionnaires & modèles : 1) Fournisseurs (sortants) : choisissez un fournisseur (ou cliquez Envoyer lien depuis /fournisseurs) et un des 6 modèles prêts à l’emploi (Sécurité classique PME/ETI, ISO 27001, RGPD & DPA, Droits des travailleurs & ESG, Continuité & Cloud, NIS 2) ou créez vos propres modèles réutilisables pour générer un lien public sans compte (/fournisseur/[jeton]). 2) Clients reçus (RFP) : importez le CSV reçu d’un client et cliquez sur Pré-remplir automatiquement pour répondre via votre Base Q&A, vos contrôles et vos politiques publiées.',
    },
    {
      id: 'appdoc-connectors',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-07',
      title: 'Connecteurs continus et synchronisation d’actifs CMDB / IaC',
      href: `${base}/connecteurs`,
      routeHint: '/connecteurs',
      content:
        'Les Connecteurs continus automatisent la collecte de preuves techniques (HTTPS/TLS, DNS SPF/DMARC, GitHub, GitLab, Entra ID, Trivy) avec archivage SHA-256. Dans Risques & Cyber > Actifs, la découverte CMDB synchronise automatiquement vos dépôts GitHub/GitLab, applications Entra ID, zones Cloudflare DNS, API CMDB REST, sous-domaines CT et fichiers IaC (Docker Compose, Kubernetes YAML, Terraform State) avec déduplication automatique et cotation DICP.',
    },
    {
      id: 'appdoc-sso-scim',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-08',
      title: 'SSO OIDC (Entra ID, Keycloak, Okta, Google) et SCIM 2.0',
      href: `${base}/parametres?section=integrations`,
      routeHint: '/parametres',
      content:
        'Dans Paramètres > Intégrations & API, configurez le SSO OIDC avec PKCE S256 et vérification JWKS (RS256/ES256). Copiez l’URI de redirection (/api/auth/sso/callback) dans Entra ID, Keycloak, Okta ou Google Workspace, saisissez l’Issuer URL, Client ID et Client Secret puis cliquez sur Tester la découverte OIDC. Pour provisionner automatiquement vos collaborateurs, créez un jeton Bearer SCIM 2.0 et pointez votre IdP vers /api/scim/v2.',
    },
    {
      id: 'appdoc-roles',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-09',
      title: 'Rôles personnalisés modulaires et matrice de permissions',
      href: `${base}/parametres?section=membres`,
      routeHint: '/parametres',
      content:
        'Dans Paramètres > Utilisateurs & rôles, les rôles Propriétaire, Direction et RSSI exigent la double authentification TOTP (2FA). L’auditeur dispose d’une séparation stricte des tâches (constats sans édition). Vous pouvez créer vos propres rôles d’entreprise (+ Nouveau rôle ou Dupliquer) et cliquer directement sur chaque cellule de la matrice interactive pour basculer Aucun, Lecture, Constats ou Gestion par module.',
    },
    {
      id: 'appdoc-uar',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-10',
      title: 'Revues d’accès utilisateurs (UAR : ISO 27001 A.5.18 / SOC 2 CC6.2)',
      href: `${base}/revues-acces`,
      routeHint: '/revues-acces',
      content:
        'Le module Revues d’accès permet de lancer des campagnes périodiques de revue des habilitations (Active Directory, AWS, production, Toron). Importez les comptes depuis les membres Toron en 1 clic ou via CSV, tranchez chaque compte (Maintenir, Réduire, Révoquer avec justification), créez les actions correctives associées puis clôturez la campagne pour sceller et archiver automatiquement une preuve SHA-256 dans le Coffre.',
    },
    {
      id: 'appdoc-ai-act',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-11',
      title: 'Registre EU AI Act (Règlement UE 2024/1689) & ISO/IEC 42001',
      href: `${base}/systemes-ia`,
      routeHint: '/systemes-ia',
      content:
        'Le module Systèmes IA recense tous les usages d’intelligence artificielle de l’entreprise (internes, SaaS ou modèles locaux comme Ollama). Toron qualifie automatiquement le niveau de risque EU AI Act (Interdit, Haut risque Annexe III, Risque limité art. 50, Minimal ou GPAI), génère la liste des obligations légales applicables (supervision humaine, documentation technique Annexe IV, FRIA, transparence, AIPD RGPD) et relie chaque système IA à ses fournisseurs et traitements RGPD.',
    },
    {
      id: 'appdoc-automations',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-12',
      title: 'Workflows visuels GRC, Ticketing Jira/GitHub/Linear & Webhooks',
      href: `${base}/automatisations`,
      routeHint: '/automatisations',
      content:
        'Le module Automatisations propose un éditeur visuel de workflows multi-étapes (Déclencheur -> Conditions -> Actions enchaînées) inspiré de Jira Automation : création automatique d’actions P1/P2, ouverture synchronisée de tickets Jira Cloud/Server, GitHub Issues ou Linear, notifications aux responsables RSSI/Direction et alertes Slack, Microsoft Teams ou Mattermost.',
    },
    {
      id: 'appdoc-nis2-audits',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-13',
      title: 'NIS 2 (24 h / 72 h / J+30), Audits PBC et Pack d’audit ZIP',
      href: `${base}/audits`,
      routeHint: '/audits',
      content:
        'Pour NIS 2, le module Incidents calcule automatiquement les échéances ANSSI/CSIRT 24 h (alerte précoce), 72 h (notification) et J+30 (rapport final). Dans Audits & PBC, centralisez la Data Room de votre auditeur (demandes de preuves PBC liées au Coffre et aux documents) et téléchargez le Pack d’audit (.zip) en 1 clic.',
    },
    {
      id: 'appdoc-trust',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-14',
      title: 'Trust Center public sous NDA et export scellé SHA-256',
      href: `${base}/confiance`,
      routeHint: '/confiance',
      content:
        'Le Centre de confiance publie votre posture sécurité, vos certifications (ISO 27001, SOC 2, HDS, NIS 2) et vos sous-traitants à l’URL /confiance/[slug]. Les prospects signent un NDA horodaté SHA-256 pour demander l’accès aux documents confidentiels. Tous les livrables scellés (Rapport direction, SoA, EBIOS, PV) portent une empreinte vérifiable publiquement sur /verifier/[slug].',
    },
    {
      id: 'appdoc-tori-ai',
      sourceType: 'doc_app',
      refCode: 'DOC-APP-15',
      title: 'Assistant IA local Tori (Ollama + RAG souverain)',
      href: `${base}/parametres?section=ia`,
      routeHint: '/parametres',
      content:
        'Tori est l’assistant IA local intégré à Toron. Il interroge uniquement vos données autorisées (strict respect de la classification des documents et du cloisonnement RLS) ainsi que la documentation Toron, sans jamais envoyer une seule donnée vers un cloud externe. Dans Paramètres > IA locale & RAG, configurez votre serveur Ollama local (par défaut http://127.0.0.1:11434, modèle qwen2.5:3b ou llama3.2 / mistral), testez la connexion ou basculez en mode RAG extractif sans GPU.',
    },
  ];
}

export function buildToriSystemPrompt(input: {
  tenantName: string;
  currentRoute: string;
  snapshot: LiveTenantSnapshot;
  customInstructions?: string;
  locale: 'fr' | 'en';
  hasPriorMessages?: boolean;
}): string {
  const s = input.snapshot;
  const isEn = input.locale === 'en';

  const langRule = isEn
    ? 'Respond concisely in clear, professional English (no em dashes or unnecessary filler), unless the user writes in French.'
    : 'Réponds en français clair, concis et professionnel (sans tirets cadratins ni blabla inutile).';

  const greetingRule = input.hasPriorMessages
    ? isEn
      ? 'Conversation already underway: DO NOT say Hello, Hi, Bonjour, or any greeting. Go straight to the answer.'
      : 'La conversation est déjà engagée : NE DIS PAS Bonjour, Salut ni aucune formule de salutation ; réponds directement au fond.'
    : isEn
      ? 'Be direct and skip long pleasantries.'
      : 'Sois direct et évite les formules de politesse trop longues.';

  const glossaryBlock = [
    'Glossaire officiel (NE JAMAIS inventer ou déformer un acronyme) :',
    '- GRC = Gouvernance, Risque et Conformité',
    '- SMSI = Système de Management de la Sécurité de l\'Information (ISO/IEC 27001)',
    '- QMS = Système de Management de la Qualité (ISO 9001)',
    '- EBIOS RM = Méthode ANSSI d\'appréciation des risques en 5 ateliers',
    '- UAR = Revue d\'accès utilisateurs (User Access Review)',
    '- PBC = Demandes de preuves d\'audit (Provided By Client)',
  ].join('\n');

  const profileLines = [
    `Profil de l'organisation :`,
    `- Nom : ${s.tenantName}`,
    `- Secteur : ${s.sector?.trim() || 'non renseigné'}`,
    `- Effectif : ${s.employeeCount !== null && s.employeeCount !== undefined ? `${s.employeeCount} collaborateurs` : 'non renseigné'}`,
    `- Sites : ${s.sitesSummary && s.sitesSummary.length > 0 ? s.sitesSummary.join(', ') : 'non renseignés'}`,
    `- Référentiels actifs : ${s.frameworksActive && s.frameworksActive.length > 0 ? s.frameworksActive.join(', ') : 'non renseignés'}`,
  ].join('\n');

  const kpiLine = `Indicateurs temps réel de ${s.tenantName} : conformité=${s.compliancePct !== null ? `${s.compliancePct}%` : 'N/A'}, risques=${s.risksTotal} (critiques=${s.risksCritical}, élevés=${s.risksHigh}), actions ouvertes=${s.actionsOpen} (en retard=${s.actionsOverdue}), preuves=${s.evidencesTotal} (à renouveler/expirées=${s.evidencesExpiring}), vulnérabilités ouvertes=${s.vulnsOpen} (critiques=${s.vulnsCritical}), fournisseurs=${s.suppliersTotal}, documents accessibles=${s.documentsTotal}, systèmes IA=${s.aiSystemsTotal}, revues d'accès ouvertes=${s.uarOpen}.`;

  const detailBlocks: string[] = [];
  if (s.overdueActionsList !== undefined) {
    detailBlocks.push(
      s.overdueActionsList.length > 0
        ? `Actions en retard (${s.overdueActionsList.length}) :\n${s.overdueActionsList
            .slice(0, 12)
            .map((a) => `- [${a.ref}] ${a.title} (échéance : ${a.dueDate ?? 'n/a'}, responsable : ${a.owner ?? 'non assigné'})`)
            .join('\n')}`
        : 'Actions en retard : aucune action en retard actuellement.',
    );
  }
  if (s.topRisksList !== undefined && s.topRisksList.length > 0) {
    detailBlocks.push(
      `Principaux risques (${s.topRisksList.length}) :\n${s.topRisksList
        .slice(0, 10)
        .map((r) => `- [${r.ref}] ${r.title} (niveau : ${r.band})`)
        .join('\n')}`,
    );
  }
  if (s.openVulnsList !== undefined && s.openVulnsList.length > 0) {
    detailBlocks.push(
      `Vulnérabilités ouvertes (${s.openVulnsList.length}) :\n${s.openVulnsList
        .slice(0, 10)
        .map((v) => `- [${v.ref}] ${v.title} (sévérité : ${v.severity})`)
        .join('\n')}`,
    );
  }
  if (s.openIncidentsList !== undefined && s.openIncidentsList.length > 0) {
    detailBlocks.push(
      `Incidents ouverts (${s.openIncidentsList.length}) :\n${s.openIncidentsList
        .slice(0, 8)
        .map((inc) => `- [${inc.ref}] ${inc.title}${inc.nis2 ? ' [NIS 2 important]' : ''}`)
        .join('\n')}`,
    );
  }

  return [
    `Tu es Tori, l'assistant GRC, SMSI, QMS et cybersécurité 100 % local intégré à Toron pour l'organisation "${input.tenantName}".`,
    langRule,
    greetingRule,
    glossaryBlock,
    'Règles strictes :',
    '1. Appuie-toi EXCLUSIVEMENT sur le profil d\'organisation, les listes temps réel et les extraits RAG fournis ci-dessous. Si une information n\'y figure pas, dis-le clairement au lieu d\'inventer.',
    '2. Comprends les formulations familières ou fautes de frappe de l\'utilisateur et réponds de manière 100 % factuelle.',
    '3. Cite les codes de référence pertinents entre crochets uniquement lorsqu\'ils se rapportent directement à la réponse (ex. [DOC-113], [RSK-085], [ACT-012]).',
    '4. Donne des réponses structurées, actionnables et courtes (listes à puces quand utile).',
    `Page actuelle de l'utilisateur : ${input.currentRoute || '/'}`,
    profileLines,
    kpiLine,
    ...detailBlocks,
    input.customInstructions?.trim() ? `Consignes spécifiques de l'organisation : ${input.customInstructions.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Synthese RAG extractive locale 100 % deterministe (fonctionne meme sans Ollama ou sans GPU).
 */
export function buildSovereignExtractiveReply(
  query: string,
  hits: readonly RagHit[],
  snapshot: LiveTenantSnapshot,
  locale: 'fr' | 'en' = 'fr',
): string {
  const qNorm = normalizeAsciiLower(query);
  const isSummaryQuery = /(statut|resume|synthese|etat|posture|tableau|kpi|priorit|retard|status|summary|overview)/i.test(qNorm);
  const isOrgQuery = /(secteur|entreprise|organisation|societe|effectif|site|referentiel|profil|company|sector)/i.test(qNorm);
  const isOverdueQuery = /(retard|retar|echeance|overdue)/i.test(qNorm);

  const lines: string[] = [];

  if (isOrgQuery) {
    if (locale === 'en') {
      lines.push(`**Organization profile for ${snapshot.tenantName}:**`);
      if (snapshot.sector) lines.push(`- Sector: **${snapshot.sector}**`);
      if (snapshot.employeeCount !== null && snapshot.employeeCount !== undefined) {
        lines.push(`- Headcount: **${snapshot.employeeCount}**`);
      }
      if (snapshot.sitesSummary && snapshot.sitesSummary.length > 0) {
        lines.push(`- Sites: ${snapshot.sitesSummary.join(', ')}`);
      }
      if (snapshot.frameworksActive && snapshot.frameworksActive.length > 0) {
        lines.push(`- Active frameworks: ${snapshot.frameworksActive.join(', ')}`);
      }
    } else {
      lines.push(`**Profil de ${snapshot.tenantName} :**`);
      if (snapshot.sector) lines.push(`- Secteur : **${snapshot.sector}**`);
      if (snapshot.employeeCount !== null && snapshot.employeeCount !== undefined) {
        lines.push(`- Effectif : **${snapshot.employeeCount} collaborateurs**`);
      }
      if (snapshot.sitesSummary && snapshot.sitesSummary.length > 0) {
        lines.push(`- Sites : ${snapshot.sitesSummary.join(', ')}`);
      }
      if (snapshot.frameworksActive && snapshot.frameworksActive.length > 0) {
        lines.push(`- Référentiels actifs : ${snapshot.frameworksActive.join(', ')}`);
      }
    }
  }

  if (isOverdueQuery && snapshot.overdueActionsList) {
    if (lines.length > 0) lines.push('');
    if (snapshot.overdueActionsList.length === 0) {
      lines.push(locale === 'en' ? 'No overdue actions right now.' : 'Aucune action corrective en retard actuellement.');
    } else {
      lines.push(
        locale === 'en'
          ? `**Overdue actions (${snapshot.overdueActionsList.length}):**`
          : `**Actions en retard (${snapshot.overdueActionsList.length}) :**`,
      );
      for (const a of snapshot.overdueActionsList.slice(0, 8)) {
        lines.push(`- **[${a.ref}] ${a.title}** (échéance : ${a.dueDate ?? 'n/a'}${a.owner ? `, responsable : ${a.owner}` : ''})`);
      }
    }
  }

  if (isSummaryQuery) {
    if (lines.length > 0) lines.push('');
    if (locale === 'en') {
      lines.push(`**Live posture for ${snapshot.tenantName}:**`);
      lines.push(`- Compliance coverage: **${snapshot.compliancePct !== null ? `${snapshot.compliancePct}%` : 'not assessed yet'}**`);
      lines.push(`- Risks: **${snapshot.risksTotal}** total (${snapshot.risksCritical} critical, ${snapshot.risksHigh} high)`);
      lines.push(`- Open actions: **${snapshot.actionsOpen}** (${snapshot.actionsOverdue} overdue)`);
      lines.push(`- Open vulnerabilities: **${snapshot.vulnsOpen}** (${snapshot.vulnsCritical} critical) · Expiring evidences: **${snapshot.evidencesExpiring}**`);
      lines.push(`- AI Systems (EU AI Act): **${snapshot.aiSystemsTotal}** · Open Access Reviews: **${snapshot.uarOpen}**`);
    } else {
      lines.push(`**Posture actuelle de ${snapshot.tenantName} :**`);
      lines.push(`- Couverture conformité : **${snapshot.compliancePct !== null ? `${snapshot.compliancePct} %` : 'non évaluée'}**`);
      lines.push(`- Risques au registre : **${snapshot.risksTotal}** (${snapshot.risksCritical} critiques, ${snapshot.risksHigh} élevés)`);
      lines.push(`- Actions ouvertes : **${snapshot.actionsOpen}** (dont **${snapshot.actionsOverdue}** en retard)`);
      lines.push(`- Vulnérabilités ouvertes : **${snapshot.vulnsOpen}** (${snapshot.vulnsCritical} critiques) · Preuves à renouveler : **${snapshot.evidencesExpiring}**`);
      lines.push(`- Systèmes IA (EU AI Act) : **${snapshot.aiSystemsTotal}** · Revues d’accès ouvertes : **${snapshot.uarOpen}**`);
    }
  }

  if (hits.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(
      locale === 'en'
        ? '**Relevant passages found in your workspace & Toron documentation:**'
        : '**Éléments retrouvés dans votre espace et la documentation Toron :**',
    );
    for (const h of hits.slice(0, 4)) {
      lines.push(`- **[${h.chunk.refCode}] ${h.chunk.title}** : ${h.snippet}`);
    }
  } else if (lines.length === 0) {
    lines.push(
      locale === 'en'
        ? `No exact match found for "${query}". Try asking about your risks, policies, SSO OIDC, connectors, vendor questionnaires, EU AI Act, or access reviews.`
        : `Aucun passage exact trouvé pour « ${query} ». Essayez de me demander un résumé de votre posture, une politique (PSSI, sauvegarde), comment configurer le SSO/connecteurs, ou vos risques et actions en retard.`,
    );
  }

  return lines.join('\n');
}

// ── 2. Revues d'acces utilisateurs (UAR) ────────────────────────────────

export const UAR_DECISIONS = ['en_attente', 'maintenu', 'reduire', 'revoquer'] as const;
export type UarDecision = (typeof UAR_DECISIONS)[number];

export const UAR_DECISION_LABEL: Record<UarDecision, string> = {
  en_attente: 'À décider',
  maintenu: 'Accès maintenu',
  reduire: 'Privilèges à réduire',
  revoquer: 'Accès à révoquer',
};

export interface ParsedUarAccount {
  accountName: string;
  accountEmail: string | null;
  privilegeLevel: string;
  isPrivileged: boolean;
  lastLoginAt: string | null;
}

function detectCsvSeparator(line: string, allowCommaFallback = true): '\t' | ';' | ',' | null {
  let inQuotes = false;
  let tabs = 0;
  let semis = 0;
  let commas = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (inQuotes) continue;
    if (ch === '\t') tabs += 1;
    else if (ch === ';') semis += 1;
    else if (ch === ',') commas += 1;
  }
  if (tabs > 0) return '\t';
  if (semis > 0 && semis >= commas) return ';';
  if (commas > 0) return ',';
  return allowCommaFallback ? ',' : null;
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && ch === sep) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const UAR_HEADER_FIRST_COL_RE = /^(compte|utilisateur|nom|name|user|account|email|identifiant)([\s_-]|$)/i;

export function parseAccessReviewCsv(raw: string): ParsedUarAccount[] {
  const cleaned = raw.replace(/^\uFEFF/, '');
  const lines = cleaned.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const out: ParsedUarAccount[] = [];
  let startIndex = 0;
  let nameIdx = 0;
  let emailIdx = 1;
  let roleIdx = 2;
  let privIdx = 3;
  let lastLoginIdx = 4;

  // Detect and map optional header row on line 0
  const firstLine = lines[0]!;
  const firstSep = detectCsvSeparator(firstLine, true) ?? ',';
  const firstCols = splitCsvLine(firstLine, firstSep);
  const firstNormCols = firstCols.map((c) => normalizeAsciiLower(c).trim());
  const firstCol0 = firstNormCols[0] ?? '';
  const hasRealEmailInFirstRow = firstCols.some((c) => c.includes('@'));

  if (!hasRealEmailInFirstRow && UAR_HEADER_FIRST_COL_RE.test(firstCol0)) {
    startIndex = 1;
    const foundEmail = firstNormCols.findIndex((c) => /^(e-?mail|mail|courriel|adresse)/.test(c) || /(^|[\s_-])e-?mail($|[\s_-])/.test(c));
    const foundPriv = firstNormCols.findIndex((c) => /(privileg|sensible|critique|elevated|^is_?admin$)/.test(c));
    const foundLastLogin = firstNormCols.findIndex((c) => /(derniere|last|connexion|last_?login|activite|date)/.test(c));
    const foundRole = firstNormCols.findIndex((c, idx) => idx !== foundPriv && /(role|profil|habilitation|droit|niveau|groupe|fonction|titre)/.test(c));
    const foundName = firstNormCols.findIndex(
      (c, idx) =>
        idx !== foundEmail &&
        idx !== foundLastLogin &&
        idx !== foundPriv &&
        idx !== foundRole &&
        /^(compte|utilisateur|nom|name|user|account|identifiant|login|membre|member|collaborateur)/.test(c),
    );

    if (foundEmail !== -1 || foundRole !== -1 || foundPriv !== -1 || foundLastLogin !== -1) {
      nameIdx = foundName !== -1 ? foundName : 0;
      emailIdx = foundEmail;
      roleIdx = foundRole;
      privIdx = foundPriv;
      lastLoginIdx = foundLastLogin;
    }
  }

  for (let i = startIndex; i < lines.length; i += 1) {
    const line = lines[i]!;
    const sep = detectCsvSeparator(line, true) ?? firstSep;
    const cols = splitCsvLine(line, sep);
    const name = cols[nameIdx] ?? '';
    if (!name) continue;
    const rawEmail = emailIdx >= 0 ? (cols[emailIdx] ?? '') : '';
    const email = rawEmail && rawEmail.includes('@') ? rawEmail : null;
    const role = (roleIdx >= 0 ? cols[roleIdx] : '') || 'Utilisateur';
    const rawPriv = privIdx >= 0 ? (cols[privIdx] ?? '') : '';
    const privFlag = /^(oui|yes|true|1|admin|root|owner|privileg)/i.test(rawPriv) || /(admin|root|owner|rssi|super|privileg|prod)/i.test(role);
    const lastLogin = (lastLoginIdx >= 0 ? cols[lastLoginIdx] : '') || null;
    out.push({
      accountName: name.slice(0, 160),
      accountEmail: email ? email.slice(0, 254) : null,
      privilegeLevel: role.slice(0, 120),
      isPrivileged: privFlag,
      lastLoginAt: lastLogin ? lastLogin.slice(0, 60) : null,
    });
  }
  return out.slice(0, 500);
}

const RFP_HEADER_COL0_RE = /^(categorie|category|section|domaine|domain|theme|rubrique|chapitre|sujet|topic|id|ref|reference|code|n|no|num|numero|#)$/i;
const RFP_HEADER_QUESTION_RE = /^(question|questions|intitule|libelle|exigence|item|critere|description|prompt)$/i;

export function parseRfpQuestionsCsv(raw: string): { section: string | null; question: string }[] {
  const cleaned = raw.replace(/^\uFEFF/, '');
  const lines = cleaned.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const out: { section: string | null; question: string }[] = [];
  const firstLine = lines[0]!;
  const firstSep = detectCsvSeparator(firstLine, false);
  const firstParts = firstSep ? splitCsvLine(firstLine, firstSep) : [firstLine.replace(/^"|"$/g, '').trim()];
  const firstNorm = firstParts.map((p) => normalizeAsciiLower(p).trim());

  let startIndex = 0;
  let commaDelimitedCsv = false;
  let sectionCol = 0;
  let questionCol = 1;

  const isMultiColHeader =
    firstParts.length >= 2 &&
    (RFP_HEADER_COL0_RE.test(firstNorm[0] ?? '') || RFP_HEADER_QUESTION_RE.test(firstNorm[1] ?? '') || RFP_HEADER_QUESTION_RE.test(firstNorm[2] ?? ''));
  const isSingleColHeader = firstParts.length === 1 && RFP_HEADER_QUESTION_RE.test(firstNorm[0] ?? '');

  if (isMultiColHeader || isSingleColHeader) {
    startIndex = 1;
    if (firstSep === ',') commaDelimitedCsv = true;
    if (isMultiColHeader) {
      const qIdx = firstNorm.findIndex((c) => RFP_HEADER_QUESTION_RE.test(c));
      const sIdx = firstNorm.findIndex((c, idx) => idx !== qIdx && /^(categorie|category|section|domaine|domain|theme|rubrique|chapitre|sujet|topic)$/i.test(c));
      if (qIdx !== -1) {
        questionCol = qIdx;
        sectionCol = sIdx !== -1 ? sIdx : qIdx > 0 ? 0 : -1;
      }
    }
  } else if (!lines.some((l) => l.includes('\t') || l.includes(';'))) {
    // Detect headerless comma-delimited CSV when lines are quoted two-column rows like "Section","Question"
    const quotedCommaRows = lines.filter((l) => /^"[^"]*",\s*"[^"]+"/.test(l)).length;
    if (quotedCommaRows > 0 && quotedCommaRows >= Math.ceil(lines.length / 2)) {
      commaDelimitedCsv = true;
    }
  }

  for (let i = startIndex; i < lines.length; i += 1) {
    const line = lines[i]!;
    const lineSep = detectCsvSeparator(line, false);
    const sep = lineSep === '\t' || lineSep === ';' ? lineSep : commaDelimitedCsv ? ',' : null;
    if (sep) {
      const parts = splitCsvLine(line, sep);
      const q = (parts[questionCol] ?? '').trim();
      const s = sectionCol >= 0 ? (parts[sectionCol] ?? '').trim() : '';
      if (parts.length >= 2 && q) {
        out.push({ section: s || null, question: q });
        continue;
      }
    }
    const clean = line.replace(/^\d+[.)]\s*/, '').replace(/^"|"$/g, '').trim();
    if (clean.length >= 4) out.push({ section: null, question: clean });
  }
  return out.slice(0, 300);
}

export function computeUarProgress(items: readonly { decision: UarDecision; isPrivileged: boolean }[]): {
  total: number;
  decided: number;
  pct: number;
  revokedOrReduced: number;
  privilegedPending: number;
} {
  const total = items.length;
  const decided = items.filter((i) => i.decision !== 'en_attente').length;
  const revokedOrReduced = items.filter((i) => i.decision === 'revoquer' || i.decision === 'reduire').length;
  const privilegedPending = items.filter((i) => i.isPrivileged && i.decision === 'en_attente').length;
  return {
    total,
    decided,
    pct: total > 0 ? Math.round((decided / total) * 100) : 0,
    revokedOrReduced,
    privilegedPending,
  };
}

// ── 3. Gouvernance IA : EU AI Act (2024/1689) & ISO/IEC 42001 ───────────

export const AI_RISK_LEVELS = ['interdit', 'haut_risque', 'limite', 'minimal', 'gpai'] as const;
export type AiRiskLevel = (typeof AI_RISK_LEVELS)[number];

export const AI_RISK_LEVEL_LABEL: Record<AiRiskLevel, string> = {
  interdit: 'Pratique interdite (Art. 5)',
  haut_risque: 'Haut risque (Annexe III)',
  limite: 'Risque limité (Transparence Art. 50)',
  minimal: 'Risque minimal',
  gpai: 'Modèle GPAI (Art. 53)',
};

export const AI_SYSTEM_DOMAINS = [
  { key: 'rh_recrutement', label: 'RH, recrutement ou évaluation des salariés', defaultRisk: 'haut_risque' as AiRiskLevel },
  { key: 'credit_assurance', label: 'Scoring crédit, assurance ou services essentiels', defaultRisk: 'haut_risque' as AiRiskLevel },
  { key: 'infra_critique', label: 'Infrastructure critique (énergie, transport, eau, cyber)', defaultRisk: 'haut_risque' as AiRiskLevel },
  { key: 'biometrie', label: 'Biométrie, surveillance ou notation sociale', defaultRisk: 'interdit' as AiRiskLevel },
  { key: 'sante_education', label: 'Santé, dispositif médical ou éducation', defaultRisk: 'haut_risque' as AiRiskLevel },
  { key: 'chatbot_copilot', label: 'Chatbot, assistant interne ou génération de contenu', defaultRisk: 'limite' as AiRiskLevel },
  { key: 'cyber_soc', label: 'Détection cyber, anti-fraude ou triage alertes', defaultRisk: 'limite' as AiRiskLevel },
  { key: 'gpai_modele', label: 'Modèle d’IA à usage général (LLM / Fondation)', defaultRisk: 'gpai' as AiRiskLevel },
  { key: 'productivite', label: 'Productivité interne, recherche ou tri documentaire', defaultRisk: 'minimal' as AiRiskLevel },
  { key: 'autre', label: 'Autre usage métier', defaultRisk: 'limite' as AiRiskLevel },
] as const;

export const AI_DEPLOYMENT_ROLE_LABEL: Record<string, string> = {
  deployer: 'Déployeur (utilisateur pro)',
  provider: 'Fournisseur (éditeur / entraîneur)',
  importer: 'Importateur',
  distributor: 'Distributeur',
};

export const AI_SYSTEM_STATUS_LABEL: Record<string, string> = {
  en_evaluation: 'En évaluation',
  approuve: 'Approuvé',
  surveillance: 'Sous surveillance',
  suspendu: 'Suspendu',
};

export function classifyEuAiActRisk(domainKey: string, purposeText = ''): {
  level: AiRiskLevel;
  basis: string;
} {
  const low = purposeText.toLowerCase();
  if (/(notation sociale|social scoring|manipulation subliminale|reconnaissance emotionnelle au travail)/i.test(low)) {
    return { level: 'interdit', basis: 'Article 5 EU AI Act : pratique interdite dès février 2025.' };
  }
  const found = AI_SYSTEM_DOMAINS.find((d) => d.key === domainKey);
  if (found) {
    if (found.defaultRisk === 'interdit') {
      return { level: 'interdit', basis: 'Article 5 EU AI Act : vérification impérative d’interdiction (biométrie temps réel / notation sociale).' };
    }
    if (found.defaultRisk === 'haut_risque') {
      return { level: 'haut_risque', basis: 'Annexe III EU AI Act : système à haut risque (documentation Annexe IV, supervision humaine, journalisation, FRIA).' };
    }
    if (found.defaultRisk === 'gpai') {
      return { level: 'gpai', basis: 'Article 53 EU AI Act : obligations GPAI (documentation modèle, droit d’auteur, résumé données d’entraînement).' };
    }
    if (found.defaultRisk === 'limite') {
      return { level: 'limite', basis: 'Article 50 EU AI Act : obligation de transparence envers les utilisateurs finaux.' };
    }
    return { level: 'minimal', basis: 'Risque minimal : bonnes pratiques volontaires et maîtrise des données internes (ISO/IEC 42001).' };
  }
  return { level: 'limite', basis: 'Qualification par défaut : transparence Art. 50 à vérifier.' };
}

export function euAiActObligations(level: AiRiskLevel, usesPersonalData: boolean): string[] {
  const list: string[] = [];
  if (level === 'interdit') {
    list.push('Suspension immédiate ou réarchitecture obligatoire (Art. 5 EU AI Act)');
    list.push('Avis juridique DPO / Direction avant tout déploiement');
  } else if (level === 'haut_risque') {
    list.push('Système de gestion des risques IA continu (Art. 9)');
    list.push('Gouvernance et qualité des jeux de données (Art. 10)');
    list.push('Documentation technique Annexe IV et journalisation automatique (Art. 11-12)');
    list.push('Supervision humaine effective et droit d’arrêt (Art. 14)');
    list.push('Analyse d’impact sur les droits fondamentaux FRIA (Art. 27)');
  } else if (level === 'gpai') {
    list.push('Documentation technique du modèle et politique droit d’auteur (Art. 53)');
    list.push('Évaluation des risques systémiques et tests adversariaux si seuil atteint (Art. 55)');
  } else if (level === 'limite') {
    list.push('Informer clairement les utilisateurs qu’ils interagissent avec une IA (Art. 50)');
    list.push('Marquer les contenus générés ou manipulés par IA');
  } else {
    list.push('Sensibilisation des équipes aux usages autorisés (Art. 4 maîtrise de l’IA)');
  }
  if (usesPersonalData) {
    list.push('Liaison registre RGPD Art. 30 et analyse d’impact AIPD Art. 35');
  }
  return list;
}

// ── 4. Ticketing Externe (Jira, GitHub Issues, Linear) ──────────────────

export const TICKET_PROVIDERS = ['jira', 'github_issues', 'linear'] as const;
export type TicketProvider = (typeof TICKET_PROVIDERS)[number];

export interface TicketProviderMeta {
  label: string;
  description: string;
  baseUrlLabel: string;
  baseUrlPlaceholder: string;
  projectKeyLabel: string;
  projectKeyPlaceholder: string;
  needsEmail: boolean;
  secretLabel: string;
  defaultIssueType: string;
}

export const TICKET_PROVIDER_META: Record<TicketProvider, TicketProviderMeta> = {
  jira: {
    label: 'Jira Cloud / Server',
    description: 'Créez et synchronisez vos actions correctives avec un projet Jira (REST API v3 / v2).',
    baseUrlLabel: 'URL de l’instance Jira',
    baseUrlPlaceholder: 'https://votre-entreprise.atlassian.net',
    projectKeyLabel: 'Clé du projet Jira',
    projectKeyPlaceholder: 'SEC',
    needsEmail: true,
    secretLabel: 'Jeton API Atlassian (ou PAT Jira Server)',
    defaultIssueType: 'Task',
  },
  github_issues: {
    label: 'GitHub Issues',
    description: 'Ouvrez des issues GitHub suivies depuis le Plan d’action et synchronisez leur fermeture.',
    baseUrlLabel: 'URL API GitHub',
    baseUrlPlaceholder: 'https://api.github.com',
    projectKeyLabel: 'Dépôt (organisation/depot)',
    projectKeyPlaceholder: 'acme/security-ops',
    needsEmail: false,
    secretLabel: 'Personal Access Token (scope repo / issues:write)',
    defaultIssueType: 'Issue',
  },
  linear: {
    label: 'Linear',
    description: 'Synchronisez les actions GRC et vulnérabilités directement dans une équipe Linear.',
    baseUrlLabel: 'Endpoint GraphQL Linear',
    baseUrlPlaceholder: 'https://api.linear.app/graphql',
    projectKeyLabel: 'Clé ou ID d’équipe Linear',
    projectKeyPlaceholder: 'SEC',
    needsEmail: false,
    secretLabel: 'Clé API Linear (lin_api_...)',
    defaultIssueType: 'Issue',
  },
};

/** Traduit un statut externe Jira / GitHub / Linear vers le statut d'action Toron. */
export function mapExternalStatusToActionStatus(externalStatus: string | null | undefined): ActionStatus {
  const norm = normalizeAsciiLower(externalStatus ?? '').trim();
  if (!norm) return 'planifie';

  if (
    /^(done|closed|resolved|complete|completed|termine|terminee|ferme|fermee|resolu|resolue|cloture|cloturee|shipped|deployed|merged|canceled|cancelled|annule|annulee|wont fix|won't do)$/.test(
      norm,
    ) ||
    /(done|closed|resolved|completed|termine|clotur|resolu|cancel)/i.test(norm)
  ) {
    return 'termine';
  }

  if (/(review|qa|test|testing|validat|verif|uat|approval|approbation|a verifier)/i.test(norm)) {
    return 'verification';
  }

  if (/(progress|doing|active|started|en cours|working|assigned|investigat|blocked|in dev|development)/i.test(norm)) {
    return 'en_cours';
  }

  return 'planifie';
}

// ── 5. Automatisations GRC & Moteur de Workflows Visuels ────────────────

export const AUTOMATION_TRIGGERS = [
  'vuln_critical_open',
  'evidence_expiring_15d',
  'connector_drift',
  'nis2_incident_open',
  'supplier_insufficient',
  'access_review_revoke',
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const WORKFLOW_TRIGGERS = [
  'vuln_critical_open',
  'evidence_expiring_15d',
  'connector_drift',
  'nis2_incident_open',
  'supplier_insufficient',
  'access_review_revoke',
  'ai_system_high_risk_gap',
  'document_review_overdue',
] as const;
export type WorkflowTrigger = (typeof WORKFLOW_TRIGGERS)[number];

export const WORKFLOW_TRIGGER_META: Record<
  WorkflowTrigger,
  { label: string; description: string; category: string }
> = {
  vuln_critical_open: {
    label: 'Vulnérabilité critique ouverte sans action',
    description: 'Détecte toute faille ou CVE critique encore ouverte sans action corrective rattachée.',
    category: 'Cyber & Vulnérabilités',
  },
  evidence_expiring_15d: {
    label: 'Preuve expirée ou expirant sous 15 jours',
    description: 'Identifie les preuves actives du coffre dont la date de validité est dépassée ou imminente.',
    category: 'Conformité & Preuves',
  },
  connector_drift: {
    label: 'Dérive détectée par un connecteur continu',
    description: 'Se déclenche lorsqu’une sonde (HTTPS/TLS, DNS, GitHub, GitLab, Trivy) remonte une dérive ou erreur.',
    category: 'Surveillance continue',
  },
  nis2_incident_open: {
    label: 'Incident important NIS 2 ouvert',
    description: 'Détecte tout incident qualifié important NIS 2 nécessitant un suivi 24 h / 72 h / J+30.',
    category: 'Incidents & NIS 2',
  },
  supplier_insufficient: {
    label: 'Fournisseur évalué Insuffisant ou T1 non conforme',
    description: 'Identifie les fournisseurs critiques dont la note est Insuffisant ou le contrat non conforme.',
    category: 'Tiers & Fournisseurs',
  },
  access_review_revoke: {
    label: 'Compte marqué À révoquer en revue d’accès',
    description: 'Détecte tout compte marqué Révoquer ou Réduire sans action corrective encore créée.',
    category: 'Identités & UAR',
  },
  ai_system_high_risk_gap: {
    label: 'Système IA haut risque EU AI Act incomplet',
    description: 'Détecte un système IA interdit ou haut risque sans FRIA, documentation technique ou notice de transparence.',
    category: 'Gouvernance IA',
  },
  document_review_overdue: {
    label: 'Document ou politique en retard de revue',
    description: 'Identifie les politiques (PSSI, procédures, PCA/PRA) dont la date de revue périodique est dépassée.',
    category: 'Documentation SMSI',
  },
};

export const AUTOMATION_TRIGGER_META: Record<AutomationTrigger, { label: string; description: string }> = {
  vuln_critical_open: {
    label: WORKFLOW_TRIGGER_META.vuln_critical_open.label,
    description: WORKFLOW_TRIGGER_META.vuln_critical_open.description,
  },
  evidence_expiring_15d: {
    label: WORKFLOW_TRIGGER_META.evidence_expiring_15d.label,
    description: WORKFLOW_TRIGGER_META.evidence_expiring_15d.description,
  },
  connector_drift: {
    label: WORKFLOW_TRIGGER_META.connector_drift.label,
    description: WORKFLOW_TRIGGER_META.connector_drift.description,
  },
  nis2_incident_open: {
    label: WORKFLOW_TRIGGER_META.nis2_incident_open.label,
    description: WORKFLOW_TRIGGER_META.nis2_incident_open.description,
  },
  supplier_insufficient: {
    label: WORKFLOW_TRIGGER_META.supplier_insufficient.label,
    description: WORKFLOW_TRIGGER_META.supplier_insufficient.description,
  },
  access_review_revoke: {
    label: WORKFLOW_TRIGGER_META.access_review_revoke.label,
    description: WORKFLOW_TRIGGER_META.access_review_revoke.description,
  },
};

export const AUTOMATION_ACTIONS = [
  'create_action_p1',
  'create_action_p2',
  'notify_managers',
  'send_webhook',
] as const;
export type AutomationAction = (typeof AUTOMATION_ACTIONS)[number];

export const AUTOMATION_ACTION_META: Record<AutomationAction, { label: string; description: string }> = {
  create_action_p1: {
    label: 'Créer une action prioritaire P1 (+7 j)',
    description: 'Ajoute automatiquement une action P1 dans le Plan d’action (sans doublon).',
  },
  create_action_p2: {
    label: 'Créer une action standard P2 (+15 j)',
    description: 'Ajoute automatiquement une action P2 dans le Plan d’action (sans doublon).',
  },
  notify_managers: {
    label: 'Notifier les responsables (RSSI / Direction)',
    description: 'Envoie une alerte in-app dans la cloche de notifications de tous les pilotes.',
  },
  send_webhook: {
    label: 'Envoyer une alerte Webhook (Slack / Teams / Mattermost)',
    description: 'Poste une carte formatée vers votre canal Slack, Microsoft Teams, Mattermost ou SIEM.',
  },
};

export const WEBHOOK_FORMATS = ['generic', 'slack', 'teams', 'mattermost'] as const;
export type WebhookFormat = (typeof WEBHOOK_FORMATS)[number];

export const WORKFLOW_OPERATORS = ['eq', 'neq', 'gte', 'lte', 'contains'] as const;
export type WorkflowOperator = (typeof WORKFLOW_OPERATORS)[number];

export const WORKFLOW_OPERATOR_LABEL: Record<WorkflowOperator, string> = {
  eq: 'est égal à',
  neq: 'est différent de',
  gte: 'supérieur ou égal à',
  lte: 'inférieur ou égal à',
  contains: 'contient',
};

export interface WorkflowConditionField {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'enum';
  options?: readonly string[];
  placeholder?: string;
}

export const WORKFLOW_CONDITION_FIELDS: Record<WorkflowTrigger, readonly WorkflowConditionField[]> = {
  vuln_critical_open: [
    { key: 'severity', label: 'Sévérité', type: 'enum', options: ['critique', 'elevee', 'moyenne', 'faible'] },
    { key: 'cvssScore', label: 'Score CVSS', type: 'number', placeholder: '9.0' },
    { key: 'cveId', label: 'Identifiant CVE', type: 'string', placeholder: 'CVE-2026' },
    { key: 'source', label: 'Source', type: 'enum', options: ['pentest', 'scanner', 'dependances', 'bug_bounty', 'audit', 'autre'] },
    { key: 'assetName', label: 'Actif affecté', type: 'string', placeholder: 'Production' },
  ],
  evidence_expiring_15d: [
    { key: 'freshness', label: 'État fraîcheur', type: 'enum', options: ['expiree', 'a_renouveler'] },
    { key: 'type', label: 'Type de preuve', type: 'enum', options: ['capture', 'export', 'attestation', 'rapport', 'pv'] },
    { key: 'recurrence', label: 'Récurrence', type: 'enum', options: ['ponctuelle', 'trimestrielle', 'semestrielle', 'annuelle'] },
    { key: 'daysRemaining', label: 'Jours restants', type: 'number', placeholder: '15' },
    { key: 'title', label: 'Titre', type: 'string', placeholder: 'Sauvegarde' },
  ],
  connector_drift: [
    { key: 'kind', label: 'Type de connecteur', type: 'enum', options: ['http_tls', 'dns_mail', 'github', 'gitlab', 'entra_id', 'aws_iam', 'trivy'] },
    { key: 'lastStatus', label: 'Dernier statut', type: 'enum', options: ['derive', 'erreur'] },
    { key: 'name', label: 'Nom du connecteur', type: 'string', placeholder: 'Production' },
    { key: 'target', label: 'Cible', type: 'string', placeholder: 'https://' },
  ],
  nis2_incident_open: [
    { key: 'severity', label: 'Gravité', type: 'enum', options: ['mineur', 'majeur', 'critique'] },
    { key: 'status', label: 'Statut', type: 'enum', options: ['ouvert', 'qualifie'] },
    { key: 'gdprBreach', label: 'Violation RGPD', type: 'boolean' },
    { key: 'title', label: 'Titre', type: 'string', placeholder: 'Ransomware' },
  ],
  supplier_insufficient: [
    { key: 'tier', label: 'Criticité (Tier)', type: 'enum', options: ['t1', 't2', 't3'] },
    { key: 'contractStatus', label: 'Statut contrat / DPA', type: 'enum', options: ['a_faire', 'en_cours', 'conforme'] },
    { key: 'lastRating', label: 'Dernière évaluation', type: 'enum', options: ['insuffisant', 'a_ameliorer', 'satisfaisant'] },
    { key: 'lastScore', label: 'Score (/100)', type: 'number', placeholder: '50' },
    { key: 'name', label: 'Nom fournisseur', type: 'string', placeholder: 'Cloud' },
  ],
  access_review_revoke: [
    { key: 'decision', label: 'Décision', type: 'enum', options: ['revoquer', 'reduire'] },
    { key: 'isPrivileged', label: 'Compte privilégié', type: 'boolean' },
    { key: 'privilegeLevel', label: 'Niveau de privilège', type: 'string', placeholder: 'Admin' },
    { key: 'accountName', label: 'Nom du compte', type: 'string', placeholder: 'svc-' },
  ],
  ai_system_high_risk_gap: [
    { key: 'riskLevel', label: 'Niveau EU AI Act', type: 'enum', options: ['interdit', 'haut_risque', 'gpai', 'limite'] },
    { key: 'friaDone', label: 'FRIA réalisée', type: 'boolean' },
    { key: 'technicalDocReady', label: 'Doc technique prête', type: 'boolean' },
    { key: 'transparencyNotice', label: 'Notice transparence', type: 'boolean' },
    { key: 'usesPersonalData', label: 'Données personnelles', type: 'boolean' },
    { key: 'domain', label: 'Domaine', type: 'string', placeholder: 'rh_recrutement' },
  ],
  document_review_overdue: [
    { key: 'type', label: 'Type de document', type: 'enum', options: ['pssi', 'politique', 'procedure', 'charte', 'pca_pra', 'fiche_processus', 'autre'] },
    { key: 'classification', label: 'Classification', type: 'enum', options: ['public', 'interne', 'confidentiel', 'restreint'] },
    { key: 'daysOverdue', label: 'Jours de retard', type: 'number', placeholder: '30' },
    { key: 'title', label: 'Titre', type: 'string', placeholder: 'PSSI' },
  ],
};

export const WORKFLOW_STEP_KINDS = [
  'create_action',
  'create_jira_ticket',
  'notify_managers',
  'send_webhook',
] as const;
export type WorkflowStepKind = (typeof WORKFLOW_STEP_KINDS)[number];

export const WORKFLOW_STEP_META: Record<
  WorkflowStepKind,
  { label: string; description: string; badge: string }
> = {
  create_action: {
    label: 'Créer une action dans le Plan d’action',
    description: 'Ouvre automatiquement une action corrective P1/P2/P3 avec échéance calculée et déduplication.',
    badge: 'Plan d’action',
  },
  create_jira_ticket: {
    label: 'Créer un ticket Jira / GitHub / Linear',
    description: 'Crée un ticket dans votre outil de suivi connecté et le rattache automatiquement à l’action.',
    badge: 'Ticketing',
  },
  notify_managers: {
    label: 'Notifier les responsables (RSSI / Direction)',
    description: 'Envoie une notification ciblée dans la cloche Toron des pilotes concernés.',
    badge: 'Notification',
  },
  send_webhook: {
    label: 'Envoyer une alerte Webhook (Slack / Teams / Mattermost)',
    description: 'Transmet une carte enrichie vers votre canal ChatOps ou SIEM.',
    badge: 'Webhook',
  },
};

export interface WorkflowCondition {
  id?: string;
  field: string;
  operator: WorkflowOperator;
  value: string;
}

export interface WorkflowStep {
  id: string;
  kind: WorkflowStepKind;
  label?: string;
  priority?: 'p1' | 'p2' | 'p3';
  dueDays?: number;
  titleTemplate?: string;
  descriptionTemplate?: string;
  provider?: TicketProvider;
  projectKey?: string;
  issueType?: string;
  labels?: string[];
  roles?: string[];
  messageTemplate?: string;
  webhookFormat?: WebhookFormat;
  webhookUrl?: string;
}

export interface WorkflowDefinition {
  version: 1;
  trigger: WorkflowTrigger;
  matchMode: 'all' | 'any';
  conditions: WorkflowCondition[];
  steps: WorkflowStep[];
}

export interface WorkflowBlueprint {
  id: string;
  name: string;
  description: string;
  category: string;
  definition: WorkflowDefinition;
}

function isWorkflowTrigger(v: unknown): v is WorkflowTrigger {
  return typeof v === 'string' && (WORKFLOW_TRIGGERS as readonly string[]).includes(v);
}

function isWorkflowOperator(v: unknown): v is WorkflowOperator {
  return typeof v === 'string' && (WORKFLOW_OPERATORS as readonly string[]).includes(v);
}

function isWorkflowStepKind(v: unknown): v is WorkflowStepKind {
  return typeof v === 'string' && (WORKFLOW_STEP_KINDS as readonly string[]).includes(v);
}

function isTicketProvider(v: unknown): v is TicketProvider {
  return typeof v === 'string' && (TICKET_PROVIDERS as readonly string[]).includes(v);
}

function isWebhookFormat(v: unknown): v is WebhookFormat {
  return typeof v === 'string' && (WEBHOOK_FORMATS as readonly string[]).includes(v);
}

/**
 * Normalise une regle d'automatisation (ancienne regle plate ou nouveau graphe JSON)
 * vers une WorkflowDefinition v1 prete a executer et editer visuellement.
 */
export function normalizeWorkflowDefinition(rule: {
  triggerKind?: string | null;
  actionKind?: string | null;
  webhookFormat?: string | null;
  webhookUrl?: string | null;
  workflowDefinition?: unknown;
}): WorkflowDefinition {
  const fallbackTrigger: WorkflowTrigger = isWorkflowTrigger(rule.triggerKind)
    ? rule.triggerKind
    : 'vuln_critical_open';

  const raw = rule.workflowDefinition;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const rawSteps = Array.isArray(obj.steps) ? obj.steps : [];
    const steps: WorkflowStep[] = [];

    for (let i = 0; i < rawSteps.length; i += 1) {
      const s = rawSteps[i];
      if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
      const so = s as Record<string, unknown>;
      if (!isWorkflowStepKind(so.kind)) continue;
      const step: WorkflowStep = {
        id: typeof so.id === 'string' && so.id.trim() ? so.id.trim() : `step-${i + 1}`,
        kind: so.kind,
      };
      if (typeof so.label === 'string' && so.label.trim()) step.label = so.label.trim();
      if (so.priority === 'p1' || so.priority === 'p2' || so.priority === 'p3') step.priority = so.priority;
      if (typeof so.dueDays === 'number' && Number.isFinite(so.dueDays) && so.dueDays > 0) {
        step.dueDays = Math.min(365, Math.round(so.dueDays));
      }
      if (typeof so.titleTemplate === 'string') step.titleTemplate = so.titleTemplate;
      if (typeof so.descriptionTemplate === 'string') step.descriptionTemplate = so.descriptionTemplate;
      if (isTicketProvider(so.provider)) step.provider = so.provider;
      if (typeof so.projectKey === 'string' && so.projectKey.trim()) step.projectKey = so.projectKey.trim();
      if (typeof so.issueType === 'string' && so.issueType.trim()) step.issueType = so.issueType.trim();
      if (Array.isArray(so.labels)) {
        step.labels = so.labels.map((l) => String(l).trim()).filter(Boolean).slice(0, 12);
      }
      if (Array.isArray(so.roles)) {
        step.roles = so.roles.map((r) => String(r).trim()).filter(Boolean).slice(0, 8);
      }
      if (typeof so.messageTemplate === 'string') step.messageTemplate = so.messageTemplate;
      if (isWebhookFormat(so.webhookFormat)) step.webhookFormat = so.webhookFormat;
      if (typeof so.webhookUrl === 'string') step.webhookUrl = so.webhookUrl;
      steps.push(step);
    }

    if (steps.length > 0) {
      const rawConds = Array.isArray(obj.conditions) ? obj.conditions : [];
      const conditions: WorkflowCondition[] = [];
      for (let i = 0; i < rawConds.length; i += 1) {
        const c = rawConds[i];
        if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
        const co = c as Record<string, unknown>;
        if (typeof co.field !== 'string' || !co.field.trim() || !isWorkflowOperator(co.operator)) continue;
        conditions.push({
          id: typeof co.id === 'string' && co.id.trim() ? co.id.trim() : `cond-${i + 1}`,
          field: co.field.trim(),
          operator: co.operator,
          value: String(co.value ?? ''),
        });
      }
      return {
        version: 1,
        trigger: isWorkflowTrigger(obj.trigger) ? obj.trigger : fallbackTrigger,
        matchMode: obj.matchMode === 'any' ? 'any' : 'all',
        conditions,
        steps,
      };
    }
  }

  // Mise a niveau transparente d'une regle historique (triggerKind + actionKind)
  const legacyStep: WorkflowStep =
    rule.actionKind === 'create_action_p1'
      ? { id: 'step-1', kind: 'create_action', priority: 'p1', dueDays: 7 }
      : rule.actionKind === 'create_action_p2'
        ? { id: 'step-1', kind: 'create_action', priority: 'p2', dueDays: 15 }
        : rule.actionKind === 'create_jira_ticket'
          ? { id: 'step-1', kind: 'create_jira_ticket' }
          : rule.actionKind === 'notify_managers'
            ? { id: 'step-1', kind: 'notify_managers', roles: ['owner', 'direction', 'rssi'] }
            : rule.actionKind === 'send_webhook'
              ? {
                  id: 'step-1',
                  kind: 'send_webhook',
                  webhookFormat: isWebhookFormat(rule.webhookFormat) ? rule.webhookFormat : 'generic',
                  webhookUrl: rule.webhookUrl ?? '',
                }
              : { id: 'step-1', kind: 'create_action', priority: 'p2', dueDays: 15 };

  return {
    version: 1,
    trigger: fallbackTrigger,
    matchMode: 'all',
    conditions: [],
    steps: [legacyStep],
  };
}

function normalizeBoolString(val: string | number | boolean | null | undefined): string {
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  const s = normalizeAsciiLower(String(val ?? '')).trim();
  if (s === 'oui' || s === 'yes' || s === '1' || s === 'true') return 'true';
  if (s === 'non' || s === 'no' || s === '0' || s === 'false') return 'false';
  return s;
}

/** Evalue une liste de conditions de workflow sur les champs d'un element detecte. */
export function evaluateWorkflowConditions(
  itemFields: Record<string, string | number | boolean | null | undefined>,
  conditions: readonly WorkflowCondition[],
  matchMode: 'all' | 'any' = 'all',
): boolean {
  if (conditions.length === 0) return true;

  const evalSingle = (cond: WorkflowCondition): boolean => {
    const raw = itemFields[cond.field];
    const target = cond.value.trim();

    if (cond.operator === 'eq' || cond.operator === 'neq') {
      let equal: boolean;
      if (typeof raw === 'boolean' || /^(true|false|oui|non|yes|no)$/i.test(target)) {
        equal = normalizeBoolString(raw) === normalizeBoolString(target);
      } else if (typeof raw === 'number' && target !== '' && Number.isFinite(Number(target))) {
        equal = raw === Number(target);
      } else {
        equal = normalizeAsciiLower(String(raw ?? '')).trim() === normalizeAsciiLower(target);
      }
      return cond.operator === 'eq' ? equal : !equal;
    }

    if (cond.operator === 'gte' || cond.operator === 'lte') {
      const lhs = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(',', '.'));
      const rhs = Number(target.replace(',', '.'));
      if (!Number.isFinite(lhs) || !Number.isFinite(rhs)) return false;
      return cond.operator === 'gte' ? lhs >= rhs : lhs <= rhs;
    }

    // contains
    const hay = normalizeAsciiLower(String(raw ?? ''));
    const needle = normalizeAsciiLower(target);
    return needle.length > 0 && hay.includes(needle);
  };

  return matchMode === 'any' ? conditions.some(evalSingle) : conditions.every(evalSingle);
}

/** Remplace les jetons {{variable}} dans un modele de titre ou de description de workflow. */
export function renderWorkflowTemplate(
  tpl: string,
  vars: Record<string, string | number | boolean | null | undefined>,
): string {
  return tpl.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const val = vars[key];
    return val === null || val === undefined ? '' : String(val);
  });
}

export const WORKFLOW_BLUEPRINTS: readonly WorkflowBlueprint[] = [
  {
    id: 'bp-vuln-critical-jira',
    name: 'Escalade CVE critique (CVSS >= 9) : Action P1 + Jira + RSSI',
    description: 'Dès qu’une faille critique atteint un score CVSS >= 9, crée une action P1 (+7 j), ouvre un ticket Jira et alerte le RSSI.',
    category: 'Cyber & Vulnérabilités',
    definition: {
      version: 1,
      trigger: 'vuln_critical_open',
      matchMode: 'all',
      conditions: [{ id: 'c1', field: 'cvssScore', operator: 'gte', value: '9' }],
      steps: [
        {
          id: 's1',
          kind: 'create_action',
          label: 'Ouvrir action corrective P1',
          priority: 'p1',
          dueDays: 7,
          titleTemplate: '[CVE Critique] Remédier {{cveId}} : {{title}}',
          descriptionTemplate: 'Vulnérabilité critique détectée (CVSS {{cvssScore}}) sur {{assetName}}.',
        },
        {
          id: 's2',
          kind: 'create_jira_ticket',
          label: 'Créer ticket DevSecOps',
          issueType: 'Bug',
          labels: ['toron', 'securite', 'cve-critique'],
        },
        {
          id: 's3',
          kind: 'notify_managers',
          label: 'Notifier RSSI & Direction',
          roles: ['owner', 'direction', 'rssi'],
        },
      ],
    },
  },
  {
    id: 'bp-nis2-crisis-chain',
    name: 'Chaîne de crise Incident NIS 2 : Action P1 + Ticket + Direction',
    description: 'Orchestre la réponse réglementaire ANSSI 24 h / 72 h sur tout incident critique qualifié NIS 2.',
    category: 'Incidents & NIS 2',
    definition: {
      version: 1,
      trigger: 'nis2_incident_open',
      matchMode: 'all',
      conditions: [{ id: 'c1', field: 'severity', operator: 'eq', value: 'critique' }],
      steps: [
        {
          id: 's1',
          kind: 'create_action',
          label: 'Créer suivi ANSSI 24 h (P1)',
          priority: 'p1',
          dueDays: 1,
          titleTemplate: '[NIS 2] Alerte précoce 24h : {{title}}',
          descriptionTemplate: 'Incident NIS 2 critique ouvert. Vérifier les notifications 24 h, 72 h et J+30.',
        },
        {
          id: 's2',
          kind: 'create_jira_ticket',
          label: 'Ouvrir ticket de crise',
          issueType: 'Incident',
          labels: ['toron', 'nis2', 'crise'],
        },
        {
          id: 's3',
          kind: 'notify_managers',
          label: 'Escalader à la Direction',
          roles: ['owner', 'direction', 'rssi'],
        },
      ],
    },
  },
  {
    id: 'bp-evidence-expiry-renewal',
    name: 'Renouvellement preuves expirant sous 15 jours',
    description: 'Anticipe les audits en planifiant le renouvellement des preuves expirées ou imminentes et en prévenant les pilotes.',
    category: 'Conformité & Preuves',
    definition: {
      version: 1,
      trigger: 'evidence_expiring_15d',
      matchMode: 'all',
      conditions: [],
      steps: [
        {
          id: 's1',
          kind: 'create_action',
          label: 'Planifier renouvellement P2 (+10 j)',
          priority: 'p2',
          dueDays: 10,
          titleTemplate: '[Preuve] Renouveler : {{title}}',
        },
        {
          id: 's2',
          kind: 'notify_managers',
          label: 'Notifier les responsables',
          roles: ['owner', 'rssi', 'resp_qualite'],
        },
      ],
    },
  },
  {
    id: 'bp-connector-drift-secops',
    name: 'Dérive connecteur continu -> Action P1 + Ticket IT',
    description: 'Transforme immédiatement toute dérive détectée (TLS, SPF/DMARC, GitHub, Entra ID) en remédiation traçable.',
    category: 'Surveillance continue',
    definition: {
      version: 1,
      trigger: 'connector_drift',
      matchMode: 'all',
      conditions: [{ id: 'c1', field: 'lastStatus', operator: 'eq', value: 'derive' }],
      steps: [
        {
          id: 's1',
          kind: 'create_action',
          label: 'Ouvrir action corrective P1 (+5 j)',
          priority: 'p1',
          dueDays: 5,
          titleTemplate: '[Dérive] Corriger sonde {{name}} ({{target}})',
        },
        {
          id: 's2',
          kind: 'create_jira_ticket',
          label: 'Synchroniser ticket IT/SecOps',
          issueType: 'Task',
          labels: ['toron', 'drift', 'secops'],
        },
      ],
    },
  },
  {
    id: 'bp-uar-privileged-revoke',
    name: 'Révocation compte privilégié UAR -> Action P1 + Ticket IAM + RSSI',
    description: 'Garantit sous 72 h la révocation de tout compte administrateur ou privilégié rejeté en revue d’accès.',
    category: 'Identités & UAR',
    definition: {
      version: 1,
      trigger: 'access_review_revoke',
      matchMode: 'all',
      conditions: [{ id: 'c1', field: 'isPrivileged', operator: 'eq', value: 'true' }],
      steps: [
        {
          id: 's1',
          kind: 'create_action',
          label: 'Action révocation P1 (+3 j)',
          priority: 'p1',
          dueDays: 3,
          titleTemplate: '[UAR] Révoquer accès privilégié : {{accountName}}',
        },
        {
          id: 's2',
          kind: 'create_jira_ticket',
          label: 'Ouvrir ticket IAM',
          issueType: 'Task',
          labels: ['toron', 'iam', 'uar'],
        },
        {
          id: 's3',
          kind: 'notify_managers',
          label: 'Alerter le RSSI',
          roles: ['owner', 'rssi'],
        },
      ],
    },
  },
  {
    id: 'bp-ai-act-high-risk-gap',
    name: 'Écart EU AI Act Haut Risque -> Action P1 + Notification Direction',
    description: 'Déclenche un plan de mise en conformité dès qu’un système IA haut risque manque de FRIA ou documentation Annexe IV.',
    category: 'Gouvernance IA',
    definition: {
      version: 1,
      trigger: 'ai_system_high_risk_gap',
      matchMode: 'all',
      conditions: [{ id: 'c1', field: 'riskLevel', operator: 'eq', value: 'haut_risque' }],
      steps: [
        {
          id: 's1',
          kind: 'create_action',
          label: 'Action conformité AI Act P1 (+14 j)',
          priority: 'p1',
          dueDays: 14,
          titleTemplate: '[EU AI Act] Compléter exigences Annexe III : {{name}}',
        },
        {
          id: 's2',
          kind: 'notify_managers',
          label: 'Prévenir Direction & RSSI',
          roles: ['owner', 'direction', 'rssi'],
        },
      ],
    },
  },
  {
    id: 'bp-doc-review-overdue',
    name: 'Revue documentaire échue (PSSI / Politiques) -> Action P2 + Rappel',
    description: 'Maintient le SMSI prêt pour l’audit ISO 27001 / ISO 9001 en relançant automatiquement les documents expirés.',
    category: 'Documentation SMSI',
    definition: {
      version: 1,
      trigger: 'document_review_overdue',
      matchMode: 'all',
      conditions: [{ id: 'c1', field: 'daysOverdue', operator: 'gte', value: '1' }],
      steps: [
        {
          id: 's1',
          kind: 'create_action',
          label: 'Planifier revue documentaire P2 (+15 j)',
          priority: 'p2',
          dueDays: 15,
          titleTemplate: '[SMSI] Réviser le document : {{title}}',
        },
        {
          id: 's2',
          kind: 'notify_managers',
          label: 'Notifier RSSI & Qualité',
          roles: ['owner', 'rssi', 'resp_qualite'],
        },
      ],
    },
  },
];

export const STARTER_AUTOMATION_RULES: readonly {
  name: string;
  triggerKind: AutomationTrigger;
  actionKind: AutomationAction;
}[] = [
  { name: 'Escalade P1 automatique sur vulnérabilité critique', triggerKind: 'vuln_critical_open', actionKind: 'create_action_p1' },
  { name: 'Relance automatique des preuves expirant sous 15 jours', triggerKind: 'evidence_expiring_15d', actionKind: 'create_action_p2' },
  { name: 'Alerte immédiate sur dérive d’un connecteur continu', triggerKind: 'connector_drift', actionKind: 'notify_managers' },
  { name: 'Suivi P1 sur incident important NIS 2', triggerKind: 'nis2_incident_open', actionKind: 'create_action_p1' },
  { name: 'Action de révocation automatique après revue d’accès (UAR)', triggerKind: 'access_review_revoke', actionKind: 'create_action_p1' },
];

export function formatAutomationWebhookPayload(
  format: WebhookFormat,
  input: {
    tenantName: string;
    ruleName: string;
    summary: string;
    items: readonly string[];
    appUrl: string;
  },
): Record<string, unknown> {
  const bullets = input.items.slice(0, 8).map((x) => `• ${x}`).join('\n');
  if (format === 'slack') {
    return {
      text: `[Toron · ${input.tenantName}] ${input.ruleName} : ${input.summary}`,
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: `Toron · ${input.ruleName}` } },
        { type: 'section', text: { type: 'mrkdwn', text: `*${input.tenantName}* : ${input.summary}\n${bullets}` } },
        { type: 'context', elements: [{ type: 'mrkdwn', text: `<${input.appUrl}|Ouvrir dans Toron>` }] },
      ],
    };
  }
  if (format === 'teams') {
    return {
      '@type': 'MessageCard',
      '@context': 'https://schema.org/extensions',
      themeColor: 'D8FF3E',
      summary: `[Toron] ${input.ruleName}`,
      title: `Toron · ${input.ruleName} (${input.tenantName})`,
      text: `${input.summary}\n\n${bullets}`,
      potentialAction: [
        { '@type': 'OpenUri', name: 'Ouvrir Toron', targets: [{ os: 'default', uri: input.appUrl }] },
      ],
    };
  }
  if (format === 'mattermost') {
    return {
      username: 'Toron GRC',
      text: `#### ${input.ruleName} (${input.tenantName})\n${input.summary}\n${bullets}\n[Ouvrir dans Toron](${input.appUrl})`,
    };
  }
  return {
    source: 'toron',
    tenant: input.tenantName,
    rule: input.ruleName,
    summary: input.summary,
    items: input.items.slice(0, 20),
    url: input.appUrl,
    timestamp: new Date().toISOString(),
  };
}

// ── 6. Synchronisation d'Actifs CMDB & Parseurs IaC ─────────────────────

export const ASSET_SYNC_KINDS = [
  'github_repos',
  'gitlab_projects',
  'entra_apps',
  'cloudflare_dns',
  'cmdb_rest',
  'ct_subdomains',
  'iac_import',
] as const;
export type AssetSyncKind = (typeof ASSET_SYNC_KINDS)[number];

export interface AssetSyncMeta {
  label: string;
  description: string;
  targetLabel: string;
  targetPlaceholder: string;
  requiresSecret: boolean;
  secretLabel?: string;
  categoryHint: AssetCategory;
}

export const ASSET_SYNC_META: Record<AssetSyncKind, AssetSyncMeta> = {
  github_repos: {
    label: 'Dépôts GitHub',
    description: 'Découvre les dépôts d’une organisation ou d’un compte GitHub (publics ou privés avec PAT).',
    targetLabel: 'Organisation ou utilisateur GitHub',
    targetPlaceholder: 'acme-corp',
    requiresSecret: false,
    secretLabel: 'Personal Access Token GitHub (optionnel pour dépôts publics)',
    categoryHint: 'logiciel',
  },
  gitlab_projects: {
    label: 'Projets GitLab',
    description: 'Importe les projets d’un groupe GitLab SaaS ou auto-hébergé.',
    targetLabel: 'URL API GitLab ou chemin de groupe',
    targetPlaceholder: 'https://gitlab.com/api/v4/groups/acme/projects',
    requiresSecret: true,
    secretLabel: 'Jeton d’accès GitLab (read_api)',
    categoryHint: 'logiciel',
  },
  entra_apps: {
    label: 'Applications Microsoft Entra ID',
    description: 'Recense les applications d’entreprise déclarées dans votre annuaire Microsoft Entra ID.',
    targetLabel: 'Tenant ID ou domaine Entra ID',
    targetPlaceholder: 'acme.onmicrosoft.com',
    requiresSecret: true,
    secretLabel: 'Jeton Graph API (Application.Read.All)',
    categoryHint: 'logiciel',
  },
  cloudflare_dns: {
    label: 'Zones & DNS Cloudflare',
    description: 'Cartographie automatiquement les sous-domaines et points d’entrée exposés sur Cloudflare.',
    targetLabel: 'Zone ID Cloudflare',
    targetPlaceholder: '023e105f4ecef8ad9ca31a8372d0c353',
    requiresSecret: true,
    secretLabel: 'Jeton API Cloudflare (DNS:Read)',
    categoryHint: 'flux',
  },
  cmdb_rest: {
    label: 'API CMDB REST / JSON (GLPI, ServiceNow, NetBox, iTop)',
    description: 'Interroge un endpoint REST JSON et mappe automatiquement les actifs dans Toron.',
    targetLabel: 'URL de l’endpoint CMDB JSON',
    targetPlaceholder: 'https://cmdb.entreprise.fr/api/v1/assets',
    requiresSecret: false,
    secretLabel: 'Jeton Bearer ou clé API (optionnel)',
    categoryHint: 'materiel',
  },
  ct_subdomains: {
    label: 'Surface d’attaque DNS (Certificate Transparency)',
    description: 'Découvre sans aucun secret les sous-domaines publics émis pour votre domaine via crt.sh.',
    targetLabel: 'Nom de domaine racine',
    targetPlaceholder: 'entreprise.fr',
    requiresSecret: false,
    categoryHint: 'flux',
  },
  iac_import: {
    label: 'Import Infrastructure as Code (Docker Compose / K8s / Terraform)',
    description: 'Analyse un manifeste Docker Compose, Kubernetes YAML ou Terraform State JSON.',
    targetLabel: 'Nom du dépôt ou environnement IaC',
    targetPlaceholder: 'prod-k8s-eu-west',
    requiresSecret: false,
    categoryHint: 'logiciel',
  },
};

export interface DiscoveredAsset {
  externalId: string;
  name: string;
  category: AssetCategory;
  description: string | null;
  dicp: Dicp;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface CmdbFieldMapping {
  itemsPath?: string;
  idField?: string;
  nameField?: string;
  categoryField?: string;
  descriptionField?: string;
  criticalityField?: string;
}

function clampDicp(n: number): number {
  return Math.min(4, Math.max(1, Math.round(n)));
}

/**
 * Deduit automatiquement la categorie Toron (materiel, logiciel, donnees, flux)
 * et une cotation DICP initiale (1 a 4) a partir du nom et des indices techniques d'un actif.
 */
export function inferAssetCategoryAndCriticality(
  name: string,
  hint = '',
): { category: AssetCategory; dicp: Dicp } {
  const text = normalizeAsciiLower(`${name} ${hint}`);

  let category: AssetCategory = 'logiciel';
  let d = 2;
  let i = 2;
  let c = 2;
  let p = 2;

  if (
    /(postgres|postgresql|mysql|mariadb|mongo|mongodb|redis|elastic|opensearch|clickhouse|cassandra|sqlite|mssql|oracle|rds|dynamodb|cosmos|sql|database|bdd|db\b|s3|bucket|storage|blob|minio|backup|sauvegarde|vault|secret|kms|pvc|persistentvolume|statefulset|datalake|warehouse|donnee|data\b)/i.test(
      text,
    )
  ) {
    category = 'donnees';
    d = 3;
    i = 3;
    c = 3;
    p = 3;
  } else if (
    /(ingress|gateway|nginx|traefik|caddy|haproxy|envoy|loadbalancer|alb|nlb|elb|firewall|waf|vpn|wireguard|dns|cloudflare|cdn|route53|subdomain|proxy|kafka|rabbitmq|nats|pubsub|sqs|sns|webhook|mqtt|flux|network|vpc|subnet|cert)/i.test(
      text,
    )
  ) {
    category = 'flux';
    d = 3;
    i = 3;
    c = 2;
    p = 2;
  } else if (
    /(server|serveur|ec2|vm\b|instance|compute|node|host|hypervisor|esxi|proxmox|baremetal|workstation|laptop|poste|switch|router|routeur|nas|san|disk|ebs|hardware|materiel|cluster|eks|aks|gke)/i.test(
      text,
    )
  ) {
    category = 'materiel';
    d = 3;
    i = 2;
    c = 2;
    p = 2;
  }

  const isCriticalContext =
    /(prod|production|auth|sso|oidc|iam|keycloak|entra|idp|vault|kms|payment|paiement|billing|factur|stripe|core|erp|crm|patient|sante|health|siem|edr|ad\b|ldap|payroll|paie|secret|master|primary)/i.test(
      text,
    );
  const isNonProd = /(dev\b|devel|test\b|testing|staging|sandbox|demo|local|mock|example|preview|qa\b)/i.test(text);

  if (isCriticalContext && !isNonProd) {
    d = clampDicp(Math.max(d, 3) + (/(prod|auth|iam|vault|core|payment|primary)/i.test(text) ? 1 : 0));
    i = clampDicp(Math.max(i, 3) + (/(auth|vault|kms|payment|db|postgres|sql|erp)/i.test(text) ? 1 : 0));
    c = clampDicp(Math.max(c, 3) + (/(auth|vault|kms|secret|patient|payroll|payment|db|postgres|s3)/i.test(text) ? 1 : 0));
    p = clampDicp(Math.max(p, 3));
  } else if (isNonProd) {
    d = Math.min(d, 2);
    i = Math.min(i, 2);
    c = Math.min(c, 2);
    p = Math.min(p, 1);
  }

  return {
    category,
    dicp: { d: clampDicp(d), i: clampDicp(i), c: clampDicp(c), p: clampDicp(p) },
  };
}

function stripYamlScalar(raw: string): string {
  const withoutComment = raw.replace(/\s+#.*$/, '').trim();
  if (
    (withoutComment.startsWith('"') && withoutComment.endsWith('"')) ||
    (withoutComment.startsWith("'") && withoutComment.endsWith("'"))
  ) {
    return withoutComment.slice(1, -1).trim();
  }
  return withoutComment;
}

/** Parseur zero-dependance pour les fichiers docker-compose.yml / compose.yaml. */
export function parseDockerComposeAssets(yamlText: string): DiscoveredAsset[] {
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n');
  let inServices = false;
  let servicesIndent = -1;
  let serviceKeyIndent = -1;

  interface ComposeSvc {
    name: string;
    image?: string;
    containerName?: string;
    ports: string[];
    volumes: string[];
  }

  const services: ComposeSvc[] = [];
  let current: ComposeSvc | null = null;
  let subSection: 'ports' | 'volumes' | null = null;
  let subIndent = -1;

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const trimmed = rawLine.trim();

    if (!inServices) {
      if (/^services\s*:\s*(#.*)?$/.test(trimmed)) {
        inServices = true;
        servicesIndent = indent;
        serviceKeyIndent = -1;
      }
      continue;
    }

    if (indent <= servicesIndent) {
      inServices = false;
      current = null;
      subSection = null;
      continue;
    }

    if (serviceKeyIndent === -1) {
      serviceKeyIndent = indent;
    }

    if (indent === serviceKeyIndent && /^[A-Za-z0-9_.-]+\s*:/.test(trimmed)) {
      const svcName = trimmed.slice(0, trimmed.indexOf(':')).trim();
      current = { name: svcName, ports: [], volumes: [] };
      services.push(current);
      subSection = null;
      subIndent = -1;
      continue;
    }

    if (!current) continue;

    if (subSection && indent > subIndent && trimmed.startsWith('- ')) {
      const val = stripYamlScalar(trimmed.slice(2));
      if (val) {
        if (subSection === 'ports') current.ports.push(val);
        else current.volumes.push(val);
      }
      continue;
    }

    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:(.*)$/.exec(trimmed);
    if (kvMatch) {
      const key = kvMatch[1]!;
      const val = stripYamlScalar(kvMatch[2] ?? '');
      subSection = null;
      if (key === 'image' && val) current.image = val;
      else if (key === 'container_name' && val) current.containerName = val;
      else if (key === 'ports') {
        subSection = 'ports';
        subIndent = indent;
      } else if (key === 'volumes') {
        subSection = 'volumes';
        subIndent = indent;
      }
    }
  }

  const seen = new Set<string>();
  const assets: DiscoveredAsset[] = [];
  for (const svc of services) {
    const key = svc.name.toLowerCase();
    if (!svc.name || seen.has(key)) continue;
    seen.add(key);

    const hint = [svc.image ?? '', svc.ports.join(' '), svc.volumes.join(' ')].join(' ');
    const inferred = inferAssetCategoryAndCriticality(svc.name, hint);
    const descParts = [
      'Service Docker Compose',
      svc.image ? `Image : ${svc.image}` : null,
      svc.containerName ? `Conteneur : ${svc.containerName}` : null,
      svc.ports.length > 0 ? `Ports : ${svc.ports.slice(0, 4).join(', ')}` : null,
      svc.volumes.length > 0 ? `Volumes : ${svc.volumes.length}` : null,
    ].filter(Boolean);

    assets.push({
      externalId: `compose:${svc.name}`,
      name: (svc.containerName || svc.name).slice(0, 200),
      category: inferred.category,
      description: descParts.join(' | ').slice(0, 1000),
      dicp: inferred.dicp,
      metadata: {
        source: 'docker-compose',
        service: svc.name,
        image: svc.image ?? null,
      },
    });
  }
  return assets;
}

/** Parseur zero-dependance multi-documents (---) pour manifestes Kubernetes YAML. */
export function parseKubernetesYamlAssets(yamlText: string): DiscoveredAsset[] {
  const docs = yamlText.replace(/\r\n/g, '\n').split(/^---\s*$/m);
  const assets: DiscoveredAsset[] = [];
  const seen = new Set<string>();

  for (const doc of docs) {
    const lines = doc.split('\n');
    let kind = '';
    let metaName = '';
    let namespace = 'default';
    let inMetadata = false;
    let metaIndent = -1;
    const images: string[] = [];
    const hosts: string[] = [];

    for (const rawLine of lines) {
      if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
      const indent = rawLine.length - rawLine.trimStart().length;
      const trimmed = rawLine.trim();

      if (indent === 0) {
        inMetadata = false;
        const m = /^([A-Za-z0-9_.-]+)\s*:(.*)$/.exec(trimmed);
        if (m) {
          const k = m[1]!;
          const v = stripYamlScalar(m[2] ?? '');
          if (k === 'kind' && v) kind = v;
          else if (k === 'metadata') {
            inMetadata = true;
            metaIndent = indent;
          }
        }
        continue;
      }

      if (inMetadata && indent > metaIndent) {
        if (indent <= metaIndent + 4) {
          const m = /^(name|namespace)\s*:(.*)$/.exec(trimmed);
          if (m) {
            const v = stripYamlScalar(m[2] ?? '');
            if (m[1] === 'name' && v && !metaName) metaName = v;
            else if (m[1] === 'namespace' && v) namespace = v;
          }
        }
      }

      const imgMatch = /^-?\s*image\s*:\s*(.+)$/.exec(trimmed);
      if (imgMatch) {
        const img = stripYamlScalar(imgMatch[1]!);
        if (img && !images.includes(img)) images.push(img);
      }
      const hostMatch = /^-?\s*host\s*:\s*(.+)$/.exec(trimmed);
      if (hostMatch) {
        const host = stripYamlScalar(hostMatch[1]!);
        if (host && !hosts.includes(host)) hosts.push(host);
      }
    }

    if (!kind || !metaName) continue;
    const extId = `k8s:${namespace}:${kind.toLowerCase()}:${metaName}`;
    if (seen.has(extId)) continue;
    seen.add(extId);

    const kindLower = kind.toLowerCase();
    const kindHint =
      kindLower === 'ingress' || kindLower === 'service' || kindLower === 'networkpolicy'
        ? 'ingress flux network'
        : kindLower === 'persistentvolumeclaim' || kindLower === 'secret' || kindLower === 'statefulset'
          ? 'storage persistentvolume statefulset data'
          : kindLower === 'node'
            ? 'node hardware server'
            : 'application software';

    const inferred = inferAssetCategoryAndCriticality(
      `${metaName} ${namespace}`,
      `${kind} ${kindHint} ${images.join(' ')} ${hosts.join(' ')}`,
    );

    const descParts = [
      `Kubernetes ${kind} (ns: ${namespace})`,
      images.length > 0 ? `Images : ${images.slice(0, 3).join(', ')}` : null,
      hosts.length > 0 ? `Hôtes : ${hosts.slice(0, 3).join(', ')}` : null,
    ].filter(Boolean);

    assets.push({
      externalId: extId.slice(0, 240),
      name: `${metaName} (${kind})`.slice(0, 200),
      category: inferred.category,
      description: descParts.join(' | ').slice(0, 1000),
      dicp: inferred.dicp,
      metadata: {
        source: 'kubernetes',
        kind,
        namespace,
        resourceName: metaName,
      },
    });
  }

  return assets;
}

/** Parseur pour Terraform State JSON (v3/v4) et Terraform Plan JSON. */
export function parseTerraformStateAssets(jsonText: string): DiscoveredAsset[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const root = parsed as Record<string, unknown>;

  const rawResources: Record<string, unknown>[] = [];
  if (Array.isArray(root.resources)) {
    for (const r of root.resources) {
      if (r && typeof r === 'object') rawResources.push(r as Record<string, unknown>);
    }
  } else if (
    root.planned_values &&
    typeof root.planned_values === 'object' &&
    (root.planned_values as Record<string, unknown>).root_module &&
    typeof (root.planned_values as Record<string, unknown>).root_module === 'object'
  ) {
    const rm = (root.planned_values as Record<string, unknown>).root_module as Record<string, unknown>;
    if (Array.isArray(rm.resources)) {
      for (const r of rm.resources) {
        if (r && typeof r === 'object') rawResources.push(r as Record<string, unknown>);
      }
    }
  }

  const assets: DiscoveredAsset[] = [];
  const seen = new Set<string>();

  for (const res of rawResources) {
    if (res.mode === 'data') continue;
    const type = typeof res.type === 'string' ? res.type.trim() : '';
    const resName = typeof res.name === 'string' ? res.name.trim() : '';
    const provider = typeof res.provider === 'string' ? res.provider : '';
    if (!type || !resName) continue;

    const instances = Array.isArray(res.instances) && res.instances.length > 0
      ? res.instances
      : [{ attributes: (res.values && typeof res.values === 'object' ? res.values : {}) }];

    instances.forEach((inst, idx) => {
      const io = inst && typeof inst === 'object' ? (inst as Record<string, unknown>) : {};
      const attrs = io.attributes && typeof io.attributes === 'object' ? (io.attributes as Record<string, unknown>) : {};

      const attrName =
        (typeof attrs.name === 'string' && attrs.name.trim()) ||
        (typeof attrs.bucket === 'string' && attrs.bucket.trim()) ||
        (typeof attrs.identifier === 'string' && attrs.identifier.trim()) ||
        (typeof attrs.dns_name === 'string' && attrs.dns_name.trim()) ||
        (typeof attrs.fqdn === 'string' && attrs.fqdn.trim()) ||
        (typeof attrs.id === 'string' && attrs.id.trim()) ||
        resName;

      const extId = `tf:${type}.${resName}${instances.length > 1 ? `[${idx}]` : ''}`;
      if (seen.has(extId)) return;
      seen.add(extId);

      const engine = typeof attrs.engine === 'string' ? attrs.engine : '';
      const instanceType = typeof attrs.instance_type === 'string' ? attrs.instance_type : '';
      const region = typeof attrs.region === 'string' ? attrs.region : typeof attrs.location === 'string' ? attrs.location : '';
      const inferred = inferAssetCategoryAndCriticality(attrName, `${type} ${provider} ${engine} ${instanceType}`);

      const descParts = [
        `Terraform ${type}`,
        engine ? `Moteur : ${engine}` : null,
        instanceType ? `Taille : ${instanceType}` : null,
        region ? `Région : ${region}` : null,
        typeof attrs.id === 'string' && attrs.id !== attrName ? `ID : ${attrs.id}` : null,
      ].filter(Boolean);

      assets.push({
        externalId: extId.slice(0, 240),
        name: attrName.slice(0, 200),
        category: inferred.category,
        description: descParts.join(' | ').slice(0, 1000),
        dicp: inferred.dicp,
        metadata: {
          source: 'terraform',
          resourceType: type,
          resourceName: resName,
          region: region || null,
        },
      });
    });
  }

  return assets;
}

function readDotPath(obj: unknown, path?: string): unknown {
  if (!path) return undefined;
  const parts = path.split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    // Propriétés propres uniquement : un chemin saisi ne remonte jamais au prototype.
    cur = Object.getOwnPropertyDescriptor(cur, part)?.value;
  }
  return cur;
}

function pickFirstString(obj: Record<string, unknown>, candidates: readonly (string | undefined)[]): string {
  for (const key of candidates) {
    if (!key) continue;
    const val = key.includes('.') ? readDotPath(obj, key) : obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function mapExplicitCategory(raw: string): AssetCategory | null {
  const low = normalizeAsciiLower(raw).trim();
  if (!low) return null;
  if (low === 'materiel' || low === 'hardware' || low === 'server' || low === 'vm') return 'materiel';
  if (low === 'logiciel' || low === 'software' || low === 'application' || low === 'app' || low === 'saas') return 'logiciel';
  if (low === 'donnees' || low === 'data' || low === 'database' || low === 'storage') return 'donnees';
  if (low === 'flux' || low === 'flow' || low === 'network' || low === 'dns' || low === 'api') return 'flux';
  return null;
}

function applyCriticalityOverride(dicp: Dicp, rawCrit: string): Dicp {
  const low = normalizeAsciiLower(rawCrit).trim();
  if (!low) return dicp;
  const num = Number(low);
  if (Number.isInteger(num) && num >= 1 && num <= 4) {
    return { d: num, i: num, c: num, p: num };
  }
  if (/(critique|critical|t0|p0|tier 0|tier0|very high|tres eleve)/i.test(low)) {
    return { d: 4, i: 4, c: 4, p: 4 };
  }
  if (/(eleve|high|t1|p1|tier 1|tier1|important)/i.test(low)) {
    return { d: 3, i: 3, c: 3, p: 3 };
  }
  if (/(moyen|medium|moderate|t2|p2|tier 2)/i.test(low)) {
    return { d: 2, i: 2, c: 2, p: 2 };
  }
  if (/(faible|low|t3|p3|tier 3|minimal)/i.test(low)) {
    return { d: 1, i: 1, c: 1, p: 1 };
  }
  return dicp;
}

/** Parseur generique CMDB REST JSON (ServiceNow, GLPI, NetBox, iTop, exports JSON personnalises). */
export function parseGenericCmdbJson(jsonData: unknown, mapping?: CmdbFieldMapping): DiscoveredAsset[] {
  let root: unknown = jsonData;
  if (typeof jsonData === 'string') {
    try {
      root = JSON.parse(jsonData);
    } catch {
      return [];
    }
  }

  let list: unknown[] = [];
  if (Array.isArray(root)) {
    list = root;
  } else if (root && typeof root === 'object') {
    const mapped = mapping?.itemsPath ? readDotPath(root, mapping.itemsPath) : undefined;
    if (Array.isArray(mapped)) {
      list = mapped;
    } else {
      const obj = root as Record<string, unknown>;
      for (const candidate of ['items', 'assets', 'results', 'data', 'records', 'resources', 'result', 'value']) {
        if (Array.isArray(obj[candidate])) {
          list = obj[candidate] as unknown[];
          break;
        }
      }
    }
  }

  const assets: DiscoveredAsset[] = [];
  const seen = new Set<string>();

  for (let idx = 0; idx < list.length; idx += 1) {
    const entry = list[idx];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;

    const name = pickFirstString(obj, [
      mapping?.nameField,
      'name',
      'hostname',
      'fqdn',
      'displayName',
      'display_name',
      'title',
      'label',
      'ci_name',
    ]);
    if (!name) continue;

    const rawId = pickFirstString(obj, [
      mapping?.idField,
      'external_id',
      'externalId',
      'id',
      'sys_id',
      'uid',
      'uuid',
      'arn',
      'serial',
      'asset_tag',
    ]);
    const extId = rawId ? `cmdb:${rawId}` : `cmdb:name:${normalizeAsciiLower(name)}`;
    if (seen.has(extId)) continue;
    seen.add(extId);

    const rawCat = pickFirstString(obj, [
      mapping?.categoryField,
      'category',
      'type',
      'class',
      'sys_class_name',
      'kind',
      'device_type',
    ]);
    const rawDesc = pickFirstString(obj, [
      mapping?.descriptionField,
      'description',
      'short_description',
      'summary',
      'notes',
      'comment',
      'os',
    ]);
    const rawEnv = pickFirstString(obj, ['environment', 'env', 'stage']);
    const rawCrit = pickFirstString(obj, [
      mapping?.criticalityField,
      'criticality',
      'sensitivity',
      'tier',
      'importance',
      'priority',
    ]);

    const inferred = inferAssetCategoryAndCriticality(name, `${rawCat} ${rawDesc} ${rawEnv}`);
    const category = mapExplicitCategory(rawCat) ?? inferred.category;
    const dicp = applyCriticalityOverride(inferred.dicp, rawCrit);

    const descParts = [
      rawDesc || null,
      rawCat && !rawDesc.toLowerCase().includes(rawCat.toLowerCase()) ? `Type : ${rawCat}` : null,
      rawEnv ? `Environnement : ${rawEnv}` : null,
    ].filter(Boolean);

    assets.push({
      externalId: extId.slice(0, 240),
      name: name.slice(0, 200),
      category,
      description: descParts.length > 0 ? descParts.join(' | ').slice(0, 1000) : null,
      dicp,
      metadata: {
        source: 'cmdb_rest',
        rawCategory: rawCat || null,
        environment: rawEnv || null,
      },
    });
  }

  return assets;
}
