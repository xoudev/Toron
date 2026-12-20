import { createHash, randomBytes } from 'node:crypto';

import { boardMessages } from '@toron/core';
import {
  getAssessmentItems,
  getOrganisationProfile,
  getReview,
  getSoaHeader,
  getStudy,
  loadBoardReport,
  sealExport,
  type TenantTx,
} from '@toron/db';

import { buildRealPdfBuffer } from './document-server-export';
import { todayParis } from './format';

function esc(s: string | null | undefined): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Compile et scelle immédiatement un livrable PDF (rapport de direction, SoA,
 * dossier EBIOS RM ou procès-verbal de revue de direction) en utilisant la charte
 * documentaire de l'organisation et `pdf-lib` (aucun worker externe requis, zéro
 * attente infinie).
 */
export async function sealExportNow(
  tx: TenantTx,
  input: {
    exportId: string;
    type: 'soa' | 'pv' | 'ebios' | 'rapport';
    objectRef: string;
  },
): Promise<{ sha256: string; verifySlug: string }> {
  const profile = await getOrganisationProfile(tx);
  const today = todayParis();

  let title = 'Livrable scellé';
  let docCode = input.type.toUpperCase();
  let docTypeLabel = 'Livrable GRC';
  let html = '';

  if (input.type === 'rapport') {
    const report = await loadBoardReport(tx, today);
    const inp = report.input;
    const msgs = boardMessages(inp);
    title = `Rapport de direction SMSI (${today})`;
    docCode = 'RPT-DIR';
    docTypeLabel = 'Rapport de direction';
    const msgRows = msgs
      .map((m) => `<tr><td>${esc(m.tone.toUpperCase())}</td><td>${esc(m.text)}</td></tr>`)
      .join('');
    const entRows = inp.entities
      .map((e) => `<tr><td>${esc(e.name)}</td><td>${esc(e.nis2.toUpperCase())}</td><td>${esc(e.registration)}</td></tr>`)
      .join('');
    html = `
      <h1>${esc(title)}</h1>
      <p>Organisation : <strong>${esc(profile.name)}</strong> · Date d’arrêté : <strong>${esc(today)}</strong> · Couverture globale : <strong>${inp.coveragePct !== null ? `${inp.coveragePct}%` : 'Non évaluée'}</strong></p>
      <h2>1. Messages clés pour la direction</h2>
      <table>
        <thead><tr><th>Niveau</th><th>Constat / décision attendue</th></tr></thead>
        <tbody>${msgRows || '<tr><td colspan="2">Aucune alerte majeure.</td></tr>'}</tbody>
      </table>
      <h2>2. Entités et posture NIS 2</h2>
      <table>
        <thead><tr><th>Entité</th><th>Statut NIS 2</th><th>Enregistrement ANSSI</th></tr></thead>
        <tbody>${entRows || '<tr><td colspan="3">Aucune entité déclarée.</td></tr>'}</tbody>
      </table>
      <h2>3. Indicateurs opérationnels</h2>
      <ul>
        <li>Contrôles actifs : ${inp.controls.active} (${inp.controls.late} en retard, ${inp.controls.ineffective} inefficaces)</li>
        <li>Risques : ${inp.risks ? `${inp.risks.total} au registre (${inp.risks.critical} critiques, ${inp.risks.high} élevés)` : 'Module masqué'}</li>
        <li>Actions ouvertes : ${inp.actions.open} (${inp.actions.overdue} en retard dont ${inp.actions.overdueP1} P1)</li>
        <li>Preuves expirées ou à renouveler : ${inp.evidencesStale}</li>
        <li>Incidents ouverts : ${inp.incidents ? inp.incidents.open : 0}</li>
      </ul>
    `;
  } else if (input.type === 'soa') {
    const [header, items] = await Promise.all([
      getSoaHeader(tx, input.objectRef),
      getAssessmentItems(tx, input.objectRef),
    ]);
    title = `Déclaration d’applicabilité : ${header?.frameworkName ?? 'Référentiel'}`;
    docCode = 'SOA-GRC';
    docTypeLabel = 'Déclaration d’applicabilité';
    const rows = items
      .slice(0, 140)
      .map(
        (it) =>
          `<tr><td>${esc(it.requirementRef)}</td><td>${esc(it.requirementTitle)}</td><td>${esc(it.status)}</td><td>${esc(it.soaJustification ?? '')}</td></tr>`,
      )
      .join('');
    html = `
      <h1>${esc(title)}</h1>
      <p>Entité : <strong>${esc(header?.entityName ?? profile.name)}</strong> · Périmètre : <strong>${esc(header?.scopeName ?? '-')}</strong> · Campagne : <strong>${esc(header?.campaignLabel ?? today)}</strong></p>
      <h2>État des exigences (${items.length})</h2>
      <table>
        <thead><tr><th>Réf.</th><th>Exigence</th><th>Statut</th><th>Justification</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4">Aucune exigence évaluée.</td></tr>'}</tbody>
      </table>
    `;
  } else if (input.type === 'ebios') {
    const study = await getStudy(tx, input.objectRef);
    title = `Dossier EBIOS Risk Manager : ${study?.title ?? 'Étude'}`;
    docCode = 'EBIOS-RM';
    docTypeLabel = 'Analyse de risques EBIOS RM';
    const bvs = study?.workspaceData.businessValues ?? [];
    const bvRows = bvs
      .map((b) => `<tr><td>${esc(b.name)}</td><td>${esc(b.nature)}</td><td>${esc(b.description ?? '')}</td></tr>`)
      .join('');
    const scRows = (study?.scenarios ?? [])
      .map((s) => `<tr><td>${esc(s.riskSource)} -> ${esc(s.targetObjective)}</td><td>${s.gravity ? `G${s.gravity}` : '-'}</td><td>${s.likelihood ? `V${s.likelihood}` : '-'}</td><td>${esc(s.notes ?? '')}</td></tr>`)
      .join('');
    html = `
      <h1>${esc(title)}</h1>
      <p>Organisation : <strong>${esc(profile.name)}</strong> · Date : <strong>${esc(today)}</strong></p>
      <h2>Atelier 1 : Valeurs métier (${bvs.length})</h2>
      <table>
        <thead><tr><th>Valeur métier</th><th>Nature</th><th>Description</th></tr></thead>
        <tbody>${bvRows || '<tr><td colspan="3">Aucune valeur métier recensée.</td></tr>'}</tbody>
      </table>
      <h2>Ateliers 3 &amp; 4 : Scénarios de risque (${study?.scenarios.length ?? 0})</h2>
      <table>
        <thead><tr><th>Scénario</th><th>Gravité</th><th>Vraisemblance</th><th>Notes</th></tr></thead>
        <tbody>${scRows || '<tr><td colspan="4">Aucun scénario enregistré.</td></tr>'}</tbody>
      </table>
    `;
  } else if (input.type === 'pv') {
    const review = await getReview(tx, input.objectRef);
    title = `Procès-verbal de revue de direction : ${review?.title ?? 'Revue'}`;
    docCode = 'PV-REVUE';
    docTypeLabel = 'Procès-verbal ISO';
    const decRows = (review?.decisions ?? [])
      .map((d) => `<tr><td>${esc(d.body)}</td><td>${d.actionId ? 'Convertie en action' : 'Décision actée'}</td></tr>`)
      .join('');
    const partNames = (review?.participants ?? []).map((p) => p.name).join(', ');
    html = `
      <h1>${esc(title)}</h1>
      <p>Périmètre : <strong>${esc(review?.scopeLabel ?? 'SMSI')}</strong> · Date : <strong>${esc(review?.heldAt ?? today)}</strong> · Participants : ${esc(partNames || 'Non renseignés')}</p>
      <h2>Décisions actées (${review?.decisions.length ?? 0})</h2>
      <table>
        <thead><tr><th>Décision</th><th>Suivi</th></tr></thead>
        <tbody>${decRows || '<tr><td colspan="2">Aucune décision enregistrée.</td></tr>'}</tbody>
      </table>
    `;
  }

  const pdf = await buildRealPdfBuffer({
    title,
    docCode,
    docTypeLabel,
    classification: 'interne',
    semver: '1.0',
    tenantName: profile.name,
    tenantLogo: profile.logoDataUrl,
    tenantFooterText: profile.docFooterText,
    tenantLegalMention: profile.legalMention,
    ownerName: null,
    reviewDue: null,
    bodySha256: null,
    html,
    style: profile.docStyleConfig,
  });

  const sha256 = createHash('sha256').update(pdf).digest('hex');
  const verifySlug = randomBytes(12).toString('base64url');
  await sealExport(tx, {
    exportId: input.exportId,
    pdf,
    sha256,
    verifySlug,
  });
  return { sha256, verifySlug };
}
