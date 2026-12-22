/**
 * Circuits de validation (modules 5.6 et 7.1). Un circuit dit qui valide un
 * document ou une fiche processus, étape par étape. Règles pures et testées :
 * le serveur les applique, l'interface les affiche.
 */

import { MEMBERSHIP_ROLE_LABEL, MEMBERSHIP_ROLES, type MembershipRole } from './authz.ts';
import type { ProcessWorkflow } from './processes.ts';

export const MAX_APPROVAL_STEPS = 5;
export const MAX_STEP_APPROVERS = 10;

/** « un » : un valideur suffit ; « tous » : chacun doit valider. */
export const APPROVAL_RULES = ['un', 'tous'] as const;
export type ApprovalRule = (typeof APPROVAL_RULES)[number];

export const APPROVAL_RULE_LABEL: Record<ApprovalRule, string> = {
  un: 'Une validation suffit',
  tous: 'Tous doivent valider',
};

/**
 * Valideur désigné : une personne, le pilote du processus, ou toute personne
 * portant un rôle. Pilote et rôle suivent les changements de poste sans
 * retoucher le circuit.
 */
export type ApproverRef =
  | { kind: 'membre'; userId: string }
  | { kind: 'pilote' }
  | { kind: 'role'; role: MembershipRole };

export interface ApprovalStep {
  label: string;
  rule: ApprovalRule;
  approvers: ApproverRef[];
}

export interface ApprovalCircuit {
  steps: ApprovalStep[];
  /** Faux par défaut : on ne valide pas ce qu'on a rédigé (séparation des tâches). */
  authorMayApprove: boolean;
}

/** Rôles qu'on peut désigner : ceux qui écrivent. L'auditeur constate, le lecteur consulte. */
export const APPROVER_ROLES: readonly MembershipRole[] = MEMBERSHIP_ROLES.filter((r) => r !== 'auditeur' && r !== 'lecteur');

// ── Quel circuit s'applique ─────────────────────────────────────────────

export type CircuitSource = 'processus' | 'type' | 'defaut';

export interface CircuitTarget {
  processId: string | null;
  documentType: string | null;
}

/** Le plus précis l'emporte : le processus, puis le type de document, puis le circuit par défaut. */
export function pickCircuit<C extends CircuitTarget>(
  circuits: readonly C[],
  object: CircuitTarget,
): { circuit: C; source: CircuitSource } | null {
  const byProcess = object.processId ? circuits.find((c) => c.processId === object.processId) : undefined;
  if (byProcess) return { circuit: byProcess, source: 'processus' };
  const byType = object.documentType
    ? circuits.find((c) => c.processId === null && c.documentType === object.documentType)
    : undefined;
  if (byType) return { circuit: byType, source: 'type' };
  const fallback = circuits.find((c) => c.processId === null && c.documentType === null);
  return fallback ? { circuit: fallback, source: 'defaut' } : null;
}

// ── Désignation des valideurs au moment de la demande ───────────────────

export interface ApprovalMember {
  userId: string;
  name: string;
  /** Rôle système, ou null pour un rôle personnalisé. */
  role: MembershipRole | null;
  /** Peut agir sur l'objet : droit d'écriture sur le module et accès non expiré. */
  canApprove: boolean;
  /** Peut lire ce document-ci, selon sa classification. */
  canRead: boolean;
}

/** Étape figée à la demande : des personnes, plus de rôle ni de pilote à interpréter. */
export interface ResolvedStep {
  label: string;
  rule: ApprovalRule;
  approverIds: string[];
  /** Étape passée d'office : l'auteur en était le seul valideur. */
  skipped?: true;
}

export type ResolveResult = { ok: true; steps: ResolvedStep[] } | { ok: false; reason: string };

/**
 * Traduit un circuit en personnes. Refuse plutôt que d'affaiblir le circuit :
 * une étape vide, ou un valideur nommé devenu indisponible quand tous sont
 * attendus, doit être corrigée par quelqu'un, pas ignorée.
 * Seule exception : une étape dont l'auteur est l'unique valideur (le pilote
 * qui rédige sa procédure) est passée et tracée, à condition que quelqu'un
 * d'autre valide à une autre étape.
 */
export function resolveApprovalSteps(
  circuit: ApprovalCircuit,
  ctx: { members: readonly ApprovalMember[]; pilotUserId: string | null; authorIds: readonly string[] },
): ResolveResult {
  const byId = new Map(ctx.members.map((m) => [m.userId, m]));
  const isAuthor = (id: string) => !circuit.authorMayApprove && ctx.authorIds.includes(id);
  const steps: ResolvedStep[] = [];

  for (const step of circuit.steps) {
    const named = new Set<string>();
    const wanted = new Set<string>();
    for (const ref of step.approvers) {
      if (ref.kind === 'membre') {
        named.add(ref.userId);
        wanted.add(ref.userId);
      } else if (ref.kind === 'pilote') {
        if (ctx.pilotUserId) {
          named.add(ctx.pilotUserId);
          wanted.add(ctx.pilotUserId);
        }
      } else {
        for (const m of ctx.members) if (m.role === ref.role && m.canApprove) wanted.add(m.userId);
      }
    }

    const available: string[] = [];
    for (const id of wanted) {
      if (isAuthor(id)) continue;
      const m = byId.get(id);
      if (m?.canApprove && m.canRead) {
        available.push(id);
        continue;
      }
      if (step.rule === 'tous' && named.has(id)) {
        return {
          ok: false,
          reason: !m
            ? `L’étape « ${step.label} » attend une personne qui a quitté l’organisation : mettez le circuit de validation à jour.`
            : m.canApprove
              ? `${m.name} doit valider l’étape « ${step.label} » mais n’a pas accès à ce document classifié : donnez-lui cet accès sur la fiche du document.`
              : `${m.name} doit valider l’étape « ${step.label} » mais n’a pas les droits nécessaires : changez son rôle ou le circuit de validation.`,
        };
      }
    }

    if (available.length > 0) {
      steps.push({ label: step.label, rule: step.rule, approverIds: available });
    } else if (wanted.size > 0 && [...wanted].every(isAuthor)) {
      steps.push({ label: step.label, rule: step.rule, approverIds: [], skipped: true });
    } else {
      return { ok: false, reason: emptyStepReason(step, ctx.pilotUserId) };
    }
  }
  if (steps.every((s) => s.skipped)) {
    return { ok: false, reason: 'Ce circuit n’a pas d’autre valideur que l’auteur : ajoutez une autre personne au circuit de validation.' };
  }
  return { ok: true, steps };
}

function emptyStepReason(step: ApprovalStep, pilotUserId: string | null): string {
  if (step.approvers.every((a) => a.kind === 'pilote') && !pilotUserId) {
    return `L’étape « ${step.label} » revient au pilote du processus, mais aucun pilote n’est désigné : choisissez-en un sur la fiche du processus.`;
  }
  return `L’étape « ${step.label} » n’a aucun valideur disponible : mettez le circuit de validation à jour.`;
}

// ── Avancement d'une demande ────────────────────────────────────────────

export const APPROVAL_STATUSES = ['en_cours', 'approuvee', 'refusee', 'retiree'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = {
  en_cours: 'Validation en cours',
  approuvee: 'Validé',
  refusee: 'Refusé',
  retiree: 'Demande retirée',
};

export type ApprovalDecisionKind = 'approuve' | 'refuse';

export interface ApprovalDecision {
  stepIndex: number;
  userId: string;
  decision: ApprovalDecisionKind;
}

export interface StepProgress {
  label: string;
  rule: ApprovalRule;
  state: 'faite' | 'passee' | 'en_cours' | 'a_venir' | 'refusee';
  approvedBy: string[];
  waitingFor: string[];
}

export interface ApprovalProgress {
  outcome: 'en_cours' | 'approuve' | 'refuse';
  /** Étape attendue, ou null quand la demande est tranchée. */
  currentStep: number | null;
  steps: StepProgress[];
}

/** Les étapes se suivent : la deuxième n'attend personne tant que la première n'est pas faite. */
export function approvalProgress(steps: readonly ResolvedStep[], decisions: readonly ApprovalDecision[]): ApprovalProgress {
  let currentStep: number | null = null;
  let refused = false;
  const progress = steps.map((step, index): StepProgress => {
    const mine = decisions.filter((d) => d.stepIndex === index && step.approverIds.includes(d.userId));
    const approvedBy = step.approverIds.filter((id) => mine.some((d) => d.userId === id && d.decision === 'approuve'));
    const base = { label: step.label, rule: step.rule, approvedBy };
    if (step.skipped) return { ...base, state: 'passee', waitingFor: [] };
    if (refused || currentStep !== null) return { ...base, state: 'a_venir', waitingFor: [] };
    if (mine.some((d) => d.decision === 'refuse')) {
      refused = true;
      return { ...base, state: 'refusee', waitingFor: [] };
    }
    const done = step.rule === 'un' ? approvedBy.length > 0 : approvedBy.length === step.approverIds.length;
    if (done) return { ...base, state: 'faite', waitingFor: [] };
    currentStep = index;
    return { ...base, state: 'en_cours', waitingFor: step.approverIds.filter((id) => !approvedBy.includes(id)) };
  });
  return { outcome: refused ? 'refuse' : currentStep === null ? 'approuve' : 'en_cours', currentStep, steps: progress };
}

export type DecisionVerdict = { ok: true; stepIndex: number } | { ok: false; reason: string };

/** Seul un valideur de l'étape en cours, qui n'a pas encore répondu, peut trancher. */
export function decisionVerdict(steps: readonly ResolvedStep[], decisions: readonly ApprovalDecision[], userId: string): DecisionVerdict {
  const p = approvalProgress(steps, decisions);
  if (p.currentStep === null) return { ok: false, reason: 'Cette demande de validation est déjà tranchée : rechargez la page.' };
  const step = p.steps[p.currentStep]!;
  if (step.waitingFor.includes(userId)) return { ok: true, stepIndex: p.currentStep };
  if (step.approvedBy.includes(userId)) return { ok: false, reason: 'Vous avez déjà validé cette étape : elle attend les autres valideurs.' };
  const later = steps.findIndex((s, i) => i > p.currentStep! && s.approverIds.includes(userId));
  if (later !== -1) return { ok: false, reason: `Votre tour viendra à l’étape « ${steps[later]!.label} » : « ${step.label} » doit d’abord être validée.` };
  return { ok: false, reason: 'Vous n’êtes pas valideur de cette étape.' };
}

// ── Libellés ────────────────────────────────────────────────────────────

export function approverLabel(ref: ApproverRef, nameOf: (userId: string) => string | undefined): string {
  switch (ref.kind) {
    case 'membre': return nameOf(ref.userId) ?? 'Ancien membre';
    case 'pilote': return 'Pilote du processus';
    case 'role': return MEMBERSHIP_ROLE_LABEL[ref.role];
  }
}

export function approverKey(ref: ApproverRef): string {
  return ref.kind === 'membre' ? `membre:${ref.userId}` : ref.kind === 'role' ? `role:${ref.role}` : 'pilote';
}

// ── Cycle de vie d'une fiche processus ──────────────────────────────────

export type ProcessTransition =
  | { kind: 'soumettre' | 'retirer' | 'appliquer' }
  | { kind: 'refuser'; reason: string };

/**
 * Ce que déclenche un changement de statut demandé à la main. Avec un circuit,
 * « Approuvé » ne s'obtient que par les valideurs, et « Publié » vient après.
 */
export function processTransition(input: { from: ProcessWorkflow; to: ProcessWorkflow; hasCircuit: boolean; openRequest: boolean }): ProcessTransition {
  const { from, to, hasCircuit, openRequest } = input;
  if (openRequest) {
    return to === 'brouillon'
      ? { kind: 'retirer' }
      : { kind: 'refuser', reason: 'Cette fiche est en cours de validation : ses valideurs doivent se prononcer, ou la demande être retirée.' };
  }
  if (!hasCircuit || to === 'brouillon') return { kind: 'appliquer' };
  if (to === 'publie' && from === 'approuve') return { kind: 'appliquer' };
  if (from === 'brouillon' && to === 'relecture') return { kind: 'soumettre' };
  return {
    kind: 'refuser',
    reason: from === 'brouillon'
      ? 'Un circuit de validation s’applique à ce processus : passez la fiche en relecture pour prévenir ses valideurs.'
      : 'Un circuit de validation s’applique à ce processus : repassez la fiche en brouillon, puis soumettez-la.',
  };
}

const DEFINITION_KEYS = ['name', 'family', 'version', 'pilotUserId', 'sipoc', 'coveredRequirements', 'interactions'] as const;

/** Sérialisation indépendante de l'ordre des clés : jsonb ne le conserve pas. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v);
}

/**
 * Vrai si la définition du processus change, donc si une validation passée ne
 * vaut plus. Les indicateurs n'en font pas partie : on les relève sans revalider.
 */
export function processDefinitionChanged(before: Record<(typeof DEFINITION_KEYS)[number], unknown>, patch: Partial<Record<(typeof DEFINITION_KEYS)[number], unknown>>): boolean {
  return DEFINITION_KEYS.some((k) => patch[k] !== undefined && stable(patch[k]) !== stable(before[k]));
}
