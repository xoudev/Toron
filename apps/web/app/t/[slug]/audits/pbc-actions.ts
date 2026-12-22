'use server';

import { canEditModule, canRecordAuditFindings, type PbcStatus } from '@toron/core';
import { createPbcRequest, deletePbcRequest, updatePbcRequest, withTenant, writeAuditEntry } from '@toron/db';
import { revalidatePath } from 'next/cache';

import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

export async function createPbcRequestAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || (!canEditModule(ctx.access, 'audits') && !canRecordAuditFindings(ctx.access))) {
    return { ok: false, message: 'Droits insuffisants pour créer une demande PBC.' };
  }
  const code = String(formData.get('code') ?? '').trim() || `PBC-${String(Date.now()).slice(-3)}`;
  const title = String(formData.get('title') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim() || null;
  const auditId = String(formData.get('auditId') ?? '').trim() || null;
  const assigneeId = String(formData.get('assigneeId') ?? '').trim() || null;
  const dueDate = String(formData.get('dueDate') ?? '').trim() || null;

  if (title.length < 3) return { ok: false, message: 'Intitulé de la demande de preuve requis.' };

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createPbcRequest(tx, {
      tenantId: ctx.tenantId,
      auditId,
      code,
      title,
      description,
      assigneeId,
      requestedBy: ctx.userId,
      dueDate,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'pbc.created',
      objectType: 'pbc_request',
      objectId: id,
      after: { code, title, auditId },
    });
  });

  revalidatePath(`/t/${slug}/audits`);
  return { ok: true };
}

export async function submitPbcResponseAction(
  slug: string,
  input: { id: string; evidenceId: string | null; documentId: string | null; responseNote: string },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'audits')) {
    return { ok: false, message: 'Droits insuffisants pour soumettre une réponse PBC.' };
  }

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await updatePbcRequest(tx, {
      id: input.id,
      status: 'fournie',
      evidenceId: input.evidenceId || null,
      documentId: input.documentId || null,
      responseNote: input.responseNote.trim() || null,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'pbc.submitted',
      objectType: 'pbc_request',
      objectId: input.id,
      after: { evidenceId: input.evidenceId, documentId: input.documentId },
    });
  });

  revalidatePath(`/t/${slug}/audits`);
  return { ok: true };
}

export async function decidePbcAction(
  slug: string,
  input: { id: string; status: Extract<PbcStatus, 'validee' | 'rejetee'>; auditorComment: string },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || (!canRecordAuditFindings(ctx.access) && !canEditModule(ctx.access, 'audits'))) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await updatePbcRequest(tx, {
      id: input.id,
      status: input.status,
      auditorComment: input.auditorComment.trim() || null,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: `pbc.${input.status}`,
      objectType: 'pbc_request',
      objectId: input.id,
      after: { status: input.status, auditorComment: input.auditorComment.trim() || null },
    });
  });

  revalidatePath(`/t/${slug}/audits`);
  return { ok: true };
}

export async function deletePbcRequestAction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'audits')) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, (tx) => deletePbcRequest(tx, id));
  revalidatePath(`/t/${slug}/audits`);
  return { ok: true as const };
}
