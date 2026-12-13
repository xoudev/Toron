import { dsarDeadlineState, vulnerabilitySummary } from '@toron/core';
import {
  getAuditChainHead,
  listActions,
  listControls,
  listDsarRequests,
  listIncidents,
  listRisks,
  listVulnerabilities,
  withTenant,
} from '@toron/db';
import { NextResponse } from 'next/server';

import { authenticateApiRequest } from '@/lib/api-v1-auth';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:all');
  if (!auth.ok) return auth.response;

  const today = todayParis();
  const data = await withTenant(appDb().db, auth.key.tenantId, async (tx) => {
    const [controls, risks, actions, vulns, incidents, dsars, chainHead] = await Promise.all([
      listControls(tx),
      listRisks(tx),
      listActions(tx),
      listVulnerabilities(tx),
      listIncidents(tx),
      listDsarRequests(tx),
      getAuditChainHead(tx),
    ]);
    const vulnStats = vulnerabilitySummary(vulns, today);
    const openActions = actions.filter((a) => a.status !== 'termine');
    const overdueActions = openActions.filter((a) => a.dueDate && a.dueDate < today);
    const openIncidents = incidents.filter((i) => i.status !== 'cloture');
    const overdueDsars = dsars.filter((d) => dsarDeadlineState(d, today) === 'en_retard');

    return {
      date: today,
      controls: { total: controls.length, active: controls.filter((c) => c.status === 'actif').length },
      risks: { total: risks.length },
      actions: { total: actions.length, open: openActions.length, overdue: overdueActions.length },
      vulnerabilities: vulnStats,
      incidents: { total: incidents.length, open: openIncidents.length },
      dsar: { total: dsars.length, overdue: overdueDsars.length },
      auditChain: chainHead,
    };
  });

  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
