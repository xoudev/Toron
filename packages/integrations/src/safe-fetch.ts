// Client HTTP des appels sortants vers une adresse saisie par une organisation.
//
// fetch() ne laisse pas contrôler l'adresse réellement jointe : un nom public
// peut résoudre vers le réseau interne, ou changer de réponse entre le
// contrôle et l'appel. Ici la résolution DNS est faite et vérifiée au moment
// même de la connexion, à chaque redirection comprise.

import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';

import { addressAllowed, PRIVATE_ADDRESS_REASON, validateOutboundUrl, type OutboundPolicy } from '@toron/core';

export interface SafeFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Durée totale, redirections comprises. */
  timeoutMs?: number;
  /** « error » par défaut : un appel qui porte un secret ne suit jamais une redirection. */
  redirect?: 'error' | 'follow';
}

export interface SafeResponse {
  ok: boolean;
  status: number;
  /** Adresse finale, après redirections. */
  url: string;
  headers: Headers;
  text: string;
  /** Corps JSON, ou null s'il n'est pas lisible. */
  json: unknown;
}

/** Échec dont le message, en français, peut être montré à l'utilisateur. */
export class OutboundError extends Error {
  override name = 'OutboundError';
}

export type Resolver = (hostname: string, callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 5;
export const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

const systemResolver: Resolver = (hostname, callback) => dnsLookup(hostname, { all: true }, callback);

/** Une seule adresse interdite suffit à refuser : la connexion pourrait la choisir. */
function guardedLookup(policy: OutboundPolicy, resolver: Resolver): LookupFunction {
  return (hostname, options, callback) => {
    resolver(hostname, (err, addresses) => {
      if (err) return callback(err, '', 0);
      if (addresses.length === 0) return callback(new OutboundError('Nom de domaine introuvable.'), '', 0);
      if (addresses.some((a) => !addressAllowed(hostname, a.address, policy))) {
        return callback(new OutboundError(PRIVATE_ADDRESS_REASON), '', 0);
      }
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

const ERROR_TEXT: Record<string, string> = {
  ENOTFOUND: 'Nom de domaine introuvable. Vérifiez l’adresse.',
  EAI_AGAIN: 'Résolution DNS momentanément impossible. Réessayez dans quelques minutes.',
  ECONNREFUSED: 'Connexion refusée par le service distant. Vérifiez l’adresse et le port.',
  ECONNRESET: 'Connexion interrompue par le service distant.',
  ETIMEDOUT: 'Le service distant ne répond pas dans le délai imparti.',
  EHOSTUNREACH: 'Service distant injoignable depuis le serveur Toron.',
  ENETUNREACH: 'Service distant injoignable depuis le serveur Toron.',
  CERT_HAS_EXPIRED: 'Le certificat TLS du service distant est expiré.',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'Le certificat TLS du service distant est autosigné.',
  SELF_SIGNED_CERT_IN_CHAIN: 'Le certificat TLS du service distant n’est pas reconnu.',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Le certificat TLS du service distant n’est pas reconnu.',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'Le certificat TLS du service distant n’est pas reconnu.',
  ERR_TLS_CERT_ALTNAME_INVALID: 'Le certificat TLS du service distant ne correspond pas à cette adresse.',
};

/** Message montrable : ni adresse interne, ni détail technique. */
function toOutboundError(err: unknown): OutboundError {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; depth += 1) {
    if (e instanceof OutboundError) return e;
    const { code, errors, cause } = e as { code?: unknown; errors?: unknown; cause?: unknown };
    if (typeof code === 'string' && Object.hasOwn(ERROR_TEXT, code)) return new OutboundError(ERROR_TEXT[code]!);
    // Plusieurs adresses essayées (IPv4 et IPv6) : AggregateError.
    e = Array.isArray(errors) ? errors[0] : cause;
  }
  return new OutboundError('Échec de la connexion au service distant.');
}

function send(url: URL, init: SafeFetchInit, lookup: LookupFunction, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(url, {
      method: init.method ?? 'GET',
      // Sans décompression, la taille lue est la taille réelle.
      headers: {
        'Accept-Encoding': 'identity',
        ...init.headers,
        ...(init.body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(init.body, 'utf8')) }),
      },
      lookup,
      signal,
      // Aucune connexion réutilisée : chacune passe par la vérification.
      agent: false,
    });
    req.once('response', resolve);
    req.once('error', reject);
    req.end(init.body);
  });
}

async function readBody(res: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_RESPONSE_BYTES) {
      res.destroy();
      throw new OutboundError('Réponse trop volumineuse (plus de 10 Mo).');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function toHeaders(res: IncomingMessage): Headers {
  const headers = new Headers();
  for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
  return headers;
}

function parseJson(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Lève OutboundError (refus, réseau, délai) ; un statut HTTP d'erreur est une réponse normale. */
export async function safeFetch(
  rawUrl: string,
  init: SafeFetchInit,
  policy: OutboundPolicy,
  resolver: Resolver = systemResolver,
): Promise<SafeResponse> {
  const signal = AbortSignal.timeout(init.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const lookup = guardedLookup(policy, resolver);
  let target = rawUrl;
  try {
    for (let hop = 0; ; hop += 1) {
      const check = validateOutboundUrl(target, policy);
      if (!check.ok) throw new OutboundError(check.reason);
      const res = await send(new URL(check.url), init, lookup, signal);
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (status >= 300 && status < 400 && location) {
        res.resume();
        if (init.redirect !== 'follow') {
          throw new OutboundError('Le service distant redirige vers une autre adresse : indiquez directement l’adresse finale.');
        }
        if (hop >= MAX_REDIRECTS) throw new OutboundError('Trop de redirections successives.');
        if (!URL.canParse(location, check.url)) throw new OutboundError('Redirection vers une adresse invalide.');
        target = new URL(location, check.url).toString();
        continue;
      }
      const text = await readBody(res);
      return { ok: status >= 200 && status < 300, status, url: check.url, headers: toHeaders(res), text, json: parseJson(text) };
    }
  } catch (err) {
    if (signal.aborted) throw new OutboundError(ERROR_TEXT.ETIMEDOUT!);
    throw toOutboundError(err);
  }
}
