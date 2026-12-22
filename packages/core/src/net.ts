/** Adresse IP valide, ou undefined : une autre valeur ferait échouer l'écriture dans audit_log.ip (inet). */
function validIp(raw: string | undefined): string | undefined {
  const ip = raw?.trim();
  if (!ip || ip.length > 45) return undefined;
  const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every((o) => Number(o) <= 255);
  const isIpv6 = ip.includes(':') && /^[0-9a-fA-F:.]+$/.test(ip);
  return isIpv4 || isIpv6 ? ip : undefined;
}

/**
 * Adresse du client telle que le reverse proxy l'a constatée : X-Real-IP, qu'il
 * écrase, sinon le DERNIER maillon de X-Forwarded-For, celui qu'il a ajouté.
 * Les maillons précédents viennent du client, qui peut y écrire n'importe quoi
 * pour fausser le journal d'audit ou contourner les limites de débit.
 */
export function clientIpFrom(headers: Pick<Headers, 'get'>): string | undefined {
  return validIp(headers.get('x-real-ip') ?? undefined) ?? validIp(headers.get('x-forwarded-for')?.split(',').at(-1));
}
