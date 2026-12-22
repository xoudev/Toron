import 'server-only';

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import fontkit from '@pdf-lib/fontkit';
import {
  blendHexWithWhite,
  computeDocumentSpec,
  hexToRgbUnit,
  inlineRunsToPlainText,
  parseDocumentAst,
  type DocAlign,
  type DocBlock,
  type DocTableRow,
  type DocumentDesignSpec,
  type InlineRun,
} from '@toron/core';
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFString,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from 'pdf-lib';

import {
  formatReviewDateFr,
  isLightHex,
  parseRasterDataUrl,
  resolveEffectiveFooter,
  shortSha256,
  type DocumentExportPayload,
} from './document-print-html';

// ── Chargement et cache memoire des polices TrueType SIL OFL ─────────────

const FONT_BYTES_CACHE = new Map<string, Uint8Array>();
let resolvedFontsDir: string | null = null;

function resolveFontsDirectory(): string {
  if (resolvedFontsDir && existsSync(path.join(resolvedFontsDir, 'IBMPlexSans-Regular.ttf'))) {
    return resolvedFontsDir;
  }

  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(process.cwd(), 'apps', 'web', 'assets', 'fonts'),
    path.join(process.cwd(), 'assets', 'fonts'),
    path.resolve(moduleDir, '..', 'assets', 'fonts'),
    path.resolve(moduleDir, '..', '..', 'assets', 'fonts'),
  ];

  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'IBMPlexSans-Regular.ttf'))) {
      resolvedFontsDir = dir;
      return dir;
    }
  }

  throw new Error(
    `Police TrueType introuvable (IBMPlexSans-Regular.ttf). Repertoires verifies : ${candidates.join(', ')}`,
  );
}

function loadFontBytes(fileName: string): Uint8Array {
  const cached = FONT_BYTES_CACHE.get(fileName);
  if (cached) return cached;
  const dir = resolveFontsDirectory();
  const fullPath = path.join(dir, fileName);
  const bytes = new Uint8Array(readFileSync(fullPath));
  FONT_BYTES_CACHE.set(fileName, bytes);
  return bytes;
}

interface PdfFontSet {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  monoRegular: PDFFont;
  monoBold: PDFFont;
}

async function embedDocumentFonts(pdf: PDFDocument, spec: DocumentDesignSpec): Promise<PdfFontSet> {
  const embedded = new Map<string, PDFFont>();
  const getFont = async (fileName: string): Promise<PDFFont> => {
    const existing = embedded.get(fileName);
    if (existing) return existing;
    const bytes = loadFontBytes(fileName);
    const font = await pdf.embedFont(bytes, { subset: true });
    embedded.set(fileName, font);
    return font;
  };

  const { pdfFonts } = spec.fonts;
  const [regular, bold, italic, boldItalic, monoRegular, monoBold] = await Promise.all([
    getFont(pdfFonts.regular),
    getFont(pdfFonts.bold),
    getFont(pdfFonts.italic),
    getFont(pdfFonts.boldItalic),
    getFont('IBMPlexMono-Regular.ttf'),
    getFont('IBMPlexMono-Bold.ttf'),
  ]);

  return { regular, bold, italic, boldItalic, monoRegular, monoBold };
}

// ── Utilitaires couleur, texte securise et liens cliquables ──────────────

function toPdfRgb(hex: string): RGB {
  const [r, g, b] = hexToRgbUnit(hex);
  return rgb(r, g, b);
}

interface InternalFontWithEmbedder {
  embedder?: {
    font?: {
      hasGlyphForCodePoint?: (cp: number) => boolean;
    };
  };
}

function sanitizePdfText(raw: string, font?: PDFFont): string {
  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/\u2610/g, '[ ]')
    .replace(/\u2611/g, '\u2713')
    .replace(/\u00a0/g, ' ')
    // Caractères de contrôle ASCII, sauf saut de ligne (tabulations déjà converties).
    .replace(/(?![\n\u0080-\u009f])\p{Cc}/gu, '');

  const fontObj = (font as unknown as InternalFontWithEmbedder | undefined)?.embedder?.font;
  if (!fontObj?.hasGlyphForCodePoint || !font) return normalized;

  let out = '';
  for (const ch of normalized) {
    if (ch === '\n' || ch === ' ') {
      out += ch;
      continue;
    }
    const cp = ch.codePointAt(0);
    if (cp !== undefined && fontObj.hasGlyphForCodePoint(cp)) {
      out += ch;
    } else if (cp === 0x2014 || cp === 0x2013) {
      out += '-';
    } else if (cp === 0x2026) {
      out += '...';
    } else {
      out += ' ';
    }
  }
  return out;
}

function measureText(font: PDFFont, text: string, size: number): number {
  const safe = sanitizePdfText(text, font);
  if (!safe) return 0;
  try {
    return font.widthOfTextAtSize(safe, size);
  } catch {
    return safe.length * size * 0.52;
  }
}

function truncateTextToWidth(font: PDFFont, text: string, size: number, maxWidth: number): string {
  const safe = sanitizePdfText(text, font);
  if (measureText(font, safe, size) <= maxWidth) return safe;
  const suffix = '...';
  const suffixW = measureText(font, suffix, size);
  let acc = '';
  for (const ch of safe) {
    if (measureText(font, acc + ch, size) + suffixW > maxWidth) break;
    acc += ch;
  }
  return `${acc.trimEnd()}${suffix}`;
}

function addUriLinkAnnotation(
  pdf: PDFDocument,
  page: PDFPage,
  x: number,
  y: number,
  width: number,
  height: number,
  href: string,
): void {
  if (!/^(?:https?:\/\/|mailto:)/i.test(href) || width <= 0 || height <= 0) return;
  try {
    const linkAnnot = pdf.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Link'),
      Rect: [x, y, x + width, y + height],
      Border: [0, 0, 0],
      A: {
        Type: PDFName.of('Action'),
        S: PDFName.of('URI'),
        URI: PDFString.of(href),
      },
    });
    const ref = pdf.context.register(linkAnnot);
    const existingAnnots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (existingAnnots) {
      existingAnnots.push(ref);
    } else {
      page.node.set(PDFName.of('Annots'), pdf.context.obj([ref]));
    }
  } catch {
    // Ignore silently if annotation fails on malformed URL
  }
}

// ── Moteur de mise en ligne multi-styles (Rich Inline Wrapping) ──────────

interface StyledSegment {
  text: string;
  isSpace: boolean;
  font: PDFFont;
  size: number;
  width: number;
  padX: number;
  yOffset: number;
  colorHex: string;
  highlightHex?: string;
  isCode: boolean;
  underline: boolean;
  strike: boolean;
  href?: string;
}

interface RichLine {
  segments: StyledSegment[];
  width: number;
  isHardBreak: boolean;
}

interface RichLayoutOptions {
  maxWidth: number;
  baseSize: number;
  defaultColorHex: string;
  defaultBold?: boolean;
  defaultItalic?: boolean;
  fonts: PdfFontSet;
  spec: DocumentDesignSpec;
}

function pickRunFont(run: InlineRun, opts: RichLayoutOptions): PDFFont {
  const bold = Boolean(run.bold || opts.defaultBold);
  const italic = Boolean(run.italic || opts.defaultItalic);
  if (run.code) {
    return bold ? opts.fonts.monoBold : opts.fonts.monoRegular;
  }
  if (bold && italic) return opts.fonts.boldItalic;
  if (bold) return opts.fonts.bold;
  if (italic) return opts.fonts.italic;
  return opts.fonts.regular;
}

function splitLongWord(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of word) {
    const next = current + ch;
    if (current && measureText(font, next, size) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function layoutRichLines(runs: readonly InlineRun[], opts: RichLayoutOptions): RichLine[] {
  const maxW = Math.max(24, opts.maxWidth);
  const lines: RichLine[] = [];
  let currentSegments: StyledSegment[] = [];
  let currentWidth = 0;

  const finalizeLine = (isHardBreak: boolean) => {
    while (currentSegments.length > 0 && currentSegments[currentSegments.length - 1]!.isSpace) {
      const removed = currentSegments.pop()!;
      currentWidth -= removed.width;
    }
    lines.push({
      segments: currentSegments,
      width: Math.max(0, currentWidth),
      isHardBreak,
    });
    currentSegments = [];
    currentWidth = 0;
  };

  for (const run of runs) {
    const font = pickRunFont(run, opts);
    const safeText = sanitizePdfText(run.text, font);
    if (!safeText) continue;

    const isSubOrSup = Boolean(run.sub || run.sup);
    const size = isSubOrSup
      ? opts.baseSize * 0.72
      : run.code
        ? opts.baseSize * 0.88
        : opts.baseSize;
    const yOffset = run.sup ? opts.baseSize * 0.32 : run.sub ? -opts.baseSize * 0.18 : 0;
    const colorHex = run.color ?? (run.href ? opts.spec.colors.accent : opts.defaultColorHex);
    const padX = run.code ? 2 : 0;
    const underline = Boolean(run.underline || run.href);
    const strike = Boolean(run.strike);

    const paragraphs = safeText.split('\n');
    paragraphs.forEach((chunk, pIdx) => {
      if (pIdx > 0) {
        finalizeLine(true);
      }
      const tokens = chunk.match(/(\S+|\s+)/g);
      if (!tokens) return;

      for (const tok of tokens) {
        const isSpace = /^\s+$/.test(tok);
        if (isSpace) {
          if (currentSegments.length === 0) continue;
          const spaceText = ' ';
          const w = measureText(font, spaceText, size);
          currentSegments.push({
            text: spaceText,
            isSpace: true,
            font,
            size,
            width: w,
            padX: 0,
            yOffset,
            colorHex,
            highlightHex: run.highlight,
            isCode: Boolean(run.code),
            underline,
            strike,
            href: run.href,
          });
          currentWidth += w;
          continue;
        }

        const rawW = measureText(font, tok, size) + padX * 2;
        const wordParts = rawW > maxW ? splitLongWord(tok, font, size, maxW - padX * 2) : [tok];

        for (const part of wordParts) {
          const partW = measureText(font, part, size) + padX * 2;
          if (currentSegments.length > 0 && currentWidth + partW > maxW) {
            finalizeLine(false);
          }
          currentSegments.push({
            text: part,
            isSpace: false,
            font,
            size,
            width: partW,
            padX,
            yOffset,
            colorHex,
            highlightHex: run.highlight,
            isCode: Boolean(run.code),
            underline,
            strike,
            href: run.href,
          });
          currentWidth += partW;
        }
      }
    });
  }

  if (currentSegments.length > 0 || lines.length === 0) {
    finalizeLine(true);
  }

  return lines;
}

function drawRichLine(
  pdf: PDFDocument,
  page: PDFPage,
  line: RichLine,
  xLeft: number,
  baselineY: number,
  maxWidth: number,
  align: DocAlign | undefined,
  isLastLine: boolean,
  spec: DocumentDesignSpec,
): void {
  if (line.segments.length === 0) return;

  let startX = xLeft;
  let extraPerSpace = 0;

  if (align === 'center') {
    startX = xLeft + Math.max(0, (maxWidth - line.width) / 2);
  } else if (align === 'right') {
    startX = xLeft + Math.max(0, maxWidth - line.width);
  } else if (align === 'justify' && !isLastLine && !line.isHardBreak) {
    const spaceCount = line.segments.filter((s) => s.isSpace).length;
    if (spaceCount > 0 && maxWidth > line.width) {
      extraPerSpace = (maxWidth - line.width) / spaceCount;
    }
  }

  // Pass 1: fonds highlight et code inline
  let cx = startX;
  for (const seg of line.segments) {
    const advW = seg.width + (seg.isSpace ? extraPerSpace : 0);
    if (!seg.isSpace && seg.isCode) {
      page.drawRectangle({
        x: cx,
        y: baselineY + seg.yOffset - seg.size * 0.24,
        width: seg.width,
        height: seg.size * 1.18,
        color: toPdfRgb(spec.colors.codeBg),
        borderColor: toPdfRgb(spec.colors.border),
        borderWidth: 0.4,
      });
    } else if (seg.highlightHex) {
      page.drawRectangle({
        x: cx,
        y: baselineY + seg.yOffset - seg.size * 0.22,
        width: advW,
        height: seg.size * 1.16,
        color: toPdfRgb(seg.highlightHex),
      });
    }
    cx += advW;
  }

  // Pass 2: texte, soulignement, barre et liens cliquables
  cx = startX;
  for (const seg of line.segments) {
    const advW = seg.width + (seg.isSpace ? extraPerSpace : 0);
    const drawY = baselineY + seg.yOffset;
    if (!seg.isSpace) {
      page.drawText(seg.text, {
        x: cx + seg.padX,
        y: drawY,
        size: seg.size,
        font: seg.font,
        color: toPdfRgb(seg.colorHex),
      });
    }
    if (seg.underline && !seg.isSpace) {
      page.drawLine({
        start: { x: cx + seg.padX, y: drawY - seg.size * 0.14 },
        end: { x: cx + seg.width - seg.padX, y: drawY - seg.size * 0.14 },
        thickness: 0.55,
        color: toPdfRgb(seg.colorHex),
      });
    }
    if (seg.strike && !seg.isSpace) {
      page.drawLine({
        start: { x: cx + seg.padX, y: drawY + seg.size * 0.3 },
        end: { x: cx + seg.width - seg.padX, y: drawY + seg.size * 0.3 },
        thickness: 0.55,
        color: toPdfRgb(seg.colorHex),
      });
    }
    if (seg.href && !seg.isSpace) {
      addUriLinkAnnotation(
        pdf,
        page,
        cx,
        drawY - seg.size * 0.2,
        seg.width,
        seg.size * 1.2,
        seg.href,
      );
    }
    cx += advW;
  }
}

// ── Badge pilule vectoriel (classification & puces meta) ─────────────────

function drawBadgePill(
  page: PDFPage,
  text: string,
  font: PDFFont,
  fontSize: number,
  x: number,
  yBottom: number,
  bgHex: string,
  fgHex: string,
  borderHex: string,
  padX = 7,
  padY = 3,
): { width: number; height: number } {
  const safe = sanitizePdfText(text, font);
  const textW = measureText(font, safe, fontSize);
  const width = textW + padX * 2;
  const height = fontSize + padY * 2;
  page.drawRectangle({
    x,
    y: yBottom,
    width,
    height,
    color: toPdfRgb(bgHex),
    borderColor: toPdfRgb(borderHex),
    borderWidth: 0.6,
  });
  page.drawText(safe, {
    x: x + padX,
    y: yBottom + padY + fontSize * 0.16,
    size: fontSize,
    font,
    color: toPdfRgb(fgHex),
  });
  return { width, height };
}

function measureBadgePillWidth(text: string, font: PDFFont, fontSize: number, padX = 7): number {
  return measureText(font, text, fontSize) + padX * 2;
}

// ── Cartouche / Masthead Page 1 (4 presets visuels) ──────────────────────

function scaleLogoForHeader(
  logo: PDFImage | null,
  logoHeightPx: number,
  maxWidthPt: number,
): { width: number; height: number } | null {
  if (!logo) return null;
  const targetH = Math.min(48, Math.max(18, logoHeightPx * 0.72));
  const aspect = logo.width / Math.max(1, logo.height);
  let drawH = targetH;
  let drawW = drawH * aspect;
  if (drawW > maxWidthPt) {
    drawW = maxWidthPt;
    drawH = drawW / aspect;
  }
  return { width: drawW, height: drawH };
}

function drawFourColumnMetaGrid(
  page: PDFPage,
  spec: DocumentDesignSpec,
  fonts: PdfFontSet,
  x: number,
  topY: number,
  totalWidth: number,
  cols: readonly { label: string; value: string }[],
  opts: { outerBorder: boolean; topBorderHex: string },
): number {
  const colW = totalWidth / cols.length;
  const labelRowH = 15;
  const valFontSize = 8.4;
  const valLineH = valFontSize * 1.28;

  const wrappedVals = cols.map((c) => {
    const lines = layoutRichLines([{ text: c.value, bold: true }], {
      maxWidth: colW - 14,
      baseSize: valFontSize,
      defaultColorHex: spec.colors.ink,
      defaultBold: true,
      fonts,
      spec,
    });
    return lines.slice(0, 2);
  });
  const maxValLines = Math.max(1, ...wrappedVals.map((l) => l.length));
  const valRowH = maxValLines * valLineH + 10;
  const gridH = labelRowH + valRowH;
  const bottomY = topY - gridH;

  // Bandeau gris subtil pour les libelles
  page.drawRectangle({
    x,
    y: topY - labelRowH,
    width: totalWidth,
    height: labelRowH,
    color: toPdfRgb(spec.colors.subtleBg),
  });
  // Zone blanche valeurs
  page.drawRectangle({
    x,
    y: bottomY,
    width: totalWidth,
    height: valRowH,
    color: toPdfRgb(spec.colors.white),
  });

  // Filets horizontaux
  page.drawLine({
    start: { x, y: topY },
    end: { x: x + totalWidth, y: topY },
    thickness: 0.75,
    color: toPdfRgb(opts.topBorderHex),
  });
  page.drawLine({
    start: { x, y: topY - labelRowH },
    end: { x: x + totalWidth, y: topY - labelRowH },
    thickness: 0.5,
    color: toPdfRgb(spec.colors.border),
  });
  page.drawLine({
    start: { x, y: bottomY },
    end: { x: x + totalWidth, y: bottomY },
    thickness: 0.75,
    color: toPdfRgb(spec.colors.borderStrong),
  });

  // Separateurs verticaux internes + contenu
  for (let i = 0; i < cols.length; i += 1) {
    const cx = x + i * colW;
    if (i > 0) {
      page.drawLine({
        start: { x: cx, y: topY },
        end: { x: cx, y: bottomY },
        thickness: 0.5,
        color: toPdfRgb(spec.colors.border),
      });
    }
    const labelText = truncateTextToWidth(fonts.bold, cols[i]!.label, 6.8, colW - 14);
    page.drawText(labelText, {
      x: cx + 7,
      y: topY - labelRowH + 4.8,
      size: 6.8,
      font: fonts.bold,
      color: toPdfRgb(spec.colors.muted),
    });

    let vy = topY - labelRowH - 5 - valFontSize * 0.85;
    for (const ln of wrappedVals[i]!) {
      const text = ln.segments.map((s) => s.text).join('');
      page.drawText(text, {
        x: cx + 7,
        y: vy,
        size: valFontSize,
        font: fonts.bold,
        color: toPdfRgb(spec.colors.ink),
      });
      vy -= valLineH;
    }
  }

  if (opts.outerBorder) {
    page.drawLine({
      start: { x, y: topY },
      end: { x, y: bottomY },
      thickness: 0.75,
      color: toPdfRgb(spec.colors.borderStrong),
    });
    page.drawLine({
      start: { x: x + totalWidth, y: topY },
      end: { x: x + totalWidth, y: bottomY },
      thickness: 0.75,
      color: toPdfRgb(spec.colors.borderStrong),
    });
  }

  return bottomY;
}

function drawPageOneMasthead(
  pdf: PDFDocument,
  page: PDFPage,
  payload: DocumentExportPayload,
  spec: DocumentDesignSpec,
  fonts: PdfFontSet,
  logo: PDFImage | null,
  startY: number,
): number {
  const { style } = payload;
  if (!style.showCartouche) return startY;

  const leftX = spec.page.marginLeftPt;
  const contentW = spec.page.contentWidthPt;
  const rightX = leftX + contentW;
  const kicker = (style.headerNote.trim() || `${payload.tenantName} · ${payload.docTypeLabel}`).toUpperCase();
  const classText = spec.classification.label.toUpperCase();
  const showClass = style.showClassificationBanner;
  const badgeFontSize = 7.4;
  const badgeW = showClass ? measureBadgePillWidth(classText, fonts.bold, badgeFontSize, 7) : 0;
  const badgeH = badgeFontSize + 6;
  const titleSize = spec.typography.docTitlePt;
  const titleLineH = titleSize * 1.22;
  const kickerSize = spec.typography.metaPt;

  const metaCols = [
    { label: 'RÉFÉRENCE', value: payload.docCode },
    { label: 'VERSION', value: `v${payload.semver}` },
    { label: 'PROPRIÉTAIRE', value: payload.ownerName?.trim() || '-' },
    { label: 'PROCHAINE REVUE', value: formatReviewDateFr(payload.reviewDue) },
  ];

  // Helper reutilisable pour mesurer & dessiner le bloc haut (logo + kicker + titre + pilule)
  const renderHeaderTopBlock = (
    boxLeft: number,
    boxWidth: number,
    topY: number,
    kickerColorHex: string,
    drawFn: boolean,
  ): number => {
    const logoDim = scaleLogoForHeader(logo, style.logoHeightPx, boxWidth * 0.3);
    const pos = style.logoPosition;

    if (pos === 'centre') {
      let cy = topY;
      if (logo && logoDim) {
        if (drawFn) {
          page.drawImage(logo, {
            x: boxLeft + (boxWidth - logoDim.width) / 2,
            y: cy - logoDim.height,
            width: logoDim.width,
            height: logoDim.height,
          });
        }
        cy -= logoDim.height + 7;
      }
      const kickerSafe = truncateTextToWidth(fonts.bold, kicker, kickerSize, boxWidth - (showClass ? badgeW + 12 : 0));
      const kickerW = measureText(fonts.bold, kickerSafe, kickerSize);
      const rowW = kickerW + (showClass ? badgeW + 8 : 0);
      const rowStartX = boxLeft + (boxWidth - rowW) / 2;
      if (drawFn) {
        page.drawText(kickerSafe, {
          x: rowStartX,
          y: cy - kickerSize * 0.9,
          size: kickerSize,
          font: fonts.bold,
          color: toPdfRgb(kickerColorHex),
        });
        if (showClass) {
          drawBadgePill(
            page,
            classText,
            fonts.bold,
            badgeFontSize,
            rowStartX + kickerW + 8,
            cy - badgeH + 2,
            spec.classification.bg,
            spec.classification.fg,
            spec.classification.border,
          );
        }
      }
      cy -= Math.max(kickerSize + 4, showClass ? badgeH : 0) + 5;

      const titleLines = layoutRichLines([{ text: payload.title, bold: true }], {
        maxWidth: boxWidth,
        baseSize: titleSize,
        defaultColorHex: spec.colors.ink,
        defaultBold: true,
        fonts,
        spec,
      });
      for (const ln of titleLines) {
        if (drawFn) {
          drawRichLine(pdf, page, ln, boxLeft, cy - titleSize * 0.85, boxWidth, 'center', true, spec);
        }
        cy -= titleLineH;
      }
      return topY - cy;
    }

    // Gauche ou Droite
    const logoSpace = logoDim ? logoDim.width + 12 : 0;
    const badgeSpace = showClass && pos === 'gauche' ? badgeW + 10 : 0;
    const textMaxW = Math.max(120, boxWidth - logoSpace - badgeSpace);
    const textX = pos === 'gauche' ? boxLeft + logoSpace : boxLeft;

    const kickerAvailW = pos === 'droite' && showClass ? Math.max(60, textMaxW - badgeW - 8) : textMaxW;
    const kickerSafe = truncateTextToWidth(fonts.bold, kicker, kickerSize, kickerAvailW);
    const titleLines = layoutRichLines([{ text: payload.title, bold: true }], {
      maxWidth: textMaxW,
      baseSize: titleSize,
      defaultColorHex: spec.colors.ink,
      defaultBold: true,
      fonts,
      spec,
    });
    const textBlockH = kickerSize + 6 + titleLines.length * titleLineH;
    const blockH = Math.max(textBlockH, logoDim ? logoDim.height : 0, showClass ? badgeH : 0);

    if (drawFn) {
      if (logo && logoDim) {
        const lx = pos === 'droite' ? boxLeft + boxWidth - logoDim.width : boxLeft;
        const ly = topY - (blockH + logoDim.height) / 2;
        page.drawImage(logo, { x: lx, y: ly, width: logoDim.width, height: logoDim.height });
      }
      const kickerY = topY - kickerSize * 0.85;
      page.drawText(kickerSafe, {
        x: textX,
        y: kickerY,
        size: kickerSize,
        font: fonts.bold,
        color: toPdfRgb(kickerColorHex),
      });
      if (showClass) {
        const bx =
          pos === 'gauche'
            ? boxLeft + boxWidth - badgeW
            : textX + measureText(fonts.bold, kickerSafe, kickerSize) + 8;
        drawBadgePill(
          page,
          classText,
          fonts.bold,
          badgeFontSize,
          bx,
          topY - badgeH + 1,
          spec.classification.bg,
          spec.classification.fg,
          spec.classification.border,
        );
      }
      let ty = topY - kickerSize - 6 - titleSize * 0.85;
      for (const ln of titleLines) {
        drawRichLine(pdf, page, ln, textX, ty, textMaxW, 'left', true, spec);
        ty -= titleLineH;
      }
    }

    return blockH;
  };

  // ── PRESET 1 : MODERNE (Editorial) ──
  if (style.layout === 'moderne') {
    const innerX = leftX + 14;
    const innerW = contentW - 14;
    const topBlockH = renderHeaderTopBlock(innerX, innerW, startY - 2, spec.colors.accent, true);

    // Inline metadata pill strip
    let stripY = startY - 2 - topBlockH - 10;
    const chipFontSize = 7.6;
    const chipH = chipFontSize + 6;
    let cx = innerX;
    for (const col of metaCols) {
      const chipText = `${col.label} : ${col.value}`;
      const cw = measureBadgePillWidth(chipText, fonts.bold, chipFontSize, 6);
      if (cx + cw > rightX && cx > innerX) {
        cx = innerX;
        stripY -= chipH + 5;
      }
      drawBadgePill(
        page,
        chipText,
        fonts.bold,
        chipFontSize,
        cx,
        stripY - chipH,
        spec.colors.subtleBg,
        spec.colors.ink,
        spec.colors.border,
        6,
        3,
      );
      cx += cw + 6;
    }

    const bottomY = stripY - chipH - 4;
    // Barre verticale 3.5pt couleur accent a gauche du masthead
    page.drawRectangle({
      x: leftX,
      y: bottomY,
      width: 3.5,
      height: startY - bottomY,
      color: toPdfRgb(spec.colors.accent),
    });

    // Filet fin inferieur
    const dividerY = bottomY - 10;
    page.drawLine({
      start: { x: leftX, y: dividerY },
      end: { x: rightX, y: dividerY },
      thickness: 0.75,
      color: toPdfRgb(spec.colors.border),
    });

    return dividerY - 14;
  }

  // ── PRESET 2 : OFFICIEL (Direction / Conseil) ──
  if (style.layout === 'officiel') {
    // Bandeau superieur 4pt plein accent + second filet fin
    page.drawRectangle({
      x: leftX,
      y: startY - 4,
      width: contentW,
      height: 4,
      color: toPdfRgb(spec.colors.accent),
    });
    page.drawLine({
      start: { x: leftX, y: startY - 6.5 },
      end: { x: rightX, y: startY - 6.5 },
      thickness: 0.75,
      color: toPdfRgb(spec.colors.accentBorder),
    });

    const headerTopY = startY - 16;
    const topBlockH = renderHeaderTopBlock(leftX, contentW, headerTopY, spec.colors.muted, true);
    const gridTopY = headerTopY - topBlockH - 10;
    const gridBottomY = drawFourColumnMetaGrid(page, spec, fonts, leftX, gridTopY, contentW, metaCols, {
      outerBorder: true,
      topBorderHex: spec.colors.borderStrong,
    });
    return gridBottomY - 16;
  }

  // ── PRESET 3 : MINIMAL (Epure suisse) ──
  if (style.layout === 'minimal') {
    let cy = startY;
    const logoDim = scaleLogoForHeader(logo, style.logoHeightPx, contentW * 0.28);
    if (logo && logoDim) {
      const lx =
        style.logoPosition === 'centre'
          ? leftX + (contentW - logoDim.width) / 2
          : style.logoPosition === 'droite'
            ? rightX - logoDim.width
            : leftX;
      page.drawImage(logo, { x: lx, y: cy - logoDim.height, width: logoDim.width, height: logoDim.height });
      cy -= logoDim.height + 8;
    }

    const topMeta = `${payload.tenantName.toUpperCase()} · ${payload.docCode} · v${payload.semver}`;
    const topMetaSafe = truncateTextToWidth(
      fonts.bold,
      topMeta,
      7.5,
      contentW - (showClass ? badgeW + 10 : 0),
    );
    page.drawText(topMetaSafe, {
      x: leftX,
      y: cy - 8,
      size: 7.5,
      font: fonts.bold,
      color: toPdfRgb(spec.colors.muted),
    });
    if (showClass) {
      drawBadgePill(
        page,
        classText,
        fonts.bold,
        badgeFontSize,
        rightX - badgeW,
        cy - badgeH + 2,
        spec.classification.bg,
        spec.classification.fg,
        spec.classification.border,
      );
    }
    cy -= Math.max(14, showClass ? badgeH + 3 : 14);
    page.drawLine({
      start: { x: leftX, y: cy },
      end: { x: rightX, y: cy },
      thickness: 0.5,
      color: toPdfRgb(spec.colors.border),
    });
    cy -= 10;

    const titleLines = layoutRichLines([{ text: payload.title, bold: true }], {
      maxWidth: contentW,
      baseSize: titleSize,
      defaultColorHex: spec.colors.ink,
      defaultBold: true,
      fonts,
      spec,
    });
    for (const ln of titleLines) {
      drawRichLine(pdf, page, ln, leftX, cy - titleSize * 0.85, contentW, 'left', true, spec);
      cy -= titleLineH;
    }
    cy -= 3;

    const subMeta = `${payload.docTypeLabel} · Propriétaire : ${payload.ownerName?.trim() || '-'} · Revue : ${formatReviewDateFr(payload.reviewDue)}`;
    page.drawText(truncateTextToWidth(fonts.regular, subMeta, 8.2, contentW), {
      x: leftX,
      y: cy - 8,
      size: 8.2,
      font: fonts.regular,
      color: toPdfRgb(spec.colors.muted),
    });
    cy -= 16;

    page.drawLine({
      start: { x: leftX, y: cy },
      end: { x: rightX, y: cy },
      thickness: 0.75,
      color: toPdfRgb(spec.colors.border),
    });
    return cy - 14;
  }

  // ── PRESET 4 : CLASSIQUE (ISO Officiel - defaut) ──
  const padX = 12;
  const padY = 10;
  const innerW = contentW - padX * 2;
  const topBlockH = renderHeaderTopBlock(leftX + padX, innerW, startY - padY, spec.colors.muted, false);
  const topBoxH = topBlockH + padY * 2;
  const topBoxBottomY = startY - topBoxH;

  // Boite blanche avec filet fin ISO
  page.drawRectangle({
    x: leftX,
    y: topBoxBottomY,
    width: contentW,
    height: topBoxH,
    color: toPdfRgb(spec.colors.white),
    borderColor: toPdfRgb(spec.colors.borderStrong),
    borderWidth: 0.75,
  });
  renderHeaderTopBlock(leftX + padX, innerW, startY - padY, spec.colors.muted, true);

  const gridBottomY = drawFourColumnMetaGrid(page, spec, fonts, leftX, topBoxBottomY, contentW, metaCols, {
    outerBorder: true,
    topBorderHex: spec.colors.border,
  });
  return gridBottomY - 16;
}

// ── Budget intelligent des largeurs de colonnes de tableau ───────────────

function computeTableColumnWidths(rows: readonly DocTableRow[], totalWidth: number): { colCount: number; widths: number[] } {
  const colCount = Math.max(
    1,
    ...rows.map((r) => r.cells.reduce((sum, c) => sum + Math.max(1, c.colspan ?? 1), 0)),
  );
  if (colCount === 1) return { colCount: 1, widths: [totalWidth] };

  const scores = new Array<number>(colCount).fill(8);
  for (const row of rows) {
    let colIdx = 0;
    for (const cell of row.cells) {
      const span = Math.max(1, cell.colspan ?? 1);
      const len = inlineRunsToPlainText(cell.runs).trim().length;
      if (span === 1 && colIdx < colCount) {
        scores[colIdx] = Math.max(scores[colIdx]!, Math.min(90, len + 4));
      }
      colIdx += span;
    }
  }

  // Poids amortis par racine carree pour eviter les colonnes trop etroites ou trop larges
  const weights = scores.map((s) => Math.sqrt(s));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const minColW = Math.min(totalWidth / colCount, Math.max(44, totalWidth / (colCount * 2.15)));
  const rawWidths = weights.map((w) => Math.max(minColW, (w / weightSum) * totalWidth));
  const rawSum = rawWidths.reduce((a, b) => a + b, 0);
  const widths = rawWidths.map((w) => (w / rawSum) * totalWidth);
  return { colCount, widths };
}

// ── Moteur principal d'export PDF vectoriel ──────────────────────────────

export async function generateDocumentPdfBuffer(payload: DocumentExportPayload): Promise<Buffer> {
  const spec = computeDocumentSpec(payload.style, payload.classification);
  const blocks = parseDocumentAst(payload.html);
  const { style } = payload;

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);

  const fonts = await embedDocumentFonts(pdf, spec);
  pdf.setTitle(sanitizePdfText(payload.title));
  pdf.setAuthor(sanitizePdfText(payload.tenantName));
  pdf.setSubject(
    sanitizePdfText(`${payload.docCode} v${payload.semver} - ${spec.classification.label}`),
  );
  pdf.setCreator(sanitizePdfText(payload.tenantName));
  pdf.setProducer('Toron Document Studio');

  // Logo entreprise embarque (PNG/JPEG, ignore proprement WebP ou donnees invalides)
  let embeddedLogo: PDFImage | null = null;
  if (style.showLogo && payload.tenantLogo) {
    const logoInfo = parseRasterDataUrl(payload.tenantLogo);
    if (logoInfo) {
      embeddedLogo =
        logoInfo.type === 'png'
          ? await pdf.embedPng(logoInfo.bytes).catch(() => null)
          : await pdf.embedJpg(logoInfo.bytes).catch(() => null);
    }
  }

  const pageW = spec.page.widthPt;
  const pageH = spec.page.heightPt;
  const leftX = spec.page.marginLeftPt;
  const rightX = pageW - spec.page.marginRightPt;
  const contentW = spec.page.contentWidthPt;
  const topContentY = pageH - spec.page.marginTopPt;
  const footerLineY = Math.max(24, spec.page.marginBottomPt * 0.52);
  const footerTextY = Math.max(13, footerLineY - 11);
  const minY = Math.max(spec.page.marginBottomPt, footerLineY + 14);

  const bodySize = spec.typography.bodyPt;
  const bodyLineH = bodySize * spec.typography.lineHeight;
  const tableSize = spec.typography.tablePt;
  const tableLineH = tableSize * 1.38;

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = topContentY;
  let pageStartY = topContentY;

  function drawWatermarkOnPage(targetPage: PDFPage): void {
    const wm = style.watermarkText.trim().toUpperCase();
    if (!wm) return;
    const safeWm = sanitizePdfText(wm, fonts.bold);
    const wmSize = Math.min(54, Math.max(30, contentW / Math.max(6, safeWm.length * 0.62)));
    const textW = measureText(fonts.bold, safeWm, wmSize);
    const angleRad = (35 * Math.PI) / 180;
    const cx = pageW / 2 - (textW / 2) * Math.cos(angleRad);
    const cy = pageH / 2 - (textW / 2) * Math.sin(angleRad);
    targetPage.drawText(safeWm, {
      x: cx,
      y: cy,
      size: wmSize,
      font: fonts.bold,
      color: toPdfRgb(spec.colors.ink),
      opacity: 0.07,
      rotate: degrees(35),
    });
  }

  function drawRunningHeader(targetPage: PDFPage): void {
    const headerBaselineY = pageH - Math.min(24, spec.page.marginTopPt * 0.52);
    const ruleY = headerBaselineY - 6;
    const classText = spec.classification.label.toUpperCase();
    const badgeW = style.showClassificationBanner ? measureBadgePillWidth(classText, fonts.bold, 6.8, 5) : 0;
    const leftLabel = truncateTextToWidth(
      fonts.regular,
      `${payload.tenantName} · ${payload.docCode} v${payload.semver}`,
      spec.typography.metaPt,
      contentW - (badgeW ? badgeW + 12 : 0),
    );
    targetPage.drawText(leftLabel, {
      x: leftX,
      y: headerBaselineY,
      size: spec.typography.metaPt,
      font: fonts.regular,
      color: toPdfRgb(spec.colors.muted),
    });
    if (style.showClassificationBanner) {
      drawBadgePill(
        targetPage,
        classText,
        fonts.bold,
        6.8,
        rightX - badgeW,
        headerBaselineY - 2.5,
        spec.classification.bg,
        spec.classification.fg,
        spec.classification.border,
        5,
        2,
      );
    }
    targetPage.drawLine({
      start: { x: leftX, y: ruleY },
      end: { x: rightX, y: ruleY },
      thickness: 0.5,
      color: toPdfRgb(spec.colors.border),
    });
  }

  function addPage(isFirst: boolean): void {
    page = pdf.addPage([pageW, pageH]);
    pages.push(page);
    drawWatermarkOnPage(page);

    if (isFirst) {
      y = drawPageOneMasthead(pdf, page, payload, spec, fonts, embeddedLogo, topContentY);
      pageStartY = y;
    } else {
      drawRunningHeader(page);
      y = topContentY;
      pageStartY = y;
    }
  }

  function ensureSpace(neededHeight: number): void {
    if (y - neededHeight < minY && y < pageStartY - 1) {
      addPage(false);
    }
  }

  addPage(true);

  // ── Rendu sequentiel de l'AST documentaire ──

  for (const block of blocks) {
    await renderBlock(block);
  }

  async function renderBlock(block: DocBlock): Promise<void> {
    switch (block.type) {
      case 'pageBreak': {
        addPage(false);
        return;
      }

      case 'hr': {
        ensureSpace(18);
        y -= 8;
        page.drawLine({
          start: { x: leftX, y },
          end: { x: rightX, y },
          thickness: 0.75,
          color: toPdfRgb(spec.colors.border),
        });
        y -= 10;
        return;
      }

      case 'heading': {
        const sizeMap = {
          1: spec.typography.h1Pt,
          2: spec.typography.h2Pt,
          3: spec.typography.h3Pt,
          4: spec.typography.h4Pt,
        } as const;
        const size = sizeMap[block.level];
        const lineH = size * 1.28;
        const isModerneH2 = block.level === 2 && spec.preset.h2Style === 'left_accent_bar';
        const indentX = isModerneH2 ? 10 : 0;
        const headingColor =
          block.level === 1
            ? spec.colors.accent
            : block.level === 2
              ? spec.preset.h2Style === 'left_accent_bar' || spec.preset.h2Style === 'subtle_spacing'
                ? spec.colors.ink
                : spec.colors.accent
              : block.level === 3
                ? spec.colors.ink
                : spec.colors.secondary;

        const lines = layoutRichLines(block.runs, {
          maxWidth: contentW - indentX,
          baseSize: size,
          defaultColorHex: headingColor,
          defaultBold: true,
          fonts,
          spec,
        });

        const spaceBefore = y < pageStartY - 2 ? (block.level === 1 ? 14 : block.level === 2 ? 13 : 10) : 0;
        const headingBlockH = spaceBefore + lines.length * lineH + 6;
        // Keep-with-next : ne jamais laisser un titre orphelin en bas de page
        ensureSpace(headingBlockH + bodyLineH * 2);

        const actualBefore = y < pageStartY - 2 ? spaceBefore : 0;
        y -= actualBefore;
        const headingTopY = y;

        lines.forEach((ln, idx) => {
          const baselineY = y - size * 0.85;
          drawRichLine(
            pdf,
            page,
            ln,
            leftX + indentX,
            baselineY,
            contentW - indentX,
            block.align,
            idx === lines.length - 1,
            spec,
          );
          y -= lineH;
        });

        if (block.level === 2) {
          if (spec.preset.h2Style === 'left_accent_bar') {
            page.drawRectangle({
              x: leftX,
              y: y + 3,
              width: 3,
              height: Math.max(size, headingTopY - (y + 3)),
              color: toPdfRgb(spec.colors.accent),
            });
          } else if (spec.preset.h2Style === 'underline_rule') {
            page.drawLine({
              start: { x: leftX, y: y + 2 },
              end: { x: rightX, y: y + 2 },
              thickness: 0.75,
              color: toPdfRgb(spec.colors.accentBorder),
            });
            y -= 3;
          } else if (spec.preset.h2Style === 'double_rule') {
            page.drawLine({
              start: { x: leftX, y: y + 3 },
              end: { x: rightX, y: y + 3 },
              thickness: 1,
              color: toPdfRgb(spec.colors.accent),
            });
            page.drawLine({
              start: { x: leftX, y: y + 0.5 },
              end: { x: rightX, y: y + 0.5 },
              thickness: 0.5,
              color: toPdfRgb(spec.colors.borderStrong),
            });
            y -= 4;
          }
        }
        y -= 4;
        return;
      }

      case 'paragraph': {
        const lines = layoutRichLines(block.runs, {
          maxWidth: contentW,
          baseSize: bodySize,
          defaultColorHex: spec.colors.ink,
          fonts,
          spec,
        });
        lines.forEach((ln, idx) => {
          ensureSpace(bodyLineH);
          drawRichLine(
            pdf,
            page,
            ln,
            leftX,
            y - bodySize * 0.85,
            contentW,
            block.align,
            idx === lines.length - 1,
            spec,
          );
          y -= bodyLineH;
        });
        y -= 5;
        return;
      }

      case 'callout': {
        const tone = spec.callouts[block.tone];
        const title = block.title?.trim() || tone.label;
        const padTop = 9;
        const padBottom = 9;
        const padLeft = 14;
        const padRight = 12;
        const innerW = contentW - padLeft - padRight;

        const titleLines = layoutRichLines([{ text: title, bold: true }], {
          maxWidth: innerW,
          baseSize: bodySize,
          defaultColorHex: tone.titleColor,
          defaultBold: true,
          fonts,
          spec,
        });
        const paraLayouts = block.paragraphs.map((runs) =>
          layoutRichLines(runs, {
            maxWidth: innerW,
            baseSize: bodySize * 0.96,
            defaultColorHex: spec.colors.ink,
            fonts,
            spec,
          }),
        );

        const titleH = titleLines.length * (bodySize * 1.32);
        const calloutLineH = bodySize * 0.96 * spec.typography.lineHeight;
        const parasH = paraLayouts.reduce(
          (sum, ls, idx) => sum + ls.length * calloutLineH + (idx > 0 ? 4 : 0),
          0,
        );
        const boxH = padTop + titleH + (paraLayouts.length > 0 ? 3 + parasH : 0) + padBottom;

        ensureSpace(boxH + 4);
        const boxBottomY = y - boxH;
        const subtleBorder = blendHexWithWhite(tone.border, 0.24);

        page.drawRectangle({
          x: leftX,
          y: boxBottomY,
          width: contentW,
          height: boxH,
          color: toPdfRgb(tone.bg),
          borderColor: toPdfRgb(subtleBorder),
          borderWidth: 0.6,
        });
        page.drawRectangle({
          x: leftX,
          y: boxBottomY,
          width: 3,
          height: boxH,
          color: toPdfRgb(tone.border),
        });

        let cy = y - padTop;
        for (const ln of titleLines) {
          drawRichLine(pdf, page, ln, leftX + padLeft, cy - bodySize * 0.85, innerW, 'left', true, spec);
          cy -= bodySize * 1.32;
        }
        cy -= 3;
        paraLayouts.forEach((ls, pIdx) => {
          if (pIdx > 0) cy -= 4;
          ls.forEach((ln, lIdx) => {
            drawRichLine(
              pdf,
              page,
              ln,
              leftX + padLeft,
              cy - bodySize * 0.96 * 0.85,
              innerW,
              'left',
              lIdx === ls.length - 1,
              spec,
            );
            cy -= calloutLineH;
          });
        });

        y = boxBottomY - 8;
        return;
      }

      case 'blockquote': {
        const padLeft = 14;
        const padRight = 10;
        const padY = 8;
        const innerW = contentW - padLeft - padRight;
        const qSize = bodySize * 0.96;
        const qLineH = qSize * spec.typography.lineHeight;
        const paraLayouts = block.paragraphs.map((runs) =>
          layoutRichLines(runs, {
            maxWidth: innerW,
            baseSize: qSize,
            defaultColorHex: spec.colors.secondary,
            defaultItalic: true,
            fonts,
            spec,
          }),
        );
        const totalLines = paraLayouts.reduce((sum, ls) => sum + ls.length, 0);
        const boxH = padY * 2 + totalLines * qLineH + Math.max(0, paraLayouts.length - 1) * 4;

        ensureSpace(boxH + 4);
        const boxBottomY = y - boxH;
        page.drawRectangle({
          x: leftX,
          y: boxBottomY,
          width: contentW,
          height: boxH,
          color: toPdfRgb(spec.colors.subtleBg),
        });
        page.drawRectangle({
          x: leftX,
          y: boxBottomY,
          width: 2.5,
          height: boxH,
          color: toPdfRgb(spec.colors.accentBorder),
        });

        let cy = y - padY;
        paraLayouts.forEach((ls, pIdx) => {
          if (pIdx > 0) cy -= 4;
          ls.forEach((ln, lIdx) => {
            drawRichLine(
              pdf,
              page,
              ln,
              leftX + padLeft,
              cy - qSize * 0.85,
              innerW,
              'left',
              lIdx === ls.length - 1,
              spec,
            );
            cy -= qLineH;
          });
        });
        y = boxBottomY - 8;
        return;
      }

      case 'list': {
        const indentX = block.kind === 'ordered' ? 22 : 18;
        const itemMaxW = contentW - indentX;

        block.items.forEach((item, idx) => {
          const lines = layoutRichLines(item.runs, {
            maxWidth: itemMaxW,
            baseSize: bodySize,
            defaultColorHex:
              block.kind === 'task' && item.checked ? spec.colors.secondary : spec.colors.ink,
            fonts,
            spec,
          });

          lines.forEach((ln, lIdx) => {
            ensureSpace(bodyLineH);
            const baselineY = y - bodySize * 0.85;
            if (lIdx === 0) {
              if (block.kind === 'task') {
                const boxSize = 8.5;
                const bx = leftX + 2;
                const by = baselineY - 1;
                if (item.checked) {
                  page.drawRectangle({
                    x: bx,
                    y: by,
                    width: boxSize,
                    height: boxSize,
                    color: toPdfRgb(spec.colors.accent),
                    borderColor: toPdfRgb(spec.colors.accent),
                    borderWidth: 0.75,
                  });
                  // Coche vectorielle nette dans la case
                  page.drawLine({
                    start: { x: bx + 2, y: by + 4.3 },
                    end: { x: bx + 3.8, y: by + 2.2 },
                    thickness: 1.2,
                    color: toPdfRgb('#FFFFFF'),
                  });
                  page.drawLine({
                    start: { x: bx + 3.8, y: by + 2.2 },
                    end: { x: bx + 6.8, y: by + 6.4 },
                    thickness: 1.2,
                    color: toPdfRgb('#FFFFFF'),
                  });
                } else {
                  page.drawRectangle({
                    x: bx,
                    y: by,
                    width: boxSize,
                    height: boxSize,
                    color: toPdfRgb('#FFFFFF'),
                    borderColor: toPdfRgb('#94A3B8'),
                    borderWidth: 0.9,
                  });
                }
              } else if (block.kind === 'ordered') {
                page.drawText(`${idx + 1}.`, {
                  x: leftX + 2,
                  y: baselineY,
                  size: bodySize,
                  font: fonts.bold,
                  color: toPdfRgb(spec.colors.accent),
                });
              } else {
                page.drawText('\u2022', {
                  x: leftX + 5,
                  y: baselineY,
                  size: bodySize * 1.05,
                  font: fonts.bold,
                  color: toPdfRgb(spec.colors.accent),
                });
              }
            }
            drawRichLine(
              pdf,
              page,
              ln,
              leftX + indentX,
              baselineY,
              itemMaxW,
              'left',
              lIdx === lines.length - 1,
              spec,
            );
            y -= bodyLineH;
          });
          y -= 2;
        });
        y -= 4;
        return;
      }

      case 'table': {
        if (block.rows.length === 0) return;
        const { colCount, widths } = computeTableColumnWidths(block.rows, contentW);
        const padX = 8;
        const padY = 6;

        const headerFillMode = spec.preset.tableHeaderFill;
        const headerBgHex =
          headerFillMode === 'accent_solid'
            ? spec.colors.accent
            : headerFillMode === 'neutral_slate'
              ? '#F1F5F9'
              : headerFillMode === 'hairline_only'
                ? '#FFFFFF'
                : spec.colors.softAccentTint;
        const headerFgHex =
          headerFillMode === 'accent_solid'
            ? isLightHex(spec.colors.accent)
              ? spec.colors.ink
              : '#FFFFFF'
            : headerFillMode === 'neutral_slate'
              ? spec.colors.ink
              : headerFillMode === 'hairline_only'
                ? spec.colors.secondary
                : spec.colors.accent;
        const headerBottomRuleHex =
          headerFillMode === 'accent_solid'
            ? spec.colors.accent
            : headerFillMode === 'soft_tint'
              ? spec.colors.accentBorder
              : spec.colors.borderStrong;

        interface PreparedRow {
          row: DocTableRow;
          rowH: number;
          cells: {
            x: number;
            w: number;
            align?: DocAlign;
            bgHex?: string;
            lines: RichLine[];
          }[];
        }

        const prepareRow = (row: DocTableRow): PreparedRow => {
          const preparedCells: PreparedRow['cells'] = [];
          let colIdx = 0;
          let maxLines = 1;

          for (const cell of row.cells) {
            if (colIdx >= colCount) break;
            const span = Math.min(Math.max(1, cell.colspan ?? 1), colCount - colIdx);
            let cellW = 0;
            let cellX = leftX;
            for (let k = 0; k < colIdx; k += 1) cellX += widths[k]!;
            for (let k = colIdx; k < colIdx + span; k += 1) cellW += widths[k]!;

            const cellLines = layoutRichLines(cell.runs, {
              maxWidth: Math.max(18, cellW - padX * 2),
              baseSize: tableSize,
              defaultColorHex: row.isHeader ? headerFgHex : spec.colors.ink,
              defaultBold: row.isHeader,
              fonts,
              spec,
            });
            maxLines = Math.max(maxLines, cellLines.length);
            preparedCells.push({
              x: cellX,
              w: cellW,
              align: cell.align,
              bgHex: row.isHeader ? headerBgHex : cell.bg,
              lines: cellLines,
            });
            colIdx += span;
          }

          return {
            row,
            rowH: maxLines * tableLineH + padY * 2,
            cells: preparedCells,
          };
        };

        const preparedRows = block.rows.map(prepareRow);
        const leadingHeaders: PreparedRow[] = [];
        for (const pr of preparedRows) {
          if (pr.row.isHeader) leadingHeaders.push(pr);
          else break;
        }

        const drawPreparedRow = (pr: PreparedRow): void => {
          const rowBottomY = y - pr.rowH;
          if (pr.row.isHeader && headerBgHex !== '#FFFFFF') {
            page.drawRectangle({
              x: leftX,
              y: rowBottomY,
              width: contentW,
              height: pr.rowH,
              color: toPdfRgb(headerBgHex),
            });
          }

          for (const c of pr.cells) {
            if (!pr.row.isHeader && c.bgHex) {
              page.drawRectangle({
                x: c.x,
                y: rowBottomY,
                width: c.w,
                height: pr.rowH,
                color: toPdfRgb(c.bgHex),
              });
            }
            let cy = y - padY;
            c.lines.forEach((ln, idx) => {
              drawRichLine(
                pdf,
                page,
                ln,
                c.x + padX,
                cy - tableSize * 0.85,
                Math.max(18, c.w - padX * 2),
                c.align,
                idx === c.lines.length - 1,
                spec,
              );
              cy -= tableLineH;
            });
          }

          // Filets horizontaux propres (zero grille noire lourde)
          page.drawLine({
            start: { x: leftX, y: rowBottomY },
            end: { x: rightX, y: rowBottomY },
            thickness: pr.row.isHeader ? 1 : 0.5,
            color: toPdfRgb(pr.row.isHeader ? headerBottomRuleHex : spec.colors.border),
          });
          y = rowBottomY;
        };

        // Evite un en-tete de tableau orphelin sans sa premiere ligne de donnees
        if (leadingHeaders.length > 0 && preparedRows.length > leadingHeaders.length) {
          const headersH = leadingHeaders.reduce((s, r) => s + r.rowH, 0);
          const firstBodyH = preparedRows[leadingHeaders.length]!.rowH;
          ensureSpace(headersH + firstBodyH);
        }

        for (let rIdx = 0; rIdx < preparedRows.length; rIdx += 1) {
          const pr = preparedRows[rIdx]!;
          if (y - pr.rowH < minY && y < pageStartY - 1) {
            addPage(false);
            if (!pr.row.isHeader && leadingHeaders.length > 0) {
              for (const hdr of leadingHeaders) {
                drawPreparedRow(hdr);
              }
            }
          }
          drawPreparedRow(pr);
        }

        y -= 10;
        return;
      }

      case 'codeBlock': {
        const codeSize = Math.max(7.5, bodySize * 0.84);
        const codeLineH = codeSize * 1.42;
        const padX = 10;
        const padY = 8;
        const innerW = contentW - padX * 2;
        const rawLines = sanitizePdfText(block.code, fonts.monoRegular).split('\n');
        const wrapped: string[] = [];

        for (const rawLn of rawLines) {
          if (!rawLn) {
            wrapped.push('');
            continue;
          }
          if (measureText(fonts.monoRegular, rawLn, codeSize) <= innerW) {
            wrapped.push(rawLn);
          } else {
            wrapped.push(...splitLongWord(rawLn, fonts.monoRegular, codeSize, innerW));
          }
        }

        const headerBarH = block.language ? 16 : 0;
        const totalH = headerBarH + padY * 2 + wrapped.length * codeLineH;

        // Si le bloc tient sur une page, on le garde entier ; sinon on le decoupe proprement par tranches
        if (totalH <= pageStartY - minY) {
          ensureSpace(totalH + 4);
          const bottomY = y - totalH;
          page.drawRectangle({
            x: leftX,
            y: bottomY,
            width: contentW,
            height: totalH,
            color: toPdfRgb(spec.colors.codeBg),
            borderColor: toPdfRgb(spec.colors.border),
            borderWidth: 0.6,
          });
          let cy = y;
          if (block.language) {
            page.drawRectangle({
              x: leftX,
              y: cy - headerBarH,
              width: contentW,
              height: headerBarH,
              color: toPdfRgb(spec.colors.subtleBg),
              borderColor: toPdfRgb(spec.colors.border),
              borderWidth: 0.5,
            });
            page.drawText(sanitizePdfText(block.language.toUpperCase(), fonts.monoBold), {
              x: leftX + padX,
              y: cy - headerBarH + 5,
              size: 7,
              font: fonts.monoBold,
              color: toPdfRgb(spec.colors.muted),
            });
            cy -= headerBarH;
          }
          cy -= padY;
          for (const ln of wrapped) {
            if (ln) {
              page.drawText(ln, {
                x: leftX + padX,
                y: cy - codeSize * 0.85,
                size: codeSize,
                font: fonts.monoRegular,
                color: toPdfRgb(spec.colors.ink),
              });
            }
            cy -= codeLineH;
          }
          y = bottomY - 8;
        } else {
          for (const ln of wrapped) {
            ensureSpace(codeLineH + 4);
            page.drawRectangle({
              x: leftX,
              y: y - codeLineH,
              width: contentW,
              height: codeLineH,
              color: toPdfRgb(spec.colors.codeBg),
            });
            if (ln) {
              page.drawText(ln, {
                x: leftX + padX,
                y: y - codeSize * 0.85,
                size: codeSize,
                font: fonts.monoRegular,
                color: toPdfRgb(spec.colors.ink),
              });
            }
            y -= codeLineH;
          }
          y -= 8;
        }
        return;
      }

      case 'image': {
        const info = parseRasterDataUrl(block.src);
        if (!info) return;
        const img =
          info.type === 'png'
            ? await pdf.embedPng(info.bytes).catch(() => null)
            : await pdf.embedJpg(info.bytes).catch(() => null);
        if (!img) return;

        const maxImgW = contentW;
        const maxImgH = Math.min(280, spec.page.contentHeightPt * 0.45);
        const scale = Math.min(1, maxImgW / Math.max(1, img.width), maxImgH / Math.max(1, img.height));
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        const captionH = block.alt ? 14 : 0;

        ensureSpace(drawH + captionH + 10);
        const imgX = leftX + (contentW - drawW) / 2;
        const imgY = y - drawH;
        page.drawImage(img, { x: imgX, y: imgY, width: drawW, height: drawH });
        y = imgY - 4;

        if (block.alt) {
          const cap = truncateTextToWidth(fonts.italic, block.alt, spec.typography.metaPt, contentW);
          const capW = measureText(fonts.italic, cap, spec.typography.metaPt);
          page.drawText(cap, {
            x: leftX + (contentW - capW) / 2,
            y: y - spec.typography.metaPt,
            size: spec.typography.metaPt,
            font: fonts.italic,
            color: toPdfRgb(spec.colors.muted),
          });
          y -= captionH;
        }
        y -= 8;
        return;
      }
    }
  }

  // ── Pied de page uniforme sur TOUTES les pages ─────────────────────────
  const totalPages = pages.length;
  const effectiveFooter = resolveEffectiveFooter(payload);
  const footerLeftRaw = payload.tenantLegalMention?.trim()
    ? `${effectiveFooter} · ${payload.tenantLegalMention.trim()}`
    : effectiveFooter;
  const sha = shortSha256(payload.bodySha256);
  const footerSize = spec.typography.footerPt;

  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: leftX, y: footerLineY },
      end: { x: rightX, y: footerLineY },
      thickness: 0.5,
      color: toPdfRgb(spec.colors.border),
    });

    const rightParts: string[] = [];
    if (sha) rightParts.push(sha);
    if (style.showPageNumbers) rightParts.push(`Page ${idx + 1} / ${totalPages}`);
    const rightText = rightParts.join(' · ');
    const rightW = rightText ? measureText(fonts.bold, rightText, footerSize) : 0;

    if (rightText) {
      p.drawText(rightText, {
        x: rightX - rightW,
        y: footerTextY,
        size: footerSize,
        font: fonts.bold,
        color: toPdfRgb(spec.colors.muted),
      });
    }

    const leftMaxW = Math.max(60, contentW - rightW - 14);
    const leftText = truncateTextToWidth(fonts.regular, footerLeftRaw, footerSize, leftMaxW);
    p.drawText(leftText, {
      x: leftX,
      y: footerTextY,
      size: footerSize,
      font: fonts.regular,
      color: toPdfRgb(spec.colors.muted),
    });
  });

  const saved = await pdf.save();
  return Buffer.from(saved);
}
