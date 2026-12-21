import { hashTrustToken } from '@toron/core';
import { getPublicTrustCenter, resolvePublicTrustToken } from '@toron/db';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { appDb } from '@/lib/db';

import { TrustPublicClient } from './trust-public-client';

export const dynamic = 'force-dynamic';

function normalizeStandardText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\biso\s*\/\s*iec\b/g, 'iso')
    .replace(/\biec\s*\/\s*iso\b/g, 'iso')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractStandardTokens(raw: string): Set<string> {
  const norm = normalizeStandardText(raw);
  const tokens = new Set<string>();
  for (const m of norm.matchAll(/\biso\s*(\d{4,5})\b/g)) {
    if (m[1]) tokens.add(`iso:${m[1]}`);
  }
  for (const m of norm.matchAll(/\biec\s*(\d{4,5})\b/g)) {
    if (m[1]) tokens.add(`iec:${m[1]}`);
  }
  for (const m of norm.matchAll(/\br\s*(\d{3})\b/g)) {
    if (m[1]) tokens.add(`unece:r${m[1]}`);
  }
  if (/\bnis\s*2\b/.test(norm)) tokens.add('nis2');
  if (/\bsoc\s*2\b/.test(norm)) tokens.add('soc2');
  if (/\btisax\b/.test(norm)) tokens.add('tisax');
  if (/\bdora\b/.test(norm)) tokens.add('dora');
  if (/\bhds\b/.test(norm)) tokens.add('hds');
  if (/\bsecnumcloud\b/.test(norm)) tokens.add('secnumcloud');
  if (/\b(rgpd|gdpr)\b/.test(norm)) tokens.add('gdpr');
  if (/\b(ai\s*act|2024\s*1689)\b/.test(norm)) tokens.add('eu-ai-act');
  if (/\bpci\s*dss\b/.test(norm)) tokens.add('pci-dss');
  return tokens;
}

function dedupeFrameworksAgainstCertifications<
  C extends { name: string },
  F extends { code: string; name: string },
>(certifications: C[], frameworks: F[]): F[] {
  if (certifications.length === 0 || frameworks.length === 0) return frameworks;

  const certEntries = certifications.map((c) => ({
    norm: normalizeStandardText(c.name),
    tokens: extractStandardTokens(c.name),
  }));

  return frameworks.filter((f) => {
    const fNameNorm = normalizeStandardText(f.name);
    const fCodeNorm = normalizeStandardText(f.code);
    const fTokens = new Set([
      ...extractStandardTokens(f.name),
      ...extractStandardTokens(f.code),
    ]);

    return !certEntries.some((cert) => {
      for (const tok of cert.tokens) {
        if (fTokens.has(tok)) return true;
      }
      if (cert.norm.length >= 4 && (fNameNorm.includes(cert.norm) || cert.norm.includes(fNameNorm))) {
        return true;
      }
      if (fCodeNorm.length >= 4 && cert.norm.includes(fCodeNorm)) {
        return true;
      }
      return false;
    });
  });
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const center = await getPublicTrustCenter(appDb().db, slug);
  if (!center) return { title: 'Centre de confiance indisponible' };
  return {
    title: `${center.tenantName} : ${center.headline}`,
    description: center.intro || `Posture sécurité, certifications et documents de confiance de ${center.tenantName}.`,
  };
}

export default async function PublicTrustCenterPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const center = await getPublicTrustCenter(appDb().db, slug);
  if (!center) notFound();

  const rawToken = typeof sp['token'] === 'string' ? sp['token'].trim() : '';
  let grantedAccess: { requesterName: string; company: string; expiresAt: string | null } | null = null;
  if (rawToken) {
    const resolved = await resolvePublicTrustToken(appDb().db, slug, hashTrustToken(rawToken));
    if (resolved) {
      grantedAccess = {
        requesterName: resolved.requesterName,
        company: resolved.company,
        expiresAt: resolved.expiresAt ? resolved.expiresAt.toISOString() : null,
      };
    }
  }

  const dedupedCenter = {
    ...center,
    frameworks: dedupeFrameworksAgainstCertifications(center.certifications, center.frameworks),
  };

  return (
    <TrustPublicClient
      center={dedupedCenter}
      token={grantedAccess ? rawToken : null}
      grantedAccess={grantedAccess}
      tokenInvalid={Boolean(rawToken && !grantedAccess)}
    />
  );
}
