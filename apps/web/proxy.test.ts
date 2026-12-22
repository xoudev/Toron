import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { proxy } from './proxy.ts';

function request(path: string, ip: string, method = 'POST'): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, { method, headers: { 'x-forwarded-for': ip } });
}

const forwarded = (headers: Record<string, string>, name: string) =>
  proxy(new NextRequest('http://localhost:3000/connexion', { headers })).headers.get(`x-middleware-request-${name}`);

describe('proxy — adresse du client', () => {
  it('ne transmet que l’adresse constatée par le reverse proxy, jamais celle que le client annonce', () => {
    const forged = { 'x-forwarded-for': '1.1.1.1, 198.51.100.40' };
    expect(forwarded(forged, 'x-forwarded-for')).toBe('198.51.100.40');
    expect(forwarded({ ...forged, 'x-real-ip': '198.51.100.41' }, 'x-forwarded-for')).toBe('198.51.100.41');
    expect(forwarded({ ...forged, 'x-real-ip': '198.51.100.41' }, 'x-real-ip')).toBe('198.51.100.41');
    expect(forwarded({ 'x-forwarded-for': 'pas-une-ip' }, 'x-forwarded-for')).toBeNull();
  });

  it('compte ensemble les requêtes d’un client qui falsifie le début de l’en-tête', () => {
    const attempt = (n: number) => proxy(request('/api/auth/reset-password', `10.0.0.${n}, 198.51.100.42`)).status;
    for (let i = 0; i < 10; i += 1) expect(attempt(i)).toBe(200);
    expect(attempt(11)).toBe(429);
  });
});

describe('proxy — pages et API publiques', () => {
  it.each([['/api/scim/v2/Users', 240], ['/api/trust/meridiane/request', 30], ['/confiance/meridiane', 60]])('limite %s à %i requêtes par minute', (path, limit) => {
    const ip = `198.51.100.${60 + String(path).length}`;
    for (let i = 0; i < Number(limit); i += 1) expect(proxy(request(String(path), ip)).status).toBe(200);
    expect(proxy(request(String(path), ip)).status).toBe(429);
  });
});

describe('proxy — mot de passe oublié', () => {
  it('ferme le GET à jeton et refuse un jeton dans l’adresse', () => {
    expect(proxy(request('/api/auth/reset-password/abcdefghijklmnopqrstuvwx', '198.51.100.1', 'GET')).status).toBe(404);
    expect(proxy(request('/api/auth/reset-password?token=abc', '198.51.100.1')).status).toBe(400);
    expect(proxy(request('/api/auth/reset-password', '198.51.100.1')).status).toBe(200);
  });

  it.each(['/api/auth/request-password-reset', '/api/auth/reset-password'])(
    'limite %s à 10 requêtes par 15 minutes et par IP',
    (path) => {
      const ip = path.includes('request') ? '198.51.100.20' : '198.51.100.21';
      for (let i = 0; i < 10; i += 1) expect(proxy(request(path, ip)).status).toBe(200);
      const limited = proxy(request(path, ip));
      expect(limited.status).toBe(429);
      const retryAfter = Number(limited.headers.get('Retry-After'));
      expect(retryAfter).toBeGreaterThan(14 * 60);
      expect(retryAfter).toBeLessThanOrEqual(15 * 60);
      expect(proxy(request(path, '198.51.100.22')).status).toBe(200);
      // La limite propre ne consomme pas celle du reste de /api/auth.
      expect(proxy(request('/api/auth/get-session', ip, 'GET')).status).toBe(200);
    },
  );
});
