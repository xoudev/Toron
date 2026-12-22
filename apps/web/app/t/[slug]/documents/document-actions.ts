'use server';

import { createHash } from 'node:crypto';

import {
  appError,
  canEditModule,
  canApproveVersion,
  canConfigureOrganisation,
  canReadDocument,
  DOCUMENT_CLASSIFICATIONS,
  hardenDocumentHtml,
  nextSemver,
  normalizeDocumentStyle,
} from '@toron/core';
import {
  acknowledgeDocument,
  addVersion,
  createDocument,
  deleteDocument,
  findOpenRequest,
  getAcknowledgementStatus,
  getDocumentAccessByVersion,
  getDocumentRef,
  getEffectiveCircuit,
  getOrganisationProfile,
  getVersionBody,
  getVersionSnapshot,
  isTenantMember,
  latestSemver,
  linkRequirement,
  listDocumentRequirementIds,
  listVersions,
  publishVersion,
  requestApproval,
  returnVersionToDraft,
  setAcknowledgementRequired,
  setDocumentArchived,
  setDocumentProcess,
  submitVersionForReview,
  unlinkRequirement,
  updateDocument,
  updateDocumentStyle,
  versionNeedsCircuit,
  withTenant,
  withdrawApproval,
  writeAuditEntry,
  type DocumentVersionRow,
  type DocumentVersionSnapshot,
} from '@toron/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  authorizeModule,
  authorizeRole,
  isActionError,
  logFailure,
  type ActionResult,
} from '@/lib/action-guard';
import { antivirusGate } from '@/lib/antivirus';
import { appDb } from '@/lib/db';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export type { ActionResult };

const authorizeReader = (slug: string) => authorizeRole(slug, () => true, 'Accès refusé.');

const DocType = z.enum(['pssi', 'politique', 'procedure', 'charte', 'pca_pra', 'fiche_processus', 'autre']);
const Classification = z.enum(DOCUMENT_CLASSIFICATIONS);
const Semver = z.string().trim().regex(/^\d+(\.\d+){0,2}$/, 'Version attendue au format « 1.0 ».');
const DateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ')
  .optional()
  .nullable();

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = ['pdf', 'doc', 'docx', 'odt', 'txt', 'md', 'ppt', 'pptx', 'xls', 'xlsx'];

const CreateSchema = z.object({
  type: DocType,
  title: z.string().trim().min(2, '2 caractères minimum').max(200),
  scopeId: z.uuid().optional().nullable(),
  processId: z.uuid().optional().nullable(),
  ownerUserId: z.uuid().optional().nullable(),
  reviewDue: DateStr,
  classification: Classification.optional().default('interne'),
  allowedUserIds: z.array(z.uuid()).max(100).optional().default([]),
});

export async function createDocumentAction(
  slug: string,
  input: unknown,
): Promise<ActionResult<{ documentId: string }>> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = CreateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: appError('SAISIE_INVALIDE', 'Document invalide : un type et un intitulé (2 caractères min) sont requis.') };
  }
  const d = parsed.data;
  try {
    const documentId = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const id = await createDocument(tx, {
        tenantId: auth.tenantId,
        type: d.type,
        title: d.title,
        scopeId: d.scopeId ?? null,
        processId: d.processId ?? null,
        ownerUserId: d.ownerUserId ?? null,
        reviewDue: d.reviewDue ?? null,
        classification: d.classification,
        allowedUserIds: d.allowedUserIds,
      });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'document.create',
        objectType: 'document',
        objectId: id,
        after: { type: d.type, title: d.title, classification: d.classification, ownerUserId: d.ownerUserId ?? null, reviewDue: d.reviewDue ?? null },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return id;
    });
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: { documentId } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_CREATION', 'La création du document a échoué : réessayez.')) };
  }
}

export async function addVersionAction(slug: string, formData: FormData): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };

  const documentId = String(formData.get('documentId') ?? '');
  const semver = String(formData.get('semver') ?? '');
  const changeNote = String(formData.get('changeNote') ?? '').trim().slice(0, 500) || null;
  const file = formData.get('file');

  if (!z.uuid().safeParse(documentId).success) {
    return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de document invalide.') };
  }
  if (!Semver.safeParse(semver).success) {
    return { ok: false, error: appError('SAISIE_INVALIDE', 'Numéro de version invalide : attendu « 1.0 ».') };
  }
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: appError('FICHIER_MANQUANT', 'Choisissez un fichier à téléverser.') };
  }
  if (file.size > MAX_BYTES) {
    return { ok: false, error: appError('FICHIER_TROP_GROS', 'Fichier trop volumineux : 10 Mo maximum.') };
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_EXT.includes(ext)) {
    return { ok: false, error: appError('TYPE_REFUSE', `Type de fichier non autorisé (.${ext}). Formats admis : ${ALLOWED_EXT.join(', ')}.`) };
  }

  try {
    const content = Buffer.from(await file.arrayBuffer());
    const scan = await antivirusGate(auth, { name: file.name, content, sha256: createHash('sha256').update(content).digest('hex') });
    if (!scan.ok) return { ok: false, error: scan.error };
    const verdict = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return 'refuse' as const;
      const versionId = await addVersion(tx, {
        tenantId: auth.tenantId,
        documentId,
        semver,
        fileName: file.name,
        content,
        changeNote,
        createdBy: auth.userId,
      });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'document.version_add',
        objectType: 'document_version',
        objectId: versionId,
        after: { documentId, semver, fileName: file.name, changeNote, antivirus: scan.antivirus },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return 'ok' as const;
    });
    if (verdict === 'refuse') return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document classifié.') };
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_VERSION', 'L’ajout de la version a échoué : le numéro existe peut-être déjà.')) };
  }
}

export async function writeVersionAction(slug: string, input: unknown): Promise<ActionResult<{ versionId: string }>> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z
    .object({
      documentId: z.uuid(),
      semver: Semver,
      body: z.string().trim().min(1, 'Le contenu est vide.').max(1_500_000),
      changeNote: z.string().trim().max(500).optional().nullable(),
      styleConfig: z.record(z.string(), z.unknown()).optional().nullable(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', parsed.error.issues[0]?.message ?? 'Saisie invalide.') };
  const d = parsed.data;
  const body = hardenDocumentHtml(d.body);
  try {
    const out = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, d.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return { denied: true as const };
      const profile = await getOrganisationProfile(tx);
      const style = d.styleConfig ? normalizeDocumentStyle(d.styleConfig, profile.brandColor) : undefined;
      if (style) {
        await updateDocumentStyle(tx, d.documentId, style);
      }
      const vid = await addVersion(tx, {
        tenantId: auth.tenantId,
        documentId: d.documentId,
        semver: d.semver,
        fileName: 'document.html',
        body,
        changeNote: d.changeNote ?? null,
        styleConfig: style ?? null,
        createdBy: auth.userId,
      });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'document.version_write',
        objectType: 'document_version',
        objectId: vid,
        after: { documentId: d.documentId, semver: d.semver, changeNote: d.changeNote ?? null },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return { denied: false as const, versionId: vid };
    });
    if (out.denied) return { ok: false, error: appError('ACCES_REFUSE', 'Vous n’avez pas accès à ce document classifié.') };
    revalidatePath(`/t/${slug}/documents`);
    revalidatePath(`/t/${slug}/documents/editer/${d.documentId}`);
    return { ok: true, data: { versionId: out.versionId } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_VERSION', 'L’enregistrement a échoué : ce numéro de version existe peut-être déjà : changez-le (champ « v »), puis réessayez.')) };
  }
}

export async function updateDocumentStyleAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid(), styleConfig: z.record(z.string(), z.unknown()) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Configuration de style invalide.') };
  try {
    const ok = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, parsed.data.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return false;
      const prof = await getOrganisationProfile(tx);
      const style = normalizeDocumentStyle(parsed.data.styleConfig, prof.brandColor);
      await updateDocumentStyle(tx, parsed.data.documentId, style);
      return true;
    });
    if (!ok) return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document.') };
    revalidatePath(`/t/${slug}/documents/editer/${parsed.data.documentId}`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'L’enregistrement du style a échoué.')) };
  }
}

export async function setDocumentProcessAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid(), processId: z.uuid().nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Rattachement invalide.') };
  try {
    await withTenant(appDb().db, auth.tenantId, (tx) => setDocumentProcess(tx, parsed.data.documentId, parsed.data.processId));
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_RATTACHEMENT', 'Le rattachement au processus a échoué.')) };
  }
}

const UpdateSchema = z.object({
  documentId: z.uuid(),
  title: z.string().trim().min(2, '2 caractères minimum').max(200),
  ownerUserId: z.uuid().nullable(),
  reviewDue: DateStr,
  classification: Classification.optional(),
  allowedUserIds: z.array(z.uuid()).max(100).optional(),
});

export async function updateDocumentAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = UpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: appError('SAISIE_INVALIDE', 'Fiche invalide : un intitulé de 2 caractères au moins est requis.') };
  }
  const d = parsed.data;
  try {
    const res = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, d.documentId);
      if (!ref) return 'introuvable' as const;
      if (!canReadDocument(auth.access, auth.userId, ref)) return 'refuse' as const;
      if (d.ownerUserId && d.ownerUserId !== ref.ownerUserId && !(await isTenantMember(tx, d.ownerUserId))) return 'proprietaire' as const;
      const n = await updateDocument(tx, {
        documentId: d.documentId,
        title: d.title,
        ownerUserId: d.ownerUserId,
        reviewDue: d.reviewDue ?? null,
        classification: d.classification,
        allowedUserIds: d.allowedUserIds,
      });
      if (n === 0) return 'introuvable' as const;
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'document.update', objectType: 'document', objectId: d.documentId,
        before: { title: ref.title, ownerUserId: ref.ownerUserId, reviewDue: ref.reviewDue, classification: ref.classification },
        after: { title: d.title, ownerUserId: d.ownerUserId, reviewDue: d.reviewDue ?? null, classification: d.classification ?? ref.classification },
        ip: auth.ip, userAgent: auth.userAgent,
      });
      return 'ok' as const;
    });
    if (res === 'introuvable') return { ok: false, error: appError('INTROUVABLE', 'Ce document n’existe plus : rechargez la page.') };
    if (res === 'refuse') return { ok: false, error: appError('ACCES_REFUSE', 'Vous n’avez pas les droits sur ce document classifié.') };
    if (res === 'proprietaire') return { ok: false, error: appError('PROPRIETAIRE_INVALIDE', 'Le propriétaire choisi ne fait plus partie de l’organisation : choisissez-en un autre.') };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'La mise à jour du document a échoué : réessayez.')) };
  }
}

export async function archiveDocumentAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid(), archived: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const ok = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, parsed.data.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return false;
      await setDocumentArchived(tx, parsed.data.documentId, parsed.data.archived);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: parsed.data.archived ? 'document.archive' : 'document.restore',
        objectType: 'document',
        objectId: parsed.data.documentId,
        after: { title: ref.title, archived: parsed.data.archived },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return true;
    });
    if (!ok) return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document.') };
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ARCHIVAGE', 'L’opération a échoué.')) };
  }
}

export async function deleteDocumentAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const ok = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, parsed.data.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return false;
      const n = await deleteDocument(tx, parsed.data.documentId);
      if (n === 0) return false;
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'document.delete',
        objectType: 'document',
        objectId: parsed.data.documentId,
        before: { title: ref.title, classification: ref.classification },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return true;
    });
    if (!ok) return { ok: false, error: appError('ACCES_REFUSE', 'Suppression impossible ou droits insuffisants.') };
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SUPPRESSION', 'La suppression du document a échoué.')) };
  }
}

export async function getVersionBodyAction(slug: string, input: unknown): Promise<ActionResult<{ body: string | null }>> {
  const auth = await authorizeReader(slug);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ versionId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const out = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const meta = await getDocumentAccessByVersion(tx, parsed.data.versionId);
      if (!meta || !canReadDocument(auth.access, auth.userId, meta)) return { denied: true as const };
      const body = await getVersionBody(tx, parsed.data.versionId, { publishedOnly: !canEditModule(auth.access, 'documents') });
      return { denied: false as const, body };
    });
    if (out.denied) return { ok: false, error: appError('ACCES_REFUSE', 'Ce document est classifié : accès refusé.') };
    return { ok: true, data: { body: out.body } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'La lecture du contenu a échoué.')) };
  }
}

export async function getVersionSnapshotAction(
  slug: string,
  input: unknown,
): Promise<ActionResult<{ snapshot: DocumentVersionSnapshot | null }>> {
  const auth = await authorizeReader(slug);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ versionId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const out = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const meta = await getDocumentAccessByVersion(tx, parsed.data.versionId);
      if (!meta || !canReadDocument(auth.access, auth.userId, meta)) return { denied: true as const };
      const profile = await getOrganisationProfile(tx);
      const snapshot = await getVersionSnapshot(tx, parsed.data.versionId, { publishedOnly: !canEditModule(auth.access, 'documents') }, profile.brandColor);
      return { denied: false as const, snapshot };
    });
    if (out.denied) return { ok: false, error: appError('ACCES_REFUSE', 'Ce document est classifié : accès refusé.') };
    return { ok: true, data: { snapshot: out.snapshot } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'La lecture de la version a échoué.')) };
  }
}

/** Soumet un brouillon : à son circuit s'il en a un (valideurs prévenus), sinon à la règle par rôle. */
export async function submitVersionForReviewAction(slug: string, input: unknown): Promise<ActionResult<{ waitingFor: string[] }>> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ versionId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de version invalide.') };
  try {
    const n = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const meta = await getDocumentAccessByVersion(tx, parsed.data.versionId);
      if (!meta || !canReadDocument(auth.access, auth.userId, meta)) return -1;
      const request = await requestApproval(tx, { tenantId: auth.tenantId, slug, object: { kind: 'document', versionId: parsed.data.versionId }, actorUserId: auth.userId });
      if (request.outcome === 'impossible') return { refused: request.reason };
      if (request.outcome === 'pas_un_brouillon') return 0;
      const waitingFor = request.outcome === 'demandee' ? request.waitingFor : [];
      const affected = request.outcome === 'demandee' ? 1 : await submitVersionForReview(tx, parsed.data.versionId, auth.userId);
      if (affected > 0) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'document.submit_review',
          objectType: 'document_version',
          objectId: parsed.data.versionId,
          after: waitingFor.length > 0 ? { waitingFor } : undefined,
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      }
      return affected > 0 ? { waitingFor } : 0;
    });
    if (n === -1) return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document classifié.') };
    if (n === 0) return { ok: false, error: appError('STATUT_INVALIDE', 'Seul un brouillon peut être soumis pour approbation.') };
    if (n.refused !== undefined) return { ok: false, error: appError('CIRCUIT_INCOMPLET', n.refused) };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: n };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_SOUMISSION', 'La soumission pour approbation a échoué.')) };
  }
}

export async function returnVersionToDraftAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ versionId: z.uuid(), comment: z.string().trim().max(2000).optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de version invalide.') };
  try {
    const n = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const meta = await getDocumentAccessByVersion(tx, parsed.data.versionId);
      if (!meta || !canReadDocument(auth.access, auth.userId, meta)) return -1;
      const open = await findOpenRequest(tx, { kind: 'document', versionId: parsed.data.versionId });
      if (open && open.requestedBy !== auth.userId && !canConfigureOrganisation(auth.access)) return -2;
      const affected = open
        ? ((await withdrawApproval(tx, open.id, parsed.data.comment ?? null)) ? 1 : 0)
        : await returnVersionToDraft(tx, parsed.data.versionId, parsed.data.comment ?? null);
      if (affected > 0) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'document.return_draft',
          objectType: 'document_version',
          objectId: parsed.data.versionId,
          after: { comment: parsed.data.comment ?? null },
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      }
      return affected;
    });
    if (n === -1) return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document classifié.') };
    if (n === -2) return { ok: false, error: appError('ACCES_REFUSE', 'Cette version suit un circuit de validation : seule la personne qui l’a soumise, ou un responsable de l’organisation, peut retirer la demande.') };
    if (n === 0) return { ok: false, error: appError('STATUT_INVALIDE', 'Cette version n’est pas en attente d’approbation.') };
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_RETOUR', 'Le retour en brouillon a échoué.')) };
  }
}

export async function publishVersionAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeRole(
    slug,
    canApproveVersion,
    'Publier vaut approbation : soumettez cette version, un propriétaire, la direction, le RSSI ou le responsable qualité l’approuvera.',
  );
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ versionId: z.uuid(), comment: z.string().trim().max(2000).optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de version invalide.') };
  try {
    const n = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const meta = await getDocumentAccessByVersion(tx, parsed.data.versionId);
      if (!meta || !canReadDocument(auth.access, auth.userId, meta)) return -1;
      // Un circuit s'applique : la publication vient des valideurs, jamais d'un raccourci.
      if ((await findOpenRequest(tx, { kind: 'document', versionId: parsed.data.versionId })) || (await versionNeedsCircuit(tx, parsed.data.versionId))) return -2;
      const affected = await publishVersion(tx, parsed.data.versionId, {
        approvedBy: auth.userId,
        comment: parsed.data.comment ?? null,
      });
      if (affected > 0) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'document.publish',
          objectType: 'document_version',
          objectId: parsed.data.versionId,
          after: { approvedBy: auth.userId, comment: parsed.data.comment ?? null },
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      }
      return affected;
    });
    if (n === -1) return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document classifié.') };
    if (n === -2) {
      return { ok: false, error: appError('CIRCUIT_REQUIS', 'Ce document suit un circuit de validation : soumettez-le, il sera publié dès que ses valideurs l’auront approuvé.') };
    }
    if (n === 0) {
      return { ok: false, error: appError('DEJA_PUBLIEE', 'Cette version est déjà publiée ou n’existe plus (une version publiée est immuable).') };
    }
    void dispatchTenantWebhooks(auth.tenantId, 'document.published', { versionId: parsed.data.versionId });
    revalidatePath(`/t/${slug}/documents`);
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_PUBLICATION', 'La publication a échoué : réessayez.')) };
  }
}

const SuggestSchema = z.object({ documentId: z.uuid() });

export async function getVersionsAction(
  slug: string,
  input: unknown,
): Promise<ActionResult<{ versions: (DocumentVersionRow & { needsCircuit: boolean })[]; nextSemver: string }>> {
  const auth = await authorizeReader(slug);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = SuggestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const out = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, parsed.data.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return { denied: true as const };
      const list = await listVersions(tx, parsed.data.documentId, { publishedOnly: !canEditModule(auth.access, 'documents') });
      const latest = await latestSemver(tx, parsed.data.documentId);
      // Le circuit décide : l'écran ne propose alors ni « Publier » ni « Approuver » directs.
      const circuit = (await getEffectiveCircuit(tx, { processId: ref.processId, documentType: ref.type })) !== null;
      const versions = [];
      for (const v of list) {
        const needsCircuit = v.status !== 'publie' && (circuit || (await findOpenRequest(tx, { kind: 'document', versionId: v.id })) !== null);
        versions.push({ ...v, needsCircuit });
      }
      return { denied: false as const, versions, next: nextSemver(latest) };
    });
    if (out.denied) return { ok: false, error: appError('ACCES_REFUSE', 'Document classifié : accès refusé.') };
    return { ok: true, data: { versions: out.versions, nextSemver: out.next } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'La lecture des versions a échoué : réessayez.')) };
  }
}

export interface AcknowledgementView {
  required: boolean;
  semver: string | null;
  acknowledgedByMe: Date | null;
  acknowledged: number;
  total: number;
  members: { name: string; acknowledgedAt: Date | null }[] | null;
}

export async function getAcknowledgementsAction(slug: string, input: unknown): Promise<ActionResult<AcknowledgementView>> {
  const auth = await authorizeReader(slug);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const status = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, parsed.data.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return 'refuse' as const;
      return getAcknowledgementStatus(tx, parsed.data.documentId);
    });
    if (status === 'refuse') return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document.') };
    if (!status) return { ok: false, error: appError('INTROUVABLE', 'Ce document n’existe plus : rechargez la page.') };
    const mine = status.members.find((m) => m.userId === auth.userId);
    return {
      ok: true,
      data: {
        required: status.required,
        semver: status.version?.semver ?? null,
        acknowledgedByMe: mine?.acknowledgedAt ?? null,
        acknowledged: status.version ? status.members.filter((m) => m.acknowledgedAt).length : 0,
        total: status.members.length,
        members: canEditModule(auth.access, 'documents') ? status.members.map((m) => ({ name: m.name, acknowledgedAt: m.acknowledgedAt })) : null,
      },
    };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'Le suivi des lectures n’a pas pu être chargé : réessayez.')) };
  }
}

export async function setAcknowledgementRequiredAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid(), required: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Demande invalide : rechargez la page.') };
  try {
    const n = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const affected = await setAcknowledgementRequired(tx, parsed.data.documentId, parsed.data.required);
      if (affected > 0) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId, actorUserId: auth.userId, action: 'document.acknowledgement_required', objectType: 'document',
          objectId: parsed.data.documentId, after: { required: parsed.data.required }, ip: auth.ip, userAgent: auth.userAgent,
        });
      }
      return affected;
    });
    if (n === 0) return { ok: false, error: appError('INTROUVABLE', 'Ce document n’existe plus : rechargez la page.') };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_MISE_A_JOUR', 'Le changement n’a pas été enregistré : réessayez.')) };
  }
}

export async function acknowledgeDocumentAction(slug: string, input: unknown): Promise<ActionResult<{ semver: string }>> {
  const auth = await authorizeReader(slug);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence invalide.') };
  try {
    const result = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, parsed.data.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return { outcome: 'refuse' as const };
      const r = await acknowledgeDocument(tx, { tenantId: auth.tenantId, documentId: parsed.data.documentId, userId: auth.userId });
      if (r.outcome === 'accepte') {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId, actorUserId: auth.userId, action: 'document.acknowledge', objectType: 'document_version',
          objectId: r.versionId, after: { semver: r.semver }, ip: auth.ip, userAgent: auth.userAgent,
        });
      }
      return r;
    });
    if (result.outcome === 'refuse') return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document.') };
    if (result.outcome === 'aucune_version') {
      return { ok: false, error: appError('AUCUNE_VERSION', 'Aucune version publiée à accepter pour l’instant.') };
    }
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, data: { semver: result.semver } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ACCUSE', 'L’acceptation n’a pas été enregistrée : réessayez.')) };
  }
}

export async function getDocumentRequirementsAction(
  slug: string,
  input: unknown,
): Promise<ActionResult<{ requirementIds: string[] }>> {
  const auth = await authorizeReader(slug);
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence de document invalide.') };
  try {
    const out = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ref = await getDocumentRef(tx, parsed.data.documentId);
      if (!ref || !canReadDocument(auth.access, auth.userId, ref)) return { denied: true as const };
      return { denied: false as const, ids: await listDocumentRequirementIds(tx, parsed.data.documentId) };
    });
    if (out.denied) return { ok: false, error: appError('ACCES_REFUSE', 'Accès refusé sur ce document.') };
    return { ok: true, data: { requirementIds: out.ids } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LECTURE', 'Le chargement des exigences couvertes a échoué.')) };
  }
}

export async function toggleDocumentRequirementAction(slug: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizeModule(slug, 'documents');
  if (isActionError(auth)) return { ok: false, error: auth };
  const parsed = z.object({ documentId: z.uuid(), requirementId: z.uuid(), linked: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: appError('SAISIE_INVALIDE', 'Référence d’exigence invalide.') };
  const d = parsed.data;
  try {
    await withTenant(appDb().db, auth.tenantId, async (tx) => {
      if (d.linked) {
        await linkRequirement(tx, { tenantId: auth.tenantId, documentId: d.documentId, requirementId: d.requirementId });
      } else {
        await unlinkRequirement(tx, { documentId: d.documentId, requirementId: d.requirementId });
      }
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: d.linked ? 'document.link_requirement' : 'document.unlink_requirement',
        objectType: 'document',
        objectId: d.documentId,
        after: { requirementId: d.requirementId },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
    });
    revalidatePath(`/t/${slug}/documents`);
    revalidatePath(`/t/${slug}/referentiels`, 'layout');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_LIAISON', 'La liaison à l’exigence a échoué. Réessayez.')) };
  }
}
