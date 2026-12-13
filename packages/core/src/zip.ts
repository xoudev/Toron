// Générateur ZIP minimal sans dépendance externe (PKZIP 2.0, compression DEFLATE
// via node:zlib) + manifeste d'intégrité SHA-256 pour le Pack d'Audit Toron.

import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

export interface ZipEntryInput {
  /** Chemin relatif dans l'archive (ex. "01_synthese_conformite.csv"). */
  path: string;
  /** Contenu brut (chaîne UTF-8 ou Buffer/Uint8Array). */
  content: string | Uint8Array;
}

export interface ManifestFileEntry {
  path: string;
  sizeBytes: number;
  sha256: string;
}

// Table CRC-32 IEEE 802.3 précalculée.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sanitizeZipPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg !== '' && seg !== '.' && seg !== '..')
    .join('/');
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  return {
    dosTime: (hours << 11) | (minutes << 5) | seconds,
    dosDate: ((year - 1980) << 9) | (month << 5) | day,
  };
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Construit un buffer ZIP valide (UTF-8, DEFLATE) à partir d'une liste de fichiers. */
export function buildZipArchive(entries: readonly ZipEntryInput[], now: Date = new Date()): Uint8Array {
  const { dosTime, dosDate } = toDosDateTime(now);
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = sanitizeZipPath(entry.path);
    if (!cleanPath) continue;
    const nameBytes = new TextEncoder().encode(cleanPath);
    const rawBytes = typeof entry.content === 'string'
      ? new TextEncoder().encode(entry.content)
      : entry.content;
    const compressed = deflateRawSync(rawBytes, { level: 6 });
    const useDeflate = compressed.length < rawBytes.length;
    const payload = useDeflate ? compressed : rawBytes;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBytes);

    // Local File Header (30 octets + nom)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed 2.0
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, rawBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, payload);

    // Central Directory Header (46 octets + nom)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centralParts.length, true);
  ev.setUint16(10, centralParts.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/** Construit un Pack d'Audit ZIP complet en ajoutant 00_MANIFESTE_INTEGRITE.json en tête. */
export function buildSealedAuditPack(input: {
  tenantName: string;
  generatedBy: string;
  files: readonly ZipEntryInput[];
  now?: Date;
}): { zip: Uint8Array; manifestSha256: string; fileCount: number } {
  const now = input.now ?? new Date();
  const manifestFiles: ManifestFileEntry[] = [];
  const normalizedEntries: ZipEntryInput[] = [];

  for (const file of input.files) {
    const cleanPath = sanitizeZipPath(file.path);
    if (!cleanPath) continue;
    const raw = typeof file.content === 'string' ? new TextEncoder().encode(file.content) : file.content;
    manifestFiles.push({
      path: cleanPath,
      sizeBytes: raw.length,
      sha256: sha256Hex(raw),
    });
    normalizedEntries.push({ path: cleanPath, content: raw });
  }

  const manifestJson = JSON.stringify(
    {
      format: 'toron-audit-pack/v1',
      organisation: input.tenantName,
      generatedAt: now.toISOString(),
      generatedBy: input.generatedBy,
      fileCount: manifestFiles.length,
      files: manifestFiles,
    },
    null,
    2,
  );
  const manifestBytes = new TextEncoder().encode(manifestJson);
  const manifestSha256 = sha256Hex(manifestBytes);

  const zip = buildZipArchive(
    [{ path: '00_MANIFESTE_INTEGRITE.json', content: manifestBytes }, ...normalizedEntries],
    now,
  );
  return { zip, manifestSha256, fileCount: manifestFiles.length };
}
