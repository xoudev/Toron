import { describe, expect, it } from 'vitest';

import { exportFailureReason } from './export-failure.ts';

describe('cause d’un export en échec', () => {
  it('ne garde que le code du compilateur, jamais la source qu’il cite', () => {
    const err = new Error('Typst a échoué (code 1) : error: unexpected token\n 12 │ Incident du client Meridiane');
    expect(exportFailureReason(err)).toBe('Typst a échoué (code 1)');
    expect(exportFailureReason(new Error('Compilation Typst : délai dépassé.'))).toBe('Compilation Typst : délai dépassé');
  });

  it('remplace toute autre erreur par un texte neutre', () => {
    for (const err of [new Error('Failed query: select "secret" from "webhooks"'), new Error('connect ECONNREFUSED 10.0.0.5:5432'), 'texte', null]) {
      expect(exportFailureReason(err)).toBe('Erreur interne pendant la génération du document');
    }
  });
});
