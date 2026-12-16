'use server';

import { extractMentionedUserIds, type NotificationSubject } from '@toron/core';
import {
  addObjectComment,
  deleteObjectComment,
  listObjectComments,
  listTenantMembers,
  schema,
  withTenant,
  type ObjectCommentRow,
  type TenantMember,
} from '@toron/db';

import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

const OBJECT_TO_ROUTE: Record<string, { path: string; subject: NotificationSubject }> = {
  risk: { path: 'risques', subject: 'risque' },
  document: { path: 'documents', subject: 'controle' },
  nonconformity: { path: 'non-conformites', subject: 'action' },
  audit: { path: 'audits', subject: 'action' },
  vulnerability: { path: 'vulnerabilites', subject: 'risque' },
};

export async function listCommentsAction(
  slug: string,
  objectType: string,
  objectId: string,
): Promise<{ ok: true; comments: ObjectCommentRow[]; members: TenantMember[]; viewerId: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') return { ok: false, message: 'Accès non autorisé.' };

  const data = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    comments: await listObjectComments(tx, objectType, objectId),
    members: await listTenantMembers(tx),
  }));

  return { ok: true, ...data, viewerId: ctx.userId };
}

export async function addCommentAction(
  slug: string,
  input: { objectType: string; objectId: string; objectTitle: string; body: string },
): Promise<{ ok: true; comments: ObjectCommentRow[] } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') return { ok: false, message: 'Accès non autorisé.' };

  const body = input.body.trim();
  if (body.length < 2 || body.length > 2000) {
    return { ok: false, message: 'Commentaire requis (2 à 2000 caractères).' };
  }

  const comments = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const members = await listTenantMembers(tx);
    const mentioned = extractMentionedUserIds(body, members).filter((uid) => uid !== ctx.userId);

    await addObjectComment(tx, {
      tenantId: ctx.tenantId,
      objectType: input.objectType,
      objectId: input.objectId,
      authorId: ctx.userId,
      body,
      mentionedUserIds: mentioned,
    });

    const route = OBJECT_TO_ROUTE[input.objectType] ?? { path: 'mon-travail', subject: 'action' as NotificationSubject };
    for (const uid of mentioned) {
      await tx.insert(schema.notifications).values({
        tenantId: ctx.tenantId,
        userId: uid,
        kind: 'reponse',
        subject: route.subject,
        title: `${ctx.userName} vous a mentionné sur « ${input.objectTitle.slice(0, 60)} »`,
        href: `/t/${slug}/${route.path}?ouvrir=${input.objectId}`,
        actorUserId: ctx.userId,
      });
    }

    return listObjectComments(tx, input.objectType, input.objectId);
  });

  return { ok: true, comments };
}

export async function deleteCommentAction(
  slug: string,
  commentId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') return { ok: false, message: 'Accès non autorisé.' };
  await withTenant(appDb().db, ctx.tenantId, (tx) => deleteObjectComment(tx, commentId, ctx.userId));
  return { ok: true };
}
