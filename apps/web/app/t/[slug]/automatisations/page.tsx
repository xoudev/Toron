import { canEditModule } from '@toron/core';
import {
  listAutomationRules,
  listAutomationRuns,
  listTenantMembers,
  listTicketIntegrations,
  withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { AutomationBoard } from './automation-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Automatisations & Workflows · Toron' };

export default async function AutomatisationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { rules, runs, members, ticketIntegrations } = await withTenant(
    appDb().db,
    ctx.tenantId,
    async (tx) => ({
      rules: await listAutomationRules(tx),
      runs: await listAutomationRuns(tx, 30),
      members: await listTenantMembers(tx),
      ticketIntegrations: await listTicketIntegrations(tx),
    }),
  );

  return (
    <>
      <Topbar
        crumbRoot="Système"
        crumbCurrent="Automatisations"
        actions={<ThemeToggle />}
      />
      <main className="app-page">
        <AutomationBoard
          slug={slug}
          canManage={canEditModule(ctx.access, 'automatisations')}
          rules={rules}
          runs={runs}
          members={members}
          ticketIntegrations={ticketIntegrations}
        />
      </main>
    </>
  );
}
