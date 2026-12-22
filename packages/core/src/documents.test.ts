import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_TEMPLATES,
  DOCUMENT_TEMPLATE_CATALOG,
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABEL,
  buildProcessDocumentHtml,
  canEditVersion,
  canReadDocument,
  documentTemplate,
  nextSemver,
  normalizeDocumentStyle,
  reviewOverdue,
} from './documents.ts';
import { hardenDocumentHtml, htmlToMarkdown } from './document-html.ts';

describe('libellés des types de document', () => {
  it('chaque type a un libellé lisible, jamais le code brut', () => {
    for (const type of DOCUMENT_TYPES) {
      expect(DOCUMENT_TYPE_LABEL[type]).toBeTruthy();
      expect(DOCUMENT_TYPE_LABEL[type]).not.toBe(type);
    }
    expect(DOCUMENT_TYPE_LABEL.procedure).toBe('Procédure');
    expect(DOCUMENT_TYPE_LABEL.fiche_processus).toBe('Fiche processus');
  });
});

describe('immuabilité d’une version publiée (RM §5.6)', () => {
  it('seul un brouillon est modifiable', () => {
    expect(canEditVersion('brouillon')).toBe(true);
    expect(canEditVersion('publie')).toBe(false);
  });
});

describe('nextSemver', () => {
  it('incrémente la mineure, 1.0 si aucune version', () => {
    expect(nextSemver(null)).toBe('1.0');
    expect(nextSemver('2.4')).toBe('2.5');
    expect(nextSemver('v1.0')).toBe('1.1');
    expect(nextSemver('3')).toBe('3.1');
    expect(nextSemver('bidon')).toBe('1.0');
  });
});

describe('alerte de revue', () => {
  const today = new Date('2026-07-18T10:00:00Z');
  it('dépassée si strictement antérieure à aujourd’hui', () => {
    expect(reviewOverdue(new Date('2026-06-30'), today)).toBe(true);
    expect(reviewOverdue(new Date('2026-07-18'), today)).toBe(false);
    expect(reviewOverdue(new Date('2026-08-01'), today)).toBe(false);
    expect(reviewOverdue(null, today)).toBe(false);
  });
});

describe('modèles de documents par type', () => {
  it('fournit un modèle HTML riche pour chaque type', () => {
    for (const type of Object.keys(DOCUMENT_TEMPLATES)) {
      const html = documentTemplate(type);
      expect(html).toContain('<h1');
      expect(html.length).toBeGreaterThan(50);
    }
    expect(documentTemplate('type_inconnu')).toBe(DOCUMENT_TEMPLATES.autre.html);
  });
});

describe('durcissement HTML (anti-XSS stocké)', () => {
  it('retire scripts, styles et gestionnaires d’événements, garde le contenu riche', () => {
    const dirty = '<h1 style="color:#cb4e0a">Titre</h1><script>alert(1)</script><p onclick="steal()">Texte</p><img src="x" onerror="hack()"><a href="javascript:evil()">lien</a>';
    const clean = hardenDocumentHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    // Le contenu légitime et la couleur sont préservés.
    expect(clean).toContain('<h1 style="color:#cb4e0a">Titre</h1>');
    expect(clean).toContain('Texte');
  });

  it('bloque les balises imbriquées, svg/math et schémas javascript non quotés', () => {
    const bypass = '<scr<script>ipt>alert(1)</scr</script>ipt><svg onload="x()"><a href=javascript:alert(1)>clic</a></svg>';
    const clean = hardenDocumentHtml(bypass);
    expect(clean.toLowerCase()).not.toContain('<script');
    expect(clean.toLowerCase()).not.toContain('<svg');
    expect(clean.toLowerCase()).not.toContain('onload');
    expect(clean.toLowerCase()).not.toContain('javascript:');
  });
});

describe('catalogue de modèles riches, fiche processus et export Markdown', () => {
  it('fournit 12 modèles structurés avec titres et tables', () => {
    expect(DOCUMENT_TEMPLATE_CATALOG.length).toBeGreaterThanOrEqual(12);
    for (const tpl of DOCUMENT_TEMPLATE_CATALOG) {
      expect(tpl.html).toContain('<h1');
      expect(documentTemplate(tpl.key)).toBe(tpl.html);
    }
  });

  it('génère une fiche processus HTML échappée avec SIPOC, KPI et risques', () => {
    const html = buildProcessDocumentHtml(
      {
        name: 'Préparation <script>logistique',
        family: 'realisation',
        workflow: 'publie',
        version: 'v1.2',
        pilotName: 'Camille Poirier',
        sipoc: { suppliers: ['Client'], inputs: ['Commande'], activities: ['Préparer'], outputs: ['Colis'], clients: ['Destinataire'] },
        kpis: [{ label: 'Taux OTIF', actual: '98%', target: '97%', tone: 'ok' }],
        coveredRequirements: [{ framework: '9001', code: '§8.5', mutualized: false }],
        interactions: [{ dir: '→', name: 'Transport' }],
        risks: [{ title: 'Rupture étiquetage', netBand: 'moyen' }],
      },
      'Meridiane Logistics',
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('Taux OTIF');
    expect(html).toContain('<table>');
    expect(html).toContain('Rupture étiquetage');
  });

  it('convertit un document HTML avec titres et tableau en Markdown lisible', () => {
    const md = htmlToMarkdown('<h1>Politique</h1><h2>1. Objet</h2><p>Texte <strong>important</strong>.</p><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
    expect(md).toContain('# Politique');
    expect(md).toContain('## 1. Objet');
    expect(md).toContain('**important**');
    expect(md).toContain('| A | B |');
    expect(md).toContain('| 1 | 2 |');
  });
});

describe('classification documentaire (RBAC réel) et style personnalisable', () => {
  it('applique la matrice d’accès public / interne / confidentiel / restreint', () => {
    const pub = { classification: 'public', ownerUserId: 'u-owner', allowedUserIds: [] };
    const conf = { classification: 'confidentiel', ownerUserId: 'u-owner', allowedUserIds: ['u-guest'] };
    const rest = { classification: 'restreint', ownerUserId: 'u-owner', allowedUserIds: ['u-vip'] };

    expect(canReadDocument('lecteur', 'u-1', pub)).toBe(true);
    expect(canReadDocument('lecteur', 'u-1', conf)).toBe(false);
    expect(canReadDocument('contributeur', 'u-1', conf)).toBe(false);
    expect(canReadDocument('rssi', 'u-2', conf)).toBe(true);
    expect(canReadDocument('auditeur', 'u-3', conf)).toBe(true);
    expect(canReadDocument('lecteur', 'u-guest', conf)).toBe(true);
    expect(canReadDocument('lecteur', 'u-owner', conf)).toBe(true);

    expect(canReadDocument('auditeur', 'u-3', rest)).toBe(false);
    expect(canReadDocument('resp_qualite', 'u-4', rest)).toBe(false);
    expect(canReadDocument('direction', 'u-5', rest)).toBe(true);
    expect(canReadDocument('owner', 'u-6', rest)).toBe(true);
    expect(canReadDocument('lecteur', 'u-vip', rest)).toBe(true);
  });

  it('normalise le style documentaire avec repli sur la couleur entreprise', () => {
    const s = normalizeDocumentStyle({ layout: 'moderne', fontSizePt: 11, accentColor: 'bad' }, '#14532d');
    expect(s.layout).toBe('moderne');
    expect(s.fontSizePt).toBe(11);
    expect(s.accentColor).toBe('#14532d');
  });

  it('préserve les images raster PNG embarquées mais bloque data:image/svg+xml', () => {
    const html = '<img src="data:image/png;base64,iVBORw0KGgo=" alt="ok"><img src="data:image/svg+xml;base64,PHN2Zz4=" alt="bad">';
    const clean = hardenDocumentHtml(html);
    expect(clean).toContain('data:image/png;base64,iVBORw0KGgo=');
    expect(clean).not.toContain('data:image/svg+xml');
  });

  it('préserve data-callout, data-page-break, taskList, styles sûrs et bloque les vecteurs CSS/src', () => {
    const html =
      '<div data-callout="warning" data-callout-title="Alerte"><p style="color:#92400e; background-color:#fffbeb; text-align:center; background-image:url(javascript:alert(1))">Texte</p></div>' +
      '<div data-page-break="true"></div>' +
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">Fait</li></ul>' +
      '<img src=javascript:alert(1) alt="x">';
    const clean = hardenDocumentHtml(html);
    expect(clean).toContain('data-callout="warning"');
    expect(clean).toContain('data-callout-title="Alerte"');
    expect(clean).toContain('data-page-break="true"');
    expect(clean).toContain('data-type="taskList"');
    expect(clean).toContain('data-checked="true"');
    expect(clean).toContain('color:#92400e');
    expect(clean).toContain('background-color:#fffbeb');
    expect(clean).toContain('text-align:center');
    expect(clean).not.toContain('background-image');
    expect(clean).not.toContain('javascript:');
  });
});
