import type { CalendarEvent } from '@toron/core';
import { sql } from 'drizzle-orm';

import type { TenantTx } from '../tenant.ts';
import { listUnreadableDocumentIds, type DocumentReader } from './documents.ts';

/**
 * Agrège toutes les échéances vivantes du SMSI/GRC d'une organisation dans un
 * flux unique trié par date, sans aucune double saisie.
 */
export async function listCalendarEvents(
  tx: TenantTx,
  input: { slug: string; today: string; reader: DocumentReader },
): Promise<CalendarEvent[]> {
  const { slug, today: todayIso } = input;
  const hidden = await listUnreadableDocumentIds(tx, input.reader);
  const base = `/t/${slug}`;
  const events: CalendarEvent[] = [];

  const [
    actionsRows,
    evidencesRows,
    docsRows,
    auditsRows,
    exercisesRows,
    reviewsRows,
    exceptionsRows,
    vulnsRows,
    dsarRows,
    trainingRows,
  ] = await Promise.all([
    tx.execute(sql`
      SELECT id, title, due_date::text AS d, priority
        FROM actions
       WHERE status NOT IN ('termine') AND due_date IS NOT NULL
    `),
    tx.execute(sql`
      SELECT id, title, valid_until::text AS d
        FROM evidences
       WHERE valid_until IS NOT NULL AND superseded_by IS NULL
    `),
    tx.execute(sql`
      SELECT id, title, review_due::text AS d
        FROM documents
       WHERE review_due IS NOT NULL
    `),
    tx.execute(sql`
      SELECT id, title, planned_at::text AS d, status
        FROM audits
       WHERE planned_at IS NOT NULL AND status <> 'clos'
    `),
    tx.execute(sql`
      SELECT id, title, scheduled_on::text AS d
        FROM continuity_exercises
       WHERE status = 'planifie'
    `),
    tx.execute(sql`
      SELECT id, title, held_at::date::text AS d
        FROM management_reviews
       WHERE status <> 'close' AND held_at IS NOT NULL
    `),
    tx.execute(sql`
      SELECT id, title, expires_on::text AS d
        FROM policy_exceptions
       WHERE status = 'approuvee' AND expires_on IS NOT NULL
    `),
    tx.execute(sql`
      SELECT id, title, due_date::text AS d, severity
        FROM vulnerabilities
       WHERE status IN ('ouverte', 'en_cours', 'retest') AND due_date IS NOT NULL
    `),
    tx.execute(sql`
      SELECT id, reference, requester_label, COALESCE(extended_due_at, due_at)::text AS d
        FROM dsar_requests
       WHERE status IN ('recue', 'en_cours')
    `),
    tx.execute(sql`
      SELECT id, title, held_on::text AS d
        FROM training_sessions
       WHERE held_on >= (${todayIso}::date - interval '30 days')
    `),
  ]);

  for (const r of actionsRows as unknown as { id: string; title: string; d: string; priority: string }[]) {
    events.push({
      id: `action-${r.id}`,
      date: r.d,
      category: 'action',
      title: r.title,
      subtitle: `Priorité ${r.priority.toUpperCase()}`,
      href: `${base}/plan-action`,
      urgent: r.d < todayIso,
    });
  }
  for (const r of evidencesRows as unknown as { id: string; title: string; d: string }[]) {
    events.push({
      id: `preuve-${r.id}`,
      date: r.d,
      category: 'preuve',
      title: r.title,
      subtitle: 'Expiration de preuve au coffre',
      href: `${base}/preuves`,
      urgent: r.d < todayIso,
    });
  }
  for (const r of docsRows as unknown as { id: string; title: string; d: string }[]) {
    if (hidden.has(r.id)) continue;
    events.push({
      id: `doc-${r.id}`,
      date: r.d,
      category: 'document',
      title: r.title,
      subtitle: 'Revue périodique requise',
      href: `${base}/documents`,
      urgent: r.d < todayIso,
    });
  }
  for (const r of auditsRows as unknown as { id: string; title: string; d: string; status: string }[]) {
    events.push({
      id: `audit-${r.id}`,
      date: r.d,
      category: 'audit',
      title: r.title,
      subtitle: `Statut : ${r.status}`,
      href: `${base}/audits`,
      urgent: r.d < todayIso,
    });
  }
  for (const r of exercisesRows as unknown as { id: string; title: string; d: string }[]) {
    events.push({
      id: `pca-${r.id}`,
      date: r.d,
      category: 'continuite',
      title: r.title,
      subtitle: 'Exercice de continuité planifié',
      href: `${base}/continuite`,
      urgent: r.d < todayIso,
    });
  }
  for (const r of reviewsRows as unknown as { id: string; title: string; d: string }[]) {
    events.push({
      id: `revue-${r.id}`,
      date: r.d,
      category: 'revue_direction',
      title: r.title,
      subtitle: 'Revue de direction SMSI',
      href: `${base}/revue-direction`,
      urgent: r.d < todayIso,
    });
  }
  for (const r of exceptionsRows as unknown as { id: string; title: string; d: string }[]) {
    events.push({
      id: `derog-${r.id}`,
      date: r.d,
      category: 'derogation',
      title: r.title,
      subtitle: 'Fin de dérogation temporaire',
      href: `${base}/derogations`,
      urgent: r.d < todayIso,
    });
  }
  for (const r of vulnsRows as unknown as { id: string; title: string; d: string; severity: string }[]) {
    events.push({
      id: `vuln-${r.id}`,
      date: r.d,
      category: 'vulnerabilite',
      title: r.title,
      subtitle: `Sévérité ${r.severity}`,
      href: `${base}/vulnerabilites`,
      urgent: r.d < todayIso || r.severity === 'critique',
    });
  }
  for (const r of dsarRows as unknown as { id: string; reference: string; requester_label: string; d: string }[]) {
    events.push({
      id: `dsar-${r.id}`,
      date: r.d,
      category: 'dsar',
      title: `${r.reference} · ${r.requester_label}`,
      subtitle: 'Échéance légale RGPD (Art. 15-22)',
      href: `${base}/traitements?onglet=dsar`,
      urgent: r.d <= todayIso,
    });
  }
  for (const r of trainingRows as unknown as { id: string; title: string; d: string }[]) {
    events.push({
      id: `formation-${r.id}`,
      date: r.d,
      category: 'formation',
      title: r.title,
      subtitle: 'Session de sensibilisation',
      href: `${base}/sensibilisation`,
      urgent: false,
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return events;
}
