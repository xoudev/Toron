// Secrets des intégrations (SSO, tickets, connecteurs, sources d'actifs),
// chiffrés en base en AES-256-GCM avec une clé dérivée du secret applicatif.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function deriveKey(appSecret: string): Buffer {
  return createHash('sha256').update(`toron-sso-v1:${appSecret}`).digest();
}

export function encryptIntegrationSecret(plaintext: string, appSecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(appSecret), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${enc.toString('base64url')}`;
}

/** Lève une erreur si le texte est altéré ou chiffré avec un autre secret applicatif. */
export function decryptIntegrationSecret(ciphertext: string, appSecret: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Secret d’intégration chiffré invalide.');
  const [iv, tag, enc] = parts.slice(1).map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer];
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(appSecret), iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}
