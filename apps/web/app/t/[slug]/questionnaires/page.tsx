import { canEditModule } from '@toron/core';
import {
  listAllSupplierRequests,
  listKnowledgeQa,
  listQuestionnaires,
  listQuestionnaireTemplates,
  listSuppliers,
  withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageGuide } from '@/components/page-guide';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { QuestionnairesBoard } from './questionnaires-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Questionnaires & modèles · Toron' };

export default async function QuestionnairesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { questionnaires, kb, suppliers, vendorRequests, customTemplates } = await withTenant(
    appDb().db,
    ctx.tenantId,
    async (tx) => ({
      questionnaires: await listQuestionnaires(tx),
      kb: await listKnowledgeQa(tx),
      suppliers: await listSuppliers(tx),
      vendorRequests: await listAllSupplierRequests(tx),
      customTemplates: await listQuestionnaireTemplates(tx),
    }),
  );

  return (
    <>
      <Topbar
        crumbRoot="Tiers & Confiance"
        crumbCurrent="Questionnaires"
        actions={
          <>
            <PageGuide
              id="questionnaires"
              title="Gérer les questionnaires fournisseurs et clients"
              summary="Distinguez vos envois vers les fournisseurs des grilles reçues de vos clients."
              steps={[
                {
                  title: '1. Évaluer un fournisseur (sortant)',
                  body: 'Dans l’onglet Fournisseurs, sélectionnez un tiers et un des 6 modèles prêts à l’emploi (Sécurité, ISO 27001, RGPD, Droits des travailleurs, Cloud, NIS 2) pour obtenir un lien public sans compte.',
                },
                {
                  title: '2. Créer vos propres modèles',
                  body: 'Dans l’onglet Modèles & Base Q&A, cliquez sur « + Créer un modèle » pour rédiger vos propres grilles réutilisables.',
                },
                {
                  title: '3. Répondre à un RFP client (entrant)',
                  body: 'Dans l’onglet Clients reçus, importez le fichier CSV du client puis cliquez sur « Pré-remplir automatiquement ».',
                },
              ]}
            />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Questionnaires &amp; modèles</h1>
            <p className="sub">
              Envoyez un questionnaire à vos fournisseurs par simple lien, sans compte à créer, et répondez à ceux de
              vos clients avec vos réponses déjà validées.
            </p>
          </div>
        </div>
        <QuestionnairesBoard
          slug={slug}
          today={todayParis()}
          canEdit={canEditModule(ctx.access, 'fournisseurs')}
          suppliers={suppliers.map((s) => ({ id: s.id, name: s.name, tier: s.tier }))}
          vendorRequests={vendorRequests}
          customTemplates={customTemplates}
          questionnaires={questionnaires}
          kb={kb}
        />
      </main>
    </>
  );
}
