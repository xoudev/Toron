import { describe, expect, it } from 'vitest';

import {
  buildSovereignExtractiveReply,
  buildToronAppDocsCorpus,
  chunkPlainText,
  classifyEuAiActRisk,
  computeUarProgress,
  euAiActObligations,
  formatAutomationWebhookPayload,
  parseAccessReviewCsv,
  retrieveRagChunks,
  stripHtmlToPlainText,
  validateLocalAiEndpoint,
} from './competitive-suite.ts';

describe('competitive-suite (Sovereign RAG, UAR, EU AI Act, Automations)', () => {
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

  it('validates local AI endpoint URLs with SSRF protection', () => {
    expect(validateLocalAiEndpoint('http://127.0.0.1:11434').ok).toBe(true);
    expect(validateLocalAiEndpoint('http://ollama:11434').ok).toBe(true);
    expect(validateLocalAiEndpoint('http://169.254.169.254/latest').ok).toBe(false);
    expect(validateLocalAiEndpoint('http://user:pass@127.0.0.1:11434').ok).toBe(false);
  });

  it('parses UAR CSV and computes progress', () => {
    const accounts = parseAccessReviewCsv('Nom;Email;Role;Privilegie;DerniereConnexion\nAlice;alice@acme.fr;Admin AWS;oui;2026-12-01\nBob;bob@acme.fr;Lecteur;non;2026-11-15');
    expect(accounts).toHaveLength(2);
    expect(accounts[0]?.isPrivileged).toBe(true);
    const prog = computeUarProgress([
      { decision: 'maintenu', isPrivileged: false },
      { decision: 'revoquer', isPrivileged: true },
      { decision: 'en_attente', isPrivileged: true },
    ]);
    expect(prog.decided).toBe(2);
    expect(prog.revokedOrReduced).toBe(1);
    expect(prog.privilegedPending).toBe(1);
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
});
