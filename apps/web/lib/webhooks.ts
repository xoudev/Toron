import 'server-only';

import { signWebhookPayload, validateWebhookUrl, type WebhookEvent } from '@toron/core';
import { listWebhooks, recordWebhookDelivery, withTenant } from '@toron/db';

import { appDb } from './db';
import { env } from './env';

export interface WebhookTestResult {
  ok: boolean;
  statusCode: number | null;
  error?: string;
}

async function deliverSingleWebhook(input: {
  tenantId: string;
  webhookId: string;
  url: string;
  secret: string;
  event: WebhookEvent;
  data: Record<string, unknown>;
}): Promise<WebhookTestResult> {
  const allowLocal = env().TORON_ENV === 'local';
  const check = validateWebhookUrl(input.url, allowLocal);
  if (!check.ok) {
    await withTenant(appDb().db, input.tenantId, (tx) =>
      recordWebhookDelivery(tx, {
        tenantId: input.tenantId,
        webhookId: input.webhookId,
        event: input.event,
        statusCode: null,
        ok: false,
        errorMessage: check.reason,
      }),
    );
    return { ok: false, statusCode: null, error: check.reason };
  }

  const ts = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({
    event: input.event,
    timestamp: new Date().toISOString(),
    data: input.data,
  });
  const signature = signWebhookPayload(input.secret, ts, rawBody);

  let statusCode: number | null = null;
  let ok = false;
  let errorMessage: string | null = null;

  try {
    const res = await fetch(check.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Toron-GRC-Webhook/1.0',
        'X-Toron-Event': input.event,
        'X-Toron-Signature-256': signature,
      },
      body: rawBody,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    statusCode = res.status;
    ok = res.ok;
    if (!ok) errorMessage = `HTTP ${res.status}`;
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'Erreur réseau';
  }

  await withTenant(appDb().db, input.tenantId, (tx) =>
    recordWebhookDelivery(tx, {
      tenantId: input.tenantId,
      webhookId: input.webhookId,
      event: input.event,
      statusCode,
      ok,
      errorMessage,
    }),
  );

  return { ok, statusCode, error: errorMessage ?? undefined };
}

/** Envoie un événement aux webhooks actifs abonnés (best-effort, sans bloquer l'action métier). */
export async function dispatchTenantWebhooks(
  tenantId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
): Promise<void> {
  try {
    const hooks = await withTenant(appDb().db, tenantId, (tx) => listWebhooks(tx));
    const targets = hooks.filter((h) => h.active && (h.events.includes(event) || h.events.includes('*')));
    await Promise.allSettled(
      targets.map((h) =>
        deliverSingleWebhook({
          tenantId,
          webhookId: h.id,
          url: h.url,
          secret: h.secret,
          event,
          data,
        }),
      ),
    );
  } catch {
    // Best-effort : une erreur webhook ne doit jamais annuler une action métier.
  }
}

export async function sendTestWebhook(
  tenantId: string,
  webhook: { id: string; url: string; secret: string; name: string },
): Promise<WebhookTestResult> {
  return deliverSingleWebhook({
    tenantId,
    webhookId: webhook.id,
    url: webhook.url,
    secret: webhook.secret,
    event: 'webhook.test',
    data: { message: 'Test de connectivité Toron GRC', webhookName: webhook.name },
  });
}
