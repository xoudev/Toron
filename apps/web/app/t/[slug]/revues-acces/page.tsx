import { canEditModule } from '@toron/core';
import {
  listAccessReviewCampaigns,
  listAccessReviewItems,
  listTenantMembers,
  withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { UarBoard } from './uar-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Revues d’accès · Toron' };

export default async function RevuesAccesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { campaigns, items, members } = await withTenant(
    appDb().db,
    ctx.tenantId,
    async (tx) => ({
      campaigns: await listAccessReviewCampaigns(tx),
      items: await listAccessReviewItems(tx),
      members: await listTenantMembers(tx),
    }),
  );

  return (
    <>
      <Topbar
        crumbRoot="Conformité"
        crumbCurrent="Revues d'accès"
        actions={<ThemeToggle />}
      />
      <main className="app-page">
        <UarBoard
          slug={slug}
          today={todayParis()}
          canEdit={canEditModule(ctx.access, 'revues_acces')}
          currentUserId={ctx.userId}
          campaigns={campaigns}
          items={items}
          members={members}
        />
      </main>
    </>
  );
}
