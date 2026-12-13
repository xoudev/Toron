import 'server-only';

import { createHash, createHmac } from 'node:crypto';

// Pilote de stockage objet S3 / MinIO / Scaleway / OVH sans dépendance externe
// (AWS Signature V4). Activé automatiquement si S3_ENDPOINT, S3_BUCKET,
// S3_ACCESS_KEY_ID et S3_SECRET_ACCESS_KEY sont définis ; sinon Toron utilise
// PostgreSQL bytea de façon transparente.

export interface S3Config {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function getS3Config(): S3Config | null {
  const endpoint = process.env.S3_ENDPOINT?.trim().replace(/\/$/, '');
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint,
    bucket,
    region: process.env.S3_REGION?.trim() || 'fr-par',
    accessKeyId,
    secretAccessKey,
  };
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function signS3Request(input: {
  cfg: S3Config;
  method: 'PUT' | 'GET' | 'DELETE';
  objectKey: string;
  body: Uint8Array;
  contentType?: string;
}): { url: string; headers: Record<string, string> } {
  const cleanKey = input.objectKey.replace(/^\/+/, '');
  const urlObj = new URL(`${input.cfg.endpoint}/${input.cfg.bucket}/${cleanKey}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256(input.body);

  const canonicalHeadersList: [string, string][] = [
    ['host', urlObj.host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (input.contentType) {
    canonicalHeadersList.push(['content-type', input.contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(';');
  const canonicalRequest = [
    input.method,
    urlObj.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${input.cfg.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${input.cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, input.cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const headers: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${input.cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (input.contentType) headers['content-type'] = input.contentType;
  return { url: urlObj.toString(), headers };
}

export async function putEvidenceObject(objectKey: string, content: Buffer, contentType = 'application/octet-stream'): Promise<string | null> {
  const cfg = getS3Config();
  if (!cfg) return null;
  const { url, headers } = signS3Request({ cfg, method: 'PUT', objectKey, body: content, contentType });
  const res = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(content), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`S3 PUT failed: HTTP ${res.status}`);
  return `s3://${cfg.bucket}/${objectKey.replace(/^\/+/, '')}`;
}

export async function getEvidenceObject(objectKey: string): Promise<Buffer | null> {
  const cfg = getS3Config();
  if (!cfg) return null;
  const { url, headers } = signS3Request({ cfg, method: 'GET', objectKey, body: new Uint8Array(0) });
  const res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}
