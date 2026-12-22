'use client';

import type { MembershipRole } from '@toron/core';
import type {
  AiConfigRow, ApiKeyRow, AuditRow, CustomRoleRow, InvitationRow, LegalEntityRow, OrganisationProfile, ScimTokenRow, ScopeDetail, SiteRow, TenantMemberDetail, TenantSsoConfigRow, TicketIntegrationRow, WebhookRow,
} from '@toron/db';

import { SectionDonnees } from './section-donnees';
import { SectionIa } from './section-ia';
import { SectionIntegrations, type InfraIntegrationsStatus } from './section-integrations';
import { SectionJournal } from './section-journal';
import { SectionMembres } from './section-membres';
import { SectionModules } from './section-modules';
import { SectionOrganisation } from './section-organisation';
import { SectionPerimetres } from './section-perimetres';
import { SectionSecurite } from './section-securite';
import { SECTIONS, type Section } from './sections';

export interface Viewer {
  userId: string;
  role: MembershipRole;
  /** Session SSO : elle ne gère pas la sécurité du compte. */
  viaSso: boolean;
  twoFactorEnabled: boolean;
  canConfigure: boolean;
  canManageMembers: boolean;
}

export interface JournalPage {
  rows: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
  filtre: string;
  /** Tête de chaîne : dernier numéro attribué et son empreinte. */
  head: { seq: number; hash: string } | null;
}

export function ParametresClient(props: {
  slug: string;
  section: Section;
  viewer: Viewer;
  profile: OrganisationProfile;
  entities: LegalEntityRow[];
  sites: SiteRow[];
  scopes: ScopeDetail[];
  members: TenantMemberDetail[];
  invitations: InvitationRow[];
  customRoles: CustomRoleRow[];
  pendingInvitations: number;
  journal: JournalPage;
  exportTables: string[];
  apiKeys: ApiKeyRow[];
  scimTokens: ScimTokenRow[];
  webhooks: WebhookRow[];
  ticketIntegrations: TicketIntegrationRow[];
  ssoConfig: TenantSsoConfigRow | null;
  aiConfig: AiConfigRow;
  infra: InfraIntegrationsStatus;
}) {
  const { slug, section } = props;
  const badges: Partial<Record<Section, string>> = {
    perimetres: String(props.scopes.length),
    membres: props.pendingInvitations > 0 ? `${props.members.length} · ${props.pendingInvitations} inv.` : String(props.members.length),
  };

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Sections des paramètres">
        {SECTIONS.map((s) => (
          <a key={s.key} href={`/t/${slug}/parametres?section=${s.key}`} aria-current={s.key === section ? 'page' : undefined}>
            {s.label}
            {badges[s.key] ? <span className="nav-badge">{badges[s.key]}</span> : null}
          </a>
        ))}
      </nav>
      <div className="settings-panel">
        {section === 'organisation' ? (
          <SectionOrganisation slug={slug} viewer={props.viewer} profile={props.profile} entities={props.entities} sites={props.sites} />
        ) : null}
        {section === 'perimetres' ? (
          <SectionPerimetres slug={slug} viewer={props.viewer} scopes={props.scopes} entities={props.entities} sites={props.sites} />
        ) : null}
        {section === 'modules' ? (
          <SectionModules slug={slug} viewer={props.viewer} disabled={props.profile.disabledModules} />
        ) : null}
        {section === 'membres' ? (
          <SectionMembres slug={slug} viewer={props.viewer} members={props.members} invitations={props.invitations} customRoles={props.customRoles} />
        ) : null}
        {section === 'securite' ? (
          <SectionSecurite slug={slug} viewer={props.viewer} members={props.members} customRoles={props.customRoles} profile={props.profile} infra={props.infra} />
        ) : null}
        {section === 'integrations' ? (
          <SectionIntegrations slug={slug} viewer={props.viewer} apiKeys={props.apiKeys} scimTokens={props.scimTokens} webhooks={props.webhooks} ticketIntegrations={props.ticketIntegrations} ssoConfig={props.ssoConfig} infra={props.infra} />
        ) : null}
        {section === 'ia' ? (
          <SectionIa slug={slug} viewer={props.viewer} aiConfig={props.aiConfig} />
        ) : null}
        {section === 'journal' ? <SectionJournal slug={slug} journal={props.journal} /> : null}
        {section === 'donnees' ? (
          <SectionDonnees slug={slug} viewer={props.viewer} profile={props.profile} tables={props.exportTables} />
        ) : null}
      </div>
    </div>
  );
}
