'use server';

import {
  CONNECTOR_KINDS,
  canManageControls,
  sha256Hex,
  type ConnectorCheckItem,
  type ConnectorKind,
} from '@toron/core';
import {
  createConnector,
  createEvidence,
  deleteConnector,
  getConnectorRaw,
  listConnectorRuns,
  recordConnectorRun,
  withTenant,
  writeAuditEntry,
  type ConnectorRunRow,
} from '@toron/db';
import { revalidatePath } from 'next/cache';

import { runComplianceConnector } from '@/lib/connector-runner';
import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { todayParis } from '@/lib/format';
import { decryptSsoSecret, encryptSsoSecret } from '@/lib/oidc';
import { getTenantContext } from '@/lib/tenant-context-cache';

export async function createConnectorAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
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

  const secretEnc = rawSecret ? encryptSsoSecret(rawSecret, env().BETTER_AUTH_SECRET) : null;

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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const raw = await withTenant(appDb().db, ctx.tenantId, (tx) => getConnectorRaw(tx, connectorId));
  if (!raw) return { ok: false, message: 'Connecteur introuvable.' };

  let secret: string | null = null;
  if (raw.secretEnc) {
    try {
      secret = decryptSsoSecret(raw.secretEnc, env().BETTER_AUTH_SECRET);
    } catch {
      secret = null;
    }
  }

  const result = await runComplianceConnector({
    kind: raw.kind as ConnectorKind,
    target: raw.target,
    secret,
    allowLocal: env().TORON_ENV !== 'production',
  });

  let evidenceId: string | null = null;

  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    if (raw.autoEvidence && result.status !== 'erreur') {
      const reportJson = JSON.stringify(
        {
          connector: raw.name,
          kind: raw.kind,
          target: raw.target,
          executedAt: new Date().toISOString(),
          status: result.status,
          summary: result.summary,
          checks: result.checks,
        },
        null,
        2,
      );
      const buf = Buffer.from(reportJson, 'utf8');
      const today = todayParis();
      const validDate = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
      evidenceId = await createEvidence(tx, {
        tenantId: ctx.tenantId,
        title: `Collecte auto — ${raw.name} (${today})`,
        type: 'export',
        fileName: `connector-${raw.kind}-${today}.json`,
        content: buf,
        sha256: sha256Hex(buf),
        collectedAt: today,
        validUntil: validDate,
        recurrence: 'trimestrielle',
        collectorUserId: ctx.userId,
        links: raw.linkedControlId ? [{ targetType: 'control', targetId: raw.linkedControlId }] : [],
      });
    }

    await recordConnectorRun(tx, {
      tenantId: ctx.tenantId,
      connectorId,
      status: result.status,
      summary: result.summary,
      checks: result.checks,
      driftCount: result.driftCount,
      evidenceId,
    });

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'connector.executed',
      objectType: 'compliance_connector',
      objectId: connectorId,
      after: { status: result.status, driftCount: result.driftCount, evidenceId },
    });
  });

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
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) return { ok: false as const, message: 'Droits insuffisants.' };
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
