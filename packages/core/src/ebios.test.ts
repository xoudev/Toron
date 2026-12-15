import { describe, expect, it } from 'vitest';

import {
  EBIOS_WORKSHOPS,
  computeStakeholderThreat,
  deriveScenarioLikelihood,
  likelihoodValue,
  normalizeEbiosWorkspace,
  scenarioRiskRating,
  scenarioStatus,
} from './ebios.ts';

describe('ateliers EBIOS RM', () => {
  it('expose les cinq ateliers dans l’ordre', () => {
    expect(EBIOS_WORKSHOPS).toHaveLength(5);
    expect(EBIOS_WORKSHOPS.map((w) => w.num)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('vraisemblance dérivée de la kill chain', () => {
  it('null quand aucune phase n’est renseignée', () => {
    expect(deriveScenarioLikelihood([])).toBeNull();
  });

  it('s’affine avec la complétude des phases', () => {
    expect(deriveScenarioLikelihood(['connaitre'])).toBe('v1');
    expect(deriveScenarioLikelihood(['connaitre', 'rentrer'])).toBe('v1');
    expect(deriveScenarioLikelihood(['connaitre', 'rentrer', 'trouver'])).toBe('v2');
    expect(deriveScenarioLikelihood(['connaitre', 'rentrer', 'trouver', 'exploiter'])).toBe('v3');
  });

  it('ignore les doublons de phase', () => {
    expect(deriveScenarioLikelihood(['connaitre', 'connaitre', 'rentrer'])).toBe('v1');
  });
});

describe('statut et cotation du scénario', () => {
  it('à faire, en cours, coté', () => {
    expect(scenarioStatus({ likelihood: null, actionCount: 0 })).toBe('a_faire');
    expect(scenarioStatus({ likelihood: null, actionCount: 2 })).toBe('en_cours');
    expect(scenarioStatus({ likelihood: 'v2', actionCount: 5 })).toBe('cote');
  });

  it('la vraisemblance alimente la valeur du risque généré', () => {
    expect(likelihoodValue('v3')).toBe(3);
    expect(scenarioRiskRating('v3', 3)).toEqual({ g: 3, v: 3 });
    expect(scenarioRiskRating('v1', 4)).toEqual({ g: 4, v: 1 });
  });

  it('la gravité est celle choisie par l’utilisateur, sans valeur imposée', () => {
    expect(scenarioRiskRating('v2', 1)).toEqual({ g: 1, v: 2 });
    expect(scenarioRiskRating('v2', 2).g).toBe(2);
  });
});

describe('ateliers 1-3 EBIOS RM (workspace & menace partie prenante ANSSI)', () => {
  it('calcule (Dépendance × Pénétration) / (Maturité × Confiance)', () => {
    const high = computeStakeholderThreat({ dependency: 4, penetration: 3, maturity: 2, trust: 2 });
    expect(high.exposure).toBe(12);
    expect(high.reliability).toBe(4);
    expect(high.threat).toBe(3);
    expect(high.critical).toBe(true);

    const low = computeStakeholderThreat({ dependency: 2, penetration: 2, maturity: 3, trust: 3 });
    expect(low.threat).toBeLessThan(1);
    expect(low.critical).toBe(false);
  });

  it('normalise un workspace vide ou partiel sans perte', () => {
    const ws = normalizeEbiosWorkspace({ missions: 'Logistique' });
    expect(ws.missions).toBe('Logistique');
    expect(ws.businessValues).toEqual([]);
    expect(ws.srOvCouples).toEqual([]);
  });
});
