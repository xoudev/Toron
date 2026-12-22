'use server';

import {
  MEMBERSHIP_ROLES, MEMBERSHIP_ROLE_LABEL, PERMISSION_MODULES, SCOPE_KINDS, appError, assignableRoles, auditChainVerdict, canDefineRoles, canConfigureOrganisation, canManageMembers,
  memberRemovalVerdict, memberRoleChangeVerdict, normalizeDocumentStyle, normalizeEmail, OPTIONAL_MODULES, parseCustomPermissions, type AuditChainVerdict,
  type Access, type MembershipRole,
} from '@toron/core';
import {
  applyOrgStyleToAllDocuments, countOwners, createInvitation, deleteCustomRole, deleteLegalEntity, deleteOrganisationScope, deleteSite, getMembership,
  getOrganisationProfile, isEmailMember, listCustomRoles, removeMember, revokeInvitation, saveLegalEntity, saveOrganisationScope,
  saveSite, setDisabledModules, setMemberExpiration, setWeeklyDigest, updateMemberRole, updateOrganisationBranding, updateOrganisationProfile, upsertCustomRole, verifyAuditChain, withTenant, writeAuditEntry,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { authorizeRole, isActionError, logFailure, type ActionResult } from '@/lib/action-guard';
import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { queueInvitationEmail, type InvitationDelivery } from '@/lib/invitation-email';

export type { ActionResult };

const CONFIG_REFUSAL = 'La configuration de l’organisation est réservée au propriétaire, à la direction, au RSSI et au responsable qualité.';
const MEMBER_REFUSAL = 'La gestion des membres est réservée au propriétaire et à la direction.';
const ROLE_REFUSAL = 'La création et la modification des rôles sont réservées au propriétaire, à la direction et au RSSI.';

/** Un rôle personnalisé repose sur « lecteur » : il ne gère jamais les accès. */
const managesMembers = (access: Access) => canManageMembers(access.role);

const Uuid = z.uuid();
const Name = z.string().trim().min(2, 'Nom trop court : 2 caractères minimum.').max(160, 'Nom trop long : 160 caractères maximum.');
const Siren = z.string().trim().transform((v) => v.replace(/\s+/g, '')).pipe(z.string().regex(/^(\d{9})?$/, 'SIREN invalide : 9 chiffres attendus.'));

function invalid(message: string): ActionResult<never> {
  return { ok: false, error: appError('SAISIE_INVALIDE', message) };
}
function firstIssue(err: z.ZodError, fallback: string): string {
  return err.issues[0]?.message ?? fallback;
}
function revalidateTenant(slug: string): void {
  // Le sous-titre d'organisation vit dans le layout : on revalide l'arborescence.
  revalidatePath(`/t/${slug}`, 'layout');
}

// ── Organisation ────────────────────────────────────────────────────────

const ProfileSchema = z.object({
  name: Name,
  sector: z.string().trim().max(120, 'Secteur trop long : 120 caractères maximum.').transform((v) => v || null),
  employeeCount: z.union([z.literal(''), z.coerce.number().int().min(0).max(100_000_000)])
    .transform((v) => (v === '' ? null : v)),
});

export async function updateOrganisationAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = ProfileSchema.safeParse(input);
  if (!parsed.success) return invalid(firstIssue(parsed.error, 'Profil invalide : vérifiez le nom et l’effectif.'));
  const d = parsed.data;
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const before = await getOrganisationProfile(tx);
      await updateOrganisationProfile(tx, { name: d.name, employeeCount: d.employeeCount, sector: d.sector });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'organisation.update', objectType: 'organisation',
        objectId: auth.tenantId, before: { name: before.name, employeeCount: before.employeeCount, sector: before.sector },
        after: { name: d.name, employeeCount: d.employeeCount, sector: d.sector }, ip: auth.ip, userAgent: auth.userAgent,
      });
    });
    revalidateTenant(slug);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'L’enregistrement du profil a échoué : réessayez.')) };
  }
}

const SAFE_LOGO_DATA_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

const BrandingSchema = z.object({
  logoDataUrl: z.string().max(420_000, 'Logo trop volumineux (300 Ko max).').nullable().optional()
    .transform((v) => (v && v.trim() ? v.trim() : null))
    .refine((v) => v === null || SAFE_LOGO_DATA_RE.test(v), 'Format de logo non supporté (PNG, JPEG ou WebP uniquement).'),
  brandColor: z.string().trim().nullable().optional()
    .transform((v) => (v && v.trim() ? v.trim() : null))
    .refine((v) => v === null || /^#[0-9a-fA-F]{6}$/.test(v), 'Couleur hexadécimale invalide (ex. #1e293b).'),
  docFooterText: z.string().trim().max(240).nullable().optional().transform((v) => (v && v.trim() ? v.trim() : null)),
  website: z.string().trim().max(240).nullable().optional().transform((v) => (v && v.trim() ? v.trim() : null)),
  legalMention: z.string().trim().max(320).nullable().optional().transform((v) => (v && v.trim() ? v.trim() : null)),
  docStyleConfig: z.record(z.string(), z.unknown()).optional(),
});

export async function updateOrganisationBrandingAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = BrandingSchema.safeParse(input);
  if (!parsed.success) return invalid(firstIssue(parsed.error, 'Configuration de marque invalide.'));
  const d = parsed.data;
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const normalizedStyle = d.docStyleConfig
        ? normalizeDocumentStyle({ ...d.docStyleConfig, accentColor: d.brandColor ?? d.docStyleConfig.accentColor }, d.brandColor)
        : undefined;
      await updateOrganisationBranding(tx, {
        logoDataUrl: d.logoDataUrl,
        brandColor: d.brandColor,
        docFooterText: d.docFooterText,
        website: d.website,
        legalMention: d.legalMention,
        docStyleConfig: normalizedStyle,
      });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'organisation.branding_update',
        objectType: 'organisation',
        objectId: auth.tenantId,
        after: { hasLogo: Boolean(d.logoDataUrl), brandColor: d.brandColor, docFooterText: d.docFooterText, layout: normalizedStyle?.layout },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
    });
    revalidateTenant(slug);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'L’enregistrement de la charte visuelle a échoué.')) };
  }
}

export async function applyOrgDocStyleToAllAction(slug: string): Promise<ActionResult<{ updatedCount: number }>> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  try {
    const updatedCount = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const profile = await getOrganisationProfile(tx);
      const count = await applyOrgStyleToAllDocuments(tx, profile.docStyleConfig);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'organisation.doc_style_sync_all',
        objectType: 'organisation',
        objectId: auth.tenantId,
        after: { updatedCount: count, layout: profile.docStyleConfig.layout, fontFamily: profile.docStyleConfig.fontFamily },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return count;
    });
    revalidatePath(`/t/${slug}/documents`, 'layout');
    return { ok: true, data: { updatedCount } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'Impossible d’appliquer la charte à tous les documents.')) };
  }
}

const EntitySchema = z.object({ id: Uuid.optional(), name: Name, siren: Siren });

export async function saveEntityAction(slug: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = EntitySchema.safeParse(input);
  if (!parsed.success) return invalid(firstIssue(parsed.error, 'Entité invalide.'));
  const d = parsed.data;
  try {
    const id = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const entityId = await saveLegalEntity(tx, { tenantId: auth.tenantId, id: d.id, name: d.name, siren: d.siren || null });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: d.id ? 'entity.update' : 'entity.create',
        objectType: 'legal_entity', objectId: entityId, after: { name: d.name, siren: d.siren || null }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return entityId;
    });
    revalidateTenant(slug);
    return { ok: true, data: { id } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ENREGISTREMENT', 'L’enregistrement de l’entité a échoué : réessayez.')) };
  }
}

export async function deleteEntityAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ id: Uuid }).safeParse(input);
  if (!parsed.success) return invalid('Entité invalide : rechargez la page.');
  try {
    const outcome = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const result = await deleteLegalEntity(tx, parsed.data.id);
      if (result === 'supprimee') {
        await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'entity.delete', objectType: 'legal_entity', objectId: parsed.data.id, ip: auth.ip, userAgent: auth.userAgent });
      }
      return result;
    });
    if (outcome === 'sites_rattaches') return { ok: false, error: appError('ENTITE_UTILISEE', 'Cette entité porte encore des sites : supprimez ou rattachez ses sites avant de la retirer.') };
    if (outcome === 'introuvable') return { ok: false, error: appError('INTROUVABLE', 'Cette entité n’existe plus : rechargez la page.') };
    revalidateTenant(slug);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'La suppression de l’entité a échoué : réessayez.')) };
  }
}

const SiteSchema = z.object({
  id: Uuid.optional(), entityId: Uuid, name: Name,
  address: z.string().trim().max(300, 'Adresse trop longue : 300 caractères maximum.').transform((v) => v || null),
});

export async function saveSiteAction(slug: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = SiteSchema.safeParse(input);
  if (!parsed.success) return invalid(firstIssue(parsed.error, 'Site invalide : choisissez une entité et nommez le site.'));
  const d = parsed.data;
  try {
    const id = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const siteId = await saveSite(tx, { tenantId: auth.tenantId, id: d.id, entityId: d.entityId, name: d.name, address: d.address });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: d.id ? 'site.update' : 'site.create', objectType: 'site',
        objectId: siteId, after: { name: d.name, entityId: d.entityId }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return siteId;
    });
    revalidateTenant(slug);
    return { ok: true, data: { id } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ENREGISTREMENT', 'L’enregistrement du site a échoué : vérifiez l’entité choisie puis réessayez.')) };
  }
}

export async function deleteSiteAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ id: Uuid }).safeParse(input);
  if (!parsed.success) return invalid('Site invalide : rechargez la page.');
  try {
    const deleted = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ok = await deleteSite(tx, parsed.data.id);
      if (ok) await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'site.delete', objectType: 'site', objectId: parsed.data.id, ip: auth.ip, userAgent: auth.userAgent });
      return ok;
    });
    if (!deleted) return { ok: false, error: appError('INTROUVABLE', 'Ce site n’existe plus : rechargez la page.') };
    revalidateTenant(slug);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'La suppression du site a échoué : réessayez.')) };
  }
}

// ── Périmètres ──────────────────────────────────────────────────────────

const ScopeSchema = z.object({
  id: Uuid.optional(), name: Name, kind: z.enum(SCOPE_KINDS, { error: 'Choisissez la nature du périmètre.' }),
  entityIds: z.array(Uuid).max(100).default([]), siteIds: z.array(Uuid).max(500).default([]),
});

export async function saveScopeAction(slug: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = ScopeSchema.safeParse(input);
  if (!parsed.success) return invalid(firstIssue(parsed.error, 'Périmètre invalide.'));
  const d = parsed.data;
  try {
    const id = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const scopeId = await saveOrganisationScope(tx, { tenantId: auth.tenantId, id: d.id, name: d.name, kind: d.kind, entityIds: d.entityIds, siteIds: d.siteIds });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: d.id ? 'scope.update' : 'scope.create', objectType: 'scope',
        objectId: scopeId, after: { name: d.name, kind: d.kind, entities: d.entityIds.length, sites: d.siteIds.length }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return scopeId;
    });
    revalidateTenant(slug);
    return { ok: true, data: { id } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ENREGISTREMENT', 'L’enregistrement du périmètre a échoué : réessayez.')) };
  }
}

export async function deleteScopeAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ id: Uuid }).safeParse(input);
  if (!parsed.success) return invalid('Périmètre invalide : rechargez la page.');
  try {
    const result = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const r = await deleteOrganisationScope(tx, parsed.data.id);
      if (r.outcome === 'supprime') {
        await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'scope.delete', objectType: 'scope', objectId: parsed.data.id, ip: auth.ip, userAgent: auth.userAgent });
      }
      return r;
    });
    if (result.outcome === 'utilise') {
      return { ok: false, error: appError('PERIMETRE_UTILISE', `Ce périmètre porte encore ${result.references.join(', ')} : déplacez ou supprimez ces objets avant de le retirer.`) };
    }
    if (result.outcome === 'introuvable') return { ok: false, error: appError('INTROUVABLE', 'Ce périmètre n’existe plus : rechargez la page.') };
    revalidateTenant(slug);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'La suppression du périmètre a échoué : réessayez.')) };
  }
}

// ── Membres & invitations ───────────────────────────────────────────────

/** Rôle choisi à l'écran : un rôle système, ou « custom:<id> ». Un rôle personnalisé repose sur « lecteur ». */
const AssignedRole = z.union([z.enum(MEMBERSHIP_ROLES), z.templateLiteral(['custom:', z.uuid()])], { error: 'Choisissez un rôle.' })
  .transform((v): { role: MembershipRole; customRoleId: string | null } =>
    v.startsWith('custom:') ? { role: 'lecteur', customRoleId: v.slice('custom:'.length) } : { role: v as MembershipRole, customRoleId: null });

const ROLE_GONE = 'Ce rôle personnalisé n’existe plus : rechargez la page.';

const InviteSchema = z.object({
  email: z.email('Adresse e-mail invalide : vérifiez la saisie.').max(254),
  role: AssignedRole,
});

export async function inviteMemberAction(slug: string, input: unknown): Promise<ActionResult<{ link: string; expiresAt: string; email: string; delivery: InvitationDelivery }>> {
  const auth = await authorizeRole(slug, managesMembers, MEMBER_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = InviteSchema.safeParse(input);
  if (!parsed.success) return invalid(firstIssue(parsed.error, 'Invitation invalide.'));
  const { role, customRoleId } = parsed.data.role;
  if (role === 'owner') return invalid('Le rôle de propriétaire s’attribue à un membre existant, jamais par invitation.');
  if (!assignableRoles(auth.access.role).includes(role)) return { ok: false, error: appError('ROLE_INSUFFISANT', 'Ce rôle dépasse vos droits d’attribution.') };
  const email = normalizeEmail(parsed.data.email);
  try {
    const created = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      if (await isEmailMember(tx, email)) return { refused: appError('DEJA_MEMBRE', 'Cette adresse appartient déjà à un membre de l’organisation : modifiez son rôle dans la liste.') };
      if (customRoleId && !(await listCustomRoles(tx)).some((r) => r.id === customRoleId)) return { refused: appError('INTROUVABLE', ROLE_GONE) };
      const inv = await createInvitation(tx, { tenantId: auth.tenantId, email, role, customRoleId, invitedBy: auth.userId });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'invitation.create', objectType: 'invitation',
        objectId: inv.id, after: { role, customRoleId, expiresAt: inv.expiresAt }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return { refused: null, ...inv, delivery: await queueInvitationEmail(tx, inv, auth.userId) };
    });
    if (created.refused) return { ok: false, error: created.refused };
    revalidatePath(`/t/${slug}/parametres`);
    const base = env().BETTER_AUTH_URL.replace(/\/$/, '');
    return { ok: true, data: { link: `${base}/invitations/${created.token}`, expiresAt: created.expiresAt.toISOString(), email, delivery: created.delivery } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_INVITATION', 'L’invitation n’a pas pu être créée : réessayez.')) };
  }
}

export async function revokeInvitationAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, managesMembers, MEMBER_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ id: Uuid }).safeParse(input);
  if (!parsed.success) return invalid('Invitation invalide : rechargez la page.');
  try {
    const revoked = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ok = await revokeInvitation(tx, parsed.data.id);
      if (ok) await writeAuditEntry(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'invitation.revoke', objectType: 'invitation', objectId: parsed.data.id, ip: auth.ip, userAgent: auth.userAgent });
      return ok;
    });
    if (!revoked) return { ok: false, error: appError('INTROUVABLE', 'Cette invitation n’est plus en attente : rechargez la page.') };
    revalidatePath(`/t/${slug}/parametres`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_REVOCATION', 'La révocation a échoué : réessayez.')) };
  }
}

export async function changeMemberRoleAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, managesMembers, MEMBER_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ userId: Uuid, role: AssignedRole }).safeParse(input);
  if (!parsed.success) return invalid('Changement de rôle invalide : rechargez la page.');
  const { userId, role: { role, customRoleId } } = parsed.data;
  try {
    const outcome = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const target = await getMembership(tx, userId);
      if (!target) return { ok: false as const, reason: 'Ce membre ne fait plus partie de l’organisation : rechargez la page.' };
      if (customRoleId && !(await listCustomRoles(tx)).some((r) => r.id === customRoleId)) return { ok: false as const, reason: ROLE_GONE };
      const verdict = memberRoleChangeVerdict({
        actorRole: auth.access.role, actorUserId: auth.userId, targetUserId: userId, targetRole: target.role,
        newRole: role, ownerCount: await countOwners(tx),
      });
      if (!verdict.ok) return verdict;
      if (target.role !== role || target.customRoleId !== customRoleId) {
        await updateMemberRole(tx, { tenantId: auth.tenantId, userId, role, customRoleId });
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId, actorUserId: auth.userId, action: 'membership.change_role', objectType: 'membership',
          objectId: userId, before: { role: target.role, customRoleId: target.customRoleId }, after: { role, customRoleId }, ip: auth.ip, userAgent: auth.userAgent,
        });
      }
      return { ok: true as const };
    });
    if (!outcome.ok) return { ok: false, error: appError('CHANGEMENT_REFUSE', outcome.reason) };
    revalidatePath(`/t/${slug}/parametres`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'Le changement de rôle a échoué : réessayez.')) };
  }
}

export async function setMemberExpirationAction(
  slug: string,
  input: unknown,
): Promise<ActionResult> {
  const auth = await authorizeRole(slug, managesMembers, MEMBER_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ userId: Uuid, expiresOn: z.string().trim().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Date d’expiration invalide.') }).safeParse(input);
  if (!parsed.success) return invalid('Date d’expiration invalide.');
  const { userId, expiresOn } = parsed.data;
  if (userId === auth.userId) return invalid('Vous ne pouvez pas définir une expiration sur votre propre compte.');
  try {
    const expiresAt = expiresOn ? new Date(`${expiresOn}T23:59:59.000Z`) : null;
    const outcome = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const target = await getMembership(tx, userId);
      if (!target) return { ok: false as const, reason: 'Membre introuvable.' };
      if (target.role === 'owner') return { ok: false as const, reason: 'Un propriétaire ne peut pas avoir de date d’expiration.' };
      await setMemberExpiration(tx, userId, expiresAt);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'membership.set_expiration',
        objectType: 'membership',
        objectId: userId,
        after: { expiresAt: expiresAt?.toISOString() ?? null },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return { ok: true as const };
    });
    if (!outcome.ok) return { ok: false, error: appError('EXPIRATION_REFUSEE', outcome.reason) };
    revalidatePath(`/t/${slug}/parametres`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_EXPIRATION', 'La mise à jour de l’expiration a échoué.')) };
  }
}

export async function removeMemberAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, managesMembers, MEMBER_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ userId: Uuid }).safeParse(input);
  if (!parsed.success) return invalid('Membre invalide : rechargez la page.');
  const d = parsed.data;
  try {
    const outcome = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const target = await getMembership(tx, d.userId);
      if (!target) return { ok: false as const, reason: 'Ce membre ne fait plus partie de l’organisation : rechargez la page.' };
      const verdict = memberRemovalVerdict({
        actorRole: auth.access.role, actorUserId: auth.userId, targetUserId: d.userId, targetRole: target.role, ownerCount: await countOwners(tx),
      });
      if (!verdict.ok) return verdict;
      await removeMember(tx, { tenantId: auth.tenantId, userId: d.userId });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'membership.remove', objectType: 'membership',
        objectId: d.userId, before: { role: target.role }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return { ok: true as const };
    });
    if (!outcome.ok) return { ok: false, error: appError('RETRAIT_REFUSE', outcome.reason) };
    revalidatePath(`/t/${slug}/parametres`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_RETRAIT', 'Le retrait du membre a échoué : réessayez.')) };
  }
}

// ── Rôles personnalisés modulaires ──────────────────────────────────────

const CustomRoleSchema = z.object({
  id: Uuid.optional(),
  name: z.string().trim().min(2, 'Nom de rôle requis (2 caractères min).').max(80),
  description: z.string().trim().max(400).optional().nullable(),
  permissions: z.partialRecord(
    z.enum(PERMISSION_MODULES.map((m) => m.key)),
    z.enum(['gestion', 'constat', 'lecture']),
  ).transform(parseCustomPermissions),
});

const roleNameKey = (name: string) => name.trim().toLocaleLowerCase('fr');
const SYSTEM_ROLE_NAMES = new Set(Object.values(MEMBERSHIP_ROLE_LABEL).map(roleNameKey));

export async function saveCustomRoleAction(slug: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeRole(slug, canDefineRoles, ROLE_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = CustomRoleSchema.safeParse(input);
  if (!parsed.success) return invalid(firstIssue(parsed.error, 'Rôle personnalisé invalide.'));
  const d = parsed.data;
  try {
    const saved = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const existing = await listCustomRoles(tx);
      const before = d.id ? existing.find((r) => r.id === d.id) : undefined;
      if (d.id && !before) return { ok: false as const, error: appError('INTROUVABLE', ROLE_GONE) };
      // Deux rôles de même nom seraient indiscernables au moment de les attribuer.
      if (SYSTEM_ROLE_NAMES.has(roleNameKey(d.name)) || existing.some((r) => r.id !== d.id && roleNameKey(r.name) === roleNameKey(d.name))) {
        return { ok: false as const, error: appError('NOM_PRIS', `Un rôle s’appelle déjà « ${d.name} » : choisissez un autre nom.`) };
      }
      const roleId = await upsertCustomRole(tx, {
        tenantId: auth.tenantId,
        id: d.id,
        name: d.name,
        description: d.description ?? null,
        permissions: d.permissions,
      });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: d.id ? 'custom_role.update' : 'custom_role.create',
        objectType: 'custom_role',
        objectId: roleId,
        before: before ? { name: before.name, permissions: before.permissions } : undefined,
        after: { name: d.name, permissions: d.permissions },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return { ok: true as const, id: roleId };
    });
    if (!saved.ok) return saved;
    revalidateTenant(slug);
    return { ok: true, data: { id: saved.id } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ROLE', 'Impossible d’enregistrer ce rôle personnalisé.')) };
  }
}

export async function deleteCustomRoleAction(slug: string, id: string): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canDefineRoles, ROLE_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  if (!Uuid.safeParse(id).success) return invalid('Rôle invalide.');
  try {
    const deleted = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const res = await deleteCustomRole(tx, id);
      if (!res.ok) return res;
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'custom_role.delete',
        objectType: 'custom_role',
        objectId: id,
        before: { name: res.name },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return res;
    });
    if (!deleted.ok) {
      return {
        ok: false,
        error: deleted.reason === 'attribue'
          ? appError('ROLE_ATTRIBUE', `Ce rôle est attribué à ${deleted.memberCount} membre${deleted.memberCount > 1 ? 's' : ''} : donnez-leur un autre rôle avant de le supprimer.`)
          : appError('INTROUVABLE', ROLE_GONE),
      };
    }
    revalidatePath(`/t/${slug}/parametres`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'Impossible de supprimer ce rôle personnalisé.')) };
  }
}

// ── Modules ─────────────────────────────────────────────────────────────

export async function setModulesAction(slug: string, input: unknown): Promise<ActionResult<{ disabled: string[] }>> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ disabled: z.array(z.enum(OPTIONAL_MODULES)).max(OPTIONAL_MODULES.length) }).safeParse(input);
  if (!parsed.success) return invalid('Sélection de modules invalide : rechargez la page.');
  try {
    const disabled = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const before = (await getOrganisationProfile(tx)).disabledModules;
      const saved = await setDisabledModules(tx, parsed.data.disabled);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'organisation.modules', objectType: 'organisation',
        objectId: auth.tenantId, before: { disabled: before }, after: { disabled: saved }, ip: auth.ip, userAgent: auth.userAgent,
      });
      return saved;
    });
    revalidateTenant(slug);
    return { ok: true, data: { disabled } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'Les modules n’ont pas été enregistrés : réessayez.')) };
  }
}

/** Récapitulatif d'échéances du lundi, pour toute l'organisation. */
export async function setWeeklyDigestAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(slug, canConfigureOrganisation, CONFIG_REFUSAL);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ enabled: z.boolean() }).safeParse(input);
  if (!parsed.success) return invalid('Réglage invalide : rechargez la page.');
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const before = (await getOrganisationProfile(tx)).weeklyDigestEnabled;
      await setWeeklyDigest(tx, parsed.data.enabled);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'organisation.weekly_digest', objectType: 'organisation',
        objectId: auth.tenantId, before: { enabled: before }, after: { enabled: parsed.data.enabled }, ip: auth.ip, userAgent: auth.userAgent,
      });
    });
    revalidatePath(`/t/${slug}/parametres`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'Le réglage n’a pas été enregistré : réessayez.')) };
  }
}

// ── Journal d'audit ─────────────────────────────────────────────────────

export interface JournalCheck extends AuditChainVerdict {
  entries: number;
  headSeq: number;
  headHash: string | null;
  checkedAt: string;
}

/**
 * Vérification du chaînage, ouverte à tout membre (l'auditeur en premier) :
 * lecture seule, recalcul fait par la base. La vérification elle-même est
 * inscrite au journal, avec son résultat.
 */
export async function verifyJournalAction(slug: string): Promise<ActionResult<JournalCheck>> {
  const auth = await authorizeRole(slug, () => true, 'La vérification du journal est réservée aux membres de l’organisation.');
  if (isActionError(auth)) return { ok: false, error: auth };
  try {
    const status = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const s = await verifyAuditChain(tx);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'journal.verify', objectType: 'journal',
        objectId: auth.tenantId,
        after: { entries: s.entries, lastSeq: s.lastSeq, headSeq: s.headSeq, intact: s.intact, brokenAtSeq: s.brokenAtSeq },
        ip: auth.ip, userAgent: auth.userAgent,
      });
      return s;
    });
    return {
      ok: true,
      data: {
        ...auditChainVerdict(status),
        entries: status.entries, headSeq: status.headSeq, headHash: status.headHash, checkedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_VERIFICATION', 'La vérification du journal n’a pas abouti : réessayez dans un instant.')) };
  }
}
