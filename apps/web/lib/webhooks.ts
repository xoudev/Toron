import 'server-only';

import { signWebhookPayload, type WebhookEvent } from '@toron/core';
import { listWebhookTargets, recordWebhookDelivery, withTenant, type WebhookTarget } from '@toron/db';
import { OutboundError, decryptIntegrationSecret, safeFetch } from '@toron/integrations';

import { appDb } from './db';
import { env } from './env';
import { outboundPolicy } from './integrations';

export interface WebhookTestResult {
  ok: boolean;
  statusCode: number | null;
  error?: string;
}

/** Les webhooks créés avant le chiffrement gardent leur secret en clair, reconnaissable à son préfixe. */
function signingSecret(stored: string): string {
  return stored.startsWith('whsec_') ? stored : decryptIntegrationSecret(stored, env().BETTER_AUTH_SECRET);
}

async function deliverSingleWebhook(input: {
  tenantId: string;
  target: WebhookTarget;
  event: WebhookEvent;
  data: Record<string, unknown>;
}): Promise<WebhookTestResult> {
  const ts = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({
    event: input.event,
    timestamp: new Date().toISOString(),
    data: input.data,
  });

  let statusCode: number | null = null;
  let ok = false;
  let errorMessage: string | null = null;

  try {
    const signature = signWebhookPayload(signingSecret(input.target.signingSecret), ts, rawBody);
    const res = await safeFetch(input.target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Toron-GRC-Webhook/1.0',
        'X-Toron-Event': input.event,
        'X-Toron-Signature-256': signature,
      },
      body: rawBody,
      timeoutMs: 5000,
    }, outboundPolicy());
    statusCode = res.status;
    ok = res.ok;
    if (!ok) errorMessage = `HTTP ${res.status}`;
  } catch (err) {
    errorMessage = err instanceof OutboundError ? err.message : 'Envoi impossible : si le secret applicatif a changé, recréez ce webhook.';
  }

  await withTenant(appDb().db, input.tenantId, (tx) =>
    recordWebhookDelivery(tx, {
      tenantId: input.tenantId,
      webhookId: input.target.id,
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
    const hooks = await withTenant(appDb().db, tenantId, (tx) => listWebhookTargets(tx));
    const targets = hooks.filter((h) => h.active && (h.events.includes(event) || h.events.includes('*')));
    await Promise.allSettled(
      targets.map((h) =>
        deliverSingleWebhook({ tenantId, target: h, event, data }),
      ),
    );
  } catch {
    // Best-effort : une erreur webhook ne doit jamais annuler une action métier.
  }
}

export async function sendTestWebhook(
  tenantId: string,
  webhook: WebhookTarget,
): Promise<WebhookTestResult> {
  return deliverSingleWebhook({
    tenantId,
    target: webhook,
    event: 'webhook.test',
    data: { message: 'Test de connectivité Toron GRC', webhookName: webhook.name },
  });
}
