import { describe, expect, it } from 'vitest';

import { NAV_LABELS, normalizeLocale, tNav } from './i18n';
import { buildOpenApiSpec } from './openapi-spec';
import { checkRateLimit, rateLimitHeaders, resetRateLimiterForTests } from './rate-limit';

describe('enterprise web utilities', () => {
  it('enforces sliding-window rate limits and emits standard headers', () => {
    resetRateLimiterForTests();
    const t0 = 1_700_000_000_000;
    const r1 = checkRateLimit('test:key', 2, 60_000, t0);
    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);

    const r2 = checkRateLimit('test:key', 2, 60_000, t0 + 500);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);

    const r3 = checkRateLimit('test:key', 2, 60_000, t0 + 1000);
    expect(r3.allowed).toBe(false);
    const headers = rateLimitHeaders(r3);
    expect(headers['X-RateLimit-Limit']).toBe('2');
    expect(headers['X-RateLimit-Remaining']).toBe('0');
    expect(Number(headers['Retry-After'])).toBeGreaterThanOrEqual(59);

    // Resets cleanly after window expires
    const r4 = checkRateLimit('test:key', 2, 60_000, t0 + 61_000);
    expect(r4.allowed).toBe(true);
    expect(r4.remaining).toBe(1);
  });

  it('builds a valid OpenAPI 3.1.0 specification covering REST v1, SCIM 2.0 and probes', () => {
    const spec = buildOpenApiSpec('https://toron.example.com/');
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.servers[0]?.url).toBe('https://toron.example.com');
    expect(spec.paths['/api/health']).toBeDefined();
    expect(spec.paths['/api/ready']).toBeDefined();
    expect(spec.paths['/api/metrics']).toBeDefined();
    expect(spec.paths['/api/v1/status']).toBeDefined();
    expect(spec.paths['/api/scim/v2/Users']).toBeDefined();
    expect(spec.paths['/api/scim/v2/Users/{id}']).toBeDefined();
    expect(spec.components.securitySchemes.ApiKeyBearer).toBeDefined();
    expect(spec.components.securitySchemes.ScimBearer).toBeDefined();
  });

  it('keeps FR and EN navigation dictionaries 100% in sync', () => {
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('fr-FR')).toBe('fr');
    expect(normalizeLocale(undefined)).toBe('fr');

    const frKeys = Object.keys(NAV_LABELS.fr).sort();
    const enKeys = Object.keys(NAV_LABELS.en).sort();
    expect(enKeys).toEqual(frKeys);
    expect(tNav('en', 'trust_center')).toBe('Trust Center');
    expect(tNav('fr', 'trust_center')).toBe('Centre de confiance');
  });
});
