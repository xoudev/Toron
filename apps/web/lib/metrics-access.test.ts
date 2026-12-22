import { describe, expect, it } from 'vitest';

import { metricsAccess } from './metrics-access.ts';

const TOKEN = 'jeton-de-metriques-de-test';

describe('accès aux métriques', () => {
  it('reste fermé sans jeton, sauf sur un poste de développement', () => {
    expect(metricsAccess(null, undefined, false)).toBe('ferme');
    expect(metricsAccess('Bearer nimporte', undefined, false)).toBe('ferme');
    expect(metricsAccess(null, undefined, true)).toBe('autorise');
  });

  it('exige le jeton exact dès qu’il est défini, même en développement', () => {
    for (const development of [true, false]) {
      expect(metricsAccess(`Bearer ${TOKEN}`, TOKEN, development)).toBe('autorise');
      for (const header of [null, '', 'Bearer ', TOKEN, `Bearer ${TOKEN}x`, `Bearer ${TOKEN.slice(1)}`, 'Bearer é'.padEnd(60, 'é')]) {
        expect(metricsAccess(header, TOKEN, development)).toBe('refuse');
      }
    }
  });
});
