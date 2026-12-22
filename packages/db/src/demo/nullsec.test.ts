import { createHash } from 'node:crypto';

import { verify } from '@node-rs/argon2';
import { hardenDocumentHtml } from '@toron/core';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../client.ts';
import * as schema from '../schema/index.ts';
import { seedFrameworkCatalog, seedIso27001Framework, seedRecyfFramework } from '../seed.ts';
import { withTenant } from '../tenant.ts';
import { listMyPendingApprovals } from '../queries/approvals.ts';
import { startTestDatabase, type TestDatabase } from '../testing.ts';
import * as vie from './activite.ts';
import * as conf from './conformite.ts';
import { DOCUMENTS } from './documents.ts';
import { NULLSEC, PEOPLE, demoId, employees, userId } from './entreprise.ts';
import { seedNullsecTenant } from './nullsec.ts';
import { evidences } from './preuves.ts';
import * as sec from './securite.ts';

/** Démonstration « Nullsec Corp » : chargement complet, cohérence des contenus, relance sans effet. */

let base: TestDatabase<'app'>;
let admin: postgres.Sql;
let app: DbHandle;
const T = NULLSEC.tenantId;
const total = <X>(list: readonly X[], of: (x: X) => readonly unknown[]) => list.reduce((n, x) => n + of(x).length, 0);
const count = async (table: string) => {
  const [row] = await admin`SELECT count(*)::int AS n FROM ${admin(table)} WHERE tenant_id = ${T}`;
  return (row as { n: number }).n;
};

beforeAll(async () => {
  base = await startTestDatabase({ logins: ['app'] });
  admin = base.admin;
  app = createDb(base.uris.app);
  await seedRecyfFramework(base.adminUri);
  await seedIso27001Framework(base.adminUri);
  await seedFrameworkCatalog(base.adminUri);
  await seedNullsecTenant(base.adminUri);
}, 180_000);
afterAll(async () => {
  await app?.close();
  await base?.stop();
});

describe('chargement', () => {
  // « ON CONFLICT DO NOTHING » tairait une ligne écartée : chaque table est comptée.
  it.each([
    ['memberships', Object.keys(PEOPLE).length],
    ['processes', conf.PROCESSES.length],
    ['assets', sec.ASSETS.length],
    ['controls', sec.CONTROLS.length],
    ['control_reviews', sec.CONTROL_REVIEWS.length],
    ['risks', sec.RISKS.length],
    ['risk_history', sec.RISKS.length * 2],
    ['risk_controls', total(sec.RISKS, (r) => r.controls)],
    ['ebios_actions', total(sec.EBIOS_SCENARIOS, (s) => s.chain)],
    ['documents', DOCUMENTS.length],
    ['document_versions', total(DOCUMENTS, (d) => d.versions)],
    ['document_requirements', total(DOCUMENTS, (d) => d.covers)],
    ['approval_circuits', conf.APPROVAL_CIRCUITS.length],
    ['approval_requests', conf.APPROVAL_REQUESTS.length],
    ['approval_decisions', total(conf.APPROVAL_REQUESTS, (r) => r.decisions)],
    ['evidences', evidences().length],
    ['evidence_links', total(evidences(), (e) => [...e.controls, ...(e.requirements ?? [])])],
    ['suppliers', conf.SUPPLIERS.length],
    ['supplier_assessments', total(conf.SUPPLIERS, (s) => s.assessments)],
    ['vulnerabilities', sec.VULNERABILITIES.length],
    ['incident_events', total(sec.INCIDENTS, (i) => i.events)],
    ['nonconformities', conf.NONCONFORMITIES.length],
    ['audit_findings', total(conf.AUDITS, (a) => a.findings)],
    ['pbc_requests', conf.PBC_REQUESTS.length],
    ['obligations', conf.OBLIGATIONS.length + conf.OWN_OBLIGATIONS.length],
    ['actions', vie.ACTIONS.length],
    ['action_links', total(vie.ACTIONS, (a) => [...(a.controls ?? []), ...(a.requirements ?? [])])],
    ['processing_activities', vie.PROCESSING.length],
    ['questionnaire_items', total(vie.QUESTIONNAIRES, (q) => q.items)],
    ['object_comments', vie.COMMENTS.length],
  ])('%s : %i lignes', async (table, expected) => {
    expect(await count(table)).toBe(expected);
  });

  it('se relance sans doublon et sans écraser une fiche modifiée', async () => {
    const before = [await count('actions'), await count('assessment_items'), await count('document_versions')];
    const id = demoId('risque', sec.RISKS[0]!.key);
    await admin`UPDATE risks SET title = 'Titre revu par un utilisateur' WHERE id = ${id}`;
    await seedNullsecTenant(base.adminUri);
    expect([await count('actions'), await count('assessment_items'), await count('document_versions')]).toEqual(before);
    const [row] = await admin`SELECT title FROM risks WHERE id = ${id}`;
    expect(row).toEqual({ title: 'Titre revu par un utilisateur' });
    await admin`UPDATE risks SET title = ${sec.RISKS[0]!.title} WHERE id = ${id}`;
  });

  it('reste invisible depuis une autre organisation', async () => {
    const other = demoId('organisation', 'autre');
    await admin`INSERT INTO tenants (id, name, slug, plan) VALUES (${other}, 'Autre organisation', 'autre-organisation', 'standard')`;
    const read = (tenant: string) => withTenant(app.db, tenant, (tx) => tx.select({ id: schema.risks.id }).from(schema.risks));
    expect(await read(other)).toEqual([]);
    expect(await read(T)).toHaveLength(sec.RISKS.length);
  });

  it('ouvre chaque compte avec le mot de passe annoncé', async () => {
    const rows = await admin<{ email: string; password: string }[]>`SELECT u.email, a.password FROM accounts a JOIN users u ON u.id = a.user_id ORDER BY u.email`;
    expect(rows.map((r) => r.email)).toEqual(Object.values(PEOPLE).map((p) => p.email).sort());
    for (const r of rows) expect(await verify(r.password, NULLSEC.password)).toBe(true);
  });
});

describe('contenus', () => {
  it('conserve les documents tels quels après le nettoyage HTML de l’application', () => {
    for (const v of DOCUMENTS.flatMap((d) => d.versions)) expect(hardenDocumentHtml(v.body)).toBe(v.body);
  });

  it('rédige des documents complets, approuvés par une autre personne que leur auteur', () => {
    for (const d of DOCUMENTS) {
      // La première PSSI était une version d'attente : seule la dernière version compte ici.
      const words = d.versions.at(-1)!.body.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
      expect(words, d.key).toBeGreaterThan(200);
      for (const v of d.versions) {
        if (v.status === 'publie') expect(v.approver, `${d.key} ${v.semver}`).toBeDefined();
        if (v.approver) expect(v.approver, `${d.key} ${v.semver}`).not.toBe(v.author);
      }
    }
  });

  it('scelle chaque preuve avec l’empreinte de son fichier', async () => {
    const rows = await admin<{ title: string; file_name: string; content: Buffer; sha256: string }[]>`SELECT title, file_name, content, sha256 FROM evidences WHERE tenant_id = ${T}`;
    for (const r of rows) {
      expect(createHash('sha256').update(r.content).digest('hex'), r.title).toBe(r.sha256);
      if (r.file_name.endsWith('.pdf')) expect(r.content.subarray(0, 5).toString()).toBe('%PDF-');
      expect(r.content.length, r.title).toBeGreaterThan(200);
    }
  });

  it('produit les mêmes fichiers à chaque chargement', () => {
    const digest = () => evidences().map((e) => createHash('sha256').update(e.content).digest('hex'));
    expect(digest()).toEqual(digest());
  });

  it('justifie chaque exigence évaluée', async () => {
    const rows = await admin`
      SELECT a.campaign_label, r.ref_id FROM assessment_items i JOIN assessments a ON a.id = i.assessment_id JOIN requirements r ON r.id = i.requirement_id
      WHERE i.tenant_id = ${T} AND i.status <> 'a_evaluer' AND coalesce(i.statement, i.soa_justification, '') = ''`;
    expect(rows).toEqual([]);
  });

  it('rattache chaque action à un objet existant', async () => {
    const tables: Record<string, string> = {
      risk: 'risks', finding: 'audit_findings', incident: 'incidents', nc: 'nonconformities', assessment: 'assessments', review: 'management_reviews', supplier: 'suppliers', exercise: 'continuity_exercises', vulnerability: 'vulnerabilities',
    };
    const rows = await admin<{ title: string; origin_type: string; origin_id: string | null }[]>`SELECT title, origin_type::text, origin_id FROM actions WHERE tenant_id = ${T} AND origin_type <> 'manual'`;
    for (const r of rows) {
      const found = await admin`SELECT 1 FROM ${admin(tables[r.origin_type]!)} WHERE id = ${r.origin_id} AND tenant_id = ${T}`;
      expect(found.length, r.title).toBe(1);
    }
  });

  it('n’utilise que des adresses réservées aux exemples', async () => {
    const all = JSON.stringify([PEOPLE, employees(), DOCUMENTS, sec, conf, vie, evidences().map((e) => e.content.toString('latin1'))]);
    const domains = new Set([...all.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)].map((m) => m[1]!));
    for (const d of domains) expect(d).toMatch(/\.example$/);
    expect(all).not.toMatch(/lorem ipsum|meridiane|\btodo\b|\[à compléter\]/i);
  });

  it('garde des effectifs identiques d’un écran à l’autre', async () => {
    const [t] = await admin`SELECT employee_count FROM tenants WHERE id = ${T}`;
    const annual = vie.TRAININGS.find((x) => x.key === 'annuelle')!;
    expect(t).toEqual({ employee_count: employees().length });
    expect(annual.expected).toBe(employees().length);
    const sheet = evidences().find((e) => e.key === 'emargement')!.content.toString('utf8');
    expect(sheet.match(/;présent;/g)).toHaveLength(annual.attended!);
    for (const s of vie.SURVEYS) if (s.method === 'nps') expect(s.promoters! + s.passives! + s.detractors!).toBe(s.respondents);
  });

  it('appuie chaque revue de contrôle sur une preuve déjà collectée, par une autre personne que le responsable', () => {
    const files = new Map(evidences().map((e) => [e.key, e.collected]));
    const owners = new Map(sec.CONTROLS.map(([key, owner]) => [key, owner]));
    for (const [control, on, reviewer, , , , evidence] of sec.CONTROL_REVIEWS) {
      expect(reviewer, control).not.toBe(owners.get(control));
      if (evidence) expect(files.get(evidence)! <= on, `${control} ${on}`).toBe(true);
    }
  });

  it('ouvre une validation pour tout ce qui est en relecture, et donne à chaque valideur ce qui l’attend', async () => {
    const waiting = conf.APPROVAL_REQUESTS.filter((r) => !r.closedOn);
    expect(waiting.flatMap((r) => r.version ?? []).sort()).toEqual(DOCUMENTS.flatMap((d) => d.versions.filter((v) => v.status === 'en_revue').map((v) => `${d.key}:${v.semver}`)).sort());
    expect(waiting.flatMap((r) => r.process ?? []).sort()).toEqual(conf.PROCESSES.filter((p) => p.workflow === 'relecture').map((p) => p.key).sort());
    for (const r of conf.APPROVAL_REQUESTS) for (const [, , approvers] of r.steps) expect(approvers, r.key).not.toContain(r.by);
    const mine = (p: 'ines' | 'adrien' | 'hugo') => withTenant(app.db, T, (tx) => listMyPendingApprovals(tx, userId(p)));
    expect((await mine('ines')).map((i) => i.title).sort()).toEqual(['Achats et fournisseurs v0.9', 'Support aux clients v1.0']);
    expect(await mine('adrien')).toHaveLength(2);
    expect(await mine('hugo')).toEqual([]);
  });

  it('fait valider les acceptations de risque par la direction', () => {
    for (const r of sec.RISKS) if (r.acceptance) expect(PEOPLE[r.acceptance.by].role, r.key).toBe('direction');
    expect(userId('adrien')).not.toBe(userId('ines'));
  });
});
