'use server';

import {
  PORTAL_COMMENT_MAX, SUPPLIER_ANSWERS, appError, cleanPortalDraft, portalAccess, portalMissing,
} from '@toron/core';
import { notifySupplierResponse, resolvePortalRequest, savePortalDraft, withTenant, writeAuditEntry } from '@toron/db';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';

import { logFailure, normalizeIp, type ActionResult } from '@/lib/action-guard';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';

const Key = z.string().max(60);
const DraftSchema = z.object({
  answers: z.record(Key, z.string().max(24)).refine((o) => Object.keys(o).length <= 150, 'Trop de réponses.'),
  comments: z.record(Key, z.string().max(2000)).refine((o) => Object.keys(o).length <= 150, 'Trop de commentaires.'),
  submit: z.boolean(),
});

const CLOSED = 'Ce lien n’accepte plus de réponse : il a expiré, la demande a été close ou vos réponses ont déjà été envoyées.';

export async function savePortalAction(token: string, input: unknown): Promise<ActionResult<{ submitted: boolean }>> {
  const parsed = DraftSchema.safeParse(input);
  if (typeof token !== 'string' || !parsed.success) {
    return { ok: false, error: appError('SAISIE_INVALIDE', 'Réponses illisibles. Rechargez la page puis réessayez.') };
  }
  const submit = parsed.data.submit;
  try {
    const request = await resolvePortalRequest(appDb().db, token);
    const today = todayParis();
    if (!request || portalAccess(request.status, request.expiresOn, today) !== 'ouvert') {
      return { ok: false, error: appError('LIEN_CLOS', CLOSED) };
    }

    let draft: { answers: Record<string, string>; comments: Record<string, string> };
    if (request.customQuestions.length > 0) {
      const allowedKeys = new Set(request.customQuestions.map((q) => q.id));
      const allowedAnswers = new Set<string>(SUPPLIER_ANSWERS);
      const answers: Record<string, string> = {};
      const comments: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.data.answers)) {
        if (allowedKeys.has(k) && allowedAnswers.has(v)) answers[k] = v;
      }
      for (const [k, v] of Object.entries(parsed.data.comments)) {
        const clean = v.trim().slice(0, PORTAL_COMMENT_MAX);
        if (allowedKeys.has(k) && clean) comments[k] = clean;
      }
      draft = { answers, comments };
      if (submit) {
        const missing = request.customQuestions.filter((q) => !answers[q.id]).length;
        if (missing > 0) {
          return {
            ok: false,
            error: appError('REPONSES_INCOMPLETES', `Il reste ${missing} question${missing > 1 ? 's' : ''} sans réponse. Choisissez « Sans objet » si nécessaire.`),
          };
        }
      }
    } else {
      const std = cleanPortalDraft(parsed.data.answers, parsed.data.comments);
      draft = { answers: std.answers as Record<string, string>, comments: std.comments };
      if (submit) {
        const missing = portalMissing(std.answers).length;
        if (missing > 0) {
          return {
            ok: false,
            error: appError('REPONSES_INCOMPLETES', `Il reste ${missing} question${missing > 1 ? 's' : ''} sans réponse. Choisissez « Sans objet » si nécessaire.`),
          };
        }
      }
    }

    const h = await headers();
    const saved = await withTenant(appDb().db, request.tenantId, async (tx) => {
      const ok = await savePortalDraft(tx, { requestId: request.requestId, draft, submit, today });
      if (!ok) return false;
      await writeAuditEntry(tx, {
        tenantId: request.tenantId,
        action: submit ? 'supplier_portal.submit' : 'supplier_portal.save',
        objectType: 'supplier_request',
        objectId: request.requestId,
        after: { answered: Object.keys(draft.answers).length, comments: Object.keys(draft.comments).length },
        ip: normalizeIp(h.get('x-forwarded-for')),
        userAgent: h.get('user-agent') || undefined,
      });
      if (submit) await notifySupplierResponse(tx, { tenantId: request.tenantId, slug: request.organisationSlug, requestId: request.requestId });
      return true;
    });
    if (!saved) return { ok: false, error: appError('LIEN_CLOS', CLOSED) };
    if (submit) {
      revalidatePath(`/t/${request.organisationSlug}/fournisseurs`);
      revalidatePath(`/t/${request.organisationSlug}/questionnaires`);
    }
    return { ok: true, data: { submitted: submit } };
  } catch (err) {
    return { ok: false, error: logFailure(err, appError('ECHEC_ENREGISTREMENT', 'Vos réponses n’ont pas pu être enregistrées.')) };
  }
}
