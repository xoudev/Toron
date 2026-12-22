import {
  OBLIGATION_STATUS_LABEL,
  canEditModule,
  dsarDeadlineState,
  processingGaps,
  processorAgreementState,
} from '@toron/core';
import {
  listDpiaAssessments,
  listDsarRequests,
  listEntitiesNis2,
  listObligations,
  listProcessing,
  listSuppliers,
  listTenantMembers,
  withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ExportCsvLink } from '@/components/export-csv-link';
import { appDb } from '@/lib/db';
import { refCode, todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { ProcessingBoard } from './processing-board';
import { DpiaBoard, DsarBoard } from './rgpd-ops-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Conformité RGPD (Registre, AIPD, DSAR) · Toron' };

export default async function TraitementsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const rawTab = typeof sp['onglet'] === 'string' ? sp['onglet'] : 'registre';
  const tab: 'registre' | 'aipd' | 'dsar' =
    rawTab === 'aipd' || rawTab === 'dsar' ? rawTab : 'registre';

  const { items, suppliers, members, entities, obligation, dpias, dsars } = await withTenant(
    appDb().db,
    ctx.tenantId,
    async (tx) => ({
      items: await listProcessing(tx),
      suppliers: await listSuppliers(tx),
      members: await listTenantMembers(tx),
      entities: await listEntitiesNis2(tx),
      obligation: (await listObligations(tx)).find((o) => o.catalogKey === 'rgpd_registre') ?? null,
      dpias: await listDpiaAssessments(tx),
      dsars: await listDsarRequests(tx),
    }),
  );

  const today = todayParis();
  const incomplete = items.filter((p) => processingGaps(p).length > 0).length;
  const uncovered = new Map<string, string>();
  for (const p of items) for (const x of p.processors) if (processorAgreementState(x, today) !== 'couvert') uncovered.set(x.supplierId, x.name);
  const openDsarCount = dsars.filter((d) => d.status === 'recue' || d.status === 'en_cours').length;
  const overdueDsarCount = dsars.filter((d) => dsarDeadlineState(d, today) === 'en_retard').length;

  return (
    <>
      <Topbar
        crumbRoot="Pilotage"
        crumbCurrent="Traitements RGPD"
        actions={<><span className="topbar-crumb" style={{ marginRight: 4 }}>{items.length} traitement{items.length > 1 ? 's' : ''}</span><ExportCsvLink slug={slug} registre="traitements" /><ThemeToggle /></>}
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Conformité RGPD</h1>
            <p className="sub">
              Vos obligations RGPD au même endroit : le registre des traitements (art. 30), les analyses d’impact
              (art. 35) et les demandes des personnes, à traiter sous un mois (art. 12 et 15 à 22).
            </p>
          </div>
        </div>

        {/* Navigation par onglets sobres sans surcharger la barre latérale */}
        <nav className="ds-tabs" aria-label="Vues RGPD">
          <a
            href={`/t/${slug}/traitements?onglet=registre`}
            className="ds-tab"
            aria-current={tab === 'registre' ? 'page' : undefined}
          >
            Registre Art. 30 <span className="ds-tab-count">{items.length}</span>
          </a>
          <a
            href={`/t/${slug}/traitements?onglet=aipd`}
            className="ds-tab"
            aria-current={tab === 'aipd' ? 'page' : undefined}
          >
            Analyses d’impact AIPD <span className="ds-tab-count">{dpias.length}</span>
          </a>
          <a
            href={`/t/${slug}/traitements?onglet=dsar`}
            className="ds-tab"
            aria-current={tab === 'dsar' ? 'page' : undefined}
          >
            Droits des personnes DSAR <span className="ds-tab-count">{openDsarCount}</span>
          </a>
        </nav>

        {overdueDsarCount > 0 ? (
          <div className="mut-band ent-alert--danger" style={{ marginBottom: 16 }}>
            <p>
              <b>{overdueDsarCount} demande{overdueDsarCount > 1 ? 's' : ''} DSAR hors délai légal (30 jours).</b>{' '}
              <a href={`/t/${slug}/traitements?onglet=dsar`}>Traiter maintenant</a>
            </p>
          </div>
        ) : null}

        {tab === 'registre' ? (
          <>
            {incomplete > 0 || uncovered.size > 0 || obligation ? (
              <div className="mut-band" style={{ marginBottom: 16 }}>
                {incomplete > 0 ? <p><b>{incomplete} fiche{incomplete > 1 ? 's' : ''} incomplète{incomplete > 1 ? 's' : ''}</b> au regard de l’article 30 : les rubriques manquantes sont indiquées dans chaque fiche.</p> : null}
                {uncovered.size > 0 ? (
                  <p>
                    <b>Sans accord de traitement valide :</b>{' '}
                    {[...uncovered].map(([id, name], i) => <span key={id}>{i > 0 ? ', ' : ''}<a href={`/t/${slug}/fournisseurs?ouvrir=${id}`}>{name}</a></span>)}
                    {' '}- ajoutez l’accord dans les attestations du fournisseur.
                  </p>
                ) : null}
                {obligation ? (
                  <p>Obligation liée : <a href={`/t/${slug}/obligations?ouvrir=${obligation.id}`}>{refCode('OBL', obligation.id)} · {obligation.title}</a> : {OBLIGATION_STATUS_LABEL[obligation.status]}.</p>
                ) : null}
              </div>
            ) : null}
            <ProcessingBoard
              slug={slug}
              today={today}
              canManage={canEditModule(ctx.access, 'traitements')}
              items={items}
              suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))}
              members={members}
              entities={entities.map((e) => ({ id: e.id, name: e.name }))}
            />
          </>
        ) : tab === 'aipd' ? (
          <DpiaBoard
            slug={slug}
            canManage={canEditModule(ctx.access, 'traitements')}
            dpias={dpias}
            processings={items.map((p) => ({ id: p.id, name: p.name }))}
            members={members.map((m) => ({ id: m.userId, name: m.name }))}
          />
        ) : (
          <DsarBoard
            slug={slug}
            today={today}
            canManage={canEditModule(ctx.access, 'traitements')}
            dsars={dsars}
            members={members.map((m) => ({ id: m.userId, name: m.name }))}
          />
        )}
      </main>
    </>
  );
}
