'use server';

import {
  TICKET_PROVIDER_META,
  type ActionStatus,
  type TicketProvider,
} from '@toron/core';
import {
  getActiveTicketIntegrationRaw,
  getTicketIntegrationRaw,
  listActions,
  listTicketIntegrations,
  setActionExternalTicket,
  setActionStatus,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { createExternalTicket, fetchExternalTicketStatus } from '@toron/integrations';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { authorizeModule, isActionError } from '@/lib/action-guard';
import { appDb } from '@/lib/db';
import { refCode } from '@/lib/format';
import { integrationRuntime } from '@/lib/integrations';

export async function pushActionToTicketAction(
  slug: string,
  actionId: string,
  integrationId?: string,
): Promise<
  | { ok: true; provider: TicketProvider; key: string; url: string; status: string; message: string }
  | { ok: false; message: string }
> {
  const auth = await authorizeModule(slug, 'plan_action');
  if (isActionError(auth)) return { ok: false, message: auth.message };

  if (!z.string().uuid().safeParse(actionId).success) {
    return { ok: false, message: 'Référence d’action invalide.' };
  }
  if (integrationId && !z.string().uuid().safeParse(integrationId).success) {
    return { ok: false, message: 'Référence de connecteur ticketing invalide.' };
  }

  const loaded = await withTenant(appDb().db, auth.tenantId, async (tx) => {
    const actions = await listActions(tx);
    const action = actions.find((a) => a.id === actionId) ?? null;
    const integration = integrationId
      ? await getTicketIntegrationRaw(tx, integrationId)
      : await getActiveTicketIntegrationRaw(tx);
    return { action, integration };
  });

  if (!loaded.action) {
    return { ok: false, message: 'Action introuvable.' };
  }
  if (loaded.action.externalTicketKey) {
    return {
      ok: false,
      message: `Cette action est déjà liée au ticket ${loaded.action.externalTicketKey}.`,
    };
  }
  if (!loaded.integration || !loaded.integration.enabled) {
    return {
      ok: false,
      message: 'Aucun connecteur Jira / GitHub / Linear actif. Configurez-le dans Paramètres > Intégrations & API.',
    };
  }

  const rt = integrationRuntime();
  const toronUrl = `${rt.publicBaseUrl}/t/${slug}/plan-action?ouvrir=${loaded.action.id}`;
  const code = refCode('ACT', loaded.action.id);
  const provider = loaded.integration.provider as TicketProvider;

  const res = await createExternalTicket(
    rt,
    {
      provider,
      baseUrl: loaded.integration.baseUrl,
      accountEmail: loaded.integration.accountEmail,
      secretEnc: loaded.integration.secretEnc,
      projectKey: loaded.integration.projectKey,
      issueType: loaded.integration.issueType,
      defaultLabels: loaded.integration.defaultLabels,
    },
    {
      title: `[${code}] ${loaded.action.title}`,
      description: loaded.action.description,
      priority: loaded.action.priority,
      dueDate: loaded.action.dueDate,
      toronUrl,
    },
  );

  if (!res.ok) {
    return { ok: false, message: res.message };
  }

  await withTenant(appDb().db, auth.tenantId, async (tx) => {
    await setActionExternalTicket(tx, actionId, {
      provider: res.provider,
      key: res.key,
      url: res.url,
      status: res.status,
    });
    await writeAuditEntry(tx, {
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      action: 'action.ticket_created',
      objectType: 'action',
      objectId: actionId,
      after: {
        provider: res.provider,
        key: res.key,
        url: res.url,
        status: res.status,
      },
      ip: auth.ip,
      userAgent: auth.userAgent,
    });
  });

  revalidatePath(`/t/${slug}/plan-action`);

  return {
    ok: true,
    provider: res.provider,
    key: res.key,
    url: res.url,
    status: res.status,
    message: `Ticket ${TICKET_PROVIDER_META[res.provider].label} créé : ${res.key}.`,
  };
}

export async function syncActionTicketStatusAction(
  slug: string,
  actionId: string,
): Promise<
  | { ok: true; key: string; externalStatus: string; actionStatus: ActionStatus; statusChanged: boolean; message: string }
  | { ok: false; message: string }
> {
  const auth = await authorizeModule(slug, 'plan_action');
  if (isActionError(auth)) return { ok: false, message: auth.message };

  if (!z.string().uuid().safeParse(actionId).success) {
    return { ok: false, message: 'Référence d’action invalide.' };
  }

  const loaded = await withTenant(appDb().db, auth.tenantId, async (tx) => {
    const actions = await listActions(tx);
    const action = actions.find((a) => a.id === actionId) ?? null;
    if (!action?.externalTicketKey) return { action, integration: null };
    const prov = action.externalTicketProvider as TicketProvider | null;
    let integration = prov ? await getActiveTicketIntegrationRaw(tx, prov) : await getActiveTicketIntegrationRaw(tx);
    if (!integration && prov) {
      const all = await listTicketIntegrations(tx);
      const match = all.find((item) => item.provider === prov);
      if (match) integration = await getTicketIntegrationRaw(tx, match.id);
    }
    return { action, integration };
  });

  if (!loaded.action) {
    return { ok: false, message: 'Action introuvable.' };
  }
  if (!loaded.action.externalTicketKey) {
    return { ok: false, message: 'Aucun ticket externe associé à cette action.' };
  }
  if (!loaded.integration) {
    return { ok: false, message: 'Connecteur ticketing introuvable pour synchroniser ce ticket.' };
  }

  const provider = loaded.integration.provider as TicketProvider;
  const res = await fetchExternalTicketStatus(
    integrationRuntime(),
    {
      provider,
      baseUrl: loaded.integration.baseUrl,
      accountEmail: loaded.integration.accountEmail,
      secretEnc: loaded.integration.secretEnc,
      projectKey: loaded.integration.projectKey,
      issueType: loaded.integration.issueType,
      defaultLabels: loaded.integration.defaultLabels,
    },
    loaded.action.externalTicketKey,
  );

  if (!res.ok) {
    return { ok: false, message: res.message };
  }

  const nextStatus = res.mappedActionStatus;
  const statusChanged = nextStatus !== loaded.action.status;

  await withTenant(appDb().db, auth.tenantId, async (tx) => {
    await setActionExternalTicket(tx, actionId, {
      provider,
      key: res.key,
      url: res.url ?? loaded.action!.externalTicketUrl,
      status: res.status,
    });
    if (statusChanged) {
      await setActionStatus(tx, actionId, nextStatus);
    }
    await writeAuditEntry(tx, {
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      action: 'action.ticket_synced',
      objectType: 'action',
      objectId: actionId,
      after: {
        provider,
        key: res.key,
        externalStatus: res.status,
        actionStatus: nextStatus,
        statusChanged,
      },
      ip: auth.ip,
      userAgent: auth.userAgent,
    });
  });

  revalidatePath(`/t/${slug}/plan-action`);

  return {
    ok: true,
    key: res.key,
    externalStatus: res.status,
    actionStatus: nextStatus,
    statusChanged,
    message: statusChanged
      ? `Ticket ${res.key} synchronisé (${res.status}) : statut Toron mis à jour.`
      : `Ticket ${res.key} synchronisé (${res.status}).`,
  };
}
