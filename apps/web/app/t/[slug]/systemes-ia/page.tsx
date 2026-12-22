import { canEditModule } from '@toron/core';
import {
  listAiSystems,
  listProcessing,
  listSuppliers,
  listTenantMembers,
  withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { AiSystemsBoard } from './ai-systems-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Systèmes IA (EU AI Act & ISO/IEC 42001) · Toron',
};

export default async function SystemesIaPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { systems, members, suppliers, processing } = await withTenant(
    appDb().db,
    ctx.tenantId,
    async (tx) => ({
      systems: await listAiSystems(tx),
      members: await listTenantMembers(tx),
      suppliers: await listSuppliers(tx),
      processing: await listProcessing(tx),
    }),
  );

  const today = todayParis();

  return (
    <>
      <Topbar
        crumbRoot="Conformité"
        crumbCurrent="Systèmes IA"
        actions={<ThemeToggle />}
      />
      <main className="app-page">
        <AiSystemsBoard
          slug={slug}
          today={today}
          canManage={canEditModule(ctx.access, 'systemes_ia')}
          systems={systems}
          members={members.map((m) => ({ id: m.userId, name: m.name }))}
          suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))}
          processing={processing.map((p) => ({ id: p.id, name: p.name }))}
        />
      </main>
    </>
  );
}
