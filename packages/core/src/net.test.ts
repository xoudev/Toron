import { describe, expect, it } from 'vitest';

import { clientIpFrom } from './net.ts';

const ip = (headers: Record<string, string>) => clientIpFrom(new Headers(headers));

describe('clientIpFrom', () => {
  it('préfère l’adresse posée par le reverse proxy', () => {
    expect(ip({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4, 203.0.113.7' })).toBe('203.0.113.7');
  });

  it('ignore les maillons fournis par le client', () => {
    expect(ip({ 'x-forwarded-for': '1.2.3.4, 198.51.100.2' })).toBe('198.51.100.2');
    expect(ip({ 'x-forwarded-for': '  198.51.100.2  ' })).toBe('198.51.100.2');
  });

  it('accepte une IPv6, y compris à IPv4 intégrée', () => {
    expect(ip({ 'x-real-ip': '2001:db8::1' })).toBe('2001:db8::1');
    expect(ip({ 'x-forwarded-for': '10.0.0.1, ::ffff:192.0.2.1' })).toBe('::ffff:192.0.2.1');
  });

  it('écarte une valeur absente, vide ou qui n’est pas une IP', () => {
    expect(ip({})).toBeUndefined();
    for (const value of ['', '10.0.0.1, ', 'unknown', '256.1.1.1', '1.2.3', "1.2.3.4'; DROP TABLE x", 'fe80::1%eth0', `${'1:'.repeat(40)}1`]) {
      expect(ip({ 'x-forwarded-for': value })).toBeUndefined();
    }
  });
});
