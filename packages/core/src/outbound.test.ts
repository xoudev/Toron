import { describe, expect, it } from 'vitest';

import {
  addressAllowed,
  classifyAddress,
  parsePrivateHosts,
  STRICT_OUTBOUND_POLICY,
  trimSlashes,
  trimTrailingSlashes,
  validateOutboundUrl,
  type OutboundPolicy,
} from './outbound.ts';

const LOCAL: OutboundPolicy = { allowLocal: true, privateHosts: [] };
const SELF_HOSTED: OutboundPolicy = { allowLocal: false, privateHosts: parsePrivateHosts('jira.interne.fr, *.entreprise.lan;10.0.0.12') };

describe('classifyAddress', () => {
  it.each([
    ['8.8.8.8', 'publique'], ['172.15.255.255', 'publique'], ['172.32.0.1', 'publique'], ['100.128.0.1', 'publique'],
    ['10.1.2.3', 'privee'], ['172.16.0.1', 'privee'], ['172.31.255.255', 'privee'], ['192.168.1.1', 'privee'],
    ['127.0.0.1', 'privee'], ['127.8.9.1', 'privee'], ['100.127.0.1', 'privee'],
    ['0.0.0.0', 'interdite'], ['169.254.169.254', 'interdite'], ['100.100.100.200', 'interdite'],
    ['224.0.0.1', 'interdite'], ['255.255.255.255', 'interdite'],
  ])('IPv4 %s : %s', (ip, expected) => expect(classifyAddress(ip)).toBe(expected));

  it.each([
    ['2a00:1450:4007:80e::200e', 'publique'], ['::1', 'privee'], ['fd12:3456::1', 'privee'],
    ['::', 'interdite'], ['fe80::1', 'interdite'], ['fe80::1%eth0', 'interdite'], ['ff02::1', 'interdite'],
    ['fd00:ec2::254', 'interdite'], ['2001:db8::1', 'interdite'], ['2001::1', 'interdite'],
    // IPv4 transportée dans une IPv6
    ['::ffff:127.0.0.1', 'privee'], ['::ffff:a9fe:a9fe', 'interdite'], ['::ffff:8.8.8.8', 'publique'],
    ['64:ff9b::a9fe:a9fe', 'interdite'], ['64:ff9b::10.0.0.1', 'privee'], ['2002:7f00:1::', 'privee'],
  ])('IPv6 %s : %s', (ip, expected) => expect(classifyAddress(ip)).toBe(expected));

  it('rend null pour un nom ou un texte mal formé', () => {
    for (const t of ['exemple.fr', '1.2.3', '1.2.3.256', '1:2:3', '::1::', 'g::1', '']) expect(classifyAddress(t)).toBeNull();
  });
});

describe('validateOutboundUrl', () => {
  it('accepte une adresse publique en HTTPS et la normalise', () => {
    expect(validateOutboundUrl(' https://hooks.exemple.fr/abc ')).toEqual({ ok: true, url: 'https://hooks.exemple.fr/abc' });
  });

  it.each([
    'http://hooks.exemple.fr/abc', 'ftp://exemple.fr', 'pas une url', '', 'https://user:pass@exemple.fr',
    'https://localhost/', 'https://api.localhost/', 'https://127.0.0.1/', 'https://10.0.0.5/', 'https://192.168.0.1/',
    'https://172.20.0.1/', 'https://[::1]/', 'https://[fd12::1]/', 'https://[::ffff:10.0.0.1]/', 'https://serveur.local/',
    'https://db/', 'https://jira.interne.lan/', 'https://localhost./',
    // Écritures décimale, hexadécimale, octale et abrégée de 127.0.0.1
    'https://2130706433/', 'https://0x7f000001/', 'https://0177.0.0.1/', 'https://127.1/',
  ])('refuse %s en politique stricte', (url) => expect(validateOutboundUrl(url).ok).toBe(false));

  it('refuse les métadonnées cloud dans toutes les politiques', () => {
    const open: OutboundPolicy = { allowLocal: true, privateHosts: ['169.254.169.254', 'metadata.google.internal'] };
    for (const url of ['http://169.254.169.254/latest', 'https://metadata.google.internal/', 'http://[fd00:ec2::254]/', 'https://[::ffff:169.254.169.254]/']) {
      expect(validateOutboundUrl(url, open).ok).toBe(false);
    }
  });

  it('accepte http en local vers un service privé, jamais vers Internet', () => {
    expect(validateOutboundUrl('http://127.0.0.1:8080/', LOCAL).ok).toBe(true);
    expect(validateOutboundUrl('http://mailpit:8025/', LOCAL).ok).toBe(true);
    expect(validateOutboundUrl('http://exemple.fr/', LOCAL).ok).toBe(false);
  });

  it('ouvre seulement les hôtes internes listés par l’exploitant, en HTTPS', () => {
    expect(validateOutboundUrl('https://git.entreprise.lan/', SELF_HOSTED).ok).toBe(true);
    expect(validateOutboundUrl('https://10.0.0.12/', SELF_HOSTED).ok).toBe(true);
    expect(validateOutboundUrl('http://git.entreprise.lan/', SELF_HOSTED).ok).toBe(false);
    expect(validateOutboundUrl('https://10.0.0.13/', SELF_HOSTED).ok).toBe(false);
    expect(validateOutboundUrl('https://entreprise.lan/', SELF_HOSTED).ok).toBe(false);
  });
});

describe('hôtes joignables en HTTP', () => {
  const AI = { allowLocal: false, privateHosts: ['ollama'], httpHosts: ['ollama'] };

  it('n’ouvre HTTP qu’aux hôtes désignés, sans rendre joignable une adresse interdite', () => {
    expect(validateOutboundUrl('http://ollama:11434', AI).ok).toBe(true);
    expect(validateOutboundUrl('http://autre:11434', AI).ok).toBe(false);
    expect(validateOutboundUrl('http://exemple.fr', AI).ok).toBe(false);
    expect(validateOutboundUrl('http://169.254.169.254', { ...AI, privateHosts: ['169.254.169.254'], httpHosts: ['169.254.169.254'] }).ok).toBe(false);
  });
});

describe('addressAllowed', () => {
  it('refuse un nom public qui pointe vers une adresse privée', () => {
    expect(addressAllowed('attaque.exemple.fr', '10.0.0.5', STRICT_OUTBOUND_POLICY)).toBe(false);
    expect(addressAllowed('attaque.exemple.fr', '93.184.215.14', STRICT_OUTBOUND_POLICY)).toBe(true);
  });

  it('laisse un hôte autorisé résoudre en privé, mais jamais vers les métadonnées', () => {
    expect(addressAllowed('jira.interne.fr', '10.0.0.5', SELF_HOSTED)).toBe(true);
    expect(addressAllowed('jira.interne.fr', '169.254.169.254', SELF_HOSTED)).toBe(false);
    expect(addressAllowed('jira.interne.fr', 'pas-une-ip', SELF_HOSTED)).toBe(false);
  });
});

describe('parsePrivateHosts', () => {
  it('normalise, sépare et écarte les valeurs invalides', () => {
    expect(parsePrivateHosts(' JIRA.Interne.fr. , *.lan\n10.0.0.1 https://x.fr * ')).toEqual(['jira.interne.fr', '*.lan', '10.0.0.1']);
    expect(parsePrivateHosts(undefined)).toEqual([]);
  });
});

describe('trimTrailingSlashes et trimSlashes', () => {
  it('retire les « / » en trop sans toucher au reste', () => {
    expect(trimTrailingSlashes('https://gitlab.exemple.fr/api//')).toBe('https://gitlab.exemple.fr/api');
    expect(trimSlashes('//groupe/projet/')).toBe('groupe/projet');
    expect(trimSlashes('///')).toBe('');
  });

  it('reste immédiat sur une très longue suite de « / »', () => {
    const start = performance.now();
    expect(trimTrailingSlashes(`${'/'.repeat(200_000)}x`)).toHaveLength(200_001);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
