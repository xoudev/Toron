import 'server-only';

import { parsePrivateHosts, trimTrailingSlashes, validateOutboundUrl, type OutboundPolicy, type OutboundUrlVerdict } from '@toron/core';
import { OutboundError, safeFetch, type SafeResponse } from '@toron/integrations';
import { z } from 'zod';

import { env } from './env.ts';
import { outboundPolicy } from './integrations.ts';

// Serveur d'IA local (Ollama ou compatible OpenAI). L'adresse est saisie par
// une organisation : elle passe par les mêmes contrôles que tout appel sortant.

const PROBE_TIMEOUT_MS = 3_000;

export interface LocalAiProbeResult {
  reachable: boolean;
  models: string[];
  error?: string;
}

function sameOrigin(a: string, b: string | undefined): boolean {
  return b !== undefined && URL.canParse(a) && URL.canParse(b) && new URL(a).origin === new URL(b).origin;
}

/**
 * Ollama ne parle que HTTP et vit sur le réseau interne. Seul l'exploitant peut
 * l'autoriser : par TORON_OLLAMA_URL (cette adresse et ce port exactement) ou
 * par OUTBOUND_PRIVATE_HOSTS.
 */
function localAiPolicy(endpointUrl: string): OutboundPolicy {
  const base = outboundPolicy();
  const operatorHost = sameOrigin(endpointUrl, env().TORON_OLLAMA_URL) ? parsePrivateHosts(new URL(endpointUrl).hostname.replace(/^\[|\]$/g, '')) : [];
  const privateHosts = [...base.privateHosts, ...operatorHost];
  return { ...base, privateHosts, httpHosts: privateHosts };
}

export function validateLocalAiEndpoint(raw: string): OutboundUrlVerdict {
  const check = validateOutboundUrl(raw, localAiPolicy(raw.trim()));
  return check.ok ? { ok: true, url: trimTrailingSlashes(check.url) } : check;
}

/** Appelle un chemin du serveur d'IA. Lève OutboundError, dont le message est montrable. */
export async function callLocalAi(
  endpointUrl: string,
  path: `/${string}`,
  options: { body?: unknown; timeoutMs: number },
): Promise<SafeResponse> {
  const check = validateLocalAiEndpoint(endpointUrl);
  if (!check.ok) throw new OutboundError(check.reason);
  return safeFetch(`${check.url}${path}`, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    timeoutMs: options.timeoutMs,
  }, localAiPolicy(endpointUrl));
}

const OllamaTags = z.object({ models: z.array(z.object({ name: z.string().optional(), model: z.string().optional() })) });
const OpenAiModels = z.object({ data: z.array(z.object({ id: z.string() })) });

function modelNames(names: (string | undefined)[]): string[] {
  return [...new Set(names.map((n) => n?.trim().slice(0, 200) ?? '').filter(Boolean))].slice(0, 200);
}

/** Sonde le serveur : modèles Ollama, sinon modèles d'une API compatible OpenAI. */
export async function probeLocalAiServer(endpointUrl: string): Promise<LocalAiProbeResult> {
  try {
    const res = await callLocalAi(endpointUrl, '/api/tags', { timeoutMs: PROBE_TIMEOUT_MS });
    if (res.ok) {
      const tags = OllamaTags.safeParse(res.json);
      return { reachable: true, models: tags.success ? modelNames(tags.data.models.map((m) => m.name ?? m.model)) : [] };
    }
    if (res.status === 404 || res.status === 405) {
      const compat = await callLocalAi(endpointUrl, '/v1/models', { timeoutMs: PROBE_TIMEOUT_MS });
      const listed = OpenAiModels.safeParse(compat.json);
      if (compat.ok) return { reachable: true, models: listed.success ? modelNames(listed.data.data.map((m) => m.id)) : [] };
    }
    return { reachable: false, models: [], error: `HTTP ${res.status}` };
  } catch (err) {
    return { reachable: false, models: [], error: err instanceof OutboundError ? err.message : 'Serveur IA local injoignable.' };
  }
}
