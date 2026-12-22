import { describe, expect, it } from 'vitest';

import { slugifyTenantName, trimChars } from './slug.ts';

describe('slugifyTenantName', () => {
  it('normalise accents, casse et séparateurs', () => {
    expect(slugifyTenantName('Meridiane Logistics')).toBe('meridiane-logistics');
    expect(slugifyTenantName('Société Générale de Sûreté')).toBe('societe-generale-de-surete');
    expect(slugifyTenantName('  ACME — Groupe (Paris)  ')).toBe('acme-groupe-paris');
  });

  it('borne la longueur à 48 caractères', () => {
    expect(slugifyTenantName('a'.repeat(100))).toHaveLength(48);
  });

  it('reste rapide sur un nom hostile', () => {
    const start = performance.now();
    expect(slugifyTenantName(`${'-'.repeat(200_000)}a${'-'.repeat(200_000)}`)).toBe('a');
    expect(trimChars('-'.repeat(200_000), '-')).toBe('');
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it('retourne une chaîne vide pour une entrée sans caractère utilisable', () => {
    expect(slugifyTenantName('***')).toBe('');
  });
});
