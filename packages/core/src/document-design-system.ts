/**
 * Source de vérité unique du système de design documentaire Toron.
 * Partagée entre :
 * 1) Le Studio A4 (TipTap Canvas)
 * 2) Le moteur d'export PDF vectoriel (`pdf-lib` + `@pdf-lib/fontkit`)
 * 3) Le moteur d'export Word natif (`.docx`)
 */

import type { DocCalloutTone } from './document-ast.ts';
import { trimChars } from './slug.ts';
import type {
  DocumentClassification,
  DocumentFontPreset,
  DocumentLayoutPreset,
  DocumentMarginPreset,
  DocumentOrientation,
  DocumentStyleConfig,
} from './documents.ts';

// ── Constantes et conversions d'unités A4 / DTP / OOXML ──────────────────

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const MM_PER_INCH = 25.4;
export const PT_PER_INCH = 72;
export const TWIPS_PER_INCH = 1440;
export const PX_PER_INCH_96 = 96;

/** Convertit des millimètres en points typographiques PDF (1 in = 72 pt). */
export function mmToPt(mm: number): number {
  return (mm * PT_PER_INCH) / MM_PER_INCH;
}

/** Convertit des millimètres en twips OOXML entiers (1 in = 1440 twips). */
export function mmToTwips(mm: number): number {
  return Math.round((mm * TWIPS_PER_INCH) / MM_PER_INCH);
}

/** Convertit des points typographiques en demi-points OOXML entiers. */
export function ptToHalfPt(pt: number): number {
  return Math.round(pt * 2);
}

/** Convertit des millimètres en pixels CSS à 96 DPI. */
export function mmToPx96(mm: number): number {
  return (mm * PX_PER_INCH_96) / MM_PER_INCH;
}

// ── Utilitaires couleur ──────────────────────────────────────────────────

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

function normalizeHex(hex: string, fallback = '#1E293B'): string {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const [r, g, b] = clean.toUpperCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

export function hexToRgb(hex: string): RgbColor {
  const norm = normalizeHex(hex).slice(1);
  return {
    r: Number.parseInt(norm.slice(0, 2), 16),
    g: Number.parseInt(norm.slice(2, 4), 16),
    b: Number.parseInt(norm.slice(4, 6), 16),
  };
}

/** Retourne un tuple RGB normalisé [0..1, 0..1, 0..1] directement utilisable par `pdf-lib`. */
export function hexToRgbUnit(hex: string): [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

/** Retourne un hex 6 caractères majuscules sans `#` directement utilisable par `docx`. */
export function stripHexHash(hex: string): string {
  return normalizeHex(hex).slice(1);
}

/**
 * Mélange une couleur hexadécimale avec du blanc pur selon `ratio` (0..1).
 * Ex. `blendHexWithWhite('#1D4ED8', 0.08)` donne une teinte douce à 8 % d'accent.
 */
export function blendHexWithWhite(hex: string, ratio: number): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const { r, g, b } = hexToRgb(hex);
  const mix = (channel: number) => Math.round(channel * clamped + 255 * (1 - clamped));
  const toHex = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`;
}

// ── Palettes sémantiques, classifications & callouts ─────────────────────

export interface ClassificationBadgeSpec {
  label: string;
  bg: string;
  fg: string;
  border: string;
}

export const DOCUMENT_CLASSIFICATION_PALETTE: Record<DocumentClassification, ClassificationBadgeSpec> = {
  public: {
    label: 'Public',
    bg: '#ECFDF5',
    fg: '#065F46',
    border: '#A7F3D0',
  },
  interne: {
    label: 'Interne',
    bg: '#EFF6FF',
    fg: '#1E40AF',
    border: '#BFDBFE',
  },
  confidentiel: {
    label: 'Confidentiel',
    bg: '#FFFBEB',
    fg: '#92400E',
    border: '#FDE68A',
  },
  restreint: {
    label: 'Diffusion restreinte',
    bg: '#FEF2F2',
    fg: '#991B1B',
    border: '#FECACA',
  },
};

export interface CalloutPaletteSpec {
  label: string;
  bg: string;
  border: string;
  titleColor: string;
}

export const DOCUMENT_CALLOUT_PALETTE: Record<DocCalloutTone, CalloutPaletteSpec> = {
  info: {
    label: 'Information',
    bg: '#EFF6FF',
    border: '#2563EB',
    titleColor: '#1E40AF',
  },
  warning: {
    label: 'Point d\u2019attention',
    bg: '#FFFBEB',
    border: '#D97706',
    titleColor: '#92400E',
  },
  critical: {
    label: 'Exigence critique',
    bg: '#FEF2F2',
    border: '#DC2626',
    titleColor: '#991B1B',
  },
  success: {
    label: 'Bonne pratique',
    bg: '#ECFDF5',
    border: '#059669',
    titleColor: '#065F46',
  },
};

// ── Presets de mise en page & familles typographiques ────────────────────

export type DocumentHeaderStyle = 'boxed_cartouche' | 'accent_band' | 'double_rule' | 'clean_minimal';
export type DocumentH2Style = 'underline_rule' | 'left_accent_bar' | 'double_rule' | 'subtle_spacing';
export type DocumentTableHeaderFill = 'soft_tint' | 'accent_solid' | 'neutral_slate' | 'hairline_only';
export type DocumentCartoucheStyle = 'grid_bordered' | 'accent_header_card' | 'formal_double_frame' | 'compact_meta_line';

export interface DocumentLayoutPresetSpec {
  id: DocumentLayoutPreset;
  label: string;
  description: string;
  headerStyle: DocumentHeaderStyle;
  h2Style: DocumentH2Style;
  tableHeaderFill: DocumentTableHeaderFill;
  cartoucheStyle: DocumentCartoucheStyle;
}

export const DOCUMENT_LAYOUT_PRESETS: Record<DocumentLayoutPreset, DocumentLayoutPresetSpec> = {
  classique: {
    id: 'classique',
    label: 'Classique ISO',
    description: 'Cartouche qualité encadré, sections soulignées et tableaux à en-tête teinté.',
    headerStyle: 'boxed_cartouche',
    h2Style: 'underline_rule',
    tableHeaderFill: 'soft_tint',
    cartoucheStyle: 'grid_bordered',
  },
  moderne: {
    id: 'moderne',
    label: 'Moderne',
    description: 'Bandeau d\u2019en-tête aux couleurs de l\u2019organisation, filet vertical sur les titres et en-têtes pleins.',
    headerStyle: 'accent_band',
    h2Style: 'left_accent_bar',
    tableHeaderFill: 'accent_solid',
    cartoucheStyle: 'accent_header_card',
  },
  officiel: {
    id: 'officiel',
    label: 'Officiel',
    description: 'Double filet institutionnel, cartouche juridique structuré et tonalité ardoise sobre.',
    headerStyle: 'double_rule',
    h2Style: 'double_rule',
    tableHeaderFill: 'neutral_slate',
    cartoucheStyle: 'formal_double_frame',
  },
  minimal: {
    id: 'minimal',
    label: 'Minimaliste',
    description: 'Mise en page éditoriale épurée, marges aérées et filets fins sans surcharge visuelle.',
    headerStyle: 'clean_minimal',
    h2Style: 'subtle_spacing',
    tableHeaderFill: 'hairline_only',
    cartoucheStyle: 'compact_meta_line',
  },
};

export interface DocumentFontSpec {
  id: DocumentFontPreset;
  label: string;
  cssFamily: string;
  docxFamily: string;
  pdfFonts: {
    regular: string;
    bold: string;
    italic: string;
    boldItalic: string;
  };
}

export const DOCUMENT_FONT_SPECS: Record<DocumentFontPreset, DocumentFontSpec> = {
  sans: {
    id: 'sans',
    label: 'IBM Plex Sans',
    cssFamily: '"IBM Plex Sans", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    docxFamily: 'Calibri',
    pdfFonts: {
      regular: 'IBMPlexSans-Regular.ttf',
      bold: 'IBMPlexSans-Bold.ttf',
      italic: 'IBMPlexSans-Italic.ttf',
      boldItalic: 'IBMPlexSans-BoldItalic.ttf',
    },
  },
  serif: {
    id: 'serif',
    label: 'IBM Plex Serif',
    cssFamily: '"IBM Plex Serif", Georgia, "Times New Roman", serif',
    docxFamily: 'Georgia',
    pdfFonts: {
      regular: 'IBMPlexSerif-Regular.ttf',
      bold: 'IBMPlexSerif-Bold.ttf',
      italic: 'IBMPlexSerif-Italic.ttf',
      boldItalic: 'IBMPlexSerif-Bold.ttf',
    },
  },
  corporate: {
    id: 'corporate',
    label: 'Corporate Sans',
    cssFamily: '"Plus Jakarta Sans", "IBM Plex Sans", "Segoe UI", Calibri, sans-serif',
    docxFamily: 'Segoe UI',
    pdfFonts: {
      regular: 'IBMPlexSans-Regular.ttf',
      bold: 'IBMPlexSans-Bold.ttf',
      italic: 'IBMPlexSans-Italic.ttf',
      boldItalic: 'IBMPlexSans-BoldItalic.ttf',
    },
  },
  mono: {
    id: 'mono',
    label: 'IBM Plex Mono',
    cssFamily: '"IBM Plex Mono", Consolas, "Courier New", monospace',
    docxFamily: 'Consolas',
    pdfFonts: {
      regular: 'IBMPlexMono-Regular.ttf',
      bold: 'IBMPlexMono-Bold.ttf',
      italic: 'IBMPlexMono-Regular.ttf',
      boldItalic: 'IBMPlexMono-Bold.ttf',
    },
  },
};

export const DOCUMENT_MARGIN_MM: Record<DocumentMarginPreset, number> = {
  etroites: 14,
  normales: 20,
  larges: 28,
};

// ── Spécification complète calculée ──────────────────────────────────────

export interface DocumentPageGeometry {
  orientation: DocumentOrientation;
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  contentWidthMm: number;
  contentHeightMm: number;
  widthPt: number;
  heightPt: number;
  marginTopPt: number;
  marginBottomPt: number;
  marginLeftPt: number;
  marginRightPt: number;
  contentWidthPt: number;
  contentHeightPt: number;
  widthTwips: number;
  heightTwips: number;
  marginTopTwips: number;
  marginBottomTwips: number;
  marginLeftTwips: number;
  marginRightTwips: number;
  widthPx96: number;
  heightPx96: number;
}

export interface DocumentTypographyScale {
  docTitlePt: number;
  h1Pt: number;
  h2Pt: number;
  h3Pt: number;
  h4Pt: number;
  bodyPt: number;
  tablePt: number;
  metaPt: number;
  footerPt: number;
  lineHeight: number;
}

export interface DocumentSemanticColors {
  ink: string;
  secondary: string;
  muted: string;
  border: string;
  borderStrong: string;
  subtleBg: string;
  codeBg: string;
  accent: string;
  softAccentTint: string;
  accentBorder: string;
  white: string;
}

export interface DocumentDesignSpec {
  page: DocumentPageGeometry;
  typography: DocumentTypographyScale;
  colors: DocumentSemanticColors;
  classification: ClassificationBadgeSpec & { level: DocumentClassification };
  callouts: Record<DocCalloutTone, CalloutPaletteSpec>;
  preset: DocumentLayoutPresetSpec;
  fonts: DocumentFontSpec;
}

function roundQuarterPt(val: number): number {
  return Math.round(val * 4) / 4;
}

/**
 * Calcule la spécification complète et déterministe partagée entre le Studio A4,
 * le moteur PDF et le moteur DOCX à partir du style et de la classification.
 */
export function computeDocumentSpec(
  style: DocumentStyleConfig,
  classification: DocumentClassification,
): DocumentDesignSpec {
  const isLandscape = style.orientation === 'paysage';
  const widthMm = isLandscape ? A4_HEIGHT_MM : A4_WIDTH_MM;
  const heightMm = isLandscape ? A4_WIDTH_MM : A4_HEIGHT_MM;
  const marginMm = DOCUMENT_MARGIN_MM[style.margins] ?? DOCUMENT_MARGIN_MM.normales;
  const marginTopMm = marginMm;
  const marginBottomMm = marginMm;
  const marginLeftMm = marginMm;
  const marginRightMm = marginMm;
  const contentWidthMm = widthMm - marginLeftMm - marginRightMm;
  const contentHeightMm = heightMm - marginTopMm - marginBottomMm;

  const rawBodyPt = Number.isFinite(style.fontSizePt) ? style.fontSizePt : 10.5;
  const bodyPt = roundQuarterPt(Math.max(8.5, Math.min(14, rawBodyPt)));
  const rawLh = Number.isFinite(style.lineHeight) ? style.lineHeight : 1.6;
  const lineHeight = Math.round(Math.max(1.2, Math.min(2.2, rawLh)) * 100) / 100;

  const accent = normalizeHex(style.accentColor, '#1E293B');
  const classSpec = DOCUMENT_CLASSIFICATION_PALETTE[classification] ?? DOCUMENT_CLASSIFICATION_PALETTE.interne;
  const preset = DOCUMENT_LAYOUT_PRESETS[style.layout] ?? DOCUMENT_LAYOUT_PRESETS.classique;
  const fonts = DOCUMENT_FONT_SPECS[style.fontFamily] ?? DOCUMENT_FONT_SPECS.sans;

  return {
    page: {
      orientation: style.orientation,
      widthMm,
      heightMm,
      marginTopMm,
      marginBottomMm,
      marginLeftMm,
      marginRightMm,
      contentWidthMm,
      contentHeightMm,
      widthPt: mmToPt(widthMm),
      heightPt: mmToPt(heightMm),
      marginTopPt: mmToPt(marginTopMm),
      marginBottomPt: mmToPt(marginBottomMm),
      marginLeftPt: mmToPt(marginLeftMm),
      marginRightPt: mmToPt(marginRightMm),
      contentWidthPt: mmToPt(contentWidthMm),
      contentHeightPt: mmToPt(contentHeightMm),
      widthTwips: mmToTwips(widthMm),
      heightTwips: mmToTwips(heightMm),
      marginTopTwips: mmToTwips(marginTopMm),
      marginBottomTwips: mmToTwips(marginBottomMm),
      marginLeftTwips: mmToTwips(marginLeftMm),
      marginRightTwips: mmToTwips(marginRightMm),
      widthPx96: mmToPx96(widthMm),
      heightPx96: mmToPx96(heightMm),
    },
    typography: {
      docTitlePt: roundQuarterPt(bodyPt * 1.9),
      h1Pt: roundQuarterPt(bodyPt * 1.62),
      h2Pt: roundQuarterPt(bodyPt * 1.33),
      h3Pt: roundQuarterPt(bodyPt * 1.14),
      h4Pt: roundQuarterPt(bodyPt * 1.05),
      bodyPt,
      tablePt: roundQuarterPt(Math.max(8, bodyPt * 0.88)),
      metaPt: roundQuarterPt(Math.max(7.5, bodyPt * 0.81)),
      footerPt: roundQuarterPt(Math.max(7.5, bodyPt * 0.76)),
      lineHeight,
    },
    colors: {
      ink: '#111827',
      secondary: '#4B5563',
      muted: '#64748B',
      border: '#E2E8F0',
      borderStrong: '#CBD5E1',
      subtleBg: '#F8FAFC',
      codeBg: '#F1F5F9',
      accent,
      softAccentTint: blendHexWithWhite(accent, 0.08),
      accentBorder: blendHexWithWhite(accent, 0.25),
      white: '#FFFFFF',
    },
    classification: {
      level: classification,
      ...classSpec,
    },
    callouts: DOCUMENT_CALLOUT_PALETTE,
    preset,
    fonts,
  };
}

// ── Générateur de nom de fichier d'export propre ─────────────────────────

function sanitizeFilenameSegment(raw: string, maxLen: number): string {
  const ascii = raw
    .replace(/\u0153/g, 'oe')
    .replace(/\u0152/g, 'OE')
    .replace(/\u00e6/g, 'ae')
    .replace(/\u00c6/g, 'AE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9.-]+/g, '-')
    .split('-')
    .filter(Boolean)
    .join('-');
  return trimChars(trimChars(ascii, '-.').slice(0, maxLen), '-');
}

/**
 * Construit un nom de fichier d'export normé et sûr pour tous les OS.
 * Exemple : `Renault-Group_DOC-221_PSSI-Renault-Group_v1.0.pdf`
 */
export function buildDocumentExportFilename(
  tenantName: string,
  docCode: string,
  title: string,
  semver: string,
  ext: string,
): string {
  const cleanTenant = sanitizeFilenameSegment(tenantName, 40) || 'Organisation';
  const cleanCode = sanitizeFilenameSegment(docCode, 24) || 'DOC';
  const cleanTitle = sanitizeFilenameSegment(title, 60) || 'Document';
  const cleanVer = sanitizeFilenameSegment(semver.trim().replace(/^v/i, ''), 16) || '1.0';
  const cleanExt = ext.trim().replace(/^\.+/, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'pdf';
  return `${cleanTenant}_${cleanCode}_${cleanTitle}_v${cleanVer}.${cleanExt}`;
}
