import type { Metadata } from 'next';

import { env } from '@/lib/env';
import { OPENAPI_ENDPOINTS } from '@/lib/openapi-spec';

import { DocsExplorer } from './docs-explorer';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Documentation API & SCIM 2.0 · Toron',
  description: 'Référence OpenAPI 3.1.0 interactive, auto-hébergée, pour les APIs REST v1, SCIM 2.0 et sondes Kubernetes de Toron.',
};

export default function ApiDocsPage() {
  const baseUrl = env().BETTER_AUTH_URL.replace(/\/$/, '');
  return <DocsExplorer baseUrl={baseUrl} endpoints={OPENAPI_ENDPOINTS} />;
}
