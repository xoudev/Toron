import 'server-only';

import {
  AI_DEPLOYMENT_ROLE_LABEL,
  AI_RISK_LEVEL_LABEL,
  AI_SYSTEM_STATUS_LABEL,
  DOCUMENT_CLASSIFICATION_LABEL,
  DOCUMENT_TYPE_LABEL,
  VULNERABILITY_SEVERITY_LABEL,
  VULNERABILITY_STATUS_LABEL,
  buildSovereignExtractiveReply,
  buildToriSystemPrompt,
  buildToronAppDocsCorpus,
  canEditModule,
  canReadDocument,
  chunkPlainText,
  isVulnerabilityOpen,
  refCodeFor,
  refNumber,
  retrieveRagChunks,
  stripHtmlToPlainText,
  validateLocalAiEndpoint,
  type LiveTenantSnapshot,
  type MembershipRole,
  type RagChunk,
  type RagCitation,
  type RagHit,
} from '@toron/core';
import {
  getDashboardMetrics,
  getOrganisationProfile,
  getVersionBody,
  listAccessReviewCampaigns,
  listActions,
  listAiSystems,
  listAssets,
  listControls,
  listDocuments,
  listEvidences,
  listFrameworks,
  listIncidents,
  listKnowledgeQa,
  listRisks,
  listSites,
  listSuppliers,
  listVersions,
  listVulnerabilities,
  type AiConfigRow,
  type TenantTx,
} from '@toron/db';

const MAX_INDEXED_DOCS = 25;
const MAX_CHUNKS_PER_DOC = 6;
const LLM_TIMEOUT_MS = 45_000;
const PROBE_TIMEOUT_MS = 3_000;

export interface LocalAiProbeResult {
  reachable: boolean;
  models: string[];
  error?: string;
}

export interface TenantRagContext {
  corpus: RagChunk[];
  snapshot: LiveTenantSnapshot;
}

export interface ToriAnswerResult {
  reply: string;
  citations: RagCitation[];
  engineUsed: string;
  latencyMs: number;
  fallbackReason?: string;
}

function paddedRef(prefix: string, id: string): string {
  return `${prefix}-${String(refNumber(id)).padStart(3, '0')}`;
}

/**
 * Sonde un serveur IA local (Ollama GET /api/tags, avec repli /v1/models pour OpenAI-compat).
 * Jamais bloquant : délai maximal 3 s, anti-SSRF via validateLocalAiEndpoint.
 */
export async function probeLocalAiServer(endpointUrl: string): Promise<LocalAiProbeResult> {
  const check = validateLocalAiEndpoint(endpointUrl);
  if (!check.ok) {
    return { reachable: false, models: [], error: check.reason };
  }

  try {
    const res = await fetch(`${check.url}/api/tags`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      cache: 'no-store',
    });

    if (res.ok) {
      const payload = (await res.json()) as {
        models?: { name?: string; model?: string }[];
      };
      const models = Array.from(
        new Set(
          (Array.isArray(payload?.models) ? payload.models : [])
            .map((m) => String(m?.name ?? m?.model ?? '').trim())
            .filter(Boolean),
        ),
      );
      return { reachable: true, models };
    }

    // Repli OpenAI-compatible (LM Studio, vLLM, LocalAI) si /api/tags n'existe pas.
    if (res.status === 404 || res.status === 405) {
      const compat = await fetch(`${check.url}/v1/models`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(2_500),
        cache: 'no-store',
      });
      if (compat.ok) {
        const data = (await compat.json()) as { data?: { id?: string }[] };
        const models = Array.from(
          new Set(
            (Array.isArray(data?.data) ? data.data : [])
              .map((m) => String(m?.id ?? '').trim())
              .filter(Boolean),
          ),
        );
        return { reachable: true, models };
      }
    }

    return { reachable: false, models: [], error: `HTTP ${res.status}` };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'TimeoutError'
          ? 'Délai dépassé (3 s) : le serveur IA local ne répond pas.'
          : err.message
        : 'Serveur IA local injoignable.';
    return { reachable: false, models: [], error: msg };
  }
}

/**
 * Construit le corpus RAG et l'instantané KPI temps réel du tenant dans la transaction RLS.
 * Contrôle strict RBAC sur chaque document via canReadDocument(role, userId, doc) AVANT indexation.
 */
export async function collectTenantRagContext(
  tx: TenantTx,
  input: {
    slug: string;
    tenantName: string;
    role: MembershipRole;
    userId: string;
  },
): Promise<TenantRagContext> {
  const base = `/t/${input.slug}`;
  const corpus: RagChunk[] = [...buildToronAppDocsCorpus(input.slug)];

  // 1. Profil organisation, indicateurs temps réel & listes métier (RLS active, séquentiel sur tx)
  const profile = await getOrganisationProfile(tx);
  const sites = await listSites(tx);
  const frameworks = await listFrameworks(tx);
  const metrics = await getDashboardMetrics(tx);
  const allDocs = await listDocuments(tx);
  const risks = await listRisks(tx);
  const controls = await listControls(tx);
  const evidences = await listEvidences(tx);
  const actions = await listActions(tx);
  const vulnerabilities = await listVulnerabilities(tx);
  const suppliers = await listSuppliers(tx);
  const incidents = await listIncidents(tx);
  const aiSystems = await listAiSystems(tx);
  const assets = await listAssets(tx);
  const uarCampaigns = await listAccessReviewCampaigns(tx);
  const knowledgeQa = await listKnowledgeQa(tx);

  const sitesSummary = sites.map((s) => (s.address ? `${s.name} (${s.address})` : s.name));
  const activeFrameworks = frameworks.filter((f) => f.activatedScopeCount > 0 && !f.hidden);
  const frameworksActive = activeFrameworks.map((f) => `${f.name} (${f.code})`);

  // Chunk dédié au profil de l'organisation (secteur, effectif, sites, référentiels)
  corpus.push({
    id: 'org-profile',
    sourceType: 'org',
    refCode: 'ORG-001',
    title: `Profil de l’organisation : ${profile.name}`,
    href: `${base}/parametres?section=organisation`,
    routeHint: '/parametres',
    content: [
      `Organisation : ${profile.name}.`,
      `Secteur d’activité : ${profile.sector?.trim() || 'non renseigné'}.`,
      `Effectif : ${profile.employeeCount !== null ? `${profile.employeeCount} collaborateurs` : 'non renseigné'}.`,
      `Région d’hébergement : ${profile.region}.`,
      sitesSummary.length > 0 ? `Sites et implantations : ${sitesSummary.join(', ')}.` : 'Aucun site déclaré.',
      frameworksActive.length > 0 ? `Référentiels actifs : ${frameworksActive.join(', ')}.` : 'Aucun référentiel activé.',
      `Périmètres : ${profile.scopeCount}, entités juridiques : ${profile.entityCount}.`,
    ].join(' '),
  });

  // 2. Documents autorisés UNIQUEMENT (zéro fuite Confidentiel / Restreint)
  const authorizedDocs = allDocs.filter((doc) => canReadDocument(input.role, input.userId, doc));
  const canReadDrafts = canEditModule(input.role, 'documents');

  const prioritizedDocs = [...authorizedDocs]
    .sort((a, b) => {
      const aPub = a.publishedVersionId ? 1 : 0;
      const bPub = b.publishedVersionId ? 1 : 0;
      if (aPub !== bPub) return bPub - aPub;
      const keyTypes = new Set(['pssi', 'politique', 'pca_pra', 'procedure', 'charte']);
      const aKey = keyTypes.has(a.type) ? 1 : 0;
      const bKey = keyTypes.has(b.type) ? 1 : 0;
      if (aKey !== bKey) return bKey - aKey;
      return a.title.localeCompare(b.title);
    })
    .slice(0, MAX_INDEXED_DOCS);

  for (const doc of prioritizedDocs) {
    const refCode = refCodeFor('document', doc.id) ?? paddedRef('DOC', doc.id);
    const href = `${base}/documents?ouvrir=${doc.id}`;
    const metaLine = [
      `Type : ${DOCUMENT_TYPE_LABEL[doc.type] ?? doc.type}`,
      `Classification : ${DOCUMENT_CLASSIFICATION_LABEL[doc.classification] ?? doc.classification}`,
      doc.publishedSemver
        ? `Version publiée : v${doc.publishedSemver}`
        : doc.latestSemver
          ? `Dernière version : v${doc.latestSemver} (${doc.latestStatus ?? 'brouillon'})`
          : 'Aucune version',
      doc.ownerName ? `Propriétaire : ${doc.ownerName}` : null,
      doc.reviewDue ? `Échéance de revue : ${doc.reviewDue}${doc.reviewOverdue ? ' (en retard)' : ''}` : null,
      doc.scopeName ? `Périmètre : ${doc.scopeName}` : null,
    ]
      .filter(Boolean)
      .join('. ');

    let versionId = canReadDrafts ? (doc.latestVersionId ?? doc.publishedVersionId) : doc.publishedVersionId;
    if (!versionId && canReadDrafts && doc.versionCount > 0) {
      const versions = await listVersions(tx, doc.id, { publishedOnly: !canReadDrafts });
      versionId = versions.find((v) => v.hasBody)?.id ?? versions[0]?.id ?? null;
    }

    let bodyHtml: string | null = null;
    if (versionId) {
      bodyHtml = await getVersionBody(tx, versionId, { publishedOnly: !canReadDrafts });
    }

    const plain = bodyHtml ? stripHtmlToPlainText(bodyHtml) : '';
    const pieces = plain ? chunkPlainText(plain, 650, 90).slice(0, MAX_CHUNKS_PER_DOC) : [];

    if (pieces.length === 0) {
      corpus.push({
        id: `doc-${doc.id}-meta`,
        sourceType: 'document',
        refCode,
        title: doc.title,
        href,
        routeHint: '/documents',
        content: metaLine,
      });
    } else {
      pieces.forEach((piece, idx) => {
        corpus.push({
          id: `doc-${doc.id}-p${idx}`,
          sourceType: 'document',
          refCode,
          title: doc.title,
          href,
          routeHint: '/documents',
          content: idx === 0 ? `${metaLine}\n${piece}` : piece,
        });
      });
    }
  }

  // 3. Risques (plafonné à 40, triés gravité nette décroissante)
  for (const r of risks.slice(0, 40)) {
    const refCode = refCodeFor('risque', r.id) ?? paddedRef('RSK', r.id);
    corpus.push({
      id: `risk-${r.id}`,
      sourceType: 'risk',
      refCode,
      title: r.title,
      href: `${base}/risques?ouvrir=${r.id}`,
      routeHint: '/risques',
      content: [
        `Périmètre : ${r.scopeName}.`,
        `Criticité nette : ${r.netBand ?? 'n/a'} (G${r.netG} x V${r.netV}), brute : ${r.grossBand ?? 'n/a'} (G${r.grossG} x V${r.grossV}).`,
        `Traitement : ${r.treatment}.`,
        r.businessValue ? `Valeur métier : ${r.businessValue}.` : null,
        r.scenario ? `Scénario : ${r.scenario}.` : null,
        r.ownerName ? `Propriétaire : ${r.ownerName}.` : null,
        `Contrôles liés : ${r.controlCount}, actions ouvertes : ${r.openActionCount} (en retard : ${r.overdueActionCount}).`,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 4. Contrôles internes (plafonné à 50)
  for (const c of controls.slice(0, 50)) {
    corpus.push({
      id: `ctrl-${c.id}`,
      sourceType: 'control',
      refCode: paddedRef('CTL', c.id),
      title: c.title,
      href: `${base}/controles?ouvrir=${c.id}`,
      routeHint: '/controles',
      content: [
        `Statut : ${c.status}.`,
        c.frameworkCodes.length > 0 ? `Référentiels couverts : ${c.frameworkCodes.join(', ')}.` : 'Aucun référentiel relié.',
        `Exigences couvertes : ${c.mappedRequirementCount}.`,
        c.mutualized ? 'Contrôle mutualisé multi-référentiels.' : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 5. Preuves du coffre (plafonné à 35, actives en priorité)
  for (const e of evidences.filter((ev) => !ev.supersededById).slice(0, 35)) {
    const refCode = refCodeFor('preuve', e.id) ?? paddedRef('EVI', e.id);
    corpus.push({
      id: `evi-${e.id}`,
      sourceType: 'evidence',
      refCode,
      title: e.title,
      href: `${base}/preuves?ouvrir=${e.id}`,
      routeHint: '/preuves',
      content: [
        `Type : ${e.type}. Fraîcheur : ${e.freshness}.`,
        `Collectée le ${e.collectedAt}.`,
        e.validUntil ? `Valide jusqu'au ${e.validUntil}.` : 'Sans date d’expiration.',
        `Récurrence : ${e.recurrence}. Liens exigences/contrôles : ${e.linkCount}.`,
        e.collectorName ? `Collecteur : ${e.collectorName}.` : null,
        e.fileName ? `Fichier : ${e.fileName}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 6. Plan d'action (plafonné à 45)
  for (const a of actions.slice(0, 45)) {
    const refCode = refCodeFor('action', a.id) ?? paddedRef('ACT', a.id);
    corpus.push({
      id: `act-${a.id}`,
      sourceType: 'action',
      refCode,
      title: a.title,
      href: `${base}/plan-action?ouvrir=${a.id}`,
      routeHint: '/plan-action',
      content: [
        `Priorité : ${a.priority.toUpperCase()}. Statut effectif : ${a.effectiveStatus} (statut : ${a.status}).`,
        `Origine : ${a.originType}.`,
        a.dueDate ? `Échéance : ${a.dueDate}.` : 'Sans échéance.',
        a.ownerName ? `Responsable : ${a.ownerName}.` : null,
        a.description ? `Description : ${a.description.slice(0, 240)}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 7. Vulnérabilités & CVE (plafonné à 35)
  for (const v of vulnerabilities.slice(0, 35)) {
    const refCode = refCodeFor('vulnerabilite', v.id) ?? paddedRef('VUL', v.id);
    corpus.push({
      id: `vuln-${v.id}`,
      sourceType: 'vulnerability',
      refCode,
      title: v.title,
      href: `${base}/vulnerabilites?ouvrir=${v.id}`,
      routeHint: '/vulnerabilites',
      content: [
        `Sévérité : ${VULNERABILITY_SEVERITY_LABEL[v.severity] ?? v.severity}.`,
        `Statut : ${VULNERABILITY_STATUS_LABEL[v.status] ?? v.status}.`,
        v.cveId ? `CVE : ${v.cveId}.` : null,
        v.cvssScore !== null ? `Score CVSS : ${v.cvssScore}.` : null,
        v.affectedAssetName ? `Actif affecté : ${v.affectedAssetName}.` : null,
        v.dueDate ? `Échéance SLA : ${v.dueDate}.` : null,
        v.ownerName ? `Responsable : ${v.ownerName}.` : null,
        v.description ? `Détail : ${v.description.slice(0, 220)}.` : null,
        v.remediationNotes ? `Remédiation : ${v.remediationNotes.slice(0, 180)}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 8. Fournisseurs (plafonné à 35)
  for (const s of suppliers.slice(0, 35)) {
    const refCode = refCodeFor('fournisseur', s.id) ?? paddedRef('FRN', s.id);
    corpus.push({
      id: `sup-${s.id}`,
      sourceType: 'supplier',
      refCode,
      title: s.name,
      href: `${base}/fournisseurs?ouvrir=${s.id}`,
      routeHint: '/fournisseurs',
      content: [
        `Criticité : ${s.tier.toUpperCase()}. Contrat / DPA : ${s.contractStatus}.`,
        s.services ? `Services : ${s.services}.` : null,
        s.lastRating ? `Dernière évaluation : ${s.lastRating}${s.lastScore !== null ? ` (${s.lastScore}/100)` : ''}.` : 'Non encore évalué.',
        s.dataCategories.length > 0 ? `Données traitées : ${s.dataCategories.join(', ')}.` : null,
        s.nextReview ? `Prochaine revue : ${s.nextReview}.` : null,
        s.ownerName ? `Référent : ${s.ownerName}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 9. Incidents & NIS 2 (plafonné à 25)
  for (const inc of incidents.slice(0, 25)) {
    const refCode = refCodeFor('incident', inc.id) ?? paddedRef('INC', inc.id);
    corpus.push({
      id: `inc-${inc.id}`,
      sourceType: 'incident',
      refCode,
      title: inc.title,
      href: `${base}/incidents?ouvrir=${inc.id}`,
      routeHint: '/incidents',
      content: [
        `Gravité : ${inc.severity}. Statut : ${inc.status}.`,
        inc.nis2Important ? 'Incident important NIS 2 (échéances 24 h / 72 h / J+30).' : 'Non qualifié important NIS 2.',
        inc.gdprBreach ? 'Violation de données personnelles RGPD (CNIL 72 h).' : null,
        `Ouvert le ${inc.openedAt.toISOString().slice(0, 10)}.`,
        inc.ownerName ? `Pilote : ${inc.ownerName}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 10. Systèmes IA / EU AI Act (plafonné à 30)
  for (const ai of aiSystems.slice(0, 30)) {
    corpus.push({
      id: `aisys-${ai.id}`,
      sourceType: 'ai_system',
      refCode: paddedRef('IA', ai.id),
      title: ai.name,
      href: `${base}/systemes-ia`,
      routeHint: '/systemes-ia',
      content: [
        `Fournisseur : ${ai.provider}. Domaine : ${ai.domain}.`,
        `Classification EU AI Act : ${AI_RISK_LEVEL_LABEL[ai.riskLevel] ?? ai.riskLevel}.`,
        `Rôle : ${AI_DEPLOYMENT_ROLE_LABEL[ai.deploymentRole] ?? ai.deploymentRole}. Statut : ${AI_SYSTEM_STATUS_LABEL[ai.status] ?? ai.status}.`,
        ai.purpose ? `Finalité : ${ai.purpose.slice(0, 220)}.` : null,
        `Données personnelles : ${ai.usesPersonalData ? 'oui' : 'non'}. Transparence Art. 50 : ${ai.transparencyNotice ? 'oui' : 'non'}. FRIA : ${ai.friaDone ? 'oui' : 'non'}. Doc technique : ${ai.technicalDocReady ? 'oui' : 'non'}.`,
        ai.humanOversight ? `Supervision humaine : ${ai.humanOversight}.` : null,
        ai.supplierName ? `Fournisseur lié : ${ai.supplierName}.` : null,
        ai.processingName ? `Traitement RGPD lié : ${ai.processingName}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 11. Campagnes de revue d'accès utilisateurs UAR (plafonné à 20)
  for (const uar of uarCampaigns.slice(0, 20)) {
    corpus.push({
      id: `uar-${uar.id}`,
      sourceType: 'control',
      refCode: paddedRef('UAR', uar.id),
      title: `${uar.title} (${uar.targetSystem})`,
      href: `${base}/revues-acces`,
      routeHint: '/revues-acces',
      content: [
        `Système cible : ${uar.targetSystem}. Statut : ${uar.status === 'cloturee' ? 'clôturée et scellée' : 'ouverte'}.`,
        `Comptes revus : ${uar.decidedItems}/${uar.totalItems}. Révocations ou réductions : ${uar.revokeOrReduceCount}. Privilégiés en attente : ${uar.privilegedPending}.`,
        uar.dueDate ? `Échéance : ${uar.dueDate}.` : null,
        uar.reviewerName ? `Relecteur : ${uar.reviewerName}.` : null,
        uar.sealedEvidenceTitle ? `Preuve scellée : ${uar.sealedEvidenceTitle}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 12. Inventaire des actifs / CMDB (plafonné à 40)
  for (const asset of assets.slice(0, 40)) {
    const refCode = refCodeFor('actif', asset.id) ?? paddedRef('AST', asset.id);
    corpus.push({
      id: `asset-${asset.id}`,
      sourceType: 'asset',
      refCode,
      title: asset.name,
      href: `${base}/actifs?ouvrir=${asset.id}`,
      routeHint: '/actifs',
      content: [
        `Catégorie : ${asset.category}. Sensibilité DICP max : ${asset.sensitivity}/4 (D${asset.dicp.d} I${asset.dicp.i} C${asset.dicp.c} P${asset.dicp.p}).`,
        asset.scopeName ? `Périmètre : ${asset.scopeName}.` : null,
        asset.ownerName ? `Propriétaire : ${asset.ownerName}.` : null,
        asset.externalSource ? `Source synchronisée : ${asset.externalSource}.` : null,
        `Risques associés : ${asset.riskCount}.`,
        asset.description ? `Description : ${asset.description.slice(0, 200)}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 13. Base de connaissances Q&A sécurité (plafonné à 40)
  for (const qa of knowledgeQa.slice(0, 40)) {
    corpus.push({
      id: `qa-${qa.id}`,
      sourceType: 'kb',
      refCode: paddedRef('QA', qa.id),
      title: qa.question.slice(0, 120),
      href: `${base}/questionnaires`,
      routeHint: '/questionnaires',
      content: [
        `Catégorie : ${qa.category}.`,
        `Question : ${qa.question}`,
        `Réponse validée : ${qa.answer}`,
        qa.tags.length > 0 ? `Mots-clés : ${qa.tags.join(', ')}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const overdueActionsList = actions
    .filter(
      (a) =>
        a.effectiveStatus === 'en_retard' ||
        (a.status !== 'termine' && a.status !== 'verification' && a.dueDate !== null && a.dueDate < todayIso),
    )
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))
    .slice(0, 8)
    .map((a) => ({
      ref: refCodeFor('action', a.id) ?? paddedRef('ACT', a.id),
      title: a.title,
      dueDate: a.dueDate,
      owner: a.ownerName,
    }));

  const topRisksList = risks
    .filter((r) => r.netBand === 'critique' || r.netBand === 'eleve')
    .slice(0, 6)
    .map((r) => ({
      ref: refCodeFor('risque', r.id) ?? paddedRef('RSK', r.id),
      title: r.title,
      band: r.netBand ?? 'eleve',
    }));

  const openVulns = vulnerabilities.filter((v) => isVulnerabilityOpen(v.status));
  const openVulnsList = openVulns.slice(0, 6).map((v) => ({
    ref: refCodeFor('vulnerabilite', v.id) ?? paddedRef('VUL', v.id),
    title: v.title,
    severity: VULNERABILITY_SEVERITY_LABEL[v.severity] ?? v.severity,
  }));

  const openIncidentsList = incidents
    .filter((inc) => inc.status !== 'clos')
    .slice(0, 5)
    .map((inc) => ({
      ref: refCodeFor('incident', inc.id) ?? paddedRef('INC', inc.id),
      title: inc.title,
      nis2: inc.nis2Important,
    }));

  const snapshot: LiveTenantSnapshot = {
    tenantName: input.tenantName,
    compliancePct: metrics.coveragePct,
    risksTotal: metrics.risksTotal,
    risksCritical: metrics.risksByBand.critique,
    risksHigh: metrics.risksByBand.eleve,
    actionsOpen: metrics.actionsOpen,
    actionsOverdue: metrics.actionsOverdue,
    evidencesTotal: metrics.evidencesTotal,
    evidencesExpiring: metrics.evidencesStale,
    vulnsOpen: openVulns.length,
    vulnsCritical: openVulns.filter((v) => v.severity === 'critique').length,
    suppliersTotal: suppliers.length,
    documentsTotal: authorizedDocs.length,
    aiSystemsTotal: aiSystems.length,
    uarOpen: uarCampaigns.filter((c) => c.status === 'ouverte').length,
    sector: profile.sector ?? null,
    employeeCount: profile.employeeCount ?? null,
    sitesSummary,
    frameworksActive,
    overdueActionsList,
    topRisksList,
    openVulnsList,
    openIncidentsList,
  };

  return { corpus, snapshot };
}

function buildCitations(hits: readonly RagHit[]): RagCitation[] {
  const seen = new Set<string>();
  const citations: RagCitation[] = [];
  for (const h of hits) {
    if (seen.has(h.chunk.refCode)) continue;
    seen.add(h.chunk.refCode);
    citations.push({
      refCode: h.chunk.refCode,
      title: h.chunk.title,
      sourceType: h.chunk.sourceType,
      href: h.chunk.href,
      excerpt: h.snippet,
    });
    if (citations.length >= 4) break;
  }
  return citations;
}

function buildRagPromptMessage(query: string, hits: readonly RagHit[], locale: 'fr' | 'en'): string {
  if (hits.length === 0) {
    return locale === 'en'
      ? `No matching workspace excerpt was retrieved. Answer strictly from the live KPIs or explain what is missing.\n\nUser question: ${query}`
      : `Aucun extrait documentaire spécifique n'a correspondu. Appuie-toi uniquement sur les indicateurs temps réel ou indique clairement ce qui manque.\n\nQuestion de l'utilisateur : ${query}`;
  }

  let budget = 3400;
  const blocks: string[] = [];
  for (const h of hits) {
    const entry = `[${h.chunk.refCode}] ${h.chunk.title}\n${h.chunk.content}`;
    const trimmed = entry.length > budget ? `${entry.slice(0, Math.max(120, budget))}...` : entry;
    blocks.push(trimmed);
    budget -= trimmed.length;
    if (budget <= 180) break;
  }

  if (locale === 'en') {
    return `Authorized workspace & Toron RAG excerpts:\n\n${blocks.join('\n\n')}\n\nUser question: ${query}`;
  }
  return `Extraits RAG autorisés (espace de l'organisation et documentation Toron) :\n\n${blocks.join('\n\n')}\n\nQuestion de l'utilisateur : ${query}`;
}

function cleanDashes(text: string): string {
  return text.replace(/\s[\u2013\u2014]\s/g, ' : ').replace(/[\u2013\u2014]/g, '-').trim();
}

/**
 * Détecte une question générale portant uniquement sur le rôle ou le fonctionnement
 * de la plateforme Toron (sans demande sur des objets métier du tenant) afin d'éviter
 * les faux positifs BM25 sur le mot « plateforme » dans les actifs/actions du client.
 */
function isPureAppPurposeQuery(query: string): boolean {
  const norm = query
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const asksAboutPlatform =
    (/\b(but|objectif|quoi sert|a quoi|expliquer|presenter|presentation|fonctionnalite|fonctionnalites|fonctionne|purpose|what is|overview|guide)\b/i.test(norm) &&
      /\b(plateforme|toron|outil|application|logiciel|platform|tool|app)\b/i.test(norm)) ||
    /\b(c est quoi|c'est quoi|a quoi sert|what is)\s+(toron|la plateforme|cette plateforme|cet outil|l application|this platform)\b/i.test(norm);

  if (!asksAboutPlatform) return false;

  const mentionsTenantData =
    /\b(action|actions|retard|retar|tache|taches|risque|risques|vuln|vulnerabilite|vulnerabilites|cve|actif|actifs|serveur|serveurs|incident|incidents|fournisseur|fournisseurs|tiers|preuve|preuves|document|documents|pssi|politique|politiques|audit|audits|secteur|entreprise|organisation|societe|site|sites|effectif|client|questionnaire|questionnaires|revue|revues|campagne|campagnes|mon|ma|mes|notre|nos|my|our)\b/i.test(norm) ||
    /\b[a-z]{2,4}-\d{2,4}\b/i.test(norm);

  return !mentionsTenantData;
}

/**
 * Exécute la recherche RAG et appelle Ollama / OpenAI local si actif et joignable,
 * avec bascule automatique zéro-crash vers la synthèse extractive souveraine.
 */
export async function generateToriAnswer(input: {
  config: AiConfigRow;
  query: string;
  corpus: readonly RagChunk[];
  snapshot: LiveTenantSnapshot;
  history?: readonly { role: 'user' | 'assistant'; content: string }[];
  currentRoute?: string;
  locale?: 'fr' | 'en';
}): Promise<ToriAnswerResult> {
  const startedAt = Date.now();
  const locale: 'fr' | 'en' = input.locale === 'en' ? 'en' : 'fr';
  const topK = Math.min(12, Math.max(2, Number(input.config.maxContextChunks ?? 6)));

  const rawHits = retrieveRagChunks(input.query, input.corpus, {
    topK,
    currentRoute: input.currentRoute,
  });
  const appDocHits = rawHits.filter((h) => h.chunk.sourceType === 'doc_app');
  const hits = isPureAppPurposeQuery(input.query) && appDocHits.length > 0 ? appDocHits : rawHits;
  const citations = buildCitations(hits);

  const fallback = (reason?: string): ToriAnswerResult => ({
    reply: cleanDashes(buildSovereignExtractiveReply(input.query, hits, input.snapshot, locale)),
    citations,
    engineUsed: 'RAG Souverain local',
    latencyMs: Date.now() - startedAt,
    fallbackReason: reason,
  });

  if (input.config.provider === 'extractive') {
    return fallback();
  }

  const endpointCheck = validateLocalAiEndpoint(input.config.endpointUrl);
  if (!endpointCheck.ok) {
    return fallback(endpointCheck.reason);
  }

  const recentHistory = (input.history ?? []).slice(-6).map((m) => ({
    role: m.role,
    content: m.content.slice(0, 900),
  }));

  const systemPrompt = buildToriSystemPrompt({
    tenantName: input.snapshot.tenantName,
    currentRoute: input.currentRoute ?? '/',
    snapshot: input.snapshot,
    customInstructions: input.config.systemInstructions,
    locale,
    hasPriorMessages: recentHistory.length > 0,
  });

  const messages = [
    { role: 'system' as const, content: systemPrompt },
    ...recentHistory,
    { role: 'user' as const, content: buildRagPromptMessage(input.query, hits, locale) },
  ];

  const temperature = Math.min(0.25, Math.max(0, Number(input.config.temperature ?? 0.2)));
  const model = input.config.model.trim() || 'qwen2.5:3b';

  try {
    if (input.config.provider === 'openai_compat') {
      const res = await fetch(`${endpointCheck.url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: 650,
          stream: false,
          messages,
        }),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
        cache: 'no-store',
      });
      if (!res.ok) return fallback(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (!text) return fallback('Réponse vide du serveur OpenAI-compatible.');
      return {
        reply: cleanDashes(text),
        citations,
        engineUsed: `OpenAI local · ${model}`,
        latencyMs: Date.now() - startedAt,
      };
    }

    // Fournisseur par défaut : Ollama local (/api/chat)
    const res = await fetch(`${endpointCheck.url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        options: {
          temperature,
          num_ctx: 8192,
          num_predict: 650,
        },
        messages,
      }),
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) return fallback(`Ollama HTTP ${res.status}`);
    const data = (await res.json()) as {
      message?: { content?: string };
      response?: string;
    };
    const text = (data?.message?.content ?? data?.response ?? '').trim();
    if (!text) return fallback('Réponse vide d’Ollama.');
    return {
      reply: cleanDashes(text),
      citations,
      engineUsed: `Ollama · ${model}`,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Erreur de communication avec le moteur IA local.';
    return fallback(reason);
  }
}
