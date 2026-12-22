import { describe, expect, it } from 'vitest';

import {
  extractMentionedUserIds,
  generateScimToken,
  generateTrustAccessToken,
  hashScimToken,
  hashTrustToken,
  isMembershipExpired,
  matchQuestionToSources,
  parseCustomRequirementsImport,
} from './enterprise-suite.ts';

describe('enterprise-suite core engines', () => {
  it('generates and hashes Trust Center NDA tokens deterministically', () => {
    const tok = generateTrustAccessToken();
    expect(tok.plaintext).toMatch(/^trtc_[A-Za-z0-9_-]{24,}$/);
    expect(hashTrustToken(tok.plaintext)).toBe(tok.hash);
    expect(tok.hash).toHaveLength(64);
  });

  it('generates and hashes SCIM 2.0 tokens with trn_scim_ prefix', () => {
    const tok = generateScimToken();
    expect(tok.plaintext).toMatch(/^trn_scim_[A-Za-z0-9_-]{24,}$/);
    expect(tok.prefix.startsWith('trn_scim_')).toBe(true);
    expect(hashScimToken(tok.plaintext)).toBe(tok.hash);
  });

  it('matches RFP security questions against knowledge base with TF-IDF cosine similarity', () => {
    const sources = [
      {
        id: '1',
        sourceKind: 'kb' as const,
        sourceLabel: 'KB · Chiffrement',
        text: 'Les données clients sont-elles chiffrées au repos AES-256 et en transit TLS ?',
        answer: 'Oui, AES-256 au repos et TLS 1.3 en transit.',
      },
      {
        id: '2',
        sourceKind: 'kb' as const,
        sourceLabel: 'KB · Sauvegarde',
        text: 'Quelle est la fréquence des sauvegardes et tests de restauration PRA ?',
        answer: 'Sauvegardes quotidiennes chiffrées et tests trimestriels.',
      },
    ];

    const m1 = matchQuestionToSources('Chiffrez-vous les données au repos et en transit ?', sources);
    expect(m1).not.toBeNull();
    expect(m1!.sourceLabel).toBe('KB · Chiffrement');
    expect(m1!.confidence).toBeGreaterThanOrEqual(40);

    const m2 = matchQuestionToSources('Comment cuisinez-vous les crêpes bretonnes ?', sources);
    expect(m2).toBeNull();
  });

  it('evaluates time-boxed membership expiration accurately', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    expect(isMembershipExpired(null, now)).toBe(false);
    expect(isMembershipExpired(new Date('2026-06-16T00:00:00Z'), now)).toBe(false);
    expect(isMembershipExpired(new Date('2026-06-15T11:59:59Z'), now)).toBe(true);
    expect(isMembershipExpired('2026-06-01T00:00:00Z', now)).toBe(true);
  });

  it('extracts @mentioned teammate user IDs without duplicates', () => {
    const members = [
      { userId: 'u1', name: 'Camille Poirier' },
      { userId: 'u2', name: 'Antoine Vasseur' },
    ];
    const ids = extractMentionedUserIds('Bonjour @Camille, peux-tu vérifier avec @Antoine ? Merci @camille !', members);
    expect(ids).toEqual(['u1', 'u2']);
  });

  it('extracts mentions of first names ending with an accent, on whole words only', () => {
    const members = [
      { userId: 'u1', name: 'Zoé Martin' },
      { userId: 'u2', name: 'José Garcia' },
      { userId: 'u3', name: 'Jean Petit' },
      { userId: 'u4', name: 'C++ (Équipe)' },
    ];
    expect(extractMentionedUserIds('@Zoé, à valider avec @José.', members)).toEqual(['u1', 'u2']);
    expect(extractMentionedUserIds('Vu avec @José', members)).toEqual(['u2']);
    expect(extractMentionedUserIds('@Jeanne et @Zoélie', members)).toEqual([]);
    expect(extractMentionedUserIds('@Jeanne puis @jean', members)).toEqual(['u3']);
    expect(extractMentionedUserIds('@C++ ok', members)).toEqual(['u4']);
  });

  it('parses custom framework bulk requirements from CSV and JSON', () => {
    const csv = `Ref;Intitulé;Guide\nSEC-01;Chiffrement disques;BitLocker obligatoire\nSEC-02;Revue admins;Trimestrielle`;
    const fromCsv = parseCustomRequirementsImport(csv);
    expect(fromCsv).toHaveLength(2);
    expect(fromCsv[0]).toEqual({ ref: 'SEC-01', title: 'Chiffrement disques', guidance: 'BitLocker obligatoire', parentRef: null });

    const json = JSON.stringify([
      { ref: 'POL-1', title: 'Politique mots de passe', guidance: '14 caractères min.' },
      { ref: 'POL-2', title: 'MFA obligatoire' },
    ]);
    const fromJson = parseCustomRequirementsImport(json);
    expect(fromJson).toHaveLength(2);
    expect(fromJson[1]).toEqual({ ref: 'POL-2', title: 'MFA obligatoire', guidance: null, parentRef: null });
  });
});
