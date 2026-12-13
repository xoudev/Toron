import { describe, expect, it } from 'vitest';

import {
  buildIcsCalendar,
  buildSealedAuditPack,
  canApproveVersionRole,
  canEditVersion,
  canSubmitForReview,
  dpiaNeedsCnilConsultation,
  dsarDaysRemaining,
  dsarDeadlineState,
  dsarDefaultDueDate,
  generateApiKey,
  generateWebhookSecret,
  hasApiScope,
  hashApiKey,
  severityFromCvss,
  signWebhookPayload,
  suggestedVulnerabilityDueDate,
  validateWebhookUrl,
  verifyWebhookSignature,
  vulnerabilitySlaState,
  vulnerabilitySummary,
} from './index.ts';

describe('vulnerabilities domain', () => {
  it('maps CVSS scores and computes SLA deadlines and summary', () => {
    expect(severityFromCvss(9.8)).toBe('critique');
    expect(severityFromCvss(7.5)).toBe('elevee');
    expect(severityFromCvss(5.3)).toBe('moyenne');
    expect(severityFromCvss(2.1)).toBe('faible');
    expect(suggestedVulnerabilityDueDate('2026-05-01', 'critique')).toBe('2026-05-08');
    expect(suggestedVulnerabilityDueDate('2026-05-01', 'elevee')).toBe('2026-05-31');

    expect(vulnerabilitySlaState({ status: 'ouverte', dueDate: '2026-05-01' }, '2026-05-05')).toBe('en_retard');
    expect(vulnerabilitySlaState({ status: 'en_cours', dueDate: '2026-05-10' }, '2026-05-05')).toBe('bientot');
    expect(vulnerabilitySlaState({ status: 'corrigee', dueDate: '2026-05-01' }, '2026-05-05')).toBe('clos');

    const summary = vulnerabilitySummary(
      [
        { severity: 'critique', status: 'ouverte', dueDate: '2026-05-01' },
        { severity: 'elevee', status: 'retest', dueDate: '2026-05-20' },
        { severity: 'moyenne', status: 'corrigee', dueDate: '2026-04-01' },
      ],
      '2026-05-05',
    );
    expect(summary).toEqual({
      total: 3,
      open: 2,
      criticalOpen: 1,
      highOpen: 1,
      overdue: 1,
      retestPending: 1,
      remediated: 1,
    });
  });
});

describe('RGPD DPIA & DSAR', () => {
  it('computes 30-day DSAR legal deadline and CNIL consultation trigger', () => {
    expect(dsarDefaultDueDate('2026-06-01')).toBe('2026-07-01');
    expect(dsarDeadlineState({ status: 'en_cours', dueAt: '2026-06-10' }, '2026-06-12')).toBe('en_retard');
    expect(dsarDeadlineState({ status: 'recue', dueAt: '2026-06-15' }, '2026-06-12')).toBe('bientot');
    expect(dsarDaysRemaining('2026-06-15', '2026-06-12')).toBe(3);
    expect(dpiaNeedsCnilConsultation('eleve')).toBe(true);
    expect(dpiaNeedsCnilConsultation('modere')).toBe(false);
  });
});

describe('document approval workflow', () => {
  it('enforces draft/review/published transitions and approver roles', () => {
    expect(canEditVersion('brouillon')).toBe(true);
    expect(canEditVersion('en_revue')).toBe(false);
    expect(canEditVersion('publie')).toBe(false);
    expect(canSubmitForReview('brouillon')).toBe(true);
    expect(canSubmitForReview('en_revue')).toBe(false);
    expect(canApproveVersionRole('rssi')).toBe(true);
    expect(canApproveVersionRole('direction')).toBe(true);
    expect(canApproveVersionRole('contributeur')).toBe(false);
  });
});

describe('calendar ICS export & sealed ZIP audit pack', () => {
  it('builds valid RFC 5545 ICS and sealed ZIP with SHA-256 manifest', () => {
    const ics = buildIcsCalendar({
      calendarName: 'SMSI Toron',
      baseUrl: 'https://grc.exemple.fr',
      events: [
        {
          id: 'evt-1',
          date: '2026-09-15',
          category: 'audit',
          title: 'Audit ISO 27001; cycle 1',
          subtitle: 'Périmètre principal',
          href: '/t/acme/audits',
        },
      ],
      now: new Date('2026-06-01T10:00:00Z'),
    });
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20260915\r\n');
    expect(ics).toContain('Audit ISO 27001\\; cycle 1');

    const pack = buildSealedAuditPack({
      tenantName: 'Acme',
      generatedBy: 'jordan@acme.fr',
      files: [
        { path: '01_synthese.csv', content: 'ref;statut\nA.5.1;conforme\n' },
        { path: '../evil/02_test.txt', content: 'safe' },
      ],
    });
    // PKZIP magic header PK\x03\x04
    expect(pack.zip[0]).toBe(0x50);
    expect(pack.zip[1]).toBe(0x4b);
    expect(pack.zip[2]).toBe(0x03);
    expect(pack.zip[3]).toBe(0x04);
    expect(pack.fileCount).toBe(2);
    expect(pack.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('API keys & webhooks security', () => {
  it('hashes API keys, signs HMAC webhooks, and blocks SSRF targets', () => {
    const key = generateApiKey();
    expect(key.plaintext.startsWith('trn_live_')).toBe(true);
    expect(hashApiKey(key.plaintext)).toBe(key.keyHash);
    expect(hasApiScope(['read:all', 'write:evidences'], 'write:evidences')).toBe(true);
    expect(hasApiScope(['read:all'], 'write:incidents')).toBe(false);

    const secret = generateWebhookSecret();
    const body = JSON.stringify({ event: 'incident.created' });
    const sig = signWebhookPayload(secret, '1700000000', body);
    expect(verifyWebhookSignature(secret, sig, body)).toBe(true);
    expect(verifyWebhookSignature(secret, sig, `${body} `)).toBe(false);

    expect(validateWebhookUrl('https://hooks.slack.com/services/abc').ok).toBe(true);
    expect(validateWebhookUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateWebhookUrl('https://127.0.0.1/hook').ok).toBe(false);
    expect(validateWebhookUrl('http://hooks.exemple.fr/test').ok).toBe(false);
  });
});
