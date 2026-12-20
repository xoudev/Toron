import {
  AiBrain01Icon,
  Alert02Icon,
  Analytics01Icon,
  Audit01Icon,
  BookOpen01Icon,
  Bug01Icon,
  Building03Icon,
  Calendar03Icon,
  CheckmarkSquare02Icon,
  ClipboardIcon,
  CubeIcon,
  DangerIcon,
  DashboardSquare01Icon,
  File02Icon,
  FileCheckIcon,
  FileSecurityIcon,
  FlashIcon,
  Flowchart01Icon,
  Link02Icon,
  Presentation01Icon,
  RefreshIcon,
  Settings01Icon,
  Shield02Icon,
  SmileIcon,
  Task01Icon,
  TaskEdit01Icon,
  Upload04Icon,
  UserAccountIcon,
  UserCheck01Icon,
  UserGroupIcon,
  WorkflowCircle06Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import type { ReactNode } from 'react';

import { BrandMark } from './brand.tsx';
import { NavToggle } from './nav-toggle.tsx';
import { NotificationsTrigger } from './notifications-trigger.tsx';
import { SearchTrigger } from './search-trigger.tsx';
import { TopbarCrumb } from './topbar-crumb.tsx';

export interface NavItem {
  label: string;
  href: string;
  iconPath: string;
  active?: boolean;
  disabled?: boolean;
  badge?: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export function AppShell({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  return (
    <div className="app-shell">
      {sidebar}
      <div className="app-main">{children}</div>
    </div>
  );
}

export function Sidebar({
  tenantName,
  tenantDetail,
  tenantLogoUrl,
  tenantBrandColor,
  envStatusLabel = 'AUTO-HÉBERGÉ · RLS ACTIF',
  groups,
  userName,
  userRole,
  footerActions,
}: {
  tenantName: string;
  tenantDetail: string;
  tenantLogoUrl?: string | null;
  tenantBrandColor?: string | null;
  envStatusLabel?: string;
  groups: NavGroup[];
  userName: string;
  userRole: string;
  footerActions?: ReactNode;
}) {
  return (
    <aside className="sidebar" id="navigation-principale">
      <div className="sidebar-top">
        <div className="sidebar-brand">
          <span className="sidebar-brand-mark">
            <BrandMark size={22} />
          </span>
          <span className="sidebar-wordmark">TORON</span>
          <span className="sidebar-env-tag">GRC</span>
        </div>

        <div className="sidebar-tenant">
          {tenantLogoUrl ? (
            <span className="sidebar-tenant-logo-box">
              <img src={tenantLogoUrl} alt={tenantName} />
            </span>
          ) : (
            <span
              className="sidebar-tenant-avatar"
              style={tenantBrandColor ? { background: tenantBrandColor, color: '#ffffff' } : undefined}
            >
              {tenantName.charAt(0).toUpperCase()}
            </span>
          )}
          <span className="sidebar-tenant-meta">
            <b className="sidebar-tenant-name">{tenantName}</b>
            <small className="sidebar-tenant-detail">{tenantDetail}</small>
          </span>
        </div>
      </div>

      <nav className="sidebar-nav" aria-label="Navigation principale">
        {groups.map((group, idx) => {
          const hasActive = group.items.some((i) => i.active);
          const defaultOpen = idx < 2 || hasActive;
          return (
            <details className="nav-group" key={group.title} open={defaultOpen}>
              <summary className="nav-group-title">
                <span>{group.title}</span>
                <span className="nav-group-meta">
                  <span className="nav-group-count">{group.items.length}</span>
                  <svg className="nav-group-chevron" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                    <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </summary>
              <div className="nav-group-list">
                {group.items.map((item) => (
                  <SidebarItem key={item.href} item={item} />
                ))}
              </div>
            </details>
          );
        })}
      </nav>

      <div className="sidebar-foot">
        <div className="eu-note">
          <span className="eu-note-dot" />
          <span>{envStatusLabel}</span>
        </div>
        <div className="sidebar-user">
          <span className="sidebar-user-avatar">{initials(userName)}</span>
          <span className="sidebar-user-meta">
            <b className="sidebar-user-name">{userName}</b>
            <small className="sidebar-user-role">{userRole}</small>
          </span>
        </div>
        {footerActions ? <div className="sidebar-actions">{footerActions}</div> : null}
      </div>
    </aside>
  );
}

function SidebarItem({ item }: { item: NavItem }) {
  const icon = <NavigationIcon href={item.href} />;
  const badge = item.badge ? <span className="nav-badge">{item.badge}</span> : null;

  if (item.disabled) {
    return (
      <span className="nav-item" aria-disabled="true" title="Module désactivé">
        {icon}
        <span className="nav-item-label">{item.label}</span>
        {badge}
      </span>
    );
  }
  return (
    <a className="nav-item" href={item.href} aria-current={item.active ? 'page' : undefined}>
      {icon}
      <span className="nav-item-label">{item.label}</span>
      {badge}
    </a>
  );
}

function NavigationIcon({ href }: { href: string }) {
  const seg = href.split('/').filter(Boolean)[2] ?? '';
  const icon =
    seg === '' ? DashboardSquare01Icon :
    seg === 'mon-travail' ? Task01Icon :
    seg === 'analytique' ? Analytics01Icon :
    seg === 'calendrier' ? Calendar03Icon :
    seg === 'referentiels' ? BookOpen01Icon :
    seg === 'controles' ? CheckmarkSquare02Icon :
    seg === 'obligations' ? ClipboardIcon :
    seg === 'traitements' ? UserAccountIcon :
    seg === 'questionnaires' ? FileCheckIcon :
    seg === 'confiance' ? Shield02Icon :
    seg === 'rapport' ? Presentation01Icon :
    seg === 'plan-action' ? TaskEdit01Icon :
    seg === 'risques' ? DangerIcon :
    seg === 'ebios' ? WorkflowCircle06Icon :
    seg === 'vulnerabilites' ? Bug01Icon :
    seg === 'incidents' ? Alert02Icon :
    seg === 'continuite' ? RefreshIcon :
    seg === 'actifs' ? CubeIcon :
    seg === 'documents' ? File02Icon :
    seg === 'preuves' ? FileSecurityIcon :
    seg === 'derogations' ? Shield02Icon :
    seg === 'audits' ? Audit01Icon :
    seg === 'revues-acces' ? UserCheck01Icon :
    seg === 'systemes-ia' ? AiBrain01Icon :
    seg === 'fournisseurs' ? Building03Icon :
    seg === 'sensibilisation' ? UserGroupIcon :
    seg === 'revue-direction' ? Presentation01Icon :
    seg === 'processus' ? Flowchart01Icon :
    seg === 'non-conformites' ? FileCheckIcon :
    seg === 'satisfaction' ? SmileIcon :
    seg === 'connecteurs' ? Link02Icon :
    seg === 'automatisations' ? FlashIcon :
    seg === 'import' ? Upload04Icon :
    seg === 'parametres' ? Settings01Icon :
    DashboardSquare01Icon;
  return <HugeiconsIcon icon={icon} className="nav-item-icon" size={16} strokeWidth={1.75} aria-hidden="true" />;
}

export function Topbar({
  crumbRoot,
  crumbCurrent,
  crumbRootHref,
  actions,
}: {
  crumbRoot: string;
  crumbCurrent: string;
  crumbRootHref?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="topbar">
      <NavToggle />
      <TopbarCrumb crumbRoot={crumbRoot} crumbCurrent={crumbCurrent} crumbRootHref={crumbRootHref} />
      <div className="topbar-actions">
        <SearchTrigger />
        <NotificationsTrigger />
        {actions}
      </div>
    </header>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}
