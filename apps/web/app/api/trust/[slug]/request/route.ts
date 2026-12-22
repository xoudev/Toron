import { hashToken } from '@toron/core';
import { getPublicTrustCenter, submitPublicTrustRequest } from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { readJsonBody } from '@/lib/json-body';
import { checkRateLimit, extractClientIp, incrementMetric, rateLimitHeaders } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const TrustRequest = z.object({
  name: z.string('Nom complet requis (2 à 120 caractères).').trim()
    .min(2, 'Nom complet requis (2 à 120 caractères).').max(120, 'Nom complet requis (2 à 120 caractères).'),
  email: z.string('Adresse e-mail professionnelle invalide.').trim().toLowerCase()
    .max(180, 'Adresse e-mail professionnelle invalide.').pipe(z.email('Adresse e-mail professionnelle invalide.')),
  company: z.string('Nom d’entreprise requis.').trim().min(2, 'Nom d’entreprise requis.').max(140, 'Nom d’entreprise trop long (140 caractères maximum).'),
  reason: z.string().trim().max(500, 'Motif trop long (500 caractères maximum).').nullish().transform((v) => v ?? ''),
  ndaAccepted: z.literal(true, 'Vous devez accepter l’accord de confidentialité (NDA).'),
});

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

  const body = await readJsonBody(req, 16 * 1024);
  if (!body.ok) return NextResponse.json({ error: 'Requête JSON invalide.' }, { status: 400 });
  const parsed = TrustRequest.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Demande invalide.' }, { status: 400 });
  }
  const { name, email, company, reason } = parsed.data;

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
