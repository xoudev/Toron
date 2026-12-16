import { hashTrustToken } from '@toron/core';
import { getPublicTrustCenter, resolvePublicTrustToken } from '@toron/db';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { appDb } from '@/lib/db';

import { TrustPublicClient } from './trust-public-client';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const center = await getPublicTrustCenter(appDb().db, slug);
  if (!center) return { title: 'Centre de confiance indisponible' };
  return {
    title: `${center.tenantName} — ${center.headline}`,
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

  return (
    <TrustPublicClient
      center={center}
      token={grantedAccess ? rawToken : null}
      grantedAccess={grantedAccess}
      tokenInvalid={Boolean(rawToken && !grantedAccess)}
    />
  );
}
