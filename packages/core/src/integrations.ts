// Intégrations entreprise : clés API REST (hachées SHA-256) et Webhooks
// sortants signés HMAC-SHA256 avec protection anti-SSRF.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const API_KEY_SCOPES = [
  'read:all',
  'write:evidences',
  'write:vulnerabilities',
  'write:incidents',
  'write:actions',
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const API_KEY_SCOPE_LABEL: Record<ApiKeyScope, string> = {
  'read:all': 'Lecture conformité, risques & indicateurs',
  'write:evidences': 'Dépôt automatisé de preuves (CI/CD, cloud)',
  'write:vulnerabilities': 'Import de vulnérabilités / scanners (Trivy, Nuclei, Qualys)',
  'write:incidents': 'Déclaration d’incidents (SIEM / SOAR / EDR)',
  'write:actions': 'Création et suivi d’actions (Jira, GitLab, ServiceNow)',
};

export const WEBHOOK_EVENTS = [
  'incident.created',
  'vulnerability.critical',
  'action.created',
  'document.published',
  'evidence.uploaded',
  'dsar.received',
  'audit.finding',
  'webhook.test',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_EVENT_LABEL: Record<WebhookEvent, string> = {
  'incident.created': 'Nouvel incident de sécurité',
  'vulnerability.critical': 'Vulnérabilité critique / élevée détectée',
  'action.created': 'Nouvelle action corrective créée',
  'document.published': 'Politique ou procédure publiée',
  'evidence.uploaded': 'Nouvelle preuve déposée',
  'dsar.received': 'Nouvelle demande RGPD (DSAR)',
  'audit.finding': 'Nouveau constat d’audit',
  'webhook.test': 'Test de connectivité',
};

export interface GeneratedApiKey {
  /** Clé complète à afficher UNE seule fois à l'utilisateur. */
  plaintext: string;
  /** Préfixe visible dans l'interface (ex. trn_live_a1b2c3d4). */
  prefix: string;
  /** Empreinte SHA-256 stockée en base. */
  keyHash: string;
}

export function generateApiKey(): GeneratedApiKey {
  const token = randomBytes(24).toString('base64url');
  const plaintext = `trn_live_${token}`;
  const prefix = plaintext.slice(0, 17);
  const keyHash = hashApiKey(plaintext);
  return { plaintext, prefix, keyHash };
}

export function hashApiKey(plaintext: string): string {
  return createHash('sha256').update(plaintext.trim()).digest('hex');
}

export function hasApiScope(granted: readonly string[], required: ApiKeyScope): boolean {
  return granted.includes(required);
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`;
}

/** Signature HMAC-SHA256 envoyée dans l'en-tête X-Toron-Signature-256. */
export function signWebhookPayload(secret: string, timestampSec: string, rawBody: string): string {
  const mac = createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`).digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

export function verifyWebhookSignature(secret: string, headerValue: string, rawBody: string): boolean {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headerValue.trim());
  if (!match) return false;
  const [, ts, provided] = match;
  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const a = Buffer.from(provided!, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// Bloque les cibles SSRF évidentes (loopback, métadonnées cloud, lien-local).
const BLOCKED_HOST_RE = /^(localhost|127\.|0\.0\.0\.0|169\.254\.|100\.64\.|::1$|\[::1\]|metadata\.google\.internal)/i;

export function validateWebhookUrl(raw: string, allowHttpLocal = false): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL de webhook invalide.' };
  }
  if (parsed.protocol !== 'https:' && !(allowHttpLocal && parsed.protocol === 'http:')) {
    return { ok: false, reason: 'Le webhook doit utiliser HTTPS (https://...).' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'L’URL ne doit pas contenir d’identifiants intégrés.' };
  }
  if (!allowHttpLocal && BLOCKED_HOST_RE.test(parsed.hostname)) {
    return { ok: false, reason: 'Adresse locale ou métadonnées cloud refusée par sécurité (anti-SSRF).' };
  }
  return { ok: true, url: parsed.toString() };
}
