import { canEditModule, parseCustomPermissions } from '@toron/core';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../client.ts';
import * as schema from '../schema/index.ts';
import { withTenant } from '../tenant.ts';
import { startTestDatabase, type TestDatabase } from '../testing.ts';
import { deleteCustomRole, listCustomRoles, upsertCustomRole } from './enterprise-suite.ts';
import { acceptInvitation, createInvitation, listInvitations, previewInvitation } from './invitations.ts';
import { getMembership, resolveMemberAccess, updateMemberRole } from './members.ts';

let pg: TestDatabase<'app' | 'auth'>;
let app: DbHandle;
let auth: DbHandle;
let admin: postgres.Sql;
const id = { a: '', b: '', owner: '', leo: '', nora: '', roleA: '', roleB: '' };

beforeAll(async () => {
  pg = await startTestDatabase({ logins: ['app', 'auth'] });
  app = createDb(pg.uris.app);
  auth = createDb(pg.uris.auth);
  admin = postgres(pg.adminUri, { max: 1, onnotice: () => {} });
  const tenants = await admin<{ id: string }[]>`
    INSERT INTO tenants (name, slug) VALUES ('Meridiane Logistics', 'meridiane'), ('Autre SAS', 'autre') RETURNING id`;
  const users = await admin<{ id: string }[]>`
    INSERT INTO users (email, name) VALUES ('claire@meridiane.example', 'Claire'), ('leo@meridiane.example', 'Léo'), ('nora@meridiane.example', 'Nora')
    RETURNING id`;
  Object.assign(id, { a: tenants[0]!.id, b: tenants[1]!.id, owner: users[0]!.id, leo: users[1]!.id, nora: users[2]!.id });
  await admin`INSERT INTO memberships (tenant_id, user_id, role) VALUES
    (${id.a}, ${id.owner}, 'owner'), (${id.a}, ${id.leo}, 'contributeur'), (${id.b}, ${id.leo}, 'rssi')`;
  const permissions = parseCustomPermissions({ risques: 'gestion', membres: 'gestion' });
  id.roleA = await withTenant(app.db, id.a, (tx) => upsertCustomRole(tx, { tenantId: id.a, name: 'Gestionnaire des risques', permissions }));
  id.roleB = await withTenant(app.db, id.b, (tx) => upsertCustomRole(tx, { tenantId: id.b, name: 'Rôle de l’autre', permissions }));
});

afterAll(async () => {
  await app?.close();
  await auth?.close();
  await admin?.end();
  await pg?.stop();
});

const code = (p: Promise<unknown>) => p.then(() => null, (e: { cause?: { code?: string }; code?: string }) => e.cause?.code ?? e.code);

describe('attribution d’un rôle personnalisé', () => {
  it('donne les droits du rôle dans cette organisation, et rien de plus ailleurs', async () => {
    await withTenant(app.db, id.a, (tx) => updateMemberRole(tx, { tenantId: id.a, userId: id.leo, role: 'lecteur', customRoleId: id.roleA }));
    const here = await resolveMemberAccess(auth.db, id.a, id.leo);
    expect(here!.access).toMatchObject({ role: 'lecteur', custom: { id: id.roleA, name: 'Gestionnaire des risques' } });
    expect(canEditModule(here!.access, 'risques')).toBe(true);
    expect(canEditModule(here!.access, 'documents')).toBe(false);
    expect(canEditModule(here!.access, 'membres')).toBe(false);
    await expect(resolveMemberAccess(auth.db, id.b, id.leo)).resolves.toMatchObject({ access: { role: 'rssi', custom: null } });
    await expect(resolveMemberAccess(auth.db, id.a, id.nora)).resolves.toBeNull();
  });

  it('un changement de droits prend effet immédiatement', async () => {
    await withTenant(app.db, id.a, (tx) => upsertCustomRole(tx, {
      tenantId: id.a, id: id.roleA, name: 'Gestionnaire des risques', permissions: parseCustomPermissions({ incidents: 'gestion' }),
    }));
    const { access } = (await resolveMemberAccess(auth.db, id.a, id.leo))!;
    expect(canEditModule(access, 'risques')).toBe(false);
    expect(canEditModule(access, 'incidents')).toBe(true);
  });

  it('la base refuse le rôle d’une autre organisation et un rôle système cumulé', async () => {
    const assign = (role: 'lecteur' | 'rssi', customRoleId: string) =>
      code(withTenant(app.db, id.a, (tx) => updateMemberRole(tx, { tenantId: id.a, userId: id.leo, role, customRoleId })));
    await expect(assign('lecteur', id.roleB)).resolves.toBe('23503');
    await expect(assign('rssi', id.roleA)).resolves.toBe('23514');
    await expect(withTenant(app.db, id.a, (tx) => getMembership(tx, id.leo))).resolves.toMatchObject({ role: 'lecteur', customRoleId: id.roleA });
  });

  it('un rôle attribué ne se supprime pas ; repasser à un rôle système le libère', async () => {
    await expect(withTenant(app.db, id.a, (tx) => deleteCustomRole(tx, id.roleA))).resolves.toEqual({ ok: false, reason: 'attribue', memberCount: 1 });
    await expect(withTenant(app.db, id.b, (tx) => deleteCustomRole(tx, id.roleA))).resolves.toEqual({ ok: false, reason: 'introuvable' });
    await withTenant(app.db, id.a, (tx) => updateMemberRole(tx, { tenantId: id.a, userId: id.leo, role: 'pilote' }));
    await expect(withTenant(app.db, id.a, (tx) => getMembership(tx, id.leo))).resolves.toMatchObject({ role: 'pilote', customRoleId: null });
  });

  it('une invitation transmet le rôle personnalisé, puis « lecteur » s’il a été supprimé', async () => {
    const invite = (email: string) => withTenant(app.db, id.a, (tx) =>
      createInvitation(tx, { tenantId: id.a, email, role: 'lecteur', customRoleId: id.roleA, invitedBy: id.owner }));
    const nora = await invite('nora@meridiane.example');
    await expect(previewInvitation(auth.db, nora.token)).resolves.toMatchObject({ customRole: { name: 'Gestionnaire des risques' } });
    await expect(acceptInvitation(auth.db, { token: nora.token, userId: id.nora, sessionEmail: 'nora@meridiane.example' })).resolves.toMatchObject({ ok: true });
    await expect(resolveMemberAccess(auth.db, id.a, id.nora)).resolves.toMatchObject({ access: { custom: { id: id.roleA } } });

    await invite('max@meridiane.example');
    await withTenant(app.db, id.a, (tx) => updateMemberRole(tx, { tenantId: id.a, userId: id.nora, role: 'lecteur' }));
    await expect(withTenant(app.db, id.a, (tx) => deleteCustomRole(tx, id.roleA))).resolves.toMatchObject({ ok: true });
    const pending = (await withTenant(app.db, id.a, listInvitations)).find((i) => i.email === 'max@meridiane.example');
    expect(pending).toMatchObject({ role: 'lecteur', customRoleName: null });
  });
});

describe('isolation', () => {
  it('chaque organisation ne voit et ne modifie que ses rôles', async () => {
    await expect(withTenant(app.db, id.a, listCustomRoles)).resolves.toEqual([]);
    await expect(withTenant(app.db, id.b, listCustomRoles)).resolves.toMatchObject([{ id: id.roleB, memberCount: 0 }]);
    await expect(withTenant(app.db, id.a, (tx) => upsertCustomRole(tx, { tenantId: id.a, id: id.roleB, name: 'Détourné', permissions: parseCustomPermissions({}) }))).rejects.toThrow();
  });

  it('le rôle d’identité lit les droits mais ne les modifie pas', async () => {
    await expect(code(auth.db.update(schema.customRoles).set({ name: 'x' }).where(eq(schema.customRoles.id, id.roleB)))).resolves.toBe('42501');
    await expect(code(auth.db.select().from(schema.customRoles))).resolves.toBe('42501');
  });
});
