import 'server-only';

import {
  computeDocumentSpec,
  inlineRunsToPlainText,
  ptToHalfPt,
  stripHexHash,
  parseDocumentAst,
  type DocAlign,
  type DocBlock,
  type DocTableRow,
  type DocumentDesignSpec,
  type DocumentStyleConfig,
  type InlineRun,
} from '@toron/core';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  TabStopType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  type IBorderOptions,
  type ParagraphChild,
} from 'docx';

import {
  formatReviewDateFr,
  isLightHex,
  parseRasterDataUrl,
  resolveEffectiveFooter,
  shortSha256,
  type DocumentExportPayload,
  type RasterImageInfo,
} from './document-print-html';

// ── Utilitaires typographiques & conversions OOXML ───────────────────────

const NO_BORDER: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: 'auto' };

function resolveDocxFontFamily(fontPreset: DocumentStyleConfig['fontFamily']): string {
  if (fontPreset === 'serif') return 'IBM Plex Serif';
  if (fontPreset === 'mono') return 'IBM Plex Mono';
  return 'IBM Plex Sans';
}

function mapAlignment(align: DocAlign | undefined): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

function mapLogoAlignment(pos: DocumentStyleConfig['logoPosition']): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (pos === 'centre') return AlignmentType.CENTER;
  if (pos === 'droite') return AlignmentType.RIGHT;
  return AlignmentType.LEFT;
}

function scaleRasterPx(img: RasterImageInfo, maxWidthPx: number, maxHeightPx: number): { width: number; height: number } {
  const aspect = img.width / Math.max(1, img.height);
  let height = Math.min(maxHeightPx, img.height);
  let width = height * aspect;
  if (width > maxWidthPx) {
    width = maxWidthPx;
    height = width / aspect;
  }
  return {
    width: Math.max(12, Math.round(width)),
    height: Math.max(12, Math.round(height)),
  };
}

function scaleLogoPx(img: RasterImageInfo, targetHeightPx: number, maxWidthPx = 190): { width: number; height: number } {
  const clampedH = Math.min(64, Math.max(20, targetHeightPx));
  const aspect = img.width / Math.max(1, img.height);
  let height = clampedH;
  let width = height * aspect;
  if (width > maxWidthPx) {
    width = maxWidthPx;
    height = width / aspect;
  }
  return {
    width: Math.max(16, Math.round(width)),
    height: Math.max(16, Math.round(height)),
  };
}

function buildLogoImageRun(logo: RasterImageInfo, targetHeightPx: number): ImageRun {
  const dims = scaleLogoPx(logo, targetHeightPx);
  return new ImageRun({
    data: Buffer.from(logo.bytes),
    type: logo.type,
    transformation: { width: dims.width, height: dims.height },
  });
}

// ── Construction des runs inline riches (gras, italique, code, lien...) ──

interface InlineRenderOpts {
  basePt: number;
  fontFamily: string;
  defaultColorHex: string;
  defaultBold?: boolean;
  defaultItalic?: boolean;
  spec: DocumentDesignSpec;
}

function buildInlineChildren(runs: readonly InlineRun[], opts: InlineRenderOpts): ParagraphChild[] {
  const out: ParagraphChild[] = [];

  for (const run of runs) {
    if (!run.text) continue;
    const isExternalLink = Boolean(run.href && /^(?:https?:\/\/|mailto:)/i.test(run.href));
    const colorHex = stripHexHash(
      run.color ?? (run.href ? opts.spec.colors.accent : opts.defaultColorHex),
    );
    const sizeHalfPt = ptToHalfPt(
      run.sub || run.sup
        ? opts.basePt * 0.85
        : run.code
          ? opts.basePt * 0.9
          : opts.basePt,
    );
    const font = run.code ? 'IBM Plex Mono' : opts.fontFamily;
    const shading = run.code
      ? { type: ShadingType.CLEAR, fill: stripHexHash(opts.spec.colors.codeBg), color: 'auto' }
      : run.highlight
        ? { type: ShadingType.CLEAR, fill: stripHexHash(run.highlight), color: 'auto' }
        : undefined;

    const lines = run.text.split('\n');
    const makeRun = (text: string, addBreak: boolean) =>
      new TextRun({
        text,
        break: addBreak ? 1 : undefined,
        bold: Boolean(run.bold || opts.defaultBold),
        italics: Boolean(run.italic || opts.defaultItalic),
        underline: run.underline || run.href ? {} : undefined,
        strike: Boolean(run.strike),
        subScript: Boolean(run.sub),
        superScript: Boolean(run.sup),
        font,
        size: sizeHalfPt,
        color: colorHex,
        shading,
      });

    if (isExternalLink && run.href) {
      out.push(
        new ExternalHyperlink({
          link: run.href,
          children: lines.map((ln, idx) => makeRun(ln, idx > 0)),
        }),
      );
    } else {
      lines.forEach((ln, idx) => {
        out.push(makeRun(ln, idx > 0));
      });
    }
  }

  return out;
}

// ── Cartouche / Masthead Page 1 (4 presets visuels) ──────────────────────

function buildClassificationRun(spec: DocumentDesignSpec, fontFamily: string): TextRun {
  return new TextRun({
    text: `  ${spec.classification.label.toUpperCase()}  `,
    bold: true,
    size: ptToHalfPt(7.5),
    font: fontFamily,
    color: stripHexHash(spec.classification.fg),
    shading: {
      type: ShadingType.CLEAR,
      fill: stripHexHash(spec.classification.bg),
      color: 'auto',
    },
  });
}

function buildFourColMetaRows(
  cols: readonly { label: string; value: string }[],
  spec: DocumentDesignSpec,
  fontFamily: string,
  borderHex: string,
): TableRow[] {
  const subtleBg = stripHexHash(spec.colors.subtleBg);
  const mutedHex = stripHexHash(spec.colors.muted);
  const inkHex = stripHexHash(spec.colors.ink);
  const bHex = stripHexHash(borderHex);

  const labelRow = new TableRow({
    cantSplit: true,
    children: cols.map(
      (c, idx) =>
        new TableCell({
          width: { size: 25, type: WidthType.PERCENTAGE },
          shading: { type: ShadingType.CLEAR, fill: subtleBg, color: 'auto' },
          margins: { top: 60, bottom: 50, left: 110, right: 110 },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: bHex },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: stripHexHash(spec.colors.border) },
            left: idx === 0 ? { style: BorderStyle.SINGLE, size: 6, color: bHex } : { style: BorderStyle.SINGLE, size: 4, color: stripHexHash(spec.colors.border) },
            right: idx === cols.length - 1 ? { style: BorderStyle.SINGLE, size: 6, color: bHex } : { style: BorderStyle.SINGLE, size: 4, color: stripHexHash(spec.colors.border) },
          },
          children: [
            new Paragraph({
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: c.label,
                  bold: true,
                  size: ptToHalfPt(7),
                  font: fontFamily,
                  color: mutedHex,
                }),
              ],
            }),
          ],
        }),
    ),
  });

  const valueRow = new TableRow({
    cantSplit: true,
    children: cols.map(
      (c, idx) =>
        new TableCell({
          width: { size: 25, type: WidthType.PERCENTAGE },
          shading: { type: ShadingType.CLEAR, fill: 'FFFFFF', color: 'auto' },
          margins: { top: 70, bottom: 80, left: 110, right: 110 },
          borders: {
            top: NO_BORDER,
            bottom: { style: BorderStyle.SINGLE, size: 6, color: bHex },
            left: idx === 0 ? { style: BorderStyle.SINGLE, size: 6, color: bHex } : { style: BorderStyle.SINGLE, size: 4, color: stripHexHash(spec.colors.border) },
            right: idx === cols.length - 1 ? { style: BorderStyle.SINGLE, size: 6, color: bHex } : { style: BorderStyle.SINGLE, size: 4, color: stripHexHash(spec.colors.border) },
          },
          children: [
            new Paragraph({
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: c.value,
                  bold: true,
                  size: ptToHalfPt(8.5),
                  font: fontFamily,
                  color: inkHex,
                }),
              ],
            }),
          ],
        }),
    ),
  });

  return [labelRow, valueRow];
}

function buildMastheadBlocks(
  payload: DocumentExportPayload,
  spec: DocumentDesignSpec,
  fontFamily: string,
  logo: RasterImageInfo | null,
  contentWidthTwips: number,
): (Paragraph | Table)[] {
  const { style } = payload;
  if (!style.showCartouche) return [];

  const kicker = (style.headerNote.trim() || `${payload.tenantName} · ${payload.docTypeLabel}`).toUpperCase();
  const owner = payload.ownerName?.trim() || '-';
  const review = formatReviewDateFr(payload.reviewDue);
  const metaCols = [
    { label: 'RÉFÉRENCE', value: payload.docCode },
    { label: 'VERSION', value: `v${payload.semver}` },
    { label: 'PROPRIÉTAIRE', value: owner },
    { label: 'PROCHAINE REVUE', value: review },
  ];

  const accentHex = stripHexHash(spec.colors.accent);
  const inkHex = stripHexHash(spec.colors.ink);
  const mutedHex = stripHexHash(spec.colors.muted);
  const borderHex = stripHexHash(spec.colors.border);
  const borderStrongHex = stripHexHash(spec.colors.borderStrong);
  const titleHalfPt = ptToHalfPt(spec.typography.docTitlePt);
  const kickerHalfPt = ptToHalfPt(spec.typography.metaPt);
  const logoAlign = mapLogoAlignment(style.logoPosition);

  const buildTopParagraphs = (kickerColorHex: string): Paragraph[] => {
    const out: Paragraph[] = [];
    if (logo) {
      out.push(
        new Paragraph({
          alignment: logoAlign,
          spacing: { before: 0, after: 90 },
          children: [buildLogoImageRun(logo, style.logoHeightPx)],
        }),
      );
    }
    const kickerChildren: ParagraphChild[] = [
      new TextRun({
        text: kicker,
        bold: true,
        size: kickerHalfPt,
        font: fontFamily,
        color: kickerColorHex,
      }),
    ];
    if (style.showClassificationBanner) {
      kickerChildren.push(new TextRun({ text: '   ', size: kickerHalfPt, font: fontFamily }));
      kickerChildren.push(buildClassificationRun(spec, fontFamily));
    }
    out.push(
      new Paragraph({
        alignment: style.logoPosition === 'centre' ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { before: 0, after: 70 },
        children: kickerChildren,
      }),
      new Paragraph({
        alignment: style.logoPosition === 'centre' ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { before: 0, after: 60 },
        children: [
          new TextRun({
            text: payload.title,
            bold: true,
            size: titleHalfPt,
            font: fontFamily,
            color: inkHex,
          }),
        ],
      }),
    );
    return out;
  };

  // ── PRESET : MODERNE (Barre verticale gauche 3.5pt + puces inline) ──
  if (style.layout === 'moderne') {
    const chipRuns: ParagraphChild[] = [];
    metaCols.forEach((m, idx) => {
      if (idx > 0) chipRuns.push(new TextRun({ text: '   ', size: ptToHalfPt(8), font: fontFamily }));
      chipRuns.push(
        new TextRun({
          text: ` ${m.label} : `,
          bold: true,
          size: ptToHalfPt(7.5),
          font: fontFamily,
          color: mutedHex,
          shading: { type: ShadingType.CLEAR, fill: stripHexHash(spec.colors.subtleBg), color: 'auto' },
        }),
        new TextRun({
          text: `${m.value} `,
          bold: true,
          size: ptToHalfPt(8),
          font: fontFamily,
          color: inkHex,
          shading: { type: ShadingType.CLEAR, fill: stripHexHash(spec.colors.subtleBg), color: 'auto' },
        }),
      );
    });

    const mastheadTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 100, type: WidthType.PERCENTAGE },
              margins: { top: 60, bottom: 80, left: 200, right: 60 },
              borders: {
                top: NO_BORDER,
                right: NO_BORDER,
                bottom: NO_BORDER,
                left: { style: BorderStyle.SINGLE, size: 28, color: accentHex },
              },
              children: [
                ...buildTopParagraphs(accentHex),
                new Paragraph({
                  spacing: { before: 80, after: 0 },
                  children: chipRuns,
                }),
              ],
            }),
          ],
        }),
      ],
    });

    return [
      mastheadTable,
      new Paragraph({
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: borderHex } },
        spacing: { before: 80, after: 220 },
      }),
    ];
  }

  // ── PRESET : OFFICIEL (Bandeau superieur 4pt + table formelle) ──
  if (style.layout === 'officiel') {
    const topCell = new TableCell({
      columnSpan: 4,
      width: { size: 100, type: WidthType.PERCENTAGE },
      shading: { type: ShadingType.CLEAR, fill: 'FFFFFF', color: 'auto' },
      margins: { top: 150, bottom: 130, left: 100, right: 100 },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 32, color: accentHex },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: borderStrongHex },
        left: NO_BORDER,
        right: NO_BORDER,
      },
      children: buildTopParagraphs(mutedHex),
    });

    return [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: [
          new TableRow({ cantSplit: true, children: [topCell] }),
          ...buildFourColMetaRows(metaCols, spec, fontFamily, spec.colors.borderStrong),
        ],
      }),
      new Paragraph({ spacing: { before: 0, after: 220 } }),
    ];
  }

  // ── PRESET : MINIMAL (Ligne suisse monochrome + grand titre + filet) ──
  if (style.layout === 'minimal') {
    const out: Paragraph[] = [];
    if (logo) {
      out.push(
        new Paragraph({
          alignment: logoAlign,
          spacing: { before: 0, after: 100 },
          children: [buildLogoImageRun(logo, style.logoHeightPx)],
        }),
      );
    }

    const topMetaChildren: ParagraphChild[] = [
      new TextRun({
        text: `${payload.tenantName.toUpperCase()} · ${payload.docCode} · v${payload.semver}`,
        bold: true,
        size: ptToHalfPt(7.5),
        font: fontFamily,
        color: mutedHex,
      }),
    ];
    if (style.showClassificationBanner) {
      topMetaChildren.push(new TextRun({ text: '\t', size: ptToHalfPt(7.5), font: fontFamily }));
      topMetaChildren.push(buildClassificationRun(spec, fontFamily));
    }

    out.push(
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: contentWidthTwips }],
        border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: borderHex } },
        spacing: { before: 0, after: 120 },
        children: topMetaChildren,
      }),
      new Paragraph({
        spacing: { before: 40, after: 60 },
        children: [
          new TextRun({
            text: payload.title,
            bold: true,
            size: titleHalfPt,
            font: fontFamily,
            color: inkHex,
          }),
        ],
      }),
      new Paragraph({
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: borderHex } },
        spacing: { before: 0, after: 220 },
        children: [
          new TextRun({
            text: `${payload.docTypeLabel} · Propriétaire : ${owner} · Revue : ${review}`,
            size: ptToHalfPt(8.2),
            font: fontFamily,
            color: mutedHex,
          }),
        ],
      }),
    );
    return out;
  }

  // ── PRESET : CLASSIQUE (Cartouche ISO encadre) ──
  const topCell = new TableCell({
    columnSpan: 4,
    width: { size: 100, type: WidthType.PERCENTAGE },
    shading: { type: ShadingType.CLEAR, fill: 'FFFFFF', color: 'auto' },
    margins: { top: 140, bottom: 130, left: 160, right: 160 },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 6, color: borderStrongHex },
      left: { style: BorderStyle.SINGLE, size: 6, color: borderStrongHex },
      right: { style: BorderStyle.SINGLE, size: 6, color: borderStrongHex },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: borderHex },
    },
    children: buildTopParagraphs(mutedHex),
  });

  return [
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({ cantSplit: true, children: [topCell] }),
        ...buildFourColMetaRows(metaCols, spec, fontFamily, spec.colors.borderStrong),
      ],
    }),
    new Paragraph({ spacing: { before: 0, after: 220 } }),
  ];
}

// ── Budget pourcentage des colonnes de tableau ───────────────────────────

function computeDocxColPercentages(rows: readonly DocTableRow[]): { colCount: number; pcts: number[] } {
  const colCount = Math.max(
    1,
    ...rows.map((r) => r.cells.reduce((sum, c) => sum + Math.max(1, c.colspan ?? 1), 0)),
  );
  if (colCount === 1) return { colCount: 1, pcts: [100] };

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

  const weights = scores.map((s) => Math.sqrt(s));
  const sum = weights.reduce((a, b) => a + b, 0);
  const minPct = Math.min(100 / colCount, Math.max(10, Math.floor(100 / (colCount * 2.1))));
  const raw = weights.map((w) => Math.max(minPct, (w / sum) * 100));
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const pcts = raw.map((v) => Math.round((v / rawSum) * 100));
  const diff = 100 - pcts.reduce((a, b) => a + b, 0);
  pcts[pcts.length - 1] = Math.max(5, pcts[pcts.length - 1]! + diff);
  return { colCount, pcts };
}

// ── Moteur principal d'export Word natif (.docx OOXML) ───────────────────

export async function generateDocumentDocxBuffer(payload: DocumentExportPayload): Promise<Buffer> {
  const spec = computeDocumentSpec(payload.style, payload.classification);
  const blocks = parseDocumentAst(payload.html);
  const { style } = payload;

  const fontFamily = resolveDocxFontFamily(style.fontFamily);
  const accentHex = stripHexHash(spec.colors.accent);
  const inkHex = stripHexHash(spec.colors.ink);
  const secondaryHex = stripHexHash(spec.colors.secondary);
  const mutedHex = stripHexHash(spec.colors.muted);
  const borderHex = stripHexHash(spec.colors.border);
  const borderStrongHex = stripHexHash(spec.colors.borderStrong);
  const lineTwips = Math.round(spec.typography.lineHeight * 240);
  const contentWidthTwips =
    spec.page.widthTwips - spec.page.marginLeftTwips - spec.page.marginRightTwips;

  const logo = style.showLogo ? parseRasterDataUrl(payload.tenantLogo) : null;

  // ── En-tete courant (Pages 2+ uniquement via titlePage: true) ──
  const runningHeaderChildren: ParagraphChild[] = [
    new TextRun({
      text: `${payload.tenantName} · ${payload.docCode} v${payload.semver}`,
      size: ptToHalfPt(spec.typography.metaPt),
      font: fontFamily,
      color: mutedHex,
    }),
  ];
  if (style.showClassificationBanner) {
    runningHeaderChildren.push(
      new TextRun({ text: '\t', size: ptToHalfPt(spec.typography.metaPt), font: fontFamily }),
    );
    runningHeaderChildren.push(buildClassificationRun(spec, fontFamily));
  }

  const runningHeader = new Header({
    children: [
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: contentWidthTwips }],
        border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: borderHex } },
        spacing: { before: 0, after: 100 },
        children: runningHeaderChildren,
      }),
    ],
  });

  // ── Pied de page uniforme sur TOUTES les pages ──
  const effectiveFooter = resolveEffectiveFooter(payload);
  const footerLeft = payload.tenantLegalMention?.trim()
    ? `${effectiveFooter} · ${payload.tenantLegalMention.trim()}`
    : effectiveFooter;
  const sha = shortSha256(payload.bodySha256);
  const footerHalfPt = ptToHalfPt(spec.typography.footerPt);

  const buildRunningFooter = () => {
    const children: ParagraphChild[] = [
      new TextRun({ text: footerLeft, size: footerHalfPt, font: fontFamily, color: mutedHex }),
    ];
    if (sha || style.showPageNumbers) {
      children.push(new TextRun({ text: '\t', size: footerHalfPt, font: fontFamily }));
      if (sha) {
        children.push(
          new TextRun({ text: sha, bold: true, size: footerHalfPt, font: fontFamily, color: mutedHex }),
        );
      }
      if (sha && style.showPageNumbers) {
        children.push(new TextRun({ text: ' · ', size: footerHalfPt, font: fontFamily, color: mutedHex }));
      }
      if (style.showPageNumbers) {
        children.push(
          new TextRun({ text: 'Page ', size: footerHalfPt, font: fontFamily, color: mutedHex }),
          new TextRun({ children: [PageNumber.CURRENT], bold: true, size: footerHalfPt, font: fontFamily, color: mutedHex }),
          new TextRun({ text: ' / ', size: footerHalfPt, font: fontFamily, color: mutedHex }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], bold: true, size: footerHalfPt, font: fontFamily, color: mutedHex }),
        );
      }
    }

    return new Footer({
      children: [
        new Paragraph({
          tabStops: [{ type: TabStopType.RIGHT, position: contentWidthTwips }],
          border: { top: { style: BorderStyle.SINGLE, size: 4, color: borderHex } },
          spacing: { before: 80, after: 0 },
          children,
        }),
      ],
    });
  };

  // ── Corps du document (Cartouche Page 1 + AST) ──
  const docChildren: (Paragraph | Table)[] = [
    ...buildMastheadBlocks(payload, spec, fontFamily, logo, contentWidthTwips),
  ];

  const inlineBaseOpts = (basePt: number, defaultColorHex: string, defaultBold = false, defaultItalic = false): InlineRenderOpts => ({
    basePt,
    fontFamily,
    defaultColorHex,
    defaultBold,
    defaultItalic,
    spec,
  });

  for (const block of blocks) {
    renderDocxBlock(block);
  }

  function renderDocxBlock(block: DocBlock): void {
    switch (block.type) {
      case 'pageBreak': {
        docChildren.push(new Paragraph({ children: [new PageBreak()] }));
        return;
      }

      case 'hr': {
        docChildren.push(
          new Paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: borderHex } },
            spacing: { before: 140, after: 140 },
          }),
        );
        return;
      }

      case 'heading': {
        const metaMap = {
          1: { level: HeadingLevel.HEADING_1, pt: spec.typography.h1Pt, before: 240, after: 100 },
          2: { level: HeadingLevel.HEADING_2, pt: spec.typography.h2Pt, before: 220, after: 90 },
          3: { level: HeadingLevel.HEADING_3, pt: spec.typography.h3Pt, before: 170, after: 70 },
          4: { level: HeadingLevel.HEADING_4, pt: spec.typography.h4Pt, before: 140, after: 60 },
        } as const;
        const m = metaMap[block.level];
        const colorHex =
          block.level === 1
            ? spec.colors.accent
            : block.level === 2
              ? spec.preset.h2Style === 'left_accent_bar' || spec.preset.h2Style === 'subtle_spacing'
                ? spec.colors.ink
                : spec.colors.accent
              : block.level === 3
                ? spec.colors.ink
                : spec.colors.secondary;

        let border:
          | { bottom?: IBorderOptions; left?: IBorderOptions }
          | undefined;
        let indent: { left: number } | undefined;

        if (block.level === 2) {
          if (spec.preset.h2Style === 'underline_rule') {
            border = {
              bottom: { style: BorderStyle.SINGLE, size: 6, color: stripHexHash(spec.colors.accentBorder) },
            };
          } else if (spec.preset.h2Style === 'left_accent_bar') {
            border = {
              left: { style: BorderStyle.SINGLE, size: 24, color: accentHex, space: 8 },
            };
            indent = { left: 140 };
          } else if (spec.preset.h2Style === 'double_rule') {
            border = {
              bottom: { style: BorderStyle.DOUBLE, size: 6, color: accentHex },
            };
          }
        }

        docChildren.push(
          new Paragraph({
            heading: m.level,
            alignment: mapAlignment(block.align),
            keepNext: true,
            spacing: { before: m.before, after: m.after },
            border,
            indent,
            children: buildInlineChildren(block.runs, inlineBaseOpts(m.pt, colorHex, true)),
          }),
        );
        return;
      }

      case 'paragraph': {
        docChildren.push(
          new Paragraph({
            alignment: mapAlignment(block.align),
            spacing: { after: 110, line: lineTwips },
            children: buildInlineChildren(
              block.runs,
              inlineBaseOpts(spec.typography.bodyPt, spec.colors.ink),
            ),
          }),
        );
        return;
      }

      case 'callout': {
        const tone = spec.callouts[block.tone];
        const title = block.title?.trim() || tone.label;
        const cellChildren: Paragraph[] = [
          new Paragraph({
            spacing: { before: 0, after: block.paragraphs.length > 0 ? 60 : 0 },
            children: [
              new TextRun({
                text: title,
                bold: true,
                size: ptToHalfPt(spec.typography.bodyPt),
                font: fontFamily,
                color: stripHexHash(tone.titleColor),
              }),
            ],
          }),
          ...block.paragraphs.map(
            (runs, idx) =>
              new Paragraph({
                spacing: {
                  before: 0,
                  after: idx === block.paragraphs.length - 1 ? 0 : 60,
                  line: lineTwips,
                },
                children: buildInlineChildren(
                  runs,
                  inlineBaseOpts(spec.typography.bodyPt * 0.96, spec.colors.ink),
                ),
              }),
          ),
        ];

        docChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    shading: { type: ShadingType.CLEAR, fill: stripHexHash(tone.bg), color: 'auto' },
                    margins: { top: 140, bottom: 140, left: 200, right: 180 },
                    borders: {
                      top: NO_BORDER,
                      right: NO_BORDER,
                      bottom: NO_BORDER,
                      left: { style: BorderStyle.SINGLE, size: 24, color: stripHexHash(tone.border) },
                    },
                    children: cellChildren,
                  }),
                ],
              }),
            ],
          }),
          new Paragraph({ spacing: { before: 0, after: 120 } }),
        );
        return;
      }

      case 'blockquote': {
        block.paragraphs.forEach((runs, idx) => {
          docChildren.push(
            new Paragraph({
              indent: { left: 240, right: 140 },
              shading: { type: ShadingType.CLEAR, fill: stripHexHash(spec.colors.subtleBg), color: 'auto' },
              border: {
                left: {
                  style: BorderStyle.SINGLE,
                  size: 18,
                  color: stripHexHash(spec.colors.accentBorder),
                  space: 10,
                },
              },
              spacing: {
                before: idx === 0 ? 100 : 20,
                after: idx === block.paragraphs.length - 1 ? 130 : 50,
                line: lineTwips,
              },
              children: buildInlineChildren(
                runs,
                inlineBaseOpts(spec.typography.bodyPt * 0.96, spec.colors.secondary, false, true),
              ),
            }),
          );
        });
        return;
      }

      case 'list': {
        block.items.forEach((item, idx) => {
          const isTask = block.kind === 'task';
          const prefix = isTask
            ? item.checked
              ? '\u2713  '
              : '\u2610  '
            : block.kind === 'ordered'
              ? `${idx + 1}. `
              : '\u2022  ';
          const prefixColor = isTask
            ? item.checked
              ? accentHex
              : mutedHex
            : accentHex;
          const textColor = isTask && item.checked ? spec.colors.secondary : spec.colors.ink;

          docChildren.push(
            new Paragraph({
              indent: { left: 360, hanging: 220 },
              spacing: { after: 70, line: lineTwips },
              children: [
                new TextRun({
                  text: prefix,
                  bold: true,
                  size: ptToHalfPt(spec.typography.bodyPt),
                  font: fontFamily,
                  color: prefixColor,
                }),
                ...buildInlineChildren(item.runs, inlineBaseOpts(spec.typography.bodyPt, textColor)),
              ],
            }),
          );
        });
        docChildren.push(new Paragraph({ spacing: { before: 0, after: 60 } }));
        return;
      }

      case 'table': {
        if (block.rows.length === 0) return;
        const { colCount, pcts } = computeDocxColPercentages(block.rows);
        const fillMode = spec.preset.tableHeaderFill;
        const headerBg =
          fillMode === 'accent_solid'
            ? accentHex
            : fillMode === 'neutral_slate'
              ? 'F1F5F9'
              : fillMode === 'hairline_only'
                ? 'FFFFFF'
                : stripHexHash(spec.colors.softAccentTint);
        const headerFg =
          fillMode === 'accent_solid'
            ? isLightHex(spec.colors.accent)
              ? spec.colors.ink
              : '#FFFFFF'
            : fillMode === 'neutral_slate'
              ? spec.colors.ink
              : fillMode === 'hairline_only'
                ? spec.colors.secondary
                : spec.colors.accent;
        const headerBottomHex =
          fillMode === 'accent_solid'
            ? accentHex
            : fillMode === 'soft_tint'
              ? stripHexHash(spec.colors.accentBorder)
              : borderStrongHex;

        const docxRows = block.rows.map((row) => {
          let colIdx = 0;
          const cells: TableCell[] = [];
          for (const cell of row.cells) {
            if (colIdx >= colCount) break;
            const span = Math.min(Math.max(1, cell.colspan ?? 1), colCount - colIdx);
            let widthPct = 0;
            for (let k = colIdx; k < colIdx + span; k += 1) widthPct += pcts[k]!;
            colIdx += span;

            const fillHex = row.isHeader
              ? headerBg !== 'FFFFFF'
                ? headerBg
                : undefined
              : cell.bg
                ? stripHexHash(cell.bg)
                : undefined;

            cells.push(
              new TableCell({
                columnSpan: span > 1 ? span : undefined,
                width: { size: widthPct, type: WidthType.PERCENTAGE },
                verticalAlign: VerticalAlign.TOP,
                shading: fillHex ? { type: ShadingType.CLEAR, fill: fillHex, color: 'auto' } : undefined,
                margins: { top: 110, bottom: 110, left: 140, right: 140 },
                borders: {
                  top: NO_BORDER,
                  left: NO_BORDER,
                  right: NO_BORDER,
                  bottom: {
                    style: BorderStyle.SINGLE,
                    size: row.isHeader ? 8 : 4,
                    color: row.isHeader ? headerBottomHex : borderHex,
                  },
                },
                children: [
                  new Paragraph({
                    alignment: mapAlignment(cell.align),
                    spacing: { before: 0, after: 0, line: Math.round(1.32 * 240) },
                    children: buildInlineChildren(
                      cell.runs,
                      inlineBaseOpts(
                        spec.typography.tablePt,
                        row.isHeader ? headerFg : spec.colors.ink,
                        row.isHeader,
                      ),
                    ),
                  }),
                ],
              }),
            );
          }

          return new TableRow({
            tableHeader: row.isHeader,
            cantSplit: true,
            children: cells,
          });
        });

        docChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
              insideVertical: NO_BORDER,
              bottom: { style: BorderStyle.SINGLE, size: 4, color: borderHex },
              insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: borderHex },
            },
            rows: docxRows,
          }),
          new Paragraph({ spacing: { before: 0, after: 140 } }),
        );
        return;
      }

      case 'codeBlock': {
        const codeHalfPt = ptToHalfPt(Math.max(7.5, spec.typography.bodyPt * 0.85));
        const codeLines = block.code.split('\n');
        const cellChildren: Paragraph[] = [];
        if (block.language) {
          cellChildren.push(
            new Paragraph({
              spacing: { before: 0, after: 60 },
              children: [
                new TextRun({
                  text: block.language.toUpperCase(),
                  bold: true,
                  size: ptToHalfPt(7.2),
                  font: 'IBM Plex Mono',
                  color: mutedHex,
                }),
              ],
            }),
          );
        }
        cellChildren.push(
          new Paragraph({
            spacing: { before: 0, after: 0, line: Math.round(1.38 * 240) },
            children: codeLines.map(
              (ln, idx) =>
                new TextRun({
                  text: ln,
                  break: idx > 0 ? 1 : undefined,
                  size: codeHalfPt,
                  font: 'IBM Plex Mono',
                  color: inkHex,
                }),
            ),
          }),
        );

        docChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    shading: { type: ShadingType.CLEAR, fill: stripHexHash(spec.colors.codeBg), color: 'auto' },
                    margins: { top: 120, bottom: 120, left: 160, right: 160 },
                    borders: {
                      top: { style: BorderStyle.SINGLE, size: 4, color: borderHex },
                      bottom: { style: BorderStyle.SINGLE, size: 4, color: borderHex },
                      left: { style: BorderStyle.SINGLE, size: 4, color: borderHex },
                      right: { style: BorderStyle.SINGLE, size: 4, color: borderHex },
                    },
                    children: cellChildren,
                  }),
                ],
              }),
            ],
          }),
          new Paragraph({ spacing: { before: 0, after: 120 } }),
        );
        return;
      }

      case 'image': {
        const info = parseRasterDataUrl(block.src);
        if (!info) return;
        const maxW = Math.round(spec.page.contentWidthMm * 3.2);
        const maxH = 340;
        const dims = scaleRasterPx(info, maxW, maxH);
        docChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 100, after: block.alt ? 50 : 120 },
            children: [
              new ImageRun({
                data: Buffer.from(info.bytes),
                type: info.type,
                transformation: { width: dims.width, height: dims.height },
              }),
            ],
          }),
        );
        if (block.alt) {
          docChildren.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 0, after: 120 },
              children: [
                new TextRun({
                  text: block.alt,
                  italics: true,
                  size: ptToHalfPt(spec.typography.metaPt),
                  font: fontFamily,
                  color: secondaryHex,
                }),
              ],
            }),
          );
        }
        return;
      }
    }
  }

  // En OOXML, `docx` attend les dimensions portrait et les permute lui-meme si orientation=LANDSCAPE.
  const portraitW = Math.min(spec.page.widthTwips, spec.page.heightTwips);
  const portraitH = Math.max(spec.page.widthTwips, spec.page.heightTwips);

  const doc = new Document({
    creator: payload.tenantName,
    title: payload.title,
    description: `${payload.docCode} · v${payload.semver} · ${spec.classification.label}`,
    styles: {
      default: {
        document: {
          run: {
            font: fontFamily,
            size: ptToHalfPt(spec.typography.bodyPt),
            color: inkHex,
          },
          paragraph: {
            spacing: { line: lineTwips },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          titlePage: true,
          page: {
            size: {
              width: portraitW,
              height: portraitH,
              orientation:
                style.orientation === 'paysage'
                  ? PageOrientation.LANDSCAPE
                  : PageOrientation.PORTRAIT,
            },
            margin: {
              top: spec.page.marginTopTwips,
              bottom: spec.page.marginBottomTwips,
              left: spec.page.marginLeftTwips,
              right: spec.page.marginRightTwips,
              header: 450,
              footer: 450,
            },
          },
        },
        headers: {
          first: new Header({ children: [] }),
          default: runningHeader,
        },
        footers: {
          first: buildRunningFooter(),
          default: buildRunningFooter(),
        },
        children: docChildren,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
