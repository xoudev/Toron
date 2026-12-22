'use server';

import {
  CONNECTOR_KINDS,
  canEditModule,
  type ConnectorCheckItem,
  type ConnectorKind,
} from '@toron/core';
import {
  createConnector,
  deleteConnector,
  listConnectorRuns,
  withTenant,
  writeAuditEntry,
  type ConnectorRunRow,
} from '@toron/db';
import { encryptIntegrationSecret, executeConnector } from '@toron/integrations';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { integrationRuntime } from '@/lib/integrations';
import { getTenantContext } from '@/lib/tenant-context-cache';

export async function createConnectorAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const kindRaw = String(formData.get('kind') ?? '');
  if (!(CONNECTOR_KINDS as readonly string[]).includes(kindRaw)) {
    return { ok: false, message: 'Type de connecteur non reconnu.' };
  }
  const kind = kindRaw as ConnectorKind;
  const name = String(formData.get('name') ?? '').trim();
  const target = String(formData.get('target') ?? '').trim();
  const rawSecret = String(formData.get('secret') ?? '').trim();
  const scheduleRaw = String(formData.get('schedule') ?? 'weekly');
  const schedule: 'manual' | 'daily' | 'weekly' =
    scheduleRaw === 'manual' || scheduleRaw === 'daily' || scheduleRaw === 'weekly' ? scheduleRaw : 'weekly';
  const linkedControlId = String(formData.get('linkedControlId') ?? '').trim() || null;
  const autoEvidence = formData.get('autoEvidence') === 'on';

  if (name.length < 2 || name.length > 120) return { ok: false, message: 'Nom du connecteur requis.' };
  if (target.length < 3 || target.length > 300) return { ok: false, message: 'Cible (domaine, dépôt ou URL) requise.' };

  const secretEnc = rawSecret ? encryptIntegrationSecret(rawSecret, env().BETTER_AUTH_SECRET) : null;

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createConnector(tx, {
      tenantId: ctx.tenantId,
      kind,
      name,
      target,
      secretEnc,
      schedule,
      linkedControlId,
      autoEvidence,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'connector.created',
      objectType: 'compliance_connector',
      objectId: id,
      after: { kind, name, target, schedule, autoEvidence },
    });
  });

  revalidatePath(`/t/${slug}/connecteurs`);
  return { ok: true };
}

export async function runConnectorNowAction(
  slug: string,
  connectorId: string,
): Promise<
  | { ok: true; status: 'conforme' | 'derive' | 'erreur'; summary: string; checks: ConnectorCheckItem[]; evidenceId: string | null }
  | { ok: false; message: string }
> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  if (!z.uuid().safeParse(connectorId).success) return { ok: false, message: 'Identifiant de connecteur invalide.' };

  const outcome = await executeConnector(appDb().db, integrationRuntime(), {
    tenantId: ctx.tenantId,
    connectorId,
    actor: { userId: ctx.userId },
  });
  if (!outcome.ok) return { ok: false, message: outcome.reason };
  const { result, evidenceId } = outcome;

  revalidatePath(`/t/${slug}/connecteurs`);
  revalidatePath(`/t/${slug}/preuves`);
  return { ok: true, status: result.status, summary: result.summary, checks: result.checks, evidenceId };
}

export async function loadConnectorRunsAction(slug: string, connectorId: string): Promise<ConnectorRunRow[]> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') return [];
  return withTenant(appDb().db, ctx.tenantId, (tx) => listConnectorRuns(tx, connectorId));
}

export async function deleteConnectorAction(slug: string, connectorId: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'automatisations')) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await deleteConnector(tx, connectorId);
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'connector.deleted',
      objectType: 'compliance_connector',
      objectId: connectorId,
    });
  });
  revalidatePath(`/t/${slug}/connecteurs`);
  return { ok: true as const };
}
