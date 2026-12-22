import { createHash } from 'node:crypto';

import { hash } from '@node-rs/argon2';
import { OBLIGATION_CATALOG, assessSupplier, defaultRiskScale, nis2Deadlines, recyfPreExclusions, riskBand } from '@toron/core';
import { controlTemplates, recyf } from '@toron/frameworks';
import postgres from 'postgres';

import * as vie from './activite.ts';
import * as conf from './conformite.ts';
import { DOCUMENTS } from './documents.ts';
import { LOGO, NULLSEC, PEOPLE, SITES, demoId, userId, type Person } from './entreprise.ts';
import { evidences } from './preuves.ts';
import * as sec from './securite.ts';

// Jeu de démonstration « Nullsec Corp ». Une seule transaction, identifiants
// stables et « ON CONFLICT DO NOTHING » : relancer la commande n'écrase jamais
// une fiche modifiée dans l'application. À exécuter avec le rôle propriétaire.

type Row = Record<string, unknown>;
const TEXT_ARRAY = 1009;
const UUID_ARRAY = 2951;
const ARGON2_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
const T = NULLSEC.tenantId;
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const pick = <V>(map: ReadonlyMap<string, V>, key: string, what: string): V => {
  const value = map.get(key);
  if (value === undefined) throw new Error(`Jeu Nullsec Corp : ${what} inconnu(e) : ${key}`);
  return value;
};

export async function seedNullsecTenant(connectionString: string): Promise<void> {
  const client = postgres(connectionString, { max: 1, onnotice: () => {} });
  try {
    const password = await hash(NULLSEC.password, ARGON2_OPTIONS);
    await client.begin((sql) => fill(sql, password));
  } finally {
    await client.end();
  }
}

async function fill(sql: postgres.TransactionSql, password: string): Promise<void> {
  /** Insère des lignes de mêmes colonnes ; l'organisation est ajoutée partout. */
  const add = async (table: string, rows: readonly Row[], tenant = true): Promise<void> => {
    for (let i = 0; i < rows.length; i += 100) {
      const lot = rows.slice(i, i + 100).map((r) => (tenant ? { tenant_id: T, ...r } : r));
      await sql`INSERT INTO ${sql(table)} ${sql(lot as postgres.SerializableParameter[] & Row[])} ON CONFLICT DO NOTHING`;
    }
  };
  const json = (value: unknown) => sql.json(value as postgres.JSONValue);
  const texts = (values: readonly string[]) => sql.array([...values], TEXT_ARRAY);
  const uuids = (values: readonly string[]) => sql.array([...values], UUID_ARRAY);
  const u = (p: Person | null) => (p ? userId(p) : null);
  const at = (day: string, hour = '10:00') => `${day}T${hour}:00Z`;

  // ── Référentiels déjà chargés ─────────────────────────────────────────
  const reqRows = await sql<{ id: string; code: string; framework_id: string; ref: string; leaf: boolean }[]>`
    SELECT r.id, f.code, f.id AS framework_id, r.ref_id AS ref,
           NOT EXISTS (SELECT 1 FROM requirements c WHERE c.parent_id = r.id) AS leaf
    FROM requirements r JOIN frameworks f ON f.id = r.framework_id
    WHERE f.tenant_id IS NULL ORDER BY f.code, r.sort_order`;
  if (reqRows.length === 0) throw new Error('Référentiels absents : lancez d’abord leur chargement, puis relancez la commande.');
  const requirement = new Map(reqRows.map((r) => [`${r.code}:${r.ref}`, r.id]));
  const framework = new Map(reqRows.map((r) => [r.code, r.framework_id]));
  const req = (key: string) => pick(requirement, key, 'exigence');
  const fw = (code: string) => pick(framework, code, 'référentiel');

  // ── Organisation, sites, comptes ──────────────────────────────────────
  const scopeSmsi = demoId('perimetre', 'smsi');
  const scopeQms = demoId('perimetre', 'qms');
  const scope = (key: 'smsi' | 'qms') => (key === 'smsi' ? scopeSmsi : scopeQms);
  await add('tenants', [{
    id: T, name: NULLSEC.name, slug: NULLSEC.slug, plan: 'entreprise', employee_count: 92, sector: 'Cybersécurité et services managés',
    logo_data_url: LOGO, brand_color: '#FF6B1A', website: 'https://www.nullsec.example', doc_footer_text: 'Nullsec Corp — diffusion maîtrisée',
    legal_mention: 'Nullsec Corp SAS, société fictive de démonstration — Cours Charlemagne, 69002 Lyon',
    doc_style_config: json({ layout: 'moderne', fontFamily: 'sans', accentColor: '#B4470F', showLogo: true, showCartouche: true, showClassificationBanner: true, showPageNumbers: true }),
    created_at: at('2026-01-05'),
  }], false);
  await add('legal_entities', [{
    id: NULLSEC.entityId, name: 'Nullsec Corp SAS', nis2_sector: 'services_tic', employee_count: 92, turnover_meur: '11.8', balance_sheet_meur: '7.4', nis2_registration: 'en_cours',
  }]);
  await add('sites', SITES.map((s) => ({ id: demoId('site', s.key), entity_id: NULLSEC.entityId, name: s.name, address: s.address })));
  const people = Object.keys(PEOPLE) as Person[];
  for (const p of people) {
    const { email, name, role } = PEOPLE[p];
    await add('users', [{ id: userId(p), email, name, email_verified: true, created_at: at('2026-01-05') }], false);
    await sql`
      INSERT INTO accounts (id, user_id, account_id, provider_id, password)
      SELECT ${demoId('compte', p)}, ${userId(p)}, ${userId(p)}, 'credential', ${password}
      WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE user_id = ${userId(p)} AND provider_id = 'credential')`;
    await add('memberships', [{ id: demoId('adhesion', p), user_id: userId(p), role, created_at: at('2026-01-05') }]);
  }
  await add('custom_roles', [{ id: demoId('role', vie.CUSTOM_ROLE.key), name: vie.CUSTOM_ROLE.name, description: vie.CUSTOM_ROLE.description, permissions: json(vie.CUSTOM_ROLE.permissions) }]);
  const siteIds = SITES.map((s) => demoId('site', s.key));
  await add('scopes', [
    { id: scopeSmsi, name: 'Sécurité de l’information — toutes activités', kind: 'smsi', entity_ids: uuids([NULLSEC.entityId]), site_ids: uuids(siteIds) },
    { id: scopeQms, name: 'Qualité de service', kind: 'qms', entity_ids: uuids([NULLSEC.entityId]), site_ids: uuids(siteIds) },
  ]);
  await add('scope_frameworks', [
    ...['iso27001', 'recyf', 'rgpd'].map((c) => ({ scope_id: scopeSmsi, framework_id: fw(c), activated_at: at('2026-01-19') })),
    { scope_id: scopeQms, framework_id: fw('iso9001'), activated_at: at('2026-04-01') },
  ]);

  // ── Processus et actifs ───────────────────────────────────────────────
  const process = new Map(conf.PROCESSES.map((p) => [p.key, p]));
  const processId = (key: string) => demoId('processus', pick(process, key, 'processus').key);
  await add('processes', conf.PROCESSES.map((p) => ({
    id: processId(p.key), family: p.family, name: p.name, pilot_user_id: u(p.pilot), version: p.version, workflow: p.workflow,
    sipoc: json(Object.fromEntries(['suppliers', 'inputs', 'activities', 'outputs', 'clients'].map((k, i) => [k, p.sipoc[i]]))),
    kpis: json(p.kpis.map(([label, actual, target, tone]) => ({ label, actual, target, tone }))),
    covered_requirements: json(p.covers.map(([f, code, mutualized]) => ({ framework: f, code, mutualized }))),
    interactions: json(p.interactions.map(([dir, name]) => ({ dir, name }))),
  })));
  const assetKeys = new Map(sec.ASSETS.map((a) => [a[0], a[0]]));
  const assetId = (key: string) => demoId('actif', pick(assetKeys, key, 'actif'));
  await add('assets', sec.ASSETS.map(([key, name, category, description, owner, d, i, c, p]) => ({
    id: assetId(key), name, category, description, owner_user_id: u(owner), scope_id: scopeSmsi, dicp_d: d, dicp_i: i, dicp_c: c, dicp_p: p, created_at: at('2026-02-10'),
  })));

  // ── Contrôles repris du catalogue ─────────────────────────────────────
  const templates = new Map(controlTemplates().map((t) => [t.key, t]));
  const controlKeys = new Map(sec.CONTROLS.map((c) => [c[0], c]));
  const controlId = (key: string) => demoId('controle', pick(controlKeys, key, 'contrôle')[0]);
  /** Mise en œuvre des contrôles par exigence : une même phrase sert plusieurs référentiels. */
  const covering = new Map<string, { text: string; since: string }[]>();
  const links: Row[] = [];
  await add('controls', sec.CONTROLS.map(([key, owner, text, since]) => {
    const t = pick(templates, key, 'modèle de contrôle');
    for (const m of t.mappings) {
      for (const ref of m.refs) {
        const k = `${m.framework}:${ref}`;
        links.push({ control_id: controlId(key), requirement_id: req(k) });
        covering.set(k, [...(covering.get(k) ?? []), { text, since }]);
      }
    }
    return { id: controlId(key), title: t.title, description: text, owner_user_id: u(owner), review_frequency: t.frequency, status: 'actif', template_key: key, activated_on: since, created_at: at(since) };
  }));
  await add('control_requirements', links);

  // ── Preuves ───────────────────────────────────────────────────────────
  const files = evidences();
  const evidenceKeys = new Map(files.map((e) => [e.key, e.key]));
  const evidenceId = (key: string) => demoId('preuve', pick(evidenceKeys, key, 'preuve'));
  // La preuve de remplacement d'abord : l'ancienne y fait référence.
  for (const e of [...files].sort((a, b) => Number(Boolean(a.supersededBy)) - Number(Boolean(b.supersededBy)))) {
    await add('evidences', [{
      id: evidenceId(e.key), title: e.title, type: e.type, file_name: e.file, content: e.content, sha256: sha256(e.content), collected_at: e.collected, valid_until: e.validUntil,
      recurrence: e.recurrence, collector_user_id: u(e.collector), superseded_by: e.supersededBy ? evidenceId(e.supersededBy[0]) : null, superseded_at: e.supersededBy?.[1] ?? null, created_at: at(e.collected, '16:00'),
    }]);
    await add('evidence_links', [
      ...e.controls.map((c) => ({ evidence_id: evidenceId(e.key), target_type: 'control', target_id: controlId(c) })),
      ...(e.requirements ?? []).map((r) => ({ evidence_id: evidenceId(e.key), target_type: 'requirement', target_id: req(r) })),
    ]);
  }
  const ev = (key: string | null) => (key ? evidenceId(key) : null);
  await add('control_reviews', sec.CONTROL_REVIEWS.map(([key, on, who, method, result, text, evidence]) => ({
    id: demoId('revue-controle', `${key}:${on}`), control_id: controlId(key), reviewed_on: on, reviewer_user_id: u(who), method, result, observations: text, evidence_id: ev(evidence), created_at: at(on, '15:00'),
  })));

  // ── Risques ───────────────────────────────────────────────────────────
  const scale = defaultRiskScale();
  const band = ([g, v]: readonly [number, number]) => {
    const b = riskBand(g, v, scale);
    if (b === null) throw new Error(`Jeu Nullsec Corp : cotation (${g}, ${v}) hors échelle.`);
    return b;
  };
  await add('risk_scales', [{ id: demoId('echelle', '1'), version: 1, size: scale.size, g_labels: json(scale.gLabels), v_labels: json(scale.vLabels), bands: json(scale.bands) }]);
  const riskKeys = new Map(sec.RISKS.map((r) => [r.key, r]));
  const riskId = (key: string) => demoId('risque', pick(riskKeys, key, 'risque').key);
  await add('risks', sec.RISKS.map((r) => ({
    id: riskId(r.key), scope_id: scopeSmsi, title: r.title, business_value: r.value, asset_ref: r.assets[0] ? assetId(r.assets[0]) : null, scenario: r.scenario, source: r.source,
    gross_g: r.gross[0], gross_v: r.gross[1], net_g: r.net[0], net_v: r.net[1], treatment: r.treatment, residual_target: r.target, owner_user_id: u(r.owner), next_review: r.nextReview, created_at: at('2026-02-10'),
  })));
  await add('risk_controls', sec.RISKS.flatMap((r) => r.controls.map((c) => ({ risk_id: riskId(r.key), control_id: controlId(c) }))));
  await add('asset_risks', sec.RISKS.flatMap((r) => r.assets.map((a) => ({ asset_id: assetId(a), risk_id: riskId(r.key) }))));
  await add('process_risks', sec.RISKS.flatMap((r) => r.processes.map((p) => ({ id: demoId('risque-processus', `${r.key}:${p}`), process_id: processId(p), risk_id: riskId(r.key) }))));
  const rating = (r: sec.DemoRisk, when: string, net: readonly [number, number]) => ({
    id: demoId('cotation', `${r.key}:${when}`), risk_id: riskId(r.key), gross_g: r.gross[0], gross_v: r.gross[1], gross_band: band(r.gross),
    net_g: net[0], net_v: net[1], net_band: band(net), scale_version: 1, rated_by: u('ines'), rated_at: at(when),
  });
  await add('risk_history', sec.RISKS.flatMap((r) => [rating(r, '2026-02-10', r.february), rating(r, '2026-12-15', r.net)]));
  await add('risk_acceptances', sec.RISKS.flatMap((r) => (r.acceptance ? [{
    id: demoId('acceptation', r.key), risk_id: riskId(r.key), accepted_by_user: u(r.acceptance.by), accepted_at: r.acceptance.at, rationale: r.acceptance.rationale, expires_at: r.acceptance.expires,
  }] : [])));

  // ── Étude EBIOS RM ────────────────────────────────────────────────────
  const studyId = demoId('etude', 'hune-2026');
  await add('ebios_studies', [{ id: studyId, title: sec.EBIOS_TITLE, scope_id: scopeSmsi, workshop: 5, workspace_data: json(sec.EBIOS_WORKSPACE), created_at: at('2026-01-26') }]);
  await add('ebios_scenarios', sec.EBIOS_SCENARIOS.map((s) => ({
    id: demoId('scenario', s.key), study_id: studyId, kind: 'operationnel', risk_source: s.source, target_objective: s.objective, likelihood: s.likelihood,
    generated_risk_id: s.risk ? riskId(s.risk) : null, gravity: s.gravity, strategic_ref: s.strategicRef, notes: s.notes, created_at: at('2026-02-04'),
  })));
  await add('ebios_actions', sec.EBIOS_SCENARIOS.flatMap((s) => s.chain.map(([phase, mitre, name, label], i) => ({
    id: demoId('technique', `${s.key}:${i}`), scenario_id: demoId('scenario', s.key), phase, position: s.chain.slice(0, i).filter((c) => c[0] === phase).length, mitre_id: mitre, mitre_name: name, label,
  }))));

  // ── Documents ─────────────────────────────────────────────────────────
  const documentKeys = new Map(DOCUMENTS.map((d) => [d.key, d]));
  const documentId = (key: string) => demoId('document', pick(documentKeys, key, 'document').key);
  await add('documents', DOCUMENTS.map((d) => ({
    id: documentId(d.key), type: d.type, title: d.title, scope_id: scope(d.scope), owner_user_id: u(d.owner), review_due: d.reviewDue, process_id: d.process ? processId(d.process) : null,
    acknowledgement_required: d.acknowledgement ?? false, classification: d.classification, created_at: at(d.versions[0]!.createdAt),
  })));
  await add('document_requirements', DOCUMENTS.flatMap((d) => d.covers.map((c) => ({ document_id: documentId(d.key), requirement_id: req(c) }))));
  await add('document_versions', DOCUMENTS.flatMap((d) => d.versions.map((v) => ({
    id: demoId('version', `${d.key}:${v.semver}`), document_id: documentId(d.key), semver: v.semver, file_name: 'document.html', status: v.status, created_by: u(v.author),
    body: v.body, body_sha256: sha256(v.body), change_note: v.changeNote, submitted_by: v.submittedAt ? u(v.author) : null, submitted_at: v.submittedAt ? at(v.submittedAt, '14:00') : null,
    approved_by: u(v.approver ?? null), approved_at: v.approvedAt ? at(v.approvedAt, '09:30') : null, approval_comment: v.approvalComment ?? null,
    published_at: v.status === 'publie' && v.approvedAt ? at(v.approvedAt, '09:30') : null, created_at: at(v.createdAt),
  }))));

  // ── Circuits de validation ────────────────────────────────────────────
  const approver = (a: conf.DemoApprover) =>
    a === '@pilote' ? { kind: 'pilote' } : a.startsWith('@') ? { kind: 'role', role: a.slice(1) } : { kind: 'membre', userId: userId(a as Person) };
  await add('approval_circuits', conf.APPROVAL_CIRCUITS.map((c) => ({
    id: demoId('circuit', c.process ?? c.documentType ?? 'defaut'), process_id: c.process ? processId(c.process) : null, document_type: c.documentType ?? null,
    steps: json(c.steps.map(([label, rule, approvers]) => ({ label, rule, approvers: approvers.map(approver) }))), updated_by: userId('sofia'), created_at: at('2026-12-01'),
  })));
  for (const r of conf.APPROVAL_REQUESTS) {
    const id = demoId('demande-validation', r.key);
    const version = r.version ? demoId('version', r.version) : null;
    const target = r.process ? processId(r.process) : null;
    const steps = r.steps.map(([label, rule, approvers]) => ({ label, rule, approverIds: approvers.map(userId) }));
    // Une demande ne s'ouvre que sur un objet encore à valider, et ses décisions
    // ne se rejouent pas : la base refuse de toucher une demande close.
    const created = await sql`
      INSERT INTO approval_requests (id, tenant_id, version_id, process_id, steps, requested_by, requested_at)
      SELECT ${id}, ${T}, ${version}::uuid, ${target}::uuid, ${json(steps)}, ${userId(r.by)}, ${at(r.on, '14:00')}::timestamptz
      WHERE ${r.closedOn !== undefined}
         OR EXISTS (SELECT 1 FROM document_versions WHERE id = ${version} AND status = 'en_revue')
         OR EXISTS (SELECT 1 FROM processes WHERE id = ${target} AND workflow = 'relecture')
      ON CONFLICT DO NOTHING RETURNING id`;
    if (created.length === 0) continue;
    await add('approval_decisions', r.decisions.map(([step, who, on, comment]) => ({
      id: demoId('decision-validation', `${r.key}:${step}:${who}`), request_id: id, step_index: step, user_id: userId(who), decision: 'approuve', comment, decided_at: at(on, '16:30'),
    })));
    if (r.closedOn) await sql`UPDATE approval_requests SET status = 'approuvee', closed_at = ${at(r.closedOn, '16:30')} WHERE id = ${id}`;
  }

  // Lectures : la charte et la PSSI sont signées par tous, la procédure d'incident attend deux personnes.
  const unread: Readonly<Record<string, readonly Person[]>> = { incidents: ['nadia', 'thomas'] };
  await add('document_acknowledgements', DOCUMENTS.filter((d) => d.acknowledgement).flatMap((d) => {
    const v = d.versions.filter((x) => x.status === 'publie').at(-1)!;
    return people.filter((p) => !(unread[d.key] ?? []).includes(p)).map((p, i) => ({
      version_id: demoId('version', `${d.key}:${v.semver}`), user_id: userId(p), acknowledged_at: new Date(Date.parse(at(v.approvedAt!)) + (i + 1) * 26 * 3_600_000).toISOString(),
    }));
  }));

  // ── Fournisseurs ──────────────────────────────────────────────────────
  const supplierKeys = new Map(conf.SUPPLIERS.map((s) => [s.key, s]));
  const supplierId = (key: string) => demoId('fournisseur', pick(supplierKeys, key, 'fournisseur').key);
  await add('suppliers', conf.SUPPLIERS.map((s) => ({
    id: supplierId(s.key), name: s.name, tier: s.tier, services: s.services, data_categories: texts(s.data), contract_status: s.contract, owner_user_id: u(s.owner), next_review: s.nextReview, created_at: at('2026-01-20'),
  })));
  await add('supplier_assessments', conf.SUPPLIERS.flatMap((s) => s.assessments.map(([on, answers, notes]) => {
    const result = assessSupplier(answers, s.tier);
    if (!result.ok) throw new Error(`Jeu Nullsec Corp : évaluation incomplète pour ${s.name}.`);
    return { id: demoId('evaluation-fournisseur', `${s.key}:${on}`), supplier_id: supplierId(s.key), assessed_on: on, assessor_user_id: u('sofia'), answers: json(answers), score: result.score, rating: result.rating, notes };
  })));
  await add('supplier_attestations', conf.SUPPLIERS.flatMap((s) => s.attestations.map(([kind, label, issued, until]) => ({
    id: demoId('attestation', `${s.key}:${kind}`), supplier_id: supplierId(s.key), kind, label, issued_on: issued, valid_until: until, created_by: u('sofia'),
  }))));
  await add('supplier_requests', conf.SUPPLIER_REQUESTS.map((r) => ({
    id: demoId('demande-fournisseur', r.key), supplier_id: supplierId(r.supplier), contact_name: r.contact, contact_email: r.email, message: r.message,
    // Jeton jamais émis : le lien public de démonstration n'est pas utilisable.
    token_hash: sha256(`jeton-non-emis:${r.key}:${T}`), status: r.status, due_on: r.due, expires_on: r.expires, answers: json(r.answers), comments: json(r.comments),
    requested_by: u(r.requestedBy), submitted_at: r.submittedAt, created_at: at('2026-12-15'),
  })));

  // ── Évaluations de conformité ─────────────────────────────────────────
  const recyfData = recyf();
  const excluded = recyfPreExclusions(recyfData.objectives.flatMap((o) => o.means), 'ei', recyfData.version);
  const overrides: Readonly<Record<string, conf.ItemOverrides>> = {
    'iso-initiale': {
      ...conf.ISO27001_MARCH_ITEMS,
      ...Object.fromEntries(Object.entries(conf.ISO27001_MARCH_GAPS).map(([ref, text]) => [ref, ['ecart', text] as const])),
      'A.8.30': conf.ISO27001_ITEMS['A.8.30']!,
    },
    'iso-certification': conf.ISO27001_ITEMS,
    'recyf-2026': { ...conf.RECYF_ITEMS, ...Object.fromEntries(excluded.refs.map((ref) => [ref, ['non_applicable', excluded.justification] as const])) },
    'rgpd-2026': conf.RGPD_ITEMS,
    'iso9001-2026': conf.ISO9001_ITEMS,
  };
  await add('assessments', conf.ASSESSMENTS.map((a) => ({
    id: demoId('evaluation', a.key), framework_id: fw(a.framework), scope_id: scope(a.scope), campaign_label: a.label, status: a.status, started_at: a.started, closed_at: a.closed, created_at: a.started,
  })));
  for (const a of conf.ASSESSMENTS) {
    const limit = a.closed ?? '2026-12-22';
    await add('assessment_items', reqRows.filter((r) => r.code === a.framework && r.leaf).map((r) => {
      const known = (covering.get(`${r.code}:${r.ref}`) ?? []).filter((c) => c.since <= limit.slice(0, 10));
      const [status, text] = overrides[a.key]?.[r.ref] ?? (known.length > 0 ? (['conforme', known.slice(0, 2).map((c) => c.text).join(' ')] as const) : (['a_evaluer', ''] as const));
      return {
        id: demoId('item', `${a.key}:${r.ref}`), assessment_id: demoId('evaluation', a.key), requirement_id: r.id, status, statement: status === 'non_applicable' ? null : text || null,
        soa_included: status !== 'non_applicable', soa_justification: status === 'non_applicable' ? text : null,
        assessed_by: status === 'a_evaluer' ? null : u(a.assessor), assessed_at: status === 'a_evaluer' ? null : a.closed ?? at('2026-12-16'),
      };
    }));
  }

  // ── Vulnérabilités, incidents, écarts, audits ─────────────────────────
  await add('vulnerabilities', sec.VULNERABILITIES.map((v) => ({
    id: demoId('vulnerabilite', v.key), title: v.title, source: v.source, campaign_name: v.campaign, cve_id: v.cve, cvss_score: v.cvss, severity: v.severity, status: v.status, detected_at: v.detected, due_date: v.due,
    remediated_at: v.remediated, affected_asset_id: assetId(v.asset), linked_risk_id: v.risk ? riskId(v.risk) : null, owner_user_id: u(v.owner), description: v.description, remediation_notes: v.remediation, created_by: u('ines'), created_at: at(v.detected),
  })));
  await add('incidents', sec.INCIDENTS.map((i) => ({
    id: demoId('incident', i.key), title: i.title, description: i.description, severity: i.severity, status: i.status, opened_at: i.opened, qualified_at: i.qualified, nis2_important: i.important,
    nis2_criteria: i.criteria ? json(i.criteria) : null, gdpr_breach: i.gdpr, rex: i.rex, owner_user_id: u(i.owner), closed_at: i.closed, created_at: i.opened,
  })));
  await add('incident_events', sec.INCIDENTS.flatMap((i) => i.events.map(([when, kind, text, who], n) => ({
    id: demoId('evenement', `${i.key}:${n}`), incident_id: demoId('incident', i.key), at: when, kind, description: text, author_user_id: u(who),
  }))));
  await add('incident_notifications', sec.INCIDENTS.flatMap((i) => {
    if (!i.qualified) return [];
    const sent = new Map(i.notifications.map(([kind, when]) => [kind as string, when]));
    return nis2Deadlines(new Date(i.qualified), i.gdpr).filter((n) => i.important || n.kind === 'cnil_72h').map((n) => ({
      id: demoId('notification', `${i.key}:${n.kind}`), incident_id: demoId('incident', i.key), kind: n.kind, due_at: n.dueAt, sent_at: sent.get(n.kind) ?? null,
    }));
  }));
  await add('nonconformities', conf.NONCONFORMITIES.map((n) => ({
    id: demoId('ecart', n.key), title: n.title, description: n.description, source: n.source, process_ref: pick(process, n.process, 'processus').name, gravity: n.gravity, cost_estimate: n.cost, immediate_action: n.immediate,
    root_cause: n.root ? json(n.root) : null, status: n.status, opened_at: n.opened, detected_by: u(n.detectedBy), owner_user_id: u(n.owner), closed_at: n.closed, effectiveness_check_at: n.check, created_at: n.opened,
  })));

  // ── Plan d'action ─────────────────────────────────────────────────────
  const originKind: Partial<Record<vie.DemoAction['origin'], string>> = {
    risk: 'risque', finding: 'constat', incident: 'incident', nc: 'ecart', assessment: 'evaluation', review: 'revue-direction', supplier: 'fournisseur', exercise: 'exercice', vulnerability: 'vulnerabilite',
  };
  const actionKeys = new Map(vie.ACTIONS.map((a) => [a.key, a.key]));
  const actionId = (key: string) => demoId('action', pick(actionKeys, key, 'action'));
  await add('actions', vie.ACTIONS.map((a) => ({
    id: actionId(a.key), title: a.title, description: a.description, origin_type: a.origin, origin_id: a.from && originKind[a.origin] ? demoId(originKind[a.origin]!, a.from) : null, owner_user_id: u(a.owner),
    due_date: a.due, priority: a.priority, effort: a.effort, status: a.status, created_at: at(a.created), updated_at: at(a.updated),
  })));
  await add('action_links', vie.ACTIONS.flatMap((a) => [
    ...(a.controls ?? []).map((c) => ({ action_id: actionId(a.key), target_type: 'control', target_id: controlId(c) })),
    ...(a.requirements ?? []).map((r) => ({ action_id: actionId(a.key), target_type: 'requirement', target_id: req(r) })),
  ]));
  await add('action_subtasks', vie.ACTIONS.flatMap((a) => (a.subtasks ?? []).map(([title, done], i) => ({ id: demoId('etape', `${a.key}:${i}`), action_id: actionId(a.key), title, done, sort_order: i }))));
  await add('action_comments', vie.ACTIONS.flatMap((a) => (a.comments ?? []).map(([who, when, body], i) => ({ id: demoId('commentaire-action', `${a.key}:${i}`), action_id: actionId(a.key), author_user_id: u(who), body, created_at: when }))));
  await sql`UPDATE vulnerabilities SET linked_action_id = ${actionId('compteur')} WHERE id = ${demoId('vulnerabilite', 'quota')} AND linked_action_id IS NULL`;
  await sql`UPDATE vulnerabilities SET linked_action_id = ${actionId('micrologiciel')} WHERE id = ${demoId('vulnerabilite', 'terrapin')} AND linked_action_id IS NULL`;

  // ── Audits et demandes de l'organisme de certification ────────────────
  await add('audits', conf.AUDITS.map((a) => ({
    id: demoId('audit', a.key), title: a.title, framework_id: fw(a.framework), scope_id: scope(a.scope), status: a.status, planned_at: a.planned, lead_auditor: u(a.lead), created_at: at(a.status === 'clos' ? '2026-05-19' : '2026-12-01'),
  })));
  const fromFinding = new Map(vie.ACTIONS.filter((a) => a.origin === 'finding').map((a) => [a.from, a.key]));
  await add('audit_findings', conf.AUDITS.flatMap((a) => a.findings.map((f) => ({
    id: demoId('constat', f.key), audit_id: demoId('audit', a.key), requirement_ref: f.ref, type: f.type, description: f.description, action_id: fromFinding.has(f.key) ? actionId(fromFinding.get(f.key)!) : null, created_at: at(a.planned, '16:00'),
  }))));
  await add('pbc_requests', conf.PBC_REQUESTS.map(([code, title, text, who, due, status, evidence, doc, response, comment]) => ({
    id: demoId('piece', code), audit_id: demoId('audit', 'certification-2027'), code, title, description: text, assignee_id: u(who), requested_by: u('thomas'), due_date: due, status,
    evidence_id: ev(evidence), document_id: doc ? documentId(doc) : null, response_note: response, auditor_comment: comment,
  })));

  // ── Obligations, dérogations, revues d'accès ──────────────────────────
  const catalog = new Map(OBLIGATION_CATALOG.map((o) => [o.key, o]));
  await add('obligations', conf.OBLIGATIONS.map(([key, who, status, text, due]) => {
    const o = pick(catalog, key, 'obligation');
    return { id: demoId('obligation', key), entity_id: NULLSEC.entityId, regime: o.regime, catalog_key: key, title: o.title, source: o.source, description: text, owner_user_id: u(who), status, due_date: due };
  }));
  await add('obligations', conf.OWN_OBLIGATIONS.map(([key, regime, title, source, text, who, status, due]) => ({
    id: demoId('obligation', key), entity_id: NULLSEC.entityId, regime, title, source, description: text, owner_user_id: u(who), status, due_date: due,
  })));
  await add('policy_exceptions', sec.EXCEPTIONS.map((x) => ({
    id: demoId('derogation', x.key), title: x.title, rule: x.rule, justification: x.justification, compensating_measures: x.measures, control_id: x.control ? controlId(x.control) : null, asset_id: x.asset ? assetId(x.asset) : null,
    requested_by: u(x.requestedBy), owner_user_id: u(x.owner), starts_on: x.starts, expires_on: x.expires, status: x.status, decided_by: u(x.decidedBy), decided_at: x.decidedAt, decision_note: x.note,
    closed_by: u(x.closed?.by ?? null), closed_at: x.closed?.at ?? null, closure_note: x.closed?.note ?? null, created_at: x.requestedAt,
  })));
  await add('access_review_campaigns', sec.ACCESS_CAMPAIGNS.map((c) => ({
    id: demoId('revue-acces', c.key), title: c.title, target_system: c.system, reviewer_user_id: u(c.reviewer), due_date: c.due, status: c.closed ? 'cloturee' : 'ouverte',
    sealed_evidence_id: c.key === 't3' ? evidenceId('revue-acces') : null, closed_at: c.closed, created_by: u('ines'), created_at: c.created,
  })));
  await add('access_review_items', sec.ACCESS_CAMPAIGNS.flatMap((c) => c.items.map(([name, email, level, privileged, last, decision, why]) => ({
    id: demoId('compte-revu', `${c.key}:${name}`), campaign_id: demoId('revue-acces', c.key), account_name: name, account_email: email, privilege_level: level, is_privileged: privileged, last_login_at: last,
    decision, justification: why, decided_by: decision === 'en_attente' ? null : u(c.reviewer), decided_at: decision === 'en_attente' ? null : c.closed ?? '2026-12-17T14:00:00+01:00',
  }))));

  // ── Continuité, formations, satisfaction, revues de direction ─────────
  await add('continuity_activities', vie.CONTINUITY_ACTIVITIES.map((a) => ({
    id: demoId('activite', a.key), name: a.name, description: a.description, owner_user_id: u(a.owner), process_id: processId(a.process), criticality: a.criticality, rto_hours: String(a.rto), rpo_hours: String(a.rpo),
    degraded_mode: a.degraded, plan_document_id: documentId('pca'), assessed_on: '2026-03-24', created_by: u('sofia'),
  })));
  await add('continuity_activity_assets', vie.CONTINUITY_ACTIVITIES.flatMap((a) => a.assets.map((k) => ({ activity_id: demoId('activite', a.key), asset_id: assetId(k) }))));
  await add('continuity_activity_suppliers', vie.CONTINUITY_ACTIVITIES.flatMap((a) => a.suppliers.map((k) => ({ activity_id: demoId('activite', a.key), supplier_id: supplierId(k) }))));
  await add('continuity_exercises', vie.CONTINUITY_EXERCISES.map((e) => ({
    id: demoId('exercice', e.key), title: e.title, kind: e.kind, scheduled_on: e.on, status: e.status, result: e.result, recovery_minutes: e.minutes, findings: e.findings, evidence_id: ev(e.evidence), lead_user_id: u(e.lead), created_by: u('sofia'),
  })));
  await add('continuity_exercise_activities', vie.CONTINUITY_EXERCISES.flatMap((e) => e.activities.map((k) => ({ exercise_id: demoId('exercice', e.key), activity_id: demoId('activite', k) }))));
  await add('training_sessions', vie.TRAININGS.map((t) => ({
    id: demoId('formation', t.key), title: t.title, kind: t.kind, held_on: t.on, duration_minutes: t.minutes, audience: t.audience, expected_count: t.expected, attended_count: t.attended, provider: t.provider, notes: t.notes, evidence_id: ev(t.evidence), created_by: u('nadia'),
  })));
  await add('training_attendees', vie.TRAININGS.flatMap((t) => t.attendees.map((p) => ({ session_id: demoId('formation', t.key), user_id: userId(p) }))));
  await add('customer_surveys', vie.SURVEYS.map((s) => ({
    id: demoId('enquete', s.key), title: s.title, method: s.method, segment: s.segment, closed_on: s.on, invited_count: s.invited, respondents: s.respondents, promoters: s.promoters, passives: s.passives, detractors: s.detractors,
    satisfied: s.satisfied, target: s.target, findings: s.findings, evidence_id: ev(s.evidence), owner_user_id: u(s.owner), created_by: u('sofia'),
  })));
  await add('management_reviews', vie.REVIEWS.map((r) => ({ id: demoId('revue-direction', r.key), title: r.title, scope_label: 'Sécurité et qualité', status: r.status, held_at: r.held, next_review_at: r.next })));
  await add('review_participants', vie.REVIEWS.flatMap((r) => r.participants.map((p) => ({ id: demoId('participant', `${r.key}:${p}`), review_id: demoId('revue-direction', r.key), user_id: userId(p) }))));
  await add('review_decisions', vie.REVIEWS.flatMap((r) => r.decisions.map(([body, action], i) => ({ id: demoId('decision', `${r.key}:${i}`), review_id: demoId('revue-direction', r.key), body, action_id: action ? actionId(action) : null }))));

  // ── Vie privée et intelligence artificielle ───────────────────────────
  const processingId = (key: string) => demoId('traitement', key);
  await add('processing_activities', vie.PROCESSING.map((p) => ({
    id: processingId(p.key), entity_id: NULLSEC.entityId, name: p.name, purpose: p.purpose, legal_basis: p.basis, legal_basis_detail: p.basisDetail, data_subjects: texts(p.subjects), data_categories: texts(p.categories),
    sensitive_data: p.sensitive, recipients: p.recipients, transfers_outside_eu: false, retention: p.retention, security_measures: p.security, owner_user_id: u(p.owner), last_reviewed_on: '2026-11-12',
  })));
  await add('processing_processors', vie.PROCESSING.flatMap((p) => p.suppliers.map((s) => ({ processing_id: processingId(p.key), supplier_id: supplierId(s) }))));
  await add('dpia_assessments', vie.DPIAS.map((d) => ({
    id: demoId('aipd', d.key), processing_id: processingId(d.processing), title: d.title, status: d.status, necessity_summary: d.necessity, risks_summary: d.risks, mitigation_measures: d.measures, residual_risk: d.residual,
    dpo_opinion: d.opinion, reviewer_user_id: u(d.reviewer), validated_at: d.validated, next_review_at: d.next, created_by: u('sofia'),
  })));
  await add('dsar_requests', vie.DSAR.map((d) => ({
    id: demoId('demande-droits', d.key), reference: d.reference, requester_label: d.requester, right_type: d.right, received_at: d.received, due_at: d.due, status: d.status, identity_verified: d.verified, owner_user_id: u('sofia'),
    response_summary: d.response, closed_at: d.closed, created_by: u('sofia'),
  })));
  await add('ai_systems', vie.AI_SYSTEMS.map((s) => ({
    id: demoId('ia', s.key), name: s.name, provider: s.provider, purpose: s.purpose, domain: s.domain, deployment_role: s.role, risk_level: s.level, uses_personal_data: s.personal, human_oversight: s.oversight,
    transparency_notice: s.notice, fria_done: s.fria, technical_doc_ready: s.doc, status: s.status, owner_user_id: u(s.owner), processing_id: s.processing ? processingId(s.processing) : null, next_review_at: s.next, created_by: u('ines'),
  })));

  // ── Réponses types, questionnaires, centre de confiance ───────────────
  const answer = new Map(vie.KNOWLEDGE.map((k) => [k[0], k]));
  await add('knowledge_qa', vie.KNOWLEDGE.map(([key, category, question, text, tags, control, who, verified]) => ({
    id: demoId('reponse', key), category, question, answer: text, tags: texts(tags), linked_control_id: control ? controlId(control) : null, owner_user_id: u(who), verified_at: verified,
  })));
  await add('security_questionnaires', vie.QUESTIONNAIRES.map((q) => ({ id: demoId('questionnaire', q.key), title: q.title, client_name: q.client, due_date: q.due, status: q.status, owner_id: u(q.owner), created_at: at(q.status === 'termine' ? '2026-11-06' : '2026-12-15') })));
  await add('questionnaire_items', vie.QUESTIONNAIRES.flatMap((q) => q.items.map(([section, question, source, status, confidence], i) => {
    const known = source && 'kb' in source ? pick(answer, source.kb, 'réponse type') : null;
    return {
      id: demoId('question', `${q.key}:${i}`), questionnaire_id: demoId('questionnaire', q.key), position: i, section, question, answer: known ? known[3] : source && 'text' in source ? source.text : null,
      source_label: known ? `Réponse type — ${known[1]}` : source ? 'Politique de sécurité v2.0' : null, confidence, status,
    };
  })));
  await add('trust_center_configs', [{
    id: demoId('confiance', 'page'), enabled: true, headline: vie.TRUST_CENTER.headline, intro: vie.TRUST_CENTER.intro, security_email: vie.TRUST_CENTER.email,
    certifications: json(vie.TRUST_CENTER.certifications), subprocessors_visible: true, controls_visible: true, faq: json(vie.TRUST_CENTER.faq),
  }]);
  const nda = 'En accédant au dossier de sécurité confidentiel, vous vous engagez à ne pas divulguer les documents transmis à des tiers et à les utiliser exclusivement pour l’évaluation de sécurité de notre organisation.';
  await add('trust_access_requests', vie.TRUST_REQUESTS.map((r) => ({
    id: demoId('acces-confiance', r.key), requester_name: r.name, requester_email: r.email, company: r.company, reason: r.reason, nda_accepted_at: r.at, nda_sha256: sha256(nda), status: r.status,
    reviewed_by: u(r.reviewedBy), reviewed_at: r.reviewedAt, created_at: r.at,
  })));

  // ── Automatisations, connecteurs, échanges, historique ────────────────
  await add('automation_rules', vie.AUTOMATIONS.map((r) => ({
    id: demoId('automatisation', r.key), name: r.name, description: r.description, trigger_kind: r.definition.trigger, action_kind: 'workflow', enabled: r.enabled, workflow_definition: json(r.definition), created_by: u('ines'),
  })));
  await add('compliance_connectors', vie.CONNECTORS.map((c) => ({
    id: demoId('connecteur', c.key), kind: c.kind, name: c.name, target: c.target, schedule: 'manual', linked_control_id: controlId(c.control), auto_evidence: false, active: true, last_run_at: c.at, last_status: c.status, last_summary: c.summary,
  })));
  await add('connector_runs', vie.CONNECTORS.map((c) => ({
    id: demoId('collecte', c.key), connector_id: demoId('connecteur', c.key), status: c.status, summary: c.summary, checks: json(c.checks), drift_count: c.checks.filter((k) => !k.passed).length, executed_at: c.at,
  })));
  const commentTarget = {
    risk: riskId, control: controlId, document: documentId, supplier: supplierId,
    nc: (k: string) => demoId('ecart', k), incident: (k: string) => demoId('incident', k), vulnerability: (k: string) => demoId('vulnerabilite', k),
  } as const;
  await add('object_comments', vie.COMMENTS.map(([type, key, who, when, body, cited], i) => ({
    id: demoId('echange', String(i)), object_type: type, object_id: commentTarget[type](key), author_id: u(who), body, mentioned_user_ids: uuids(cited.map(userId)), created_at: when,
  })));
  await add('compliance_snapshots', vie.SNAPSHOTS.map(([on, pct, critical, high, vulns, overdue, fresh]) => ({
    id: demoId('instantane', on), captured_on: on, compliance_pct: pct, controls_active: sec.CONTROLS.filter((c) => c[3] <= on).length, risks_critical: critical, risks_high: high, vulns_open: vulns, actions_overdue: overdue, evidences_fresh_pct: fresh,
    entity_breakdown: json([{ kind: 'smsi', scopeName: 'Sécurité de l’information — toutes activités', risks: sec.RISKS.length, frameworks: 3 }, { kind: 'qms', scopeName: 'Qualité de service', risks: 0, frameworks: 1 }]),
  })));
}
