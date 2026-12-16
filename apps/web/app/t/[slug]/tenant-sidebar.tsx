'use client';

import { Sidebar } from '@toron/ui';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import type { ToronLocale } from '@/lib/i18n';

import { buildNav } from './nav';

/**
 * Sidebar du tenant : l'item actif est déterminé côté client d'après le
 * chemin courant, et les libellés suivent la langue sélectionnée (FR / EN).
 */
export function TenantSidebar({
  slug,
  tenantName,
  tenantDetail,
  userName,
  userRole,
  footerActions,
  urgentWork = 0,
  disabledModules = [],
  locale = 'fr',
}: {
  slug: string;
  tenantName: string;
  tenantDetail: string;
  userName: string;
  userRole: string;
  footerActions?: ReactNode;
  urgentWork?: number;
  disabledModules?: readonly string[];
  locale?: ToronLocale;
}) {
  const pathname = usePathname();
  return (
    <Sidebar
      tenantName={tenantName}
      tenantDetail={tenantDetail}
      groups={buildNav(slug, pathname, urgentWork, disabledModules, locale)}
      userName={userName}
      userRole={userRole}
      footerActions={footerActions}
    />
  );
}
