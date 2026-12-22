// Requêtes sortantes vers une adresse saisie par une organisation (webhooks,
// connecteurs, tickets, SSO, synchronisation d'actifs). Sans filtre, elles
// permettraient d'atteindre le réseau interne de l'hébergeur (SSRF).
//
// Deux contrôles complémentaires, sur la même politique : l'URL à la saisie
// (validateOutboundUrl), puis chaque adresse résolue au moment de la connexion
// (addressAllowed, appelé par @toron/integrations). Le second seul arrête un
// nom public qui pointe vers une adresse privée.

export interface OutboundPolicy {
  /** Poste de développement : adresses privées et http local acceptés. */
  allowLocal: boolean;
  /** Noms internes autorisés par l'exploitant (OUTBOUND_PRIVATE_HOSTS). */
  privateHosts: readonly string[];
  /** Hôtes joignables aussi en HTTP. Réservé aux services internes sans TLS désignés par l'exploitant. */
  httpHosts?: readonly string[];
}

export const STRICT_OUTBOUND_POLICY: OutboundPolicy = { allowLocal: false, privateHosts: [] };

/**
 * publique : joignable. privee : réseau interne, sur autorisation de
 * l'exploitant. interdite : jamais, même autorisée (métadonnées cloud,
 * lien local, multicast, plages réservées).
 */
export type AddressClass = 'publique' | 'privee' | 'interdite';

const IPV4_RANGES: readonly (readonly [string, number, Exclude<AddressClass, 'publique'>])[] = [
  ['0.0.0.0', 8, 'interdite'],
  ['10.0.0.0', 8, 'privee'],
  ['100.100.100.200', 32, 'interdite'],
  ['100.64.0.0', 10, 'privee'],
  ['127.0.0.0', 8, 'privee'],
  ['169.254.0.0', 16, 'interdite'],
  ['172.16.0.0', 12, 'privee'],
  ['192.0.0.0', 24, 'interdite'],
  ['192.0.2.0', 24, 'interdite'],
  ['192.88.99.0', 24, 'interdite'],
  ['192.168.0.0', 16, 'privee'],
  ['198.18.0.0', 15, 'interdite'],
  ['198.51.100.0', 24, 'interdite'],
  ['203.0.113.0', 24, 'interdite'],
  ['224.0.0.0', 3, 'interdite'],
];

function parseIpv4(raw: string): number | null {
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

function classifyIpv4(value: number): AddressClass {
  for (const [base, prefix, kind] of IPV4_RANGES) {
    const size = 2 ** (32 - prefix);
    if (Math.floor(value / size) === Math.floor(parseIpv4(base)! / size)) return kind;
  }
  return 'publique';
}

/** Les 8 groupes de 16 bits d'une IPv6, ou null. */
function parseIpv6(raw: string): number[] | null {
  let text = raw.toLowerCase();
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const v4 = parseIpv4(tail[2]!);
    if (v4 === null) return null;
    text = `${tail[1]!}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const read = (part: string): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    return groups.every((g) => /^[0-9a-f]{1,4}$/.test(g)) ? groups.map((g) => Number.parseInt(g, 16)) : null;
  };
  const head = read(halves[0]!);
  if (head === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const end = read(halves[1]!);
  if (end === null || head.length + end.length > 7) return null;
  return [...head, ...Array<number>(8 - head.length - end.length).fill(0), ...end];
}

function classifyIpv6(g: readonly number[]): AddressClass {
  const embedded = (high: number, low: number): AddressClass => classifyIpv4(high * 65536 + low);
  const leadingZeros = g.findIndex((n) => n !== 0);
  if (leadingZeros === -1) return 'interdite';
  if (leadingZeros === 7 && g[7] === 1) return 'privee';
  // IPv4 transportée : c'est l'adresse IPv4 qui décide.
  if (leadingZeros >= 6 || (leadingZeros === 5 && g[5] === 0xffff)) return embedded(g[6]!, g[7]!);
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] === 0 ? embedded(g[6]!, g[7]!) : 'interdite';
  if (g[0] === 0x2002) return embedded(g[1]!, g[2]!);
  // Point d'accès aux métadonnées AWS en IPv6.
  if (g[0] === 0xfd00 && g[1] === 0x0ec2) return 'interdite';
  if ((g[0]! & 0xfe00) === 0xfc00) return 'privee';
  // Seul 2000::/3 est attribué à l'Internet public ; Teredo et la plage de
  // documentation en font partie sans y mener.
  if ((g[0]! & 0xe000) !== 0x2000) return 'interdite';
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return 'interdite';
  return 'publique';
}

/** Classe d'une adresse IP littérale, ou null si le texte n'en est pas une. */
export function classifyAddress(raw: string): AddressClass | null {
  const text = raw.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v4 = parseIpv4(text);
  if (v4 !== null) return classifyIpv4(v4);
  if (!text.includes(':')) return null;
  const v6 = parseIpv6(text);
  return v6 === null ? null : classifyIpv6(v6);
}

const METADATA_HOSTS: ReadonlySet<string> = new Set(['metadata.google.internal', 'metadata.goog', 'metadata']);

function classifyHostname(host: string): AddressClass {
  if (METADATA_HOSTS.has(host)) return 'interdite';
  // Un nom sans point n'existe pas sur Internet : service Docker ou poste local.
  if (!host.includes('.') || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return 'privee';
  return 'publique';
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '');
}

/** « jira.interne.fr, *.entreprise.lan » → liste normalisée, valeurs invalides ignorées. */
export function parsePrivateHosts(raw: string | null | undefined): string[] {
  return (raw ?? '')
    .split(/[\s,;]+/)
    .map(normalizeHost)
    .filter((h) => /^(\*\.)?[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(h) || classifyAddress(h) !== null);
}

function hostListed(host: string, hosts: readonly string[]): boolean {
  const bare = host.replace(/^\[|\]$/g, '');
  return hosts.some((h) => (h.startsWith('*.') ? bare.endsWith(h.slice(1)) : bare === h));
}

function isPrivateHostAllowed(host: string, policy: OutboundPolicy): boolean {
  return policy.allowLocal || hostListed(host, policy.privateHosts);
}

/** L'adresse résolue pour cet hôte est-elle joignable selon la politique ? */
export function addressAllowed(hostname: string, address: string, policy: OutboundPolicy): boolean {
  const kind = classifyAddress(address);
  if (kind === null || kind === 'interdite') return false;
  return kind === 'publique' || isPrivateHostAllowed(normalizeHost(hostname), policy);
}

export type OutboundUrlVerdict = { ok: true; url: string } | { ok: false; reason: string };

export const PRIVATE_ADDRESS_REASON =
  'Adresse du réseau interne refusée. Si ce service est bien le vôtre, demandez à l’exploitant de l’ajouter à OUTBOUND_PRIVATE_HOSTS.';

/** Contrôle d'une URL saisie, avant enregistrement et avant chaque appel. */
export function validateOutboundUrl(raw: string, policy: OutboundPolicy = STRICT_OUTBOUND_POLICY): OutboundUrlVerdict {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'URL invalide : indiquez une adresse complète, par exemple https://exemple.fr/chemin.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: 'L’URL doit utiliser HTTPS (https://…).' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'L’URL ne doit pas contenir d’identifiants.' };
  }
  const host = normalizeHost(parsed.hostname);
  const kind = classifyAddress(host) ?? classifyHostname(host);
  if (kind === 'interdite') {
    return { ok: false, reason: 'Adresse réservée ou de métadonnées cloud : elle n’est jamais joignable depuis Toron.' };
  }
  if (kind === 'privee' && !isPrivateHostAllowed(host, policy)) return { ok: false, reason: PRIVATE_ADDRESS_REASON };
  if (parsed.protocol === 'http:' && !(policy.allowLocal && kind === 'privee') && !hostListed(host, policy.httpHosts ?? [])) {
    return { ok: false, reason: 'L’URL doit utiliser HTTPS (https://…).' };
  }
  return { ok: true, url: parsed.toString() };
}

/** Retire les « / » finaux. Une boucle : /\/+$/ devient quadratique sur une longue suite de « / ». */
export function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') end -= 1;
  return text.slice(0, end);
}

export function trimSlashes(text: string): string {
  let start = 0;
  while (text[start] === '/') start += 1;
  return trimTrailingSlashes(text.slice(start));
}
