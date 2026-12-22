import { describe, expect, it } from 'vitest';

import {
  APPROVER_ROLES, approvalProgress, decisionVerdict, pickCircuit, processDefinitionChanged, processTransition, resolveApprovalSteps,
  type ApprovalCircuit, type ApprovalDecision, type ApprovalMember, type ResolvedStep,
} from './approvals.ts';
import { canManageControls } from './authz.ts';

const member = (userId: string, over: Partial<ApprovalMember> = {}): ApprovalMember =>
  ({ userId, name: userId.toUpperCase(), role: 'contributeur', canApprove: true, canRead: true, ...over });

const members = [
  member('ada', { role: 'direction' }),
  member('bao', { role: 'rssi' }),
  member('cleo', { role: 'pilote' }),
  member('dan', { role: 'lecteur', canApprove: false }),
];
const ctx = { members, pilotUserId: 'cleo', authorIds: ['eve'] };

const circuit = (over: Partial<ApprovalCircuit> = {}): ApprovalCircuit => ({
  authorMayApprove: false,
  steps: [
    { label: 'Relecture', rule: 'un', approvers: [{ kind: 'pilote' }] },
    { label: 'Approbation', rule: 'un', approvers: [{ kind: 'role', role: 'direction' }] },
  ],
  ...over,
});
const one = (step: ApprovalCircuit['steps'][number], authorMayApprove = false) => circuit({ steps: [step], authorMayApprove });
const reason = (r: ReturnType<typeof resolveApprovalSteps>) => (r.ok ? null : r.reason);

describe('choix du circuit', () => {
  const circuits = [
    { id: 'defaut', processId: null, documentType: null },
    { id: 'type', processId: null, documentType: 'procedure' },
    { id: 'processus', processId: 'p1', documentType: null },
  ];

  it('le plus précis l’emporte : processus, type, défaut', () => {
    expect(pickCircuit(circuits, { processId: 'p1', documentType: 'procedure' })).toMatchObject({ source: 'processus', circuit: { id: 'processus' } });
    expect(pickCircuit(circuits, { processId: 'p2', documentType: 'procedure' })).toMatchObject({ source: 'type', circuit: { id: 'type' } });
    expect(pickCircuit(circuits, { processId: null, documentType: 'charte' })).toMatchObject({ source: 'defaut' });
  });

  it('aucun circuit : la règle par rôle continue de s’appliquer', () => {
    expect(pickCircuit([circuits[2]!], { processId: 'p2', documentType: 'procedure' })).toBeNull();
  });
});

describe('désignation des valideurs', () => {
  it('remplace pilote et rôle par des personnes', () => {
    const r = resolveApprovalSteps(circuit(), ctx);
    expect(r).toEqual({ ok: true, steps: [
      { label: 'Relecture', rule: 'un', approverIds: ['cleo'] },
      { label: 'Approbation', rule: 'un', approverIds: ['ada'] },
    ] });
  });

  it('ne compte une personne qu’une fois quand elle est désignée deux fois', () => {
    const r = resolveApprovalSteps(one({ label: 'E', rule: 'tous', approvers: [{ kind: 'pilote' }, { kind: 'membre', userId: 'cleo' }, { kind: 'role', role: 'pilote' }] }), ctx);
    expect(r).toMatchObject({ ok: true, steps: [{ approverIds: ['cleo'] }] });
  });

  it('écarte l’auteur, sauf si le circuit l’autorise', () => {
    const step = { label: 'E', rule: 'un' as const, approvers: [{ kind: 'membre' as const, userId: 'ada' }, { kind: 'membre' as const, userId: 'bao' }] };
    const byAda = { ...ctx, authorIds: ['ada'] };
    expect(resolveApprovalSteps(one(step), byAda)).toMatchObject({ ok: true, steps: [{ approverIds: ['bao'] }] });
    expect(resolveApprovalSteps(one(step, true), byAda)).toMatchObject({ ok: true, steps: [{ approverIds: ['ada', 'bao'] }] });
  });

  it('passe l’étape du pilote quand il est l’auteur, et laisse la suivante à quelqu’un d’autre', () => {
    const r = resolveApprovalSteps(circuit(), { ...ctx, authorIds: ['cleo'] });
    expect(r).toMatchObject({ ok: true, steps: [{ label: 'Relecture', approverIds: [], skipped: true }, { approverIds: ['ada'] }] });
    if (!r.ok) return;
    expect(approvalProgress(r.steps, [])).toMatchObject({ outcome: 'en_cours', currentStep: 1, steps: [{ state: 'passee' }, { state: 'en_cours' }] });
    expect(decisionVerdict(r.steps, [], 'cleo')).toMatchObject({ ok: false });
  });

  it('refuse un circuit où l’auteur se validerait seul', () => {
    const r = resolveApprovalSteps(one({ label: 'Visa', rule: 'un', approvers: [{ kind: 'pilote' }] }), { ...ctx, authorIds: ['cleo'] });
    expect(reason(r)).toMatch(/pas d’autre valideur que l’auteur/);
  });

  it('dit quoi corriger quand le processus n’a pas de pilote', () => {
    expect(reason(resolveApprovalSteps(circuit(), { ...ctx, pilotUserId: null }))).toMatch(/aucun pilote n’est désigné/);
  });

  it('« tous » n’oublie jamais un valideur nommé devenu indisponible', () => {
    const step = (userId: string) => one({ label: 'Visa', rule: 'tous', approvers: [{ kind: 'membre', userId: 'ada' }, { kind: 'membre', userId }] });
    expect(reason(resolveApprovalSteps(step('parti'), ctx))).toMatch(/a quitté l’organisation/);
    expect(reason(resolveApprovalSteps(step('dan'), ctx))).toMatch(/DAN .* n’a pas les droits/);
    const masked = { ...ctx, members: [members[0]!, member('bao', { canRead: false })] };
    expect(reason(resolveApprovalSteps(step('bao'), masked))).toMatch(/n’a pas accès à ce document classifié/);
  });

  it('« un » continue tant qu’il reste un valideur', () => {
    const r = resolveApprovalSteps(one({ label: 'Visa', rule: 'un', approvers: [{ kind: 'membre', userId: 'parti' }, { kind: 'membre', userId: 'ada' }] }), ctx);
    expect(r).toMatchObject({ ok: true, steps: [{ approverIds: ['ada'] }] });
    expect(reason(resolveApprovalSteps(one({ label: 'Visa', rule: 'un', approvers: [{ kind: 'membre', userId: 'parti' }] }), ctx))).toMatch(/aucun valideur disponible/);
  });

  it('seuls les rôles qui écrivent peuvent être désignés', () => {
    expect(APPROVER_ROLES.every(canManageControls)).toBe(true);
    expect(APPROVER_ROLES).not.toContain('auditeur');
  });
});

describe('cycle de vie d’une fiche processus', () => {
  const go = (from: 'brouillon' | 'relecture' | 'approuve' | 'publie', to: typeof from, over = {}) =>
    processTransition({ from, to, hasCircuit: true, openRequest: false, ...over }).kind;

  it('sans circuit, le statut se change librement comme avant', () => {
    expect(go('brouillon', 'publie', { hasCircuit: false })).toBe('appliquer');
  });

  it('avec un circuit, on soumet, on n’approuve pas à la main, on publie ce qui est approuvé', () => {
    expect(go('brouillon', 'relecture')).toBe('soumettre');
    expect(go('brouillon', 'approuve')).toBe('refuser');
    expect(go('brouillon', 'publie')).toBe('refuser');
    expect(go('relecture', 'approuve')).toBe('refuser');
    expect(go('approuve', 'publie')).toBe('appliquer');
    expect(go('publie', 'approuve')).toBe('refuser');
    expect(go('publie', 'brouillon')).toBe('appliquer');
  });

  it('pendant la validation, la seule sortie à la main est le retrait, même si le circuit a été supprimé', () => {
    expect(go('relecture', 'brouillon', { openRequest: true })).toBe('retirer');
    expect(go('relecture', 'publie', { openRequest: true, hasCircuit: false })).toBe('refuser');
  });

  it('un indicateur relevé ne remet pas la validation en cause, une définition modifiée si', () => {
    const before = { name: 'Achats', family: 'support', version: 'v1.0', pilotUserId: 'cleo', sipoc: { inputs: ['a'], outputs: ['b'] }, coveredRequirements: [], interactions: [] };
    expect(processDefinitionChanged(before, { ...before, sipoc: { outputs: ['b'], inputs: ['a'] } })).toBe(false);
    expect(processDefinitionChanged(before, {})).toBe(false);
    expect(processDefinitionChanged(before, { pilotUserId: null })).toBe(true);
    expect(processDefinitionChanged(before, { sipoc: { inputs: ['a', 'c'], outputs: ['b'] } })).toBe(true);
  });
});

describe('avancement', () => {
  const steps: ResolvedStep[] = [
    { label: 'Relecture', rule: 'tous', approverIds: ['bao', 'cleo'] },
    { label: 'Approbation', rule: 'un', approverIds: ['ada', 'bao'] },
  ];
  const ok = (stepIndex: number, userId: string): ApprovalDecision => ({ stepIndex, userId, decision: 'approuve' });

  it('« tous » attend chacun, puis passe à l’étape suivante', () => {
    expect(approvalProgress(steps, [ok(0, 'bao')])).toMatchObject({ outcome: 'en_cours', currentStep: 0, steps: [{ approvedBy: ['bao'], waitingFor: ['cleo'] }, { state: 'a_venir' }] });
    expect(approvalProgress(steps, [ok(0, 'bao'), ok(0, 'cleo')])).toMatchObject({ currentStep: 1, steps: [{ state: 'faite' }, { state: 'en_cours', waitingFor: ['ada', 'bao'] }] });
  });

  it('« un » : la première validation termine l’étape et la demande', () => {
    expect(approvalProgress(steps, [ok(0, 'bao'), ok(0, 'cleo'), ok(1, 'ada')])).toMatchObject({ outcome: 'approuve', currentStep: null });
  });

  it('un refus arrête tout', () => {
    const p = approvalProgress(steps, [{ stepIndex: 0, userId: 'bao', decision: 'refuse' }]);
    expect(p).toMatchObject({ outcome: 'refuse', currentStep: null, steps: [{ state: 'refusee' }, { state: 'a_venir' }] });
    expect(decisionVerdict(steps, [{ stepIndex: 0, userId: 'bao', decision: 'refuse' }], 'cleo')).toMatchObject({ ok: false });
  });

  it('ignore la décision d’une personne non désignée', () => {
    expect(approvalProgress(steps, [ok(0, 'intrus'), ok(0, 'bao')])).toMatchObject({ currentStep: 0, steps: [{ waitingFor: ['cleo'] }, {}] });
  });

  it('chacun son tour', () => {
    expect(decisionVerdict(steps, [], 'cleo')).toEqual({ ok: true, stepIndex: 0 });
    expect(decisionVerdict(steps, [], 'ada')).toMatchObject({ ok: false, reason: expect.stringContaining('Votre tour viendra') });
    expect(decisionVerdict(steps, [ok(0, 'bao')], 'bao')).toMatchObject({ ok: false, reason: expect.stringContaining('déjà validé') });
    expect(decisionVerdict(steps, [], 'intrus')).toMatchObject({ ok: false, reason: 'Vous n’êtes pas valideur de cette étape.' });
    // Valider une étape ne dispense pas de la suivante.
    expect(decisionVerdict(steps, [ok(0, 'bao'), ok(0, 'cleo')], 'bao')).toEqual({ ok: true, stepIndex: 1 });
  });
});
