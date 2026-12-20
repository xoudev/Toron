// ── 1. Moteur RAG Souverain & Base de Documentation Toron (Tori) ────────

export type RagSourceType =
  | 'doc_app'
  | 'document'
  | 'risk'
  | 'control'
  | 'evidence'
  | 'action'
  | 'vulnerability'
  | 'supplier'
  | 'incident'
  | 'ai_system'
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
}

const STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'et', 'ou', 'en', 'au', 'aux', 'pour', 'par', 'sur', 'dans',
  'avec', 'sans', 'est', 'sont', 'etre', 'avoir', 'vous', 'votre', 'vos', 'nous', 'notre', 'nos', 'je', 'tu', 'il', 'elle',
  'que', 'qui', 'quoi', 'comment', 'pourquoi', 'quand', 'quel', 'quelle', 'quels', 'quelles', 'mon', 'ma', 'mes', 'ce',
  'cet', 'cette', 'ces', 'tout', 'tous', 'toute', 'toutes', 'plus', 'moins', 'fait', 'faire', 'peut', 'peux', 'faut',
  'the', 'a', 'an', 'of', 'to', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'is', 'are', 'be', 'do', 'does', 'how',
  'what', 'which', 'that', 'this', 'have', 'has', 'can', 'my', 'our', 'your', 'and', 'or', 'not',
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

export function tokenizeRag(raw: string): string[] {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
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

/**
 * Moteur de recherche hybride BM25 + similarité cosinus optionnelle + boost exact sur les codes
 * de référence (`DOC-113`, `RSK-085`, `FRN-193`) et sur la route courante de l'utilisateur.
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
  const qTokens = tokenizeRag(query);
  if (qTokens.length === 0 || corpus.length === 0) return [];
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

    // Boost exact sur le code de référence (ex. DOC-113, RSK-085)
    if (chunk.refCode && qLower.includes(chunk.refCode.toLowerCase())) {
      score += 10;
    }
    // Léger boost contextuel si le chunk concerne l'écran ouvert
    if (opts.currentRoute && chunk.routeHint && opts.currentRoute.includes(chunk.routeHint) && score > 0) {
      score *= 1.18;
    }
    // Hybridation sémantique si des vecteurs Ollama sont fournis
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
        snippet: chunk.content.length > 260 ? `${chunk.content.slice(0, 257).trim()}…` : chunk.content,
      });
    }
  }

  scored.sort((aHit, bHit) => bHit.score - aHit.score);
  return scored.slice(0, topK);
}

/** Validation anti-SSRF pour l'URL du moteur IA local (autorise loopback + LAN privé, bloque métadonnées cloud). */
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

/** Base documentaire complète intégrée de Toron (toujours indexée dans le RAG de Tori). */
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
        'Toron est une plateforme GRC / SMSI / QMS 100 % auto-hébergée avec isolation PostgreSQL RLS. La navigation regroupe 5 domaines : Pilotage (Tableau de bord, Mon travail, Analytique 12 mois, Calendrier, Rapport direction, Plan d’action), Conformité & Preuves (Référentiels, Contrôles, Documents, Preuves, Audits & PBC, Revues d’accès, Obligations, Traitements RGPD, Systèmes IA), Risques & Cyber (Risques, EBIOS RM, Vulnérabilités, Incidents, Continuité, Actifs), Tiers & Confiance (Fournisseurs, Questionnaires, Trust Center) et Qualité & Système (Processus, Non-conformités, Satisfaction, Sensibilisation, Revue de direction, Connecteurs, Automatisations, Import Excel, Paramètres).',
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
      title: 'Connecteurs continus (HTTPS/TLS, DNS, GitHub, GitLab, Entra ID, Trivy)',
      href: `${base}/connecteurs`,
      routeHint: '/connecteurs',
      content:
        'Les Connecteurs continus automatisent la collecte de preuves techniques. Démarrez sans aucun secret avec HTTPS/TLS (contrôle HSTS, CSP, X-Frame-Options) ou DNS Messagerie (SPF et DMARC). Pour GitHub ou GitLab, créez un jeton d’accès en lecture seule (chiffré AES-256-GCM en base). Chaque exécution détecte les dérives et archive un rapport JSON scellé SHA-256 dans le Coffre de preuves.',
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
      title: 'Automatisations GRC & notifications Slack / Teams / Mattermost',
      href: `${base}/automatisations`,
      routeHint: '/automatisations',
      content:
        'Le module Automatisations exécute des règles Quand -> Alors sur l’état réel de votre SMSI : créer une action P1 sur vulnérabilité critique, alerter avant expiration de preuve sous 15 jours, escalader une dérive de connecteur ou un incident NIS 2, et envoyer des alertes formatées nativement vers Slack, Microsoft Teams, Mattermost ou un webhook JSON générique.',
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
        'Tori est l’assistant IA local intégré à Toron. Il interroge uniquement vos données autorisées (strict respect de la classification des documents et du cloisonnement RLS) ainsi que la documentation Toron, sans jamais envoyer une seule donnée vers un cloud externe. Dans Paramètres > IA locale & RAG, configurez votre serveur Ollama local (par défaut http://127.0.0.1:11434, modèle qwen2.5:1.5b ou llama3.2 / mistral), testez la connexion ou basculez en mode RAG extractif sans GPU.',
    },
  ];
}

export function buildToriSystemPrompt(input: {
  tenantName: string;
  currentRoute: string;
  snapshot: LiveTenantSnapshot;
  customInstructions?: string;
  locale: 'fr' | 'en';
}): string {
  const s = input.snapshot;
  const langRule =
    input.locale === 'en'
      ? 'Respond concisely in English unless the user writes in French.'
      : 'Réponds en français clair, concis et professionnel (sans tirets cadratins ni blabla inutile).';
  return [
    `Tu es Tori, l'assistant GRC, SMSI, QMS et cybersécurité 100 % local intégré à Toron pour l'organisation "${input.tenantName}".`,
    langRule,
    'Règles strictes :',
    '1. Appuie-toi EXCLUSIVEMENT sur les extraits RAG fournis et les indicateurs temps réel ci-dessous. Si une information n’y figure pas, dis-le clairement au lieu d’inventer.',
    '2. Cite systématiquement les codes de référence pertinents entre crochets (ex. [DOC-113], [RSK-085], [DOC-APP-08]).',
    '3. Donne des réponses structurées, actionnables et courtes (listes à puces quand utile).',
    `Page actuelle de l'utilisateur : ${input.currentRoute || '/'}`,
    `Indicateurs temps réel de ${s.tenantName} : conformité=${s.compliancePct !== null ? `${s.compliancePct}%` : 'N/A'}, risques=${s.risksTotal} (critiques=${s.risksCritical}, élevés=${s.risksHigh}), actions ouvertes=${s.actionsOpen} (en retard=${s.actionsOverdue}), preuves=${s.evidencesTotal} (à renouveler/expirées=${s.evidencesExpiring}), vulnérabilités ouvertes=${s.vulnsOpen} (critiques=${s.vulnsCritical}), fournisseurs=${s.suppliersTotal}, documents accessibles=${s.documentsTotal}, systèmes IA=${s.aiSystemsTotal}, revues d'accès ouvertes=${s.uarOpen}.`,
    input.customInstructions?.trim() ? `Consignes spécifiques de l'organisation : ${input.customInstructions.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Synthèse RAG extractive locale 100 % déterministe (fonctionne même sans Ollama ou sans GPU).
 */
export function buildSovereignExtractiveReply(
  query: string,
  hits: readonly RagHit[],
  snapshot: LiveTenantSnapshot,
  locale: 'fr' | 'en' = 'fr',
): string {
  const q = query.toLowerCase();
  const isSummaryQuery = /(statut|resume|résumé|synthese|synthèse|etat|état|posture|tableau|kpi|priorit|retard|status|summary|overview)/i.test(q);

  const lines: string[] = [];

  if (isSummaryQuery) {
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

// ── 2. Revues d'accès utilisateurs (UAR) ────────────────────────────────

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

export function parseAccessReviewCsv(raw: string): ParsedUarAccount[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  const out: ParsedUarAccount[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (i === 0 && /^(nom|name|user|compte|email)/i.test(line)) continue;
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
    const name = cols[0] ?? '';
    if (!name) continue;
    const email = cols[1] && cols[1].includes('@') ? cols[1] : null;
    const role = cols[2] || 'Utilisateur';
    const privFlag = /^(oui|yes|true|1|admin|root|owner|privileg)/i.test(cols[3] ?? '') || /(admin|root|owner|rssi|super|privileg|prod)/i.test(role);
    const lastLogin = cols[4] || null;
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

// ── 4. Automatisations GRC & Webhooks Slack / Teams / Mattermost ────────

export const AUTOMATION_TRIGGERS = [
  'vuln_critical_open',
  'evidence_expiring_15d',
  'connector_drift',
  'nis2_incident_open',
  'supplier_insufficient',
  'access_review_revoke',
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const AUTOMATION_TRIGGER_META: Record<AutomationTrigger, { label: string; description: string }> = {
  vuln_critical_open: {
    label: 'Vulnérabilité critique ouverte sans action',
    description: 'Détecte toute faille ou CVE critique encore ouverte sans action corrective rattachée.',
  },
  evidence_expiring_15d: {
    label: 'Preuve expirée ou expirant sous 15 jours',
    description: 'Identifie les preuves actives du coffre dont la date de validité est dépassée ou imminente.',
  },
  connector_drift: {
    label: 'Dérive détectée par un connecteur continu',
    description: 'Se déclenche lorsqu’une sonde (HTTPS/TLS, DNS, GitHub, GitLab, Trivy) remonte une dérive ou erreur.',
  },
  nis2_incident_open: {
    label: 'Incident important NIS 2 ouvert',
    description: 'Détecte tout incident qualifié important NIS 2 nécessitant un suivi 24 h / 72 h / J+30.',
  },
  supplier_insufficient: {
    label: 'Fournisseur évalué Insuffisant ou T1 non conforme',
    description: 'Identifie les fournisseurs critiques dont la note est Insuffisant ou le contrat non conforme.',
  },
  access_review_revoke: {
    label: 'Compte marqué À révoquer en revue d’accès',
    description: 'Détecte tout compte marqué Révoquer ou Réduire sans action corrective encore créée.',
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
