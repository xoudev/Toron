import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_CALLOUT_PALETTE,
  DOCUMENT_CLASSIFICATION_PALETTE,
  DOCUMENT_FONT_SPECS,
  DOCUMENT_LAYOUT_PRESETS,
  blendHexWithWhite,
  buildDocumentExportFilename,
  computeDocumentSpec,
  hexToRgbUnit,
  mmToPt,
  mmToPx96,
  mmToTwips,
  ptToHalfPt,
  stripHexHash,
} from './document-design-system.ts';
import { DEFAULT_DOCUMENT_STYLE, DOCUMENT_CLASSIFICATIONS } from './documents.ts';

describe('conversions d’unités A4 / PDF / OOXML', () => {
  it('convertit exactement mm -> pt, twips, px96 et pt -> halfPt', () => {
    expect(mmToPt(210)).toBeCloseTo(595.28, 2);
    expect(mmToPt(297)).toBeCloseTo(841.89, 2);
    expect(mmToTwips(14)).toBe(794);
    expect(mmToTwips(20)).toBe(1134);
    expect(mmToTwips(28)).toBe(1587);
    expect(ptToHalfPt(10.5)).toBe(21);
    expect(mmToPx96(210)).toBeCloseTo(793.7, 1);
  });

  it('calcule softAccentTint par mélange 8 % avec du blanc pur', () => {
    // 0 * 0.08 + 255 * 0.92 = 234.6 -> 235 = 0xEB
    expect(blendHexWithWhite('#000000', 0.08)).toBe('#EBEBEB');
    expect(blendHexWithWhite('#FFFFFF', 0.08)).toBe('#FFFFFF');
    expect(stripHexHash('#1d4ed8')).toBe('1D4ED8');
    const [r, g, b] = hexToRgbUnit('#FF0000');
    expect(r).toBe(1);
    expect(g).toBe(0);
    expect(b).toBe(0);
  });
});

describe('computeDocumentSpec', () => {
  it('produit une géométrie A4 portrait / paysage, une échelle typographique et des couleurs cohérentes', () => {
    const portrait = computeDocumentSpec(
      { ...DEFAULT_DOCUMENT_STYLE, layout: 'moderne', fontFamily: 'serif', accentColor: '#1d4ed8', margins: 'larges', fontSizePt: 11 },
      'confidentiel',
    );

    expect(portrait.page.widthMm).toBe(210);
    expect(portrait.page.heightMm).toBe(297);
    expect(portrait.page.marginLeftMm).toBe(28);
    expect(portrait.page.contentWidthMm).toBe(154);
    expect(portrait.page.marginTopTwips).toBe(1587);

    expect(portrait.typography.bodyPt).toBe(11);
    expect(portrait.typography.docTitlePt).toBeGreaterThan(portrait.typography.h1Pt);
    expect(portrait.typography.h1Pt).toBeGreaterThan(portrait.typography.h2Pt);
    expect(portrait.typography.h2Pt).toBeGreaterThan(portrait.typography.h3Pt);
    expect(portrait.typography.h3Pt).toBeGreaterThan(portrait.typography.h4Pt);
    expect(portrait.typography.h4Pt).toBeGreaterThan(portrait.typography.bodyPt);
    expect(portrait.typography.bodyPt).toBeGreaterThan(portrait.typography.tablePt);

    expect(portrait.colors.ink).toBe('#111827');
    expect(portrait.colors.secondary).toBe('#4B5563');
    expect(portrait.colors.muted).toBe('#64748B');
    expect(portrait.colors.border).toBe('#E2E8F0');
    expect(portrait.colors.borderStrong).toBe('#CBD5E1');
    expect(portrait.colors.subtleBg).toBe('#F8FAFC');
    expect(portrait.colors.codeBg).toBe('#F1F5F9');
    expect(portrait.colors.accent).toBe('#1D4ED8');
    expect(portrait.colors.softAccentTint).toBe(blendHexWithWhite('#1D4ED8', 0.08));

    expect(portrait.classification.level).toBe('confidentiel');
    expect(portrait.classification.label).toBe('Confidentiel');
    expect(portrait.preset.id).toBe('moderne');
    expect(portrait.preset.headerStyle).toBe('accent_band');
    expect(portrait.fonts.pdfFonts.regular).toBe('IBMPlexSerif-Regular.ttf');

    const landscape = computeDocumentSpec({ ...DEFAULT_DOCUMENT_STYLE, orientation: 'paysage' }, 'interne');
    expect(landscape.page.widthMm).toBe(297);
    expect(landscape.page.heightMm).toBe(210);
  });

  it('couvre les 4 classifications, les 4 tonalités callout, les 4 presets et les 4 polices', () => {
    for (const c of DOCUMENT_CLASSIFICATIONS) {
      expect(DOCUMENT_CLASSIFICATION_PALETTE[c].bg).toMatch(/^#[0-9A-F]{6}$/);
      expect(DOCUMENT_CLASSIFICATION_PALETTE[c].fg).toMatch(/^#[0-9A-F]{6}$/);
      expect(DOCUMENT_CLASSIFICATION_PALETTE[c].border).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(Object.keys(DOCUMENT_CALLOUT_PALETTE).sort()).toEqual(['critical', 'info', 'success', 'warning']);
    expect(Object.keys(DOCUMENT_LAYOUT_PRESETS).sort()).toEqual(['classique', 'minimal', 'moderne', 'officiel']);
    expect(Object.keys(DOCUMENT_FONT_SPECS).sort()).toEqual(['corporate', 'mono', 'sans', 'serif']);
  });
});

describe('buildDocumentExportFilename', () => {
  it('produit un nom de fichier normalisé, lisible et sûr', () => {
    expect(buildDocumentExportFilename('Renault Group', 'DOC-221', 'PSSI Renault Group', '1.0', 'pdf')).toBe(
      'Renault-Group_DOC-221_PSSI-Renault-Group_v1.0.pdf',
    );
    expect(
      buildDocumentExportFilename('Société d’Œuvres / Énergie', 'DOC-007', 'Procédure : Contrôle d’accès', 'v2.3', '.docx'),
    ).toBe('Societe-d-OEuvres-Energie_DOC-007_Procedure-Controle-d-acces_v2.3.docx');
  });
});
