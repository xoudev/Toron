import { hashToken } from '@toron/core';
import { getPublicTrustCenter, submitPublicTrustRequest } from '@toron/db';
import { NextResponse } from 'next/server';

import { appDb } from '@/lib/db';
import { checkRateLimit, extractClientIp, incrementMetric, rateLimitHeaders } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Public endpoint for prospects/customers to sign the clickwrap NDA and request
 * access to confidential Trust Center documents (SOC 2, pentest summary, PSSI).
 */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const ip = extractClientIp(req);
  const rl = checkRateLimit(`trust:req:${ip}`, 10, 600_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Trop de demandes envoyées. Merci de réessayer dans quelques minutes.' },
      { status: 429, headers: rateLimitHeaders(rl) },
    );
  }

  const { slug } = await params;
  const center = await getPublicTrustCenter(appDb().db, slug);
  if (!center) {
    return NextResponse.json({ error: 'Centre de confiance introuvable ou désactivé.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Requête JSON invalide.' }, { status: 400 });
  }

  const name = String(body.name ?? '').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  const company = String(body.company ?? '').trim();
  const reason = String(body.reason ?? '').trim().slice(0, 500);
  const ndaAccepted = body.ndaAccepted === true;

  if (name.length < 2 || name.length > 120) {
    return NextResponse.json({ error: 'Nom complet requis (2 à 120 caractères).' }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Adresse e-mail professionnelle invalide.' }, { status: 400 });
  }
  if (company.length < 2 || company.length > 140) {
    return NextResponse.json({ error: 'Nom d’entreprise requis.' }, { status: 400 });
  }
  if (!ndaAccepted) {
    return NextResponse.json({ error: 'Vous devez accepter l’accord de confidentialité (NDA).' }, { status: 400 });
  }

  const ndaHash = hashToken(center.ndaText || 'NDA-DEFAULT');
  const id = await submitPublicTrustRequest(appDb().db, {
    slug,
    name,
    email,
    company,
    reason,
    ndaSha256: ndaHash,
  });

  if (!id) {
    return NextResponse.json({ error: 'Impossible d’enregistrer la demande.' }, { status: 400 });
  }

  incrementMetric('trustRequestsTotal');
  return NextResponse.json(
    { ok: true, requestId: id, message: 'Demande enregistrée. Notre équipe sécurité validera votre accès sous peu.' },
    { status: 201, headers: { 'Cache-Control': 'no-store', ...rateLimitHeaders(rl) } },
  );
}
