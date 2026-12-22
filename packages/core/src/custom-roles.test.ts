import { describe, expect, it } from 'vitest';

import {
  MEMBERSHIP_ROLES,
  PERMISSION_MODULES,
  accessLabel,
  assignableRoles,
  canEditModule,
  canManageControls,
  canManageMembers,
  canRecordAuditFindings,
  grantableLevels,
  modulePermission,
  parseCustomPermissions,
  tenantAccessVerdict,
  totpRequired,
  type Access,
  type MembershipRole,
} from './authz.ts';
import { canRecordControlReview } from './control-reviews.ts';
import { canApproveVersion, canReadDocument } from './documents.ts';
import { canDecideExceptions, canRequestException, exceptionDecisionVerdict } from './exceptions.ts';
import { canConfigureOrganisation } from './organisation.ts';
import { canManageTraining } from './training.ts';

const custom = (permissions: Record<string, unknown>): Access => ({
  role: 'lecteur',
  custom: { id: 'r1', name: 'Gestionnaire des risques', permissions: parseCustomPermissions(permissions) },
});

describe('droits d’un rôle personnalisé', () => {
  it('tout ce qui n’est pas accordé explicitement est en lecture', () => {
    for (const raw of [null, undefined, 'gestion', [], {}, { risques: 'tout' }, { risques: 'aucun' }, { inconnu: 'gestion' }]) {
      expect(Object.values(parseCustomPermissions(raw)).every((p) => p === 'lecture')).toBe(true);
    }
    expect(parseCustomPermissions(Object.create({ risques: 'gestion' })).risques).toBe('lecture');
  });

  it('n’accorde jamais la gestion des accès ni le journal, et « constat » seulement aux audits', () => {
    const all = parseCustomPermissions(Object.fromEntries(PERMISSION_MODULES.map((m) => [m.key, 'gestion'])));
    expect(all.membres).toBe('lecture');
    expect(all.journal).toBe('lecture');
    expect(all.risques).toBe('gestion');
    expect(parseCustomPermissions({ audits: 'constat', risques: 'constat' })).toMatchObject({ audits: 'constat', risques: 'lecture' });
    expect(grantableLevels('membres')).toEqual(['lecture']);
  });

  it('s’applique module par module, sans déborder', () => {
    const access = custom({ risques: 'gestion' });
    expect(canEditModule(access, 'risques')).toBe(true);
    for (const m of PERMISSION_MODULES) if (m.key !== 'risques') expect(canEditModule(access, m.key)).toBe(false);
    expect(accessLabel(access)).toBe('Gestionnaire des risques');
  });

  it('une vérification qui ne regarde que le rôle système refuse', () => {
    const { role } = custom({ risques: 'gestion', organisation: 'gestion' });
    expect(canManageControls(role)).toBe(false);
    expect(canManageMembers(role)).toBe(false);
    expect(assignableRoles(role)).toEqual([]);
  });

  it('configurer l’organisation exige la double authentification', () => {
    expect(totpRequired(custom({ organisation: 'gestion' }))).toBe(true);
    expect(totpRequired(custom({ risques: 'gestion' }))).toBe(false);
    expect(tenantAccessVerdict({ access: custom({ organisation: 'gestion' }), twoFactorEnabled: false })).toBe('totp_requis');
    expect(tenantAccessVerdict({ access: custom({ risques: 'gestion' }), twoFactorEnabled: false })).toBe('autorise');
  });

  it('les règles métier suivent les droits du module', () => {
    expect(canManageTraining(custom({ sensibilisation: 'gestion' }))).toBe(true);
    expect(canRequestException(custom({ referentiels: 'gestion' }))).toBe(true);
    expect(canDecideExceptions(custom({ referentiels: 'gestion' }))).toBe(false);
    expect(canApproveVersion(custom({ documents: 'gestion' }))).toBe(false);
    expect(canApproveVersion(custom({ documents: 'gestion', organisation: 'gestion' }))).toBe(true);
    expect(canRecordAuditFindings(custom({ audits: 'constat' }))).toBe(true);
    expect(canRecordControlReview(custom({ audits: 'constat' }))).toBe(true);
    // La séparation des tâches vaut aussi pour un rôle personnalisé.
    const parties = { status: 'demandee' as const, requestedBy: 'u1', ownerUserId: 'u2' };
    const decider = custom({ organisation: 'gestion' });
    expect(exceptionDecisionVerdict({ access: decider, actorUserId: 'u3' }, parties).ok).toBe(true);
    expect(exceptionDecisionVerdict({ access: decider, actorUserId: 'u1' }, parties).ok).toBe(false);
  });

  it('documents : confidentiel selon les droits, restreint sur liste nominative seulement', () => {
    const conf = { classification: 'confidentiel' };
    const rest = { classification: 'restreint', allowedUserIds: ['u9'] };
    expect(canReadDocument(custom({ documents: 'gestion' }), 'u1', conf)).toBe(false);
    expect(canReadDocument(custom({ audits: 'constat' }), 'u1', conf)).toBe(true);
    expect(canReadDocument(custom({ organisation: 'gestion' }), 'u1', conf)).toBe(true);
    expect(canReadDocument(custom({ organisation: 'gestion' }), 'u1', rest)).toBe(false);
    expect(canReadDocument(custom({}), 'u9', rest)).toBe(true);
  });
});

describe('rôles système : inchangés', () => {
  const holders = (allowed: (r: MembershipRole) => boolean) => MEMBERSHIP_ROLES.filter(allowed);
  const LEADS = ['owner', 'direction', 'rssi', 'resp_qualite'];
  const MANAGERS = [...LEADS, 'pilote', 'contributeur'];

  it('mêmes droits que la matrice d’origine, sous forme de rôle ou de membre', () => {
    expect(holders(canConfigureOrganisation)).toEqual(LEADS);
    expect(holders(canDecideExceptions)).toEqual(LEADS);
    expect(holders(canApproveVersion)).toEqual(LEADS);
    expect(holders(canRequestException)).toEqual(MANAGERS);
    expect(holders(canManageTraining)).toEqual(MANAGERS);
    expect(holders(canRecordControlReview)).toEqual(MEMBERSHIP_ROLES.filter((r) => r !== 'lecteur'));
    for (const role of MEMBERSHIP_ROLES) {
      for (const m of PERMISSION_MODULES) expect(modulePermission({ role, custom: null }, m.key)).toBe(modulePermission(role, m.key));
    }
  });
});
