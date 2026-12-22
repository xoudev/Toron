import { canConfigureOrganisation, canDefineRoles, canManageMembers } from '@toron/core';
import {
  countAuditLog, exportedTableNames, getAiConfig, getAuditChainHead, getOrganisationProfile, getTenantSsoConfig, listApiKeys, listApprovalCircuits, listApproverCandidates, listAuditLog, listCustomRoles, listInvitations, listLegalEntities,
  listProcesses, listScimTokens, listScopeDetails, listSites, listTenantMemberDetails, listTicketIntegrations, listWebhooks, withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { getS3Config } from '@/lib/evidence-storage';
import { getOidcConfig } from '@/lib/oidc';
import { getSession } from '@/lib/session';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { ParametresClient } from './parametres-client';
import { parseSection } from './sections';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Paramètres & administration · Toron' };

const JOURNAL_PAGE_SIZE = 50;

export default async function ParametresPage({
  params, searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const section = parseSection(sp['section']);
  const filtre = typeof sp['filtre'] === 'string' ? sp['filtre'].slice(0, 40) : '';
  const page = Math.max(1, Number.parseInt(typeof sp['page'] === 'string' ? sp['page'] : '1', 10) || 1);

  const session = await getSession();

  const data = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    profile: await getOrganisationProfile(tx),
    entities: await listLegalEntities(tx),
    sites: await listSites(tx),
    scopes: await listScopeDetails(tx),
    members: await listTenantMemberDetails(tx),
    invitations: canManageMembers(ctx.access.role) ? await listInvitations(tx) : [],
    customRoles: await listCustomRoles(tx),
    circuits: section === 'validations' ? await listApprovalCircuits(tx) : [],
    approvers: section === 'validations' ? await listApproverCandidates(tx) : [],
    processes: section === 'validations' ? (await listProcesses(tx)).map((p) => ({ id: p.id, name: p.name, pilotName: p.pilotName })) : [],
    audit: await listAuditLog(tx, { limit: JOURNAL_PAGE_SIZE, offset: (page - 1) * JOURNAL_PAGE_SIZE, actionPrefix: filtre || undefined }),
    auditTotal: await countAuditLog(tx, { actionPrefix: filtre || undefined }),
    chainHead: await getAuditChainHead(tx),
    apiKeys: await listApiKeys(tx),
    scimTokens: await listScimTokens(tx),
    webhooks: await listWebhooks(tx),
    ticketIntegrations: await listTicketIntegrations(tx),
    ssoConfig: await getTenantSsoConfig(tx),
    aiConfig: await getAiConfig(tx),
  }));

  const oidc = getOidcConfig();
  const s3 = getS3Config();
  const infra = {
    oidcEnabled: Boolean(data.ssoConfig?.enabled || oidc),
    oidcProviderName: data.ssoConfig?.enabled ? data.ssoConfig.providerName : oidc?.providerName ?? null,
    s3Enabled: Boolean(s3),
    s3Bucket: s3?.bucket ?? null,
    baseUrl: env().BETTER_AUTH_URL.replace(/\/$/, ''),
  };

  return (
    <>
      <Topbar crumbRoot="Système" crumbCurrent="Paramètres" actions={<ThemeToggle />} />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Paramètres & administration</h1>
            <p className="sub">
              Les informations, les membres, les validations et les réglages de <b>{ctx.tenantName}</b>.
            </p>
          </div>
        </div>
        <ParametresClient
          slug={slug}
          section={section}
          viewer={{
            userId: ctx.userId, role: ctx.access.role, viaSso: ctx.viaSso, twoFactorEnabled: Boolean(session?.user.twoFactorEnabled),
            canConfigure: canConfigureOrganisation(ctx.access), canManageMembers: canManageMembers(ctx.access.role), canDefineRoles: canDefineRoles(ctx.access),
          }}
          profile={data.profile}
          entities={data.entities}
          sites={data.sites}
          scopes={data.scopes}
          members={data.members}
          invitations={data.invitations}
          customRoles={data.customRoles}
          circuits={data.circuits}
          approvers={data.approvers}
          processes={data.processes}
          journal={{ rows: data.audit, total: data.auditTotal, page, pageSize: JOURNAL_PAGE_SIZE, filtre, head: data.chainHead }}
          exportTables={exportedTableNames()}
          apiKeys={data.apiKeys}
          scimTokens={data.scimTokens}
          webhooks={data.webhooks}
          ticketIntegrations={data.ticketIntegrations}
          ssoConfig={data.ssoConfig}
          aiConfig={data.aiConfig}
          infra={infra}
        />
      </main>
    </>
  );
}
