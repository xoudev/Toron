// Éléments détectés par chaque déclencheur d'automatisation, lus dans
// l'organisation courante.

import { freshnessNeedsAttention, refCode, todayParis, type ActionOrigin, type NotificationSubject, type WorkflowTrigger } from '@toron/core';
import {
  listAccessReviewItems,
  listAiSystems,
  listConnectors,
  listDocuments,
  listEvidences,
  listIncidents,
  listSuppliers,
  listVulnerabilities,
  type TenantTx,
} from '@toron/db';

export function truncateText(text: string, maxLen: number): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trim()}...`;
}

export interface TriggerRouteMeta {
  routeSegment: string;
  notifSubject: NotificationSubject;
}

export const TRIGGER_ROUTE_META: Record<WorkflowTrigger, TriggerRouteMeta> = {
  vuln_critical_open: { routeSegment: 'vulnerabilites', notifSubject: 'risque' },
  evidence_expiring_15d: { routeSegment: 'preuves', notifSubject: 'controle' },
  connector_drift: { routeSegment: 'connecteurs', notifSubject: 'controle' },
  nis2_incident_open: { routeSegment: 'incidents', notifSubject: 'risque' },
  supplier_insufficient: { routeSegment: 'fournisseurs', notifSubject: 'fournisseur' },
  access_review_revoke: { routeSegment: 'revues-acces', notifSubject: 'controle' },
  ai_system_high_risk_gap: { routeSegment: 'systemes-ia', notifSubject: 'controle' },
  document_review_overdue: { routeSegment: 'documents', notifSubject: 'controle' },
};

export interface WorkflowMatchedItem {
  id: string;
  ref: string;
  title: string;
  meta: string;
  label: string;
  defaultActionTitle: string;
  defaultActionDescription: string;
  originType: ActionOrigin;
  originId: string | null;
  ownerUserId: string | null;
  linkControlId?: string | null;
  linkKind?: 'vulnerability' | 'uar_item';
  fields: Record<string, string | number | boolean>;
}

function dayDiffFromToday(isoDate: string | null | undefined, todayIso: string): number | null {
  if (!isoDate) return null;
  const d1 = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`).getTime();
  const d0 = new Date(`${todayIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d0)) return null;
  return Math.round((d1 - d0) / 86_400_000);
}

/**
 * `unfinished` : éléments dont une étape a déjà réussi et une autre reste à
 * faire. Ils restent détectés même si une action leur a été rattachée entre-temps.
 */
export async function collectTriggerItems(
  tx: TenantTx,
  trigger: WorkflowTrigger,
  ruleName: string,
  unfinished: ReadonlySet<string> = new Set(),
): Promise<WorkflowMatchedItem[]> {
  const today = todayParis();

  if (trigger === 'vuln_critical_open') {
    const vulns = await listVulnerabilities(tx);
    return vulns
      .filter(
        (v) =>
          (v.status === 'ouverte' || v.status === 'en_cours') &&
          v.severity === 'critique' &&
          (!v.linkedActionId || unfinished.has(v.id)),
      )
      .map((v) => {
        const ref = v.cveId || refCode('VLN', v.id);
        const cvss = v.cvssScore ?? 0;
        const assetName = v.affectedAssetName ?? '';
        return {
          id: v.id,
          ref,
          title: v.title,
          meta: [
            `Sévérité ${v.severity}`,
            v.cvssScore !== null ? `CVSS ${v.cvssScore.toFixed(1)}` : '',
            assetName ? `Actif : ${assetName}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          label: `${ref} : ${v.title}${assetName ? ` (${assetName})` : ''}`,
          defaultActionTitle: truncateText(`[Auto] Remédier vulnérabilité critique : ${ref} - ${v.title}`, 180),
          defaultActionDescription: [
            `Action créée automatiquement par le workflow "${ruleName}".`,
            v.cveId ? `CVE : ${v.cveId}.` : '',
            v.cvssScore !== null ? `Score CVSS : ${v.cvssScore.toFixed(1)}.` : '',
            assetName ? `Actif affecté : ${assetName}.` : '',
            `Détectée le ${v.detectedAt}.`,
          ]
            .filter(Boolean)
            .join(' '),
          originType: 'vulnerability',
          originId: v.id,
          ownerUserId: v.ownerUserId,
          linkKind: 'vulnerability',
          fields: {
            severity: v.severity,
            cvssScore: cvss,
            cvss: cvss,
            cveId: v.cveId ?? '',
            source: v.source,
            assetName,
            status: v.status,
            title: v.title,
          },
        };
      });
  }

  if (trigger === 'evidence_expiring_15d') {
    const evidences = await listEvidences(tx);
    return evidences
      .filter((e) => !e.supersededById && freshnessNeedsAttention(e.freshness))
      .map((e) => {
        const ref = refCode('PRV', e.id);
        const daysRemaining = dayDiffFromToday(e.validUntil, today) ?? -1;
        const mappedFreshness = e.freshness === 'bientot' ? 'a_renouveler' : e.freshness;
        const statusText = e.freshness === 'expiree' ? 'expirée' : `échéance ${e.validUntil ?? 'proche'}`;
        return {
          id: e.id,
          ref,
          title: e.title,
          meta: `${e.type} · ${statusText} (${daysRemaining} j)`,
          label: `${e.title} (${statusText})`,
          defaultActionTitle: truncateText(`[Auto] Renouveler la preuve : ${e.title}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". État actuel : ${statusText}. Collectée le ${e.collectedAt}.`,
          originType: 'manual',
          originId: null,
          ownerUserId: null,
          fields: {
            freshness: mappedFreshness,
            type: e.type,
            recurrence: e.recurrence,
            daysRemaining,
            days_left: daysRemaining,
            title: e.title,
            status: mappedFreshness,
          },
        };
      });
  }

  if (trigger === 'connector_drift') {
    const connectors = await listConnectors(tx);
    return connectors
      .filter((c) => c.active && (c.lastStatus === 'derive' || c.lastStatus === 'erreur'))
      .map((c) => {
        const ref = refCode('CNT', c.id);
        const stateLabel = c.lastStatus === 'erreur' ? 'erreur' : 'dérive';
        return {
          id: c.id,
          ref,
          title: c.name,
          meta: `${c.kind} · ${stateLabel} · ${c.target}`,
          label: `${c.name} (${c.target}) : ${stateLabel}`,
          defaultActionTitle: truncateText(`[Auto] Corriger dérive connecteur : ${c.name}`, 180),
          defaultActionDescription: [
            `Action créée automatiquement par le workflow "${ruleName}".`,
            `Cible : ${c.target}. Statut : ${stateLabel}.`,
            c.lastSummary ? `Dernier résumé : ${c.lastSummary}` : '',
          ]
            .filter(Boolean)
            .join(' '),
          originType: c.linkedControlId ? 'control' : 'manual',
          originId: c.linkedControlId ?? null,
          ownerUserId: null,
          linkControlId: c.linkedControlId ?? null,
          fields: {
            kind: c.kind,
            lastStatus: c.lastStatus ?? 'derive',
            status: c.lastStatus ?? 'derive',
            name: c.name,
            title: c.name,
            target: c.target,
          },
        };
      });
  }

  if (trigger === 'nis2_incident_open') {
    const incidents = await listIncidents(tx);
    return incidents
      .filter((i) => i.status !== 'clos' && i.nis2Important)
      .map((i) => {
        const ref = refCode('INC', i.id);
        return {
          id: i.id,
          ref,
          title: i.title,
          meta: `Gravité ${i.severity} · Statut ${i.status}${i.gdprBreach ? ' · Violation RGPD' : ''}`,
          label: `${i.title} (gravité ${i.severity}, statut ${i.status})`,
          defaultActionTitle: truncateText(`[Auto] Suivi incident NIS 2 : ${i.title}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Incident important NIS 2 ouvert (gravité ${i.severity}, statut ${i.status}). Vérifier les échéances 24 h, 72 h et J+30.`,
          originType: 'incident',
          originId: i.id,
          ownerUserId: null,
          fields: {
            severity: i.severity,
            status: i.status,
            gdprBreach: Boolean(i.gdprBreach),
            title: i.title,
          },
        };
      });
  }

  if (trigger === 'supplier_insufficient') {
    const suppliers = await listSuppliers(tx);
    return suppliers
      .filter((s) => s.lastRating === 'insuffisant' || (s.tier === 't1' && s.contractStatus !== 'conforme'))
      .map((s) => {
        const ref = refCode('FRN', s.id);
        const reasons: string[] = [];
        if (s.lastRating === 'insuffisant') reasons.push('évaluation insuffisante');
        if (s.tier === 't1' && s.contractStatus !== 'conforme') reasons.push('contrat T1 non conforme');
        const reasonStr = reasons.join(', ');
        return {
          id: s.id,
          ref,
          title: s.name,
          meta: `${s.tier.toUpperCase()} · ${reasonStr}${s.lastScore !== null ? ` · Score ${s.lastScore}/100` : ''}`,
          label: `${s.name} (${s.tier.toUpperCase()} : ${reasonStr})`,
          defaultActionTitle: truncateText(`[Auto] Remédiation fournisseur : ${s.name}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Fournisseur ${s.name} (${s.tier.toUpperCase()}) : ${reasonStr}.`,
          originType: 'supplier',
          originId: s.id,
          ownerUserId: s.ownerUserId,
          fields: {
            tier: s.tier,
            contractStatus: s.contractStatus,
            lastRating: s.lastRating ?? '',
            lastScore: s.lastScore ?? 0,
            name: s.name,
            title: s.name,
            status: s.contractStatus,
          },
        };
      });
  }

  if (trigger === 'access_review_revoke') {
    const uarItems = await listAccessReviewItems(tx);
    return uarItems
      .filter((it) => (it.decision === 'revoquer' || it.decision === 'reduire') && (!it.linkedActionId || unfinished.has(it.id)))
      .map((it) => {
        const ref = refCode('UAR', it.id);
        const verb = it.decision === 'revoquer' ? 'Révoquer accès' : 'Réduire privilèges';
        return {
          id: it.id,
          ref,
          title: it.accountName,
          meta: `${verb} · ${it.privilegeLevel}${it.isPrivileged ? ' · Privilégié' : ''}`,
          label: `${it.accountName}${it.accountEmail ? ` (${it.accountEmail})` : ''} : ${verb.toLowerCase()}`,
          defaultActionTitle: truncateText(`[Auto] ${verb} : ${it.accountName}`, 180),
          defaultActionDescription: [
            `Action créée automatiquement par le workflow "${ruleName}".`,
            `Compte : ${it.accountName}${it.accountEmail ? ` (${it.accountEmail})` : ''}.`,
            `Privilèges : ${it.privilegeLevel}.`,
            it.justification ? `Justification : ${it.justification}.` : '',
          ]
            .filter(Boolean)
            .join(' '),
          originType: 'manual',
          originId: null,
          ownerUserId: null,
          linkKind: 'uar_item',
          fields: {
            decision: it.decision,
            isPrivileged: it.isPrivileged,
            is_privileged: it.isPrivileged,
            privilegeLevel: it.privilegeLevel,
            accountName: it.accountName,
            title: it.accountName,
            status: it.decision,
          },
        };
      });
  }

  if (trigger === 'ai_system_high_risk_gap') {
    const aiSystems = await listAiSystems(tx);
    return aiSystems
      .filter(
        (s) =>
          (s.riskLevel === 'interdit' || s.riskLevel === 'haut_risque') &&
          s.status !== 'suspendu' &&
          (!s.friaDone || !s.technicalDocReady || !s.transparencyNotice),
      )
      .map((s) => {
        const ref = refCode('IA', s.id);
        const missing: string[] = [];
        if (!s.friaDone) missing.push('FRIA');
        if (!s.technicalDocReady) missing.push('Doc Annexe IV');
        if (!s.transparencyNotice) missing.push('Transparence');
        const missingStr = missing.join(', ');
        return {
          id: s.id,
          ref,
          title: s.name,
          meta: `${s.riskLevel === 'interdit' ? 'Interdit' : 'Haut risque'} · Manquant : ${missingStr}`,
          label: `${s.name} (${s.riskLevel} : manque ${missingStr})`,
          defaultActionTitle: truncateText(`[Auto] Conformité EU AI Act : ${s.name}`, 180),
          defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Système IA "${s.name}" (${s.provider}, ${s.riskLevel}) : éléments manquants (${missingStr}).`,
          originType: 'control',
          originId: null,
          ownerUserId: s.ownerUserId,
          fields: {
            riskLevel: s.riskLevel,
            risk_level: s.riskLevel,
            friaDone: s.friaDone,
            technicalDocReady: s.technicalDocReady,
            transparencyNotice: s.transparencyNotice,
            usesPersonalData: s.usesPersonalData,
            domain: s.domain,
            name: s.name,
            title: s.name,
            status: s.status,
          },
        };
      });
  }

  // document_review_overdue
  const docs = await listDocuments(tx);
  return docs
    .filter((d) => d.reviewOverdue && Boolean(d.reviewDue))
    .map((d) => {
      const ref = refCode('DOC', d.id);
      const diff = dayDiffFromToday(d.reviewDue, today);
      const daysOverdue = diff !== null ? Math.max(1, -diff) : 1;
      return {
        id: d.id,
        ref,
        title: d.title,
        meta: `${d.type.toUpperCase()} · ${d.classification} · ${daysOverdue} j de retard`,
        label: `${d.title} (revue échue le ${d.reviewDue}, +${daysOverdue} j)`,
        defaultActionTitle: truncateText(`[Auto] Réviser le document : ${d.title}`, 180),
        defaultActionDescription: `Action créée automatiquement par le workflow "${ruleName}". Revue périodique échue depuis ${daysOverdue} jour(s) (date prévue : ${d.reviewDue}).`,
        originType: 'manual',
        originId: null,
        ownerUserId: d.ownerUserId,
        fields: {
          type: d.type,
          classification: d.classification,
          daysOverdue,
          days_left: -daysOverdue,
          title: d.title,
          status: 'en_retard',
        },
      };
    });
}
