import { describe, expect, it } from 'vitest';

import {
  ASSET_SYNC_KINDS,
  ASSET_SYNC_META,
  TICKET_PROVIDERS,
  TICKET_PROVIDER_META,
  WORKFLOW_BLUEPRINTS,
  WORKFLOW_CONDITION_FIELDS,
  WORKFLOW_OPERATORS,
  WORKFLOW_STEP_KINDS,
  WORKFLOW_TRIGGERS,
  buildSovereignExtractiveReply,
  buildToriSystemPrompt,
  buildToronAppDocsCorpus,
  chunkPlainText,
  classifyEuAiActRisk,
  computeUarProgress,
  euAiActObligations,
  evaluateWorkflowConditions,
  formatAutomationWebhookPayload,
  inferAssetCategoryAndCriticality,
  mapExternalStatusToActionStatus,
  normalizeWorkflowDefinition,
  parseAccessReviewCsv,
  parseRfpQuestionsCsv,
  parseDockerComposeAssets,
  parseGenericCmdbJson,
  parseKubernetesYamlAssets,
  parseTerraformStateAssets,
  renderWorkflowTemplate,
  retrieveRagChunks,
  stripHtmlToPlainText,
  validateLocalAiEndpoint,
  type RagChunk,
} from './competitive-suite.ts';

describe('competitive-suite (Sovereign RAG, UAR, EU AI Act, Workflows, CMDB, Ticketing)', () => {
  it('strips HTML and chunks long text with overlap', () => {
    const plain = stripHtmlToPlainText('<h1>PSSI</h1><p>Chiffrement AES-256 &amp; TLS 1.3.</p>');
    expect(plain).toContain('PSSI');
    expect(plain).toContain('Chiffrement AES-256 & TLS 1.3.');
    const chunks = chunkPlainText('A '.repeat(500), 300, 50);
    expect(chunks.length).toBeGreaterThan(2);
  });

  it('retrieves relevant Toron documentation and exact reference codes via BM25', () => {
    const corpus = [
      ...buildToronAppDocsCorpus('acme'),
      {
        id: 'doc-113',
        sourceType: 'document' as const,
        refCode: 'DOC-113',
        title: 'Politique de sauvegarde 3-2-1',
        content: 'Toutes les bases PostgreSQL sont sauvegardées chaque nuit avec copie hors ligne immuable.',
        href: '/t/acme/documents',
      },
    ];
    const hits = retrieveRagChunks('Comment configurer SSO OIDC Entra ID ?', corpus);
    expect(hits[0]?.chunk.refCode).toBe('DOC-APP-08');

    const exact = retrieveRagChunks('Que dit DOC-113 sur la sauvegarde ?', corpus);
    expect(exact[0]?.chunk.refCode).toBe('DOC-113');

    const reply = buildSovereignExtractiveReply('résumé posture', exact, {
      tenantName: 'Acme',
      compliancePct: 87,
      risksTotal: 5,
      risksCritical: 1,
      risksHigh: 2,
      actionsOpen: 4,
      actionsOverdue: 1,
      evidencesTotal: 6,
      evidencesExpiring: 2,
      vulnsOpen: 3,
      vulnsCritical: 1,
      suppliersTotal: 4,
      documentsTotal: 2,
      aiSystemsTotal: 2,
      uarOpen: 1,
    });
    expect(reply).toContain('87 %');
    expect(reply).toContain('[DOC-113]');
  });

  it('applies intent boosting (org, action, doc_app) and filters low-relevance noise', () => {
    const corpus: RagChunk[] = [
      ...buildToronAppDocsCorpus('acme'),
      {
        id: 'org-profile',
        sourceType: 'org',
        refCode: 'ORG-001',
        title: 'Profil Acme Sante',
        content: 'Secteur : Sante numerique. Effectif : 120 collaborateurs. Sites : Lyon, Paris.',
        href: '/t/acme/parametres',
      },
      {
        id: 'act-1',
        sourceType: 'action',
        refCode: 'ACT-001',
        title: 'Mettre a jour pare-feu prod',
        content: 'Priorite P1. Statut effectif : en_retard. Echeance : 2026-10-01.',
        href: '/t/acme/plan-action',
      },
    ];

    const orgHits = retrieveRagChunks('c quoi le secteur de notre entreprise ?', corpus);
    expect(orgHits[0]?.chunk.sourceType).toBe('org');

    const actionHits = retrieveRagChunks('quelles taches sont en retard ?', corpus);
    expect(actionHits[0]?.chunk.sourceType).toBe('action');

    const appHits = retrieveRagChunks('a quoi sert la plateforme toron ?', corpus);
    expect(appHits[0]?.chunk.sourceType).toBe('doc_app');

    // Pure greeting must return zero spurious citations
    const noiseHits = retrieveRagChunks('bonjour merci', corpus);
    expect(noiseHits).toHaveLength(0);
  });

  it('builds upgraded Tori system prompt with glossary, org profile, lists, and no-repeat greeting rule', () => {
    const prompt = buildToriSystemPrompt({
      tenantName: 'Acme Biotech',
      currentRoute: '/t/acme/plan-action',
      locale: 'fr',
      hasPriorMessages: true,
      snapshot: {
        tenantName: 'Acme Biotech',
        compliancePct: 78,
        risksTotal: 4,
        risksCritical: 1,
        risksHigh: 1,
        actionsOpen: 3,
        actionsOverdue: 1,
        evidencesTotal: 5,
        evidencesExpiring: 1,
        vulnsOpen: 2,
        vulnsCritical: 1,
        suppliersTotal: 3,
        documentsTotal: 6,
        aiSystemsTotal: 1,
        uarOpen: 1,
        sector: 'Biotechnologie',
        employeeCount: 145,
        sitesSummary: ['Lyon (Siege)', 'Toulouse'],
        frameworksActive: ['ISO 27001:2022', 'NIS 2'],
        overdueActionsList: [{ ref: 'ACT-007', title: 'Correctif TLS', dueDate: '2026-11-01', owner: 'Alice' }],
        topRisksList: [{ ref: 'RSK-002', title: 'Ransomware ERP', band: 'critique' }],
        openVulnsList: [{ ref: 'VUL-004', title: 'CVE-2026-9999', severity: 'critique' }],
        openIncidentsList: [{ ref: 'INC-001', title: 'Fuite API', nis2: true }],
      },
    });
    expect(prompt).toContain('GRC = Gouvernance, Risque et Conformité');
    expect(prompt).toContain('SMSI = Système de Management de la Sécurité de l\'Information');
    expect(prompt).toContain('NE DIS PAS Bonjour');
    expect(prompt).toContain('Biotechnologie');
    expect(prompt).toContain('145 collaborateurs');
    expect(prompt).toContain('[ACT-007] Correctif TLS');
    expect(prompt).toContain('[RSK-002] Ransomware ERP');
    expect(prompt).toContain('[VUL-004] CVE-2026-9999');
    expect(prompt).toContain('[INC-001] Fuite API [NIS 2 important]');
  });

  it('validates local AI endpoint URLs with SSRF protection', () => {
    expect(validateLocalAiEndpoint('http://127.0.0.1:11434').ok).toBe(true);
    expect(validateLocalAiEndpoint('http://ollama:11434').ok).toBe(true);
    expect(validateLocalAiEndpoint('http://169.254.169.254/latest').ok).toBe(false);
    expect(validateLocalAiEndpoint('http://user:pass@127.0.0.1:11434').ok).toBe(false);
  });

  it('parses UAR CSV with semicolon, comma, quoted values, and header skipping', () => {
    const accounts = parseAccessReviewCsv('Nom;Email;Role;Privilegie;DerniereConnexion\nAlice;alice@acme.fr;Admin AWS;oui;2026-12-01\nBob;bob@acme.fr;Lecteur;non;2026-11-15');
    expect(accounts).toHaveLength(2);
    expect(accounts[0]?.isPrivileged).toBe(true);

    // Comma-separated with French header (utilisateur) and quoted commas/semicolons
    const commaAccounts = parseAccessReviewCsv(
      '\uFEFFutilisateur,email,role,privilegie,derniere_connexion\n"Dupont, Jean",jean@renault.com,"Admin, VSOC; PKI",oui,2026-12-20\n"Martin, Claire",claire@renault.com,Lecteur,non,2026-12-10',
    );
    expect(commaAccounts).toHaveLength(2);
    expect(commaAccounts[0]).toEqual({
      accountName: 'Dupont, Jean',
      accountEmail: 'jean@renault.com',
      privilegeLevel: 'Admin, VSOC; PKI',
      isPrivileged: true,
      lastLoginAt: '2026-12-20',
    });
    expect(commaAccounts[1]).toEqual({
      accountName: 'Martin, Claire',
      accountEmail: 'claire@renault.com',
      privilegeLevel: 'Lecteur',
      isPrivileged: false,
      lastLoginAt: '2026-12-10',
    });

    // Header variations: compte, account, identifiant
    for (const header of [
      'compte;email;role;privilegie;derniere_connexion',
      '"Account","Email","Role","Privileged","LastLogin"',
      'identifiant,email,role,privilegie,derniere_connexion',
    ]) {
      const parsed = parseAccessReviewCsv(`${header}\nalice,alice@acme.fr,User,non,2026-12-01`);
      expect(parsed).toHaveLength(1);
      expect(parsed[0]?.accountName).toBe('alice');
      expect(parsed[0]?.accountEmail).toBe('alice@acme.fr');
    }

    const prog = computeUarProgress([
      { decision: 'maintenu', isPrivileged: false },
      { decision: 'revoquer', isPrivileged: true },
      { decision: 'en_attente', isPrivileged: true },
    ]);
    expect(prog.decided).toBe(2);
    expect(prog.revokedOrReduced).toBe(1);
    expect(prog.privilegedPending).toBe(1);
  });

  it('parses RFP CSV skipping header rows (categorie, category, domaine, id) with semicolon and comma', () => {
    const semi = parseRfpQuestionsCsv(
      '\uFEFFCatégorie;Question\nChiffrement;Les données sont-elles chiffrées en transit ?\nAccès;Le MFA est-il obligatoire ?',
    );
    expect(semi).toEqual([
      { section: 'Chiffrement', question: 'Les données sont-elles chiffrées en transit ?' },
      { section: 'Accès', question: 'Le MFA est-il obligatoire ?' },
    ]);

    const comma = parseRfpQuestionsCsv(
      'category,question\n"Chiffrement","En cas d\'incident, notifiez-vous sous 24h ?"\n"RGPD","Disposez-vous d\'un registre Art. 30 ?"',
    );
    expect(comma).toEqual([
      { section: 'Chiffrement', question: "En cas d'incident, notifiez-vous sous 24h ?" },
      { section: 'RGPD', question: "Disposez-vous d'un registre Art. 30 ?" },
    ]);

    const idHeader = parseRfpQuestionsCsv(
      'id;domaine;question\nQ1;Sécurité;Réalisez-vous des pentests annuels ?',
    );
    expect(idHeader).toEqual([
      { section: 'Sécurité', question: 'Réalisez-vous des pentests annuels ?' },
    ]);

    // Plain single-column text with commas inside a question must not split on comma
    const plain = parseRfpQuestionsCsv("En cas d'incident, notifiez-vous sous 24h ?");
    expect(plain).toEqual([{ section: null, question: "En cas d'incident, notifiez-vous sous 24h ?" }]);
  });

  it('classifies EU AI Act risk levels and lists obligations', () => {
    const hr = classifyEuAiActRisk('rh_recrutement');
    expect(hr.level).toBe('haut_risque');
    const obs = euAiActObligations(hr.level, true);
    expect(obs.some((o) => o.includes('FRIA'))).toBe(true);
    expect(obs.some((o) => o.includes('RGPD'))).toBe(true);
  });

  it('formats Slack, Teams, and Mattermost webhook payloads cleanly', () => {
    const slack = formatAutomationWebhookPayload('slack', {
      tenantName: 'Acme',
      ruleName: 'CVE critique',
      summary: '1 alerte',
      items: ['CVE-2026-2145'],
      appUrl: 'https://toron.local',
    });
    expect(Array.isArray(slack.blocks)).toBe(true);
    const teams = formatAutomationWebhookPayload('teams', {
      tenantName: 'Acme',
      ruleName: 'CVE critique',
      summary: '1 alerte',
      items: ['CVE-2026-2145'],
      appUrl: 'https://toron.local',
    });
    expect(teams['@type']).toBe('MessageCard');
  });

  it('supports visual workflow graph engine: triggers, normalization, condition evaluation, templates, blueprints', () => {
    expect(WORKFLOW_TRIGGERS).toHaveLength(8);
    expect(WORKFLOW_TRIGGERS).toContain('ai_system_high_risk_gap');
    expect(WORKFLOW_TRIGGERS).toContain('document_review_overdue');
    expect(WORKFLOW_OPERATORS).toEqual(['eq', 'neq', 'gte', 'lte', 'contains']);
    expect(WORKFLOW_STEP_KINDS).toEqual(['create_action', 'create_jira_ticket', 'notify_managers', 'send_webhook']);
    expect(WORKFLOW_BLUEPRINTS).toHaveLength(7);
    for (const trig of WORKFLOW_TRIGGERS) {
      expect(WORKFLOW_CONDITION_FIELDS[trig].length).toBeGreaterThan(0);
    }

    // Legacy rule upgrade
    const upgraded = normalizeWorkflowDefinition({
      triggerKind: 'vuln_critical_open',
      actionKind: 'create_action_p1',
      workflowDefinition: {},
    });
    expect(upgraded.trigger).toBe('vuln_critical_open');
    expect(upgraded.steps).toHaveLength(1);
    expect(upgraded.steps[0]?.kind).toBe('create_action');
    expect(upgraded.steps[0]?.priority).toBe('p1');

    // Condition evaluation
    expect(
      evaluateWorkflowConditions(
        { cvssScore: 9.8, severity: 'critique', assetName: 'API Production', isPrivileged: true },
        [
          { field: 'cvssScore', operator: 'gte', value: '9' },
          { field: 'severity', operator: 'eq', value: 'critique' },
          { field: 'assetName', operator: 'contains', value: 'prod' },
          { field: 'isPrivileged', operator: 'neq', value: 'false' },
        ],
      ),
    ).toBe(true);

    expect(
      evaluateWorkflowConditions(
        { cvssScore: 7.5 },
        [{ field: 'cvssScore', operator: 'gte', value: '9' }],
      ),
    ).toBe(false);

    // Template rendering
    const rendered = renderWorkflowTemplate('[CVE] {{ cveId }} sur {{assetName}} ({{missing}})', {
      cveId: 'CVE-2026-1234',
      assetName: 'ERP-Prod',
    });
    expect(rendered).toBe('[CVE] CVE-2026-1234 sur ERP-Prod ()');
  });

  it('infers asset categories/DICP and parses Docker Compose, Kubernetes, Terraform, and CMDB JSON', () => {
    expect(ASSET_SYNC_KINDS).toHaveLength(7);
    for (const kind of ASSET_SYNC_KINDS) {
      expect(ASSET_SYNC_META[kind].label.length).toBeGreaterThan(2);
    }

    const dbInfer = inferAssetCategoryAndCriticality('postgres-prod-billing', 'postgresql:18');
    expect(dbInfer.category).toBe('donnees');
    expect(dbInfer.dicp.c).toBe(4);

    const gwInfer = inferAssetCategoryAndCriticality('edge-ingress-waf', 'nginx');
    expect(gwInfer.category).toBe('flux');

    const composeYaml = `
services:
  db:
    image: postgres:18-alpine
    ports:
      - "5432:5432"
  web:
    image: ghcr.io/acme/web:latest
    ports:
      - "3000:3000"
  proxy:
    image: caddy:2-alpine
`;
    const composeAssets = parseDockerComposeAssets(composeYaml);
    expect(composeAssets).toHaveLength(3);
    expect(composeAssets.find((a) => a.name === 'db')?.category).toBe('donnees');
    expect(composeAssets.find((a) => a.name === 'proxy')?.category).toBe('flux');

    const k8sYaml = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: auth-api
  namespace: prod
spec:
  template:
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/auth:v2
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: public-gateway
  namespace: prod
spec:
  rules:
    - host: app.acme.fr
`;
    const k8sAssets = parseKubernetesYamlAssets(k8sYaml);
    expect(k8sAssets).toHaveLength(2);
    expect(k8sAssets[0]?.name).toBe('auth-api (Deployment)');
    expect(k8sAssets[1]?.category).toBe('flux');

    const tfState = JSON.stringify({
      version: 4,
      resources: [
        {
          mode: 'managed',
          type: 'aws_db_instance',
          name: 'main_pg',
          provider: 'aws',
          instances: [{ attributes: { id: 'pg-prod-01', engine: 'postgres', region: 'eu-west-3' } }],
        },
        {
          mode: 'data',
          type: 'aws_ami',
          name: 'ignored_data',
          instances: [{ attributes: { id: 'ami-123' } }],
        },
      ],
    });
    const tfAssets = parseTerraformStateAssets(tfState);
    expect(tfAssets).toHaveLength(1);
    expect(tfAssets[0]?.name).toBe('pg-prod-01');
    expect(tfAssets[0]?.category).toBe('donnees');

    const cmdbAssets = parseGenericCmdbJson({
      results: [
        { sys_id: 'CI-1', hostname: 'srv-erp-prod-01', sys_class_name: 'server', criticality: 'critical', environment: 'prod' },
        { sys_id: 'CI-2', hostname: 'crm-saas', category: 'software', criticality: 'high' },
      ],
    });
    expect(cmdbAssets).toHaveLength(2);
    expect(cmdbAssets[0]?.category).toBe('materiel');
    expect(cmdbAssets[0]?.dicp.d).toBe(4);
    expect(cmdbAssets[1]?.category).toBe('logiciel');
  });

  it('maps external ticket statuses cleanly to Toron ActionStatus', () => {
    expect(TICKET_PROVIDERS).toEqual(['jira', 'github_issues', 'linear']);
    expect(TICKET_PROVIDER_META.jira.needsEmail).toBe(true);
    expect(mapExternalStatusToActionStatus('Done')).toBe('termine');
    expect(mapExternalStatusToActionStatus('closed')).toBe('termine');
    expect(mapExternalStatusToActionStatus('In Review')).toBe('verification');
    expect(mapExternalStatusToActionStatus('En cours')).toBe('en_cours');
    expect(mapExternalStatusToActionStatus('In Progress')).toBe('en_cours');
    expect(mapExternalStatusToActionStatus('To Do')).toBe('planifie');
    expect(mapExternalStatusToActionStatus('open')).toBe('planifie');
  });
});
