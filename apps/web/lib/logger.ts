import 'server-only';

import { randomUUID } from 'node:crypto';

export type LogLevel = 'info' | 'warn' | 'error';

export interface StructuredLogFields {
  event: string;
  requestId?: string;
  tenantId?: string;
  tenantSlug?: string;
  userId?: string;
  route?: string;
  status?: number;
  durationMs?: number;
  detail?: Record<string, unknown>;
  error?: unknown;
}

const REDACT_KEY_RE = /(secret|token|password|authorization|cookie|hash|key)/i;

function sanitizeDetail(input: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!input) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (REDACT_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else if (v instanceof Error) {
      out[k] = { name: v.name, message: v.message };
    } else {
      out[k] = v;
    }
  }
  return out;
}

function emit(level: LogLevel, fields: StructuredLogFields): void {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    service: 'toron-web',
    event: fields.event,
    requestId: fields.requestId ?? randomUUID().slice(0, 12),
  };
  if (fields.tenantId) payload.tenantId = fields.tenantId;
  if (fields.tenantSlug) payload.tenantSlug = fields.tenantSlug;
  if (fields.userId) payload.userId = fields.userId;
  if (fields.route) payload.route = fields.route;
  if (typeof fields.status === 'number') payload.status = fields.status;
  if (typeof fields.durationMs === 'number') payload.durationMs = Math.round(fields.durationMs);
  const safeDetail = sanitizeDetail(fields.detail);
  if (safeDetail && Object.keys(safeDetail).length > 0) payload.detail = safeDetail;
  if (fields.error instanceof Error) {
    payload.error = { name: fields.error.name, message: fields.error.message };
  } else if (fields.error !== undefined) {
    payload.error = String(fields.error);
  }

  const line = JSON.stringify(payload);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}

export function logInfo(fields: StructuredLogFields): void {
  emit('info', fields);
}

export function logWarn(fields: StructuredLogFields): void {
  emit('warn', fields);
}

export function logError(fields: StructuredLogFields): void {
  emit('error', fields);
}

/**
 * Journalise un événement de sécurité applicatif structuré (SSO, SCIM, API, accès refusés)
 * prêt pour ingestion SIEM (Loki, Datadog, Wazuh, Elastic) sans exposer de secrets ni PII.
 */
export function logSecurityEvent(
  event: string,
  meta: Omit<StructuredLogFields, 'event'>,
  level: LogLevel = 'info',
): void {
  emit(level, { event: `security.${event}`, ...meta });
}
