import {
  Alert02Icon,
  Analytics01Icon,
  Audit01Icon,
  Bug01Icon,
  Building03Icon,
  Calendar03Icon,
  ClipboardIcon,
  CubeIcon,
  DangerIcon,
  BookOpen01Icon,
  CheckmarkSquare02Icon,
  DashboardSquare01Icon,
  File02Icon,
  FileCheckIcon,
  FileSecurityIcon,
  Flowchart01Icon,
  Presentation01Icon,
  RefreshIcon,
  Settings01Icon,
  Shield02Icon,
  SmileIcon,
  Task01Icon,
  TaskEdit01Icon,
  Upload04Icon,
  UserAccountIcon,
  UserGroupIcon,
  WorkflowCircle06Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import type { ReactNode } from 'react';

import { BrandMark } from './brand.tsx';
import { NavToggle } from './nav-toggle.tsx';
import { NotificationsTrigger } from './notifications-trigger.tsx';
import { SearchTrigger } from './search-trigger.tsx';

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
  groups,
  userName,
  userRole,
  footerActions,
}: {
  tenantName: string;
  tenantDetail: string;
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
          <span className="sidebar-tenant-avatar">{tenantName.charAt(0).toUpperCase()}</span>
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
          <span>AUTO-HÉBERGÉ · RLS ACTIF</span>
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
  const icon = <NavigationIcon label={item.label} />;
  const badge = item.badge ? <span className="nav-badge">{item.badge}</span> : null;

  if (item.disabled) {
    return (
      <span className="nav-item" aria-disabled="true" title="Disponible dans une phase ultérieure">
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

function NavigationIcon({ label }: { label: string }) {
  const icon =
    label === 'Tableau de bord' ? DashboardSquare01Icon :
    label === 'Mon travail' ? Task01Icon :
    label === 'Calendrier SMSI' ? Calendar03Icon :
    label === 'Référentiels' ? BookOpen01Icon :
    label === 'Contrôles internes' ? CheckmarkSquare02Icon :
    label === 'Obligations' ? ClipboardIcon :
    label === 'Traitements RGPD' ? UserAccountIcon :
    label === 'Rapport de direction' ? Analytics01Icon :
    label === 'Plan d’action' ? TaskEdit01Icon :
    label === 'Registre des risques' ? DangerIcon :
    label === 'Ateliers EBIOS RM' ? WorkflowCircle06Icon :
    label === 'Vulnérabilités' ? Bug01Icon :
    label === 'Incidents' ? Alert02Icon :
    label === 'Continuité d’activité' ? RefreshIcon :
    label === 'Cartographie des actifs' ? CubeIcon :
    label === 'Documents' ? File02Icon :
    label === 'Preuves' ? FileSecurityIcon :
    label === 'Dérogations' ? Shield02Icon :
    label === 'Audits internes' ? Audit01Icon :
    label === 'Fournisseurs' ? Building03Icon :
    label === 'Sensibilisation' ? UserGroupIcon :
    label === 'Revue de direction' ? Presentation01Icon :
    label === 'Processus' ? Flowchart01Icon :
    label === 'Non-conformités' ? FileCheckIcon :
    label === 'Satisfaction client' ? SmileIcon :
    label === 'Importer depuis Excel' ? Upload04Icon :
    label === 'Paramètres' ? Settings01Icon :
    DashboardSquare01Icon;
  return <HugeiconsIcon icon={icon} className="nav-item-icon" size={16} strokeWidth={1.75} aria-hidden="true" />;
}

export function Topbar({
  crumbRoot,
  crumbCurrent,
  actions,
}: {
  crumbRoot: string;
  crumbCurrent: string;
  actions?: ReactNode;
}) {
  return (
    <header className="topbar">
      <NavToggle />
      <div className="topbar-crumb">
        <span className="topbar-crumb-root">{crumbRoot}</span>
        <span className="topbar-crumb-sep" aria-hidden="true">/</span>
        <b>{crumbCurrent}</b>
      </div>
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
