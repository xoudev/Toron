import {
  deriveScenarioLikelihood,
  normalizeEbiosWorkspace,
  scenarioRiskRating,
  type EbiosLikelihood,
  type EbiosPhase,
  type EbiosWorkspaceData,
} from '@toron/core';
import { eq, sql } from 'drizzle-orm';

import { createRisk } from './risks.ts';
import * as schema from '../schema/index.ts';
import type { TenantTx } from '../tenant.ts';

// ── Couche d'accès des ateliers EBIOS RM (5 ateliers ANSSI, 100 % réversible) ─

export async function createStudy(tx: TenantTx, input: { tenantId: string; title: string; scopeId?: string | null }): Promise<string> {
  const [row] = await tx
    .insert(schema.ebiosStudies)
    .values({ tenantId: input.tenantId, title: input.title, scopeId: input.scopeId ?? null })
    .returning({ id: schema.ebiosStudies.id });
  return row!.id;
}

export async function updateStudy(
  tx: TenantTx,
  input: { studyId: string; title: string; scopeId?: string | null },
): Promise<number> {
  const u = await tx
    .update(schema.ebiosStudies)
    .set({ title: input.title, scopeId: input.scopeId ?? null })
    .where(eq(schema.ebiosStudies.id, input.studyId))
    .returning({ id: schema.ebiosStudies.id });
  return u.length;
}

export async function deleteStudy(tx: TenantTx, studyId: string): Promise<number> {
  const d = await tx
    .delete(schema.ebiosStudies)
    .where(eq(schema.ebiosStudies.id, studyId))
    .returning({ id: schema.ebiosStudies.id });
  return d.length;
}

export async function setWorkshop(tx: TenantTx, studyId: string, workshop: number): Promise<number> {
  const u = await tx
    .update(schema.ebiosStudies)
    .set({ workshop })
    .where(eq(schema.ebiosStudies.id, studyId))
    .returning({ id: schema.ebiosStudies.id });
  return u.length;
}

export async function saveStudyWorkspace(
  tx: TenantTx,
  studyId: string,
  workspaceData: EbiosWorkspaceData,
): Promise<number> {
  const u = await tx
    .update(schema.ebiosStudies)
    .set({ workspaceData })
    .where(eq(schema.ebiosStudies.id, studyId))
    .returning({ id: schema.ebiosStudies.id });
  return u.length;
}

export async function addScenario(
  tx: TenantTx,
  input: {
    tenantId: string;
    studyId: string;
    riskSource: string;
    targetObjective: string;
    kind?: 'strategique' | 'operationnel';
    gravity?: number | null;
    notes?: string | null;
  },
): Promise<string> {
  const [row] = await tx
    .insert(schema.ebiosScenarios)
    .values({
      tenantId: input.tenantId,
      studyId: input.studyId,
      riskSource: input.riskSource,
      targetObjective: input.targetObjective,
      kind: input.kind ?? 'operationnel',
      gravity: input.gravity ?? null,
      notes: input.notes ?? null,
    })
    .returning({ id: schema.ebiosScenarios.id });
  return row!.id;
}

export async function updateScenario(
  tx: TenantTx,
  input: {
    scenarioId: string;
    riskSource: string;
    targetObjective: string;
    gravity?: number | null;
    notes?: string | null;
    likelihood?: EbiosLikelihood | null;
  },
): Promise<number> {
  const patch: Record<string, unknown> = {
    riskSource: input.riskSource,
    targetObjective: input.targetObjective,
  };
  if (input.gravity !== undefined) patch.gravity = input.gravity;
  if (input.notes !== undefined) patch.notes = input.notes;
  if (input.likelihood !== undefined) patch.likelihood = input.likelihood;
  const u = await tx
    .update(schema.ebiosScenarios)
    .set(patch)
    .where(eq(schema.ebiosScenarios.id, input.scenarioId))
    .returning({ id: schema.ebiosScenarios.id });
  return u.length;
}

export async function deleteScenario(tx: TenantTx, scenarioId: string): Promise<number> {
  const d = await tx
    .delete(schema.ebiosScenarios)
    .where(eq(schema.ebiosScenarios.id, scenarioId))
    .returning({ id: schema.ebiosScenarios.id });
  return d.length;
}

/** Ajoute une action élémentaire à une phase, puis recote la vraisemblance. */
export async function addAction(
  tx: TenantTx,
  input: { tenantId: string; scenarioId: string; phase: EbiosPhase; label: string; mitreId?: string | null; mitreName?: string | null },
): Promise<EbiosLikelihood | null> {
  await tx.insert(schema.ebiosActions).values({
    tenantId: input.tenantId,
    scenarioId: input.scenarioId,
    phase: input.phase,
    label: input.label,
    mitreId: input.mitreId ?? null,
    mitreName: input.mitreName ?? null,
  });
  return recomputeLikelihood(tx, input.scenarioId);
}

/** Modifie une étape de kill chain (phase, libellé, MITRE ATT&CK) puis recote. */
export async function updateAction(
  tx: TenantTx,
  input: { actionId: string; phase: EbiosPhase; label: string; mitreId?: string | null; mitreName?: string | null },
): Promise<EbiosLikelihood | null> {
  const [row] = await tx
    .update(schema.ebiosActions)
    .set({
      phase: input.phase,
      label: input.label,
      mitreId: input.mitreId ?? null,
      mitreName: input.mitreName ?? null,
    })
    .where(eq(schema.ebiosActions.id, input.actionId))
    .returning({ scenarioId: schema.ebiosActions.scenarioId });
  if (!row) return null;
  return recomputeLikelihood(tx, row.scenarioId);
}

/** Supprime une étape de kill chain et recote automatiquement la vraisemblance. */
export async function deleteAction(tx: TenantTx, actionId: string): Promise<EbiosLikelihood | null> {
  const [row] = await tx
    .delete(schema.ebiosActions)
    .where(eq(schema.ebiosActions.id, actionId))
    .returning({ scenarioId: schema.ebiosActions.scenarioId });
  if (!row) return null;
  return recomputeLikelihood(tx, row.scenarioId);
}

/** Recalcule la vraisemblance depuis les phases renseignées et l'enregistre. */
export async function recomputeLikelihood(tx: TenantTx, scenarioId: string): Promise<EbiosLikelihood | null> {
  const rows = (await tx.execute(sql`
    SELECT DISTINCT phase FROM ebios_actions WHERE scenario_id = ${scenarioId}
  `)) as unknown as { phase: EbiosPhase }[];
  const likelihood = deriveScenarioLikelihood(rows.map((r) => r.phase));
  await tx.update(schema.ebiosScenarios).set({ likelihood }).where(eq(schema.ebiosScenarios.id, scenarioId));
  return likelihood;
}

/** Génère le risque dans le registre unique (atelier 5, source 'ebios'). */
export async function generateRiskFromScenario(
  tx: TenantTx,
  input: { tenantId: string; scenarioId: string; scopeId: string; gravity: number; ratedBy: string },
): Promise<string> {
  const rows = (await tx.execute(sql`
    SELECT risk_source, target_objective, likelihood, generated_risk_id
    FROM ebios_scenarios WHERE id = ${input.scenarioId}
  `)) as unknown as { risk_source: string; target_objective: string; likelihood: EbiosLikelihood | null; generated_risk_id: string | null }[];
  const sc = rows[0];
  if (!sc) throw new Error('Scénario introuvable.');
  if (sc.generated_risk_id) return sc.generated_risk_id;
  if (!sc.likelihood) throw new Error('Le scénario doit être coté avant génération.');

  const { g, v } = scenarioRiskRating(sc.likelihood, input.gravity);
  const riskId = await createRisk(tx, {
    tenantId: input.tenantId,
    scopeId: input.scopeId,
    title: `${sc.risk_source} → ${sc.target_objective}`,
    scenario: `Scénario opérationnel EBIOS RM : ${sc.risk_source} cherchant à ${sc.target_objective.toLowerCase()}.`,
    grossG: g,
    grossV: v,
    netG: g,
    netV: v,
    treatment: 'reduire',
    ratedBy: input.ratedBy,
    source: 'ebios',
  });
  await tx
    .update(schema.ebiosScenarios)
    .set({ generatedRiskId: riskId, gravity: input.gravity })
    .where(eq(schema.ebiosScenarios.id, input.scenarioId));
  return riskId;
}

/** Détache un risque généré du scénario (réversibilité Atelier 5). */
export async function unlinkRiskFromScenario(tx: TenantTx, scenarioId: string): Promise<number> {
  const u = await tx
    .update(schema.ebiosScenarios)
    .set({ generatedRiskId: null })
    .where(eq(schema.ebiosScenarios.id, scenarioId))
    .returning({ id: schema.ebiosScenarios.id });
  return u.length;
}

export interface EbiosScenarioRef {
  id: string;
  studyId: string;
  studyTitle: string;
  riskSource: string;
  targetObjective: string;
  likelihood: EbiosLikelihood | null;
  gravity: number | null;
  notes: string | null;
  generatedRiskId: string | null;
}

/** Lecture minimale d'un scénario opérationnel et de son étude pour créer une action corrective. */
export async function getEbiosScenarioRef(tx: TenantTx, scenarioId: string): Promise<EbiosScenarioRef | null> {
  const rows = (await tx.execute(sql`
    SELECT sc.id, sc.study_id, st.title AS study_title, sc.risk_source, sc.target_objective,
           sc.likelihood, sc.gravity, sc.notes, sc.generated_risk_id
    FROM ebios_scenarios sc
    JOIN ebios_studies st ON st.id = sc.study_id
    WHERE sc.id = ${scenarioId}
  `)) as unknown as {
    id: string;
    study_id: string;
    study_title: string;
    risk_source: string;
    target_objective: string;
    likelihood: EbiosLikelihood | null;
    gravity: number | null;
    notes: string | null;
    generated_risk_id: string | null;
  }[];
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    studyId: r.study_id,
    studyTitle: r.study_title,
    riskSource: r.risk_source,
    targetObjective: r.target_objective,
    likelihood: r.likelihood,
    gravity: r.gravity,
    notes: r.notes,
    generatedRiskId: r.generated_risk_id,
  };
}

export interface StudySummary {
  id: string;
  title: string;
  scopeId: string | null;
  scopeName: string | null;
  workshop: number;
  scenarioCount: number;
  ratedCount: number;
}

interface RawStudy {
  id: string;
  title: string;
  scope_id: string | null;
  scope_name: string | null;
  workshop: number | string;
  workspace_data?: unknown;
  scenario_count: number | string;
  rated_count: number | string;
}

function toStudySummary(r: RawStudy): StudySummary {
  return {
    id: r.id,
    title: r.title,
    scopeId: r.scope_id,
    scopeName: r.scope_name,
    workshop: Number(r.workshop),
    scenarioCount: Number(r.scenario_count),
    ratedCount: Number(r.rated_count),
  };
}

const STUDY_COLUMNS = sql`
  st.id, st.title, st.scope_id, s.name AS scope_name, st.workshop, st.workspace_data,
  (SELECT count(*) FROM ebios_scenarios sc WHERE sc.study_id = st.id) AS scenario_count,
  (SELECT count(*) FROM ebios_scenarios sc WHERE sc.study_id = st.id AND sc.likelihood IS NOT NULL) AS rated_count
`;

export async function listStudies(tx: TenantTx): Promise<StudySummary[]> {
  const rows = await tx.execute(sql`
    SELECT ${STUDY_COLUMNS}
    FROM ebios_studies st LEFT JOIN scopes s ON s.id = st.scope_id
    ORDER BY st.created_at DESC
  `);
  return (rows as unknown as RawStudy[]).map(toStudySummary);
}

export interface EbiosActionRow {
  id: string;
  phase: EbiosPhase;
  mitreId: string | null;
  mitreName: string | null;
  label: string;
}
export interface EbiosScenarioRow {
  id: string;
  kind: 'strategique' | 'operationnel';
  riskSource: string;
  targetObjective: string;
  likelihood: EbiosLikelihood | null;
  gravity: number | null;
  notes: string | null;
  generatedRiskId: string | null;
  actions: EbiosActionRow[];
}
export interface StudyDetail extends StudySummary {
  workspaceData: EbiosWorkspaceData;
  scenarios: EbiosScenarioRow[];
}

export async function getStudy(tx: TenantTx, studyId: string): Promise<StudyDetail | null> {
  const headRows = await tx.execute(sql`
    SELECT ${STUDY_COLUMNS}
    FROM ebios_studies st LEFT JOIN scopes s ON s.id = st.scope_id
    WHERE st.id = ${studyId}
  `);
  const heads = headRows as unknown as RawStudy[];
  if (heads.length === 0) return null;

  const scenarioRows = (await tx.execute(sql`
    SELECT id, kind, risk_source, target_objective, likelihood, gravity, notes, generated_risk_id
    FROM ebios_scenarios WHERE study_id = ${studyId}
    ORDER BY created_at
  `)) as unknown as {
    id: string;
    kind: 'strategique' | 'operationnel';
    risk_source: string;
    target_objective: string;
    likelihood: EbiosLikelihood | null;
    gravity: number | null;
    notes: string | null;
    generated_risk_id: string | null;
  }[];

  const actionRows = (await tx.execute(sql`
    SELECT a.id, a.scenario_id, a.phase, a.mitre_id, a.mitre_name, a.label
    FROM ebios_actions a
    JOIN ebios_scenarios sc ON sc.id = a.scenario_id
    WHERE sc.study_id = ${studyId}
    ORDER BY a.position, a.created_at
  `)) as unknown as { id: string; scenario_id: string; phase: EbiosPhase; mitre_id: string | null; mitre_name: string | null; label: string }[];

  const byScenario = new Map<string, EbiosActionRow[]>();
  for (const a of actionRows) {
    const list = byScenario.get(a.scenario_id) ?? [];
    list.push({ id: a.id, phase: a.phase, mitreId: a.mitre_id, mitreName: a.mitre_name, label: a.label });
    byScenario.set(a.scenario_id, list);
  }

  return {
    ...toStudySummary(heads[0]!),
    workspaceData: normalizeEbiosWorkspace(heads[0]!.workspace_data),
    scenarios: scenarioRows.map((s) => ({
      id: s.id,
      kind: s.kind,
      riskSource: s.risk_source,
      targetObjective: s.target_objective,
      likelihood: s.likelihood,
      gravity: s.gravity,
      notes: s.notes,
      generatedRiskId: s.generated_risk_id,
      actions: byScenario.get(s.id) ?? [],
    })),
  };
}
