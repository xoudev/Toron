'use client';

import { Sidebar } from '@toron/ui';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { tNav, type ToronLocale } from '@/lib/i18n';

import { buildNav } from './nav';

export function TenantSidebar({
  slug,
  tenantName,
  tenantDetail,
  tenantLogoUrl,
  tenantBrandColor,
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
  tenantLogoUrl?: string | null;
  tenantBrandColor?: string | null;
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
      tenantLogoUrl={tenantLogoUrl}
      tenantBrandColor={tenantBrandColor}
      envStatusLabel={tNav(locale, 'env_status')}
      groups={buildNav(slug, pathname, urgentWork, disabledModules, locale)}
      userName={userName}
      userRole={userRole}
      footerActions={footerActions}
    />
  );
}
