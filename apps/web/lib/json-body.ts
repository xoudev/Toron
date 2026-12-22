import 'server-only';

export type JsonBody = { ok: true; value: unknown } | { ok: false; reason: 'trop_volumineux' | 'invalide' };

/**
 * Corps JSON d'une route publique ou d'API, taille bornée pendant la lecture :
 * req.json() chargerait en mémoire tout ce que l'appelant envoie, et l'en-tête
 * Content-Length ne prouve rien.
 */
export async function readJsonBody(req: Request, maxBytes: number): Promise<JsonBody> {
  if (!req.body) return { ok: false, reason: 'invalide' };
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return { ok: false, reason: 'trop_volumineux' };
    }
    chunks.push(part.value);
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { ok: false, reason: 'invalide' };
  }
}
