import { inflateRawSync } from 'node:zlib';

import {
  DEFAULT_DOCUMENT_STYLE,
  DOCUMENT_CALLOUT_PALETTE,
  type DocumentLayoutPreset,
} from '@toron/core';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  generateDocumentDocxBuffer,
  generateDocumentMarkdownBuffer,
  generateDocumentPdfBuffer,
  generateDocumentPrintHtml,
  type DocumentExportPayload,
} from './document-server-export';

// PNG 1x1 valide (bleu marine) pour logo et image embarquee
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// Minimal ZIP reader using built-in node:zlib to inspect real OOXML entries
function extractZipTextEntries(zipBuf: Buffer): Map<string, string> {
  const entries = new Map<string, string>();
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const cdEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < cdEntries; idx += 1) {
    if (cdOffset + 46 > zipBuf.length || zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(cdOffset + 10);
    const compSize = zipBuf.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cdOffset + 42);
    const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    if (localHeaderOffset + 30 > zipBuf.length) continue;
    const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const rawData = zipBuf.subarray(dataStart, dataStart + compSize);
    const uncompressed = method === 8 ? inflateRawSync(rawData) : rawData;
    entries.set(name, uncompressed.toString('utf8'));
  }

  return entries;
}

function buildRichRenaultHtml(): string {
  const raciRows = Array.from({ length: 24 }, (_, idx) => {
    const n = String(idx + 1).padStart(2, '0');
    const bgAttr = idx % 5 === 0 ? ' style="background-color:#eff6ff"' : '';
    return `<tr>
      <td><strong>CTRL-${n}</strong></td>
      <td${bgAttr}>Contrôle d'accès privilégié périmètre usine #${n} (<em>exigence ISO 27001 A.5.${n}</em>)</td>
      <td>RSSI Groupe</td>
      <td>Direction SI</td>
      <td>C / I</td>
    </tr>`;
  }).join('\n');

  return `
    <h1>Politique de Sécurité du Système d'Information (PSSI)</h1>
    <p style="text-align:justify">
      Établie pour <strong>Renault Group</strong> à l'attention des équipes européennes :
      caractères français complets « É à ç œ € » et validation ✓.
      Ce paragraphe combine <em>italique</em>, <u>souligné</u>, <s>obsolète</s>,
      <span style="color:#b91c1c">alerte rouge</span>,
      <mark data-color="#fef08a">surlignage jaune</mark>,
      du code inline <code>ISO-27001:2022</code>, des indices H<sub>2</sub>O et exposants 10<sup>6</sup>,
      ainsi qu'un lien officiel <a href="https://www.renaultgroup.com/securite">Portail Sécurité Renault</a>.
    </p>

    <div data-callout="info" data-callout-title="Engagement Direction (ISO 27001 §5.2)">
      <p>La Direction Générale alloue les moyens nécessaires pour garantir une couverture conforme à <strong>NIS 2</strong> et au <strong>RGPD</strong>.</p>
    </div>

    <div data-callout="warning" data-callout-title="Point d'attention fournisseurs">
      <p>Tout prestataire disposant d'un accès distant doit activer l'authentification forte (<code>MFA FIDO2</code>) sous 15 jours.</p>
    </div>

    <div data-callout="critical" data-callout-title="Exigence critique ANSSI">
      <p>Alerte précoce obligatoire sous <strong>24 heures</strong> en cas d'incident significatif impactant la production.</p>
    </div>

    <h2>1. Gouvernance et Matrice RACI étendue</h2>
    <p>Le tableau ci-dessous répartit les responsabilités opérationnelles sur plusieurs pages avec répétition automatique de l'en-tête.</p>
    <table>
      <thead>
        <tr>
          <th>Code</th>
          <th>Activité de maîtrise</th>
          <th>Responsable (R)</th>
          <th>Approbateur (A)</th>
          <th>Consulté / Informé</th>
        </tr>
      </thead>
      <tbody>
        ${raciRows}
      </tbody>
    </table>

    <h2>2. Liste de vérification et contrôles terrain</h2>
    <h3>2.1 Contrôles prioritaires</h3>
    <ul data-type="taskList">
      <li data-type="taskItem" data-checked="true"><p>Généralisation du MFA sur 100 % des comptes privilégiés ✓</p></li>
      <li data-type="taskItem" data-checked="false"><p>Exercice annuel de bascule PRA multi-sites</p></li>
      <li data-type="taskItem" data-checked="true"><p>Chiffrement AES-256 des sauvegardes hors-ligne</p></li>
    </ul>

    <ol>
      <li>Qualification de l'événement par le SOC.</li>
      <li>Confinement immédiat et préservation des journaux.</li>
      <li>Retour d'expérience documenté sous J+30.</li>
    </ol>

    <blockquote>
      <p>« La sécurité de l'information est un prérequis industriel non négociable. »</p>
    </blockquote>

    <pre class="language-yaml"><code>smsi:
  norme: ISO-27001:2022
  budget_eur: 1500000€
  revue_annuelle: obligatoire</code></pre>

    <hr />
    <div data-page-break="true"></div>

    <h2>3. Annexe visuelle et scellement</h2>
    <p>Schéma de référence embarqué en haute fidélité :</p>
    <p><img src="${VALID_PNG_DATA_URL}" alt="Empreinte visuelle de contrôle" /></p>
  `;
}

function makePayload(
  layout: DocumentLayoutPreset,
  overrides?: Partial<DocumentExportPayload['style']>,
): DocumentExportPayload {
  return {
    title: 'PSSI Renault Group - Gouvernance & Conformité',
    docCode: 'DOC-221',
    docTypeLabel: 'PSSI',
    classification: 'confidentiel',
    semver: '1.0',
    tenantName: 'Renault Group',
    tenantLogo: VALID_PNG_DATA_URL,
    tenantFooterText: 'Renault Group · Document maîtrisé SMSI',
    tenantLegalMention: 'SAS au capital de 500M€ · RCS Nanterre',
    ownerName: 'Claire Moreau',
    reviewDue: '2027-06-30',
    bodySha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    html: buildRichRenaultHtml(),
    style: {
      ...DEFAULT_DOCUMENT_STYLE,
      layout,
      accentColor: '#1d4ed8',
      watermarkText: 'CONFIDENTIEL',
      ...overrides,
    },
  };
}

describe('Parite des moteurs export documentaire (PDF, DOCX, HTML) sur les 4 presets', () => {
  const presets: DocumentLayoutPreset[] = ['classique', 'moderne', 'officiel', 'minimal'];

  for (const preset of presets) {
    it(`preset "${preset}" : genere un PDF multi-pages valide avec polices TrueType embarquees`, async () => {
      const payload = makePayload(preset);
      const pdfBuf = await generateDocumentPdfBuffer(payload);

      expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(pdfBuf.length).toBeGreaterThan(8000);

      // Relecture structurelle par pdf-lib : multi-pages, A4 et polices TrueType embarquees
      const parsed = await PDFDocument.load(pdfBuf);
      expect(parsed.getPageCount()).toBeGreaterThan(1);
      const firstPage = parsed.getPage(0);
      expect(Math.round(firstPage.getWidth())).toBe(595);
      expect(Math.round(firstPage.getHeight())).toBe(842);

      // Verifie la presence reelle des objets /FontDescriptor et /FontFile2 (subset TTF) + /Link
      const allObjectsText = parsed.context
        .enumerateIndirectObjects()
        .map(([, obj]) => obj.toString())
        .join('\n');
      expect(allObjectsText).toContain('/FontDescriptor');
      expect(allObjectsText).toContain('/FontFile2');
      expect(allObjectsText).toContain('https://www.renaultgroup.com/securite');
    });

    it(`preset "${preset}" : genere un DOCX OOXML valide avec en-tete, pied de page, callouts et tableaux`, async () => {
      const payload = makePayload(preset);
      const docxBuf = await generateDocumentDocxBuffer(payload);

      // Signature ZIP PK\x03\x04
      expect(docxBuf[0]).toBe(0x50);
      expect(docxBuf[1]).toBe(0x4b);
      expect(docxBuf[2]).toBe(0x03);
      expect(docxBuf[3]).toBe(0x04);
      expect(docxBuf.length).toBeGreaterThan(5000);

      const entries = extractZipTextEntries(docxBuf);
      const docXml = entries.get('word/document.xml') ?? '';
      expect(docXml.length).toBeGreaterThan(2000);

      // En-tete Pages 2+ et pied de page presents dans l'archive OOXML
      const headerKeys = Array.from(entries.keys()).filter((k) => k.startsWith('word/header'));
      const footerKeys = Array.from(entries.keys()).filter((k) => k.startsWith('word/footer'));
      expect(headerKeys.length).toBeGreaterThan(0);
      expect(footerKeys.length).toBeGreaterThan(0);

      // Shading des 3 callouts (info, warning, critical) present dans document.xml
      expect(docXml).toContain(DOCUMENT_CALLOUT_PALETTE.info.bg.slice(1));
      expect(docXml).toContain(DOCUMENT_CALLOUT_PALETTE.warning.bg.slice(1));
      expect(docXml).toContain(DOCUMENT_CALLOUT_PALETTE.critical.bg.slice(1));

      // En-tete de tableau repetitif OOXML + contenu francais exact
      expect(docXml).toContain('w:tblHeader');
      expect(docXml).toContain('Renault Group');
      expect(docXml).toContain('É à ç œ €');
      expect(docXml).toContain('Portail Sécurité Renault');
    });

    it(`preset "${preset}" : genere un HTML Print Preview A4 fidele`, () => {
      const payload = makePayload(preset);
      const html = generateDocumentPrintHtml(payload);
      expect(html).toContain(`doc-masthead--${preset}`);
      expect(html).toContain('Renault Group');
      expect(html).toContain('DOC-221');
      expect(html).toContain('doc-callout--critical');
      expect(html).toContain('CONFIDENTIEL');
    });
  }

  it('gere sans erreur les polices serif/mono, le mode paysage, le logo WebP/invalide et le Markdown', async () => {
    const landscapePayload = makePayload('officiel', {
      orientation: 'paysage',
      fontFamily: 'serif',
      logoPosition: 'droite',
      margins: 'etroites',
    });
    landscapePayload.tenantLogo = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

    const pdfBuf = await generateDocumentPdfBuffer(landscapePayload);
    const parsed = await PDFDocument.load(pdfBuf);
    const p0 = parsed.getPage(0);
    expect(Math.round(p0.getWidth())).toBe(842);
    expect(Math.round(p0.getHeight())).toBe(595);

    const monoPayload = makePayload('minimal', {
      fontFamily: 'mono',
      logoPosition: 'centre',
      margins: 'larges',
    });
    monoPayload.tenantLogo = 'data:image/png;base64,NOT_A_VALID_PNG';

    const docxBuf = await generateDocumentDocxBuffer(monoPayload);
    expect(docxBuf[0]).toBe(0x50);
    expect(docxBuf[1]).toBe(0x4b);

    const mdBuf = generateDocumentMarkdownBuffer(monoPayload);
    expect(mdBuf.toString('utf8')).toContain('# PSSI Renault Group');
  });
});
