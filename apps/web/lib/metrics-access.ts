import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';

import type { Env } from './env.ts';

const digest = (text: string) => createHash('sha256').update(text).digest();

/**
 * ferme : sans METRICS_TOKEN, la page n'existe que sous « next dev ». TORON_ENV
 * vaut aussi « local » sur une machine installée en HTTP et ouverte au réseau.
 */
export function metricsAccess(
  authorization: string | null,
  token: Env['METRICS_TOKEN'],
  development: boolean,
): 'autorise' | 'refuse' | 'ferme' {
  if (!token) return development ? 'autorise' : 'ferme';
  const supplied = (authorization ?? '').startsWith('Bearer ') ? authorization!.slice(7).trim() : '';
  // Empreintes de même longueur : la comparaison ne révèle pas celle du jeton.
  return timingSafeEqual(digest(supplied), digest(token)) ? 'autorise' : 'refuse';
}
