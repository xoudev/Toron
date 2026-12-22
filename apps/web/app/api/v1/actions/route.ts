import { ACTION_PRIORITIES, type ActionPriority } from '@toron/core';
import { createAction, listActions, withTenant, writeAuditEntry } from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { authenticateApiRequest } from '@/lib/api-v1-auth';
import { appDb } from '@/lib/db';
import { readJsonBody } from '@/lib/json-body';
import { dispatchTenantWebhooks } from '@/lib/webhooks';

export const dynamic = 'force-dynamic';

const CreateActionSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(4000).optional(),
  priority: z.enum(ACTION_PRIORITIES).optional().default('p2'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:all');
  if (!auth.ok) return auth.response;
  const rows = await withTenant(appDb().db, auth.key.tenantId, (tx) => listActions(tx));
  return NextResponse.json({ count: rows.length, items: rows });
}

export async function POST(req: Request) {
  const auth = await authenticateApiRequest(req, 'write:actions');
  if (!auth.ok) return auth.response;

  const body = await readJsonBody(req, 256 * 1024);
  if (!body.ok) {
    return NextResponse.json(
      { error: body.reason === 'trop_volumineux' ? 'Corps de requête trop volumineux.' : 'Corps JSON invalide.' },
      { status: body.reason === 'trop_volumineux' ? 413 : 400, headers: auth.headers },
    );
  }
  const parsed = CreateActionSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Données invalides.', issues: parsed.error.issues }, { status: 400 });
  }
  const d = parsed.data;
  const id = await withTenant(appDb().db, auth.key.tenantId, async (tx) => {
    const createdId = await createAction(tx, {
      tenantId: auth.key.tenantId,
      title: d.title,
      description: d.description ?? null,
      originType: 'manual',
      priority: d.priority as ActionPriority,
      dueDate: d.dueDate ?? null,
    });
    await writeAuditEntry(tx, {
      tenantId: auth.key.tenantId,
      actorUserId: auth.key.createdBy ?? undefined,
      action: 'api.action_created',
      objectType: 'action',
      objectId: createdId,
      after: { apiKey: auth.key.keyName, title: d.title, priority: d.priority },
    });
    return createdId;
  });

  void dispatchTenantWebhooks(auth.key.tenantId, 'action.created', { id, title: d.title, priority: d.priority });
  return NextResponse.json({ id }, { status: 201 });
}
