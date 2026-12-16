import { canManageControls } from '@toron/core';
import { listKnowledgeQa, listQuestionnaires, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { QuestionnairesBoard } from './questionnaires-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Questionnaires sécurité & Base Q&A — Toron' };

export default async function QuestionnairesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { questionnaires, kb } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    questionnaires: await listQuestionnaires(tx),
    kb: await listKnowledgeQa(tx),
  }));

  return (
    <>
      <Topbar crumbRoot="Pilotage" crumbCurrent="Questionnaires sécurité" actions={<ThemeToggle />} />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Questionnaires sécurité & Base de connaissances</h1>
            <p className="sub">
              Importez les questionnaires RFP / SIG / CAIQ de vos clients, pré-remplissez-les en 1 clic depuis votre
              base approuvée, vos contrôles actifs et vos politiques publiées, puis exportez le CSV finalisé.
            </p>
          </div>
        </div>
        <QuestionnairesBoard
          slug={slug}
          canEdit={canManageControls(ctx.role)}
          questionnaires={questionnaires}
          kb={kb}
        />
      </main>
    </>
  );
}
