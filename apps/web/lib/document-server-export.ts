import 'server-only';

import {
  DOCUMENT_CLASSIFICATION_LABEL,
  htmlToMarkdown,
  type DocumentClassification,
  type DocumentStyleConfig,
} from '@toron/core';
import {
  AlignmentType,
  BorderStyle,
  Document,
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
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export interface DocumentExportPayload {
  title: string;
  docCode: string;
  docTypeLabel: string;
  classification: DocumentClassification;
  semver: string;
  tenantName: string;
  tenantLogo: string | null;
  tenantFooterText: string | null;
  tenantLegalMention: string | null;
  ownerName: string | null;
  reviewDue: string | null;
  bodySha256: string | null;
  html: string;
  style: DocumentStyleConfig;
}

// ── Parseur HTML léger & déterministe vers blocs structurés ──────────────

type InlineSpan = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
};

type ParsedBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { kind: 'paragraph'; spans: InlineSpan[]; align?: 'left' | 'center' | 'right' | 'justify' }
  | { kind: 'blockquote'; text: string }
  | { kind: 'list'; ordered: boolean; items: { text: string; checked?: boolean }[] }
  | { kind: 'table'; rows: { isHeader: boolean; cells: { text: string; bg?: string }[] }[] }
  | { kind: 'hr' }
  | { kind: 'pageBreak' };

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;/gi, '’')
    .replace(/&laquo;/gi, '«')
    .replace(/&raquo;/gi, '»')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&euro;/gi, '€')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').trim();
}

function parseInlineSpans(innerHtml: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  const tokenRe = /(<\/?(?:strong|b|em|i|u|s|strike|code|br)\b[^>]*>)/gi;
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  let code = false;
  let lastIndex = 0;

  for (const m of innerHtml.matchAll(tokenRe)) {
    const idx = m.index ?? 0;
    if (idx > lastIndex) {
      const raw = innerHtml.slice(lastIndex, idx).replace(/<[^>]+>/g, '');
      const text = decodeEntities(raw);
      if (text) spans.push({ text, bold, italic, underline, strike, code });
    }
    const tag = m[1]!.toLowerCase();
    if (tag.startsWith('<br')) spans.push({ text: '\n' });
    else if (tag.startsWith('<strong') || tag.startsWith('<b')) bold = true;
    else if (tag.startsWith('</strong') || tag.startsWith('</b')) bold = false;
    else if (tag.startsWith('<em') || tag.startsWith('<i')) italic = true;
    else if (tag.startsWith('</em') || tag.startsWith('</i')) italic = false;
    else if (tag.startsWith('<u')) underline = true;
    else if (tag.startsWith('</u')) underline = false;
    else if (tag.startsWith('<s') || tag.startsWith('<strike')) strike = true;
    else if (tag.startsWith('</s') || tag.startsWith('</strike')) strike = false;
    else if (tag.startsWith('<code')) code = true;
    else if (tag.startsWith('</code')) code = false;
    lastIndex = idx + m[0].length;
  }
  if (lastIndex < innerHtml.length) {
    const raw = innerHtml.slice(lastIndex).replace(/<[^>]+>/g, '');
    const text = decodeEntities(raw);
    if (text) spans.push({ text, bold, italic, underline, strike, code });
  }
  return spans.length > 0 ? spans : [{ text: stripTags(innerHtml) }];
}

function parseHtmlBlocks(html: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const blockRe =
    /<div[^>]*data-page-break="true"[^>]*>[\s\S]*?<\/div>|<hr\b[^>]*\/?>|<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>|<table\b[^>]*>([\s\S]*?)<\/table>|<(ul|ol)\b([^>]*)>([\s\S]*?)<\/\4>|<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>|<pre\b[^>]*>([\s\S]*?)<\/pre>|<p\b([^>]*)>([\s\S]*?)<\/p>/gi;

  for (const m of html.matchAll(blockRe)) {
    const full = m[0];
    if (/data-page-break="true"/i.test(full)) {
      blocks.push({ kind: 'pageBreak' });
    } else if (/^<hr\b/i.test(full)) {
      blocks.push({ kind: 'hr' });
    } else if (m[1]) {
      const level = Number(m[1]) as 1 | 2 | 3 | 4;
      const text = stripTags(m[2] ?? '');
      if (text) blocks.push({ kind: 'heading', level, text });
    } else if (m[3] !== undefined) {
      const rows: { isHeader: boolean; cells: { text: string; bg?: string }[] }[] = [];
      for (const tr of m[3].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const cells: { text: string; bg?: string }[] = [];
        let hasTh = false;
        for (const cell of (tr[1] ?? '').matchAll(/<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
          if (cell[1]!.toLowerCase() === 'th') hasTh = true;
          const bgMatch = /background-color:\s*([^;"']+)/i.exec(cell[2] ?? '');
          cells.push({
            text: stripTags(cell[3] ?? ''),
            bg: bgMatch ? bgMatch[1]!.trim() : undefined,
          });
        }
        if (cells.length > 0) rows.push({ isHeader: hasTh, cells });
      }
      if (rows.length > 0) blocks.push({ kind: 'table', rows });
    } else if (m[4]) {
      const ordered = m[4].toLowerCase() === 'ol';
      const isTask = /data-type="taskList"/i.test(m[5] ?? '');
      const items: { text: string; checked?: boolean }[] = [];
      for (const li of (m[6] ?? '').matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi)) {
        const checked = isTask ? /data-checked="true"/i.test(li[1] ?? '') : undefined;
        const text = stripTags(li[2] ?? '');
        if (text) items.push({ text, checked });
      }
      if (items.length > 0) blocks.push({ kind: 'list', ordered, items });
    } else if (m[7] !== undefined) {
      const text = stripTags(m[7]);
      if (text) blocks.push({ kind: 'blockquote', text });
    } else if (m[8] !== undefined) {
      const text = stripTags(m[8]);
      if (text) blocks.push({ kind: 'blockquote', text });
    } else if (m[10] !== undefined) {
      const alignMatch = /text-align:\s*(left|center|right|justify)/i.exec(m[9] ?? '');
      const spans = parseInlineSpans(m[10]);
      if (spans.some((s) => s.text.trim().length > 0)) {
        blocks.push({
          kind: 'paragraph',
          spans,
          align: alignMatch ? (alignMatch[1]!.toLowerCase() as 'left' | 'center' | 'right' | 'justify') : undefined,
        });
      }
    }
  }

  if (blocks.length === 0) {
    const plain = stripTags(html);
    if (plain) blocks.push({ kind: 'paragraph', spans: [{ text: plain }] });
  }
  return blocks;
}

function parseDataUrlImage(dataUrl: string | null): { type: 'png' | 'jpg'; bytes: Buffer } | null {
  if (!dataUrl) return null;
  const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  return {
    type: m[1]!.toLowerCase() === 'png' ? 'png' : 'jpg',
    bytes: Buffer.from(m[2]!, 'base64'),
  };
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [30 / 255, 41 / 255, 59 / 255];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function hexClean(hex: string): string {
  const c = hex.replace('#', '').toUpperCase();
  return /^[0-9A-F]{6}$/.test(c) ? c : '1E293B';
}

// ── 1. EXPORT WORD NATIF (.docx OOXML via `docx`) ────────────────────────

const DOCX_FONT: Record<DocumentStyleConfig['fontFamily'], string> = {
  sans: 'Calibri',
  serif: 'Georgia',
  corporate: 'Segoe UI',
  mono: 'Consolas',
};

const DOCX_MARGIN_TWIPS: Record<DocumentStyleConfig['margins'], number> = {
  etroites: 794, // ~14mm
  normales: 1134, // ~20mm
  larges: 1587, // ~28mm
};

export async function buildRealDocxBuffer(payload: DocumentExportPayload): Promise<Buffer> {
  const { style } = payload;
  const accentHex = hexClean(style.accentColor);
  const font = DOCX_FONT[style.fontFamily];
  const baseHalfPt = Math.round(style.fontSizePt * 2);
  const classLabel = DOCUMENT_CLASSIFICATION_LABEL[payload.classification].toUpperCase();
  const effectiveFooter = style.footerText.trim() || payload.tenantFooterText || `${payload.tenantName} · ${payload.docCode}`;
  const logoImg = style.showLogo ? parseDataUrlImage(payload.tenantLogo) : null;

  const headerChildren: Paragraph[] = [];
  if (logoImg) {
    const logoH = Math.min(54, Math.max(24, style.logoHeightPx));
    headerChildren.push(
      new Paragraph({
        alignment:
          style.logoPosition === 'centre'
            ? AlignmentType.CENTER
            : style.logoPosition === 'droite'
              ? AlignmentType.RIGHT
              : AlignmentType.LEFT,
        spacing: { after: 60 },
        children: [
          new ImageRun({
            data: logoImg.bytes,
            type: logoImg.type,
            transformation: { width: Math.round(logoH * 2.4), height: logoH },
          }),
        ],
      }),
    );
  }
  headerChildren.push(
    new Paragraph({
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: accentHex } },
      spacing: { after: 120 },
      children: [
        new TextRun({ text: `${payload.tenantName}  ·  ${payload.docCode}  ·  v${payload.semver}`, bold: true, size: 17, font, color: accentHex }),
        ...(style.showClassificationBanner
          ? [new TextRun({ text: `   [${classLabel}]`, bold: true, size: 16, font, color: '64748B' })]
          : []),
      ],
    }),
  );

  const footerChildren: Paragraph[] = [
    new Paragraph({
      border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' } },
      spacing: { before: 80 },
      children: [
        new TextRun({ text: effectiveFooter, size: 16, font, color: '64748B' }),
        ...(payload.tenantLegalMention
          ? [new TextRun({ text: `  ·  ${payload.tenantLegalMention}`, size: 15, font, color: '94A3B8' })]
          : []),
        ...(style.showPageNumbers
          ? [
              new TextRun({ text: '     Page ', size: 16, font, color: '475569' }),
              new TextRun({ children: [PageNumber.CURRENT], size: 16, font, bold: true, color: '475569' }),
              new TextRun({ text: ' / ', size: 16, font, color: '475569' }),
              new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, font, bold: true, color: '475569' }),
            ]
          : []),
      ],
    }),
  ];

  const docChildren: (Paragraph | Table)[] = [];

  // Cartouche maîtrisé en tête de document
  if (style.showCartouche) {
    const cartoucheRows = [
      ['Organisation', payload.tenantName, 'Référence', payload.docCode],
      ['Type de document', payload.docTypeLabel, 'Version', `v${payload.semver}`],
      ['Propriétaire', payload.ownerName ?? '—', 'Classification', classLabel],
      [
        'Prochaine revue',
        payload.reviewDue ? new Date(payload.reviewDue).toLocaleDateString('fr-FR') : '—',
        'Empreinte SHA-256',
        payload.bodySha256 ? `${payload.bodySha256.slice(0, 16)}…` : 'Brouillon en cours',
      ],
    ];
    docChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: cartoucheRows.map(
          ([k1, v1, k2, v2]) =>
            new TableRow({
              children: [
                new TableCell({
                  width: { size: 20, type: WidthType.PERCENTAGE },
                  shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
                  margins: { top: 70, bottom: 70, left: 100, right: 100 },
                  children: [new Paragraph({ children: [new TextRun({ text: k1!, bold: true, size: 17, font, color: accentHex })] })],
                }),
                new TableCell({
                  width: { size: 30, type: WidthType.PERCENTAGE },
                  margins: { top: 70, bottom: 70, left: 100, right: 100 },
                  children: [new Paragraph({ children: [new TextRun({ text: v1!, size: 17, font, color: '111827' })] })],
                }),
                new TableCell({
                  width: { size: 20, type: WidthType.PERCENTAGE },
                  shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
                  margins: { top: 70, bottom: 70, left: 100, right: 100 },
                  children: [new Paragraph({ children: [new TextRun({ text: k2!, bold: true, size: 17, font, color: accentHex })] })],
                }),
                new TableCell({
                  width: { size: 30, type: WidthType.PERCENTAGE },
                  margins: { top: 70, bottom: 70, left: 100, right: 100 },
                  children: [new Paragraph({ children: [new TextRun({ text: v2!, size: 17, font, color: '111827' })] })],
                }),
              ],
            }),
        ),
      }),
      new Paragraph({ spacing: { after: 220 } }),
    );
  }

  const blocks = parseHtmlBlocks(payload.html);
  for (const b of blocks) {
    if (b.kind === 'pageBreak') {
      docChildren.push(new Paragraph({ children: [new PageBreak()] }));
    } else if (b.kind === 'hr') {
      docChildren.push(
        new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' } },
          spacing: { before: 140, after: 140 },
        }),
      );
    } else if (b.kind === 'heading') {
      const lvlMap = {
        1: { h: HeadingLevel.HEADING_1, size: Math.round(baseHalfPt * 1.65) },
        2: { h: HeadingLevel.HEADING_2, size: Math.round(baseHalfPt * 1.32) },
        3: { h: HeadingLevel.HEADING_3, size: Math.round(baseHalfPt * 1.12) },
        4: { h: HeadingLevel.HEADING_4, size: Math.round(baseHalfPt * 1.04) },
      }[b.level];
      docChildren.push(
        new Paragraph({
          heading: lvlMap.h,
          spacing: { before: b.level === 1 ? 240 : 180, after: 100 },
          border: b.level === 2 ? { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' } } : undefined,
          children: [new TextRun({ text: b.text, bold: true, size: lvlMap.size, font, color: b.level <= 2 ? accentHex : '1F2937' })],
        }),
      );
    } else if (b.kind === 'paragraph') {
      const align =
        b.align === 'center'
          ? AlignmentType.CENTER
          : b.align === 'right'
            ? AlignmentType.RIGHT
            : b.align === 'justify'
              ? AlignmentType.JUSTIFIED
              : AlignmentType.LEFT;
      docChildren.push(
        new Paragraph({
          alignment: align,
          spacing: { after: 120, line: Math.round(style.lineHeight * 240) },
          children: b.spans.map(
            (s) =>
              new TextRun({
                text: s.text,
                bold: s.bold,
                italics: s.italic,
                underline: s.underline ? {} : undefined,
                strike: s.strike,
                font: s.code ? 'Consolas' : font,
                size: baseHalfPt,
                color: '111827',
              }),
          ),
        }),
      );
    } else if (b.kind === 'blockquote') {
      docChildren.push(
        new Paragraph({
          indent: { left: 260, right: 160 },
          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
          border: { left: { style: BorderStyle.SINGLE, size: 18, color: accentHex } },
          spacing: { before: 120, after: 140, line: Math.round(style.lineHeight * 240) },
          children: [new TextRun({ text: b.text, size: baseHalfPt, font, color: '1E293B' })],
        }),
      );
    } else if (b.kind === 'list') {
      b.items.forEach((item, idx) => {
        const prefix =
          item.checked !== undefined
            ? item.checked
              ? '[X] '
              : '[ ] '
            : b.ordered
              ? `${idx + 1}. `
              : '• ';
        docChildren.push(
          new Paragraph({
            indent: { left: 360, hanging: 200 },
            spacing: { after: 70, line: Math.round(style.lineHeight * 230) },
            children: [
              new TextRun({ text: prefix, bold: true, size: baseHalfPt, font, color: accentHex }),
              new TextRun({ text: item.text, size: baseHalfPt, font, color: '111827' }),
            ],
          }),
        );
      });
    } else if (b.kind === 'table') {
      const colCount = Math.max(1, ...b.rows.map((r) => r.cells.length));
      const colPct = Math.floor(100 / colCount);
      docChildren.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: b.rows.map(
            (r) =>
              new TableRow({
                tableHeader: r.isHeader,
                children: Array.from({ length: colCount }, (_, ci) => {
                  const cell = r.cells[ci] ?? { text: '' };
                  const fillHex = r.isHeader ? 'F1F5F9' : cell.bg && /^#[0-9a-fA-F]{6}$/.test(cell.bg) ? hexClean(cell.bg) : undefined;
                  return new TableCell({
                    width: { size: colPct, type: WidthType.PERCENTAGE },
                    shading: fillHex ? { type: ShadingType.CLEAR, fill: fillHex } : undefined,
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        spacing: { after: 0 },
                        children: [
                          new TextRun({
                            text: cell.text,
                            bold: r.isHeader,
                            size: Math.max(16, baseHalfPt - 2),
                            font,
                            color: r.isHeader ? accentHex : '111827',
                          }),
                        ],
                      }),
                    ],
                  });
                }),
              }),
          ),
        }),
        new Paragraph({ spacing: { after: 140 } }),
      );
    }
  }

  const marginTwips = DOCX_MARGIN_TWIPS[style.margins];
  const doc = new Document({
    creator: payload.tenantName,
    title: payload.title,
    description: `${payload.docCode} · v${payload.semver} · ${classLabel}`,
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: style.orientation === 'paysage' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: { top: marginTwips, bottom: marginTwips, left: marginTwips, right: marginTwips },
          },
        },
        headers: { default: new Header({ children: headerChildren }) },
        footers: { default: new Footer({ children: footerChildren }) },
        children: docChildren,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

// ── 2. EXPORT PDF VECTORIEL RÉEL (.pdf via `pdf-lib`) ────────────────────

/** Normalise les rares symboles hors WinAnsi pour éviter toute exception pdf-lib. */
function toWinAnsiSafe(s: string): string {
  return s
    .replace(/\r\n/g, '\n')
    .replace(/[→➔➜]/g, '->')
    .replace(/[←]/g, '<-')
    .replace(/[↔]/g, '<->')
    .replace(/[✓✔]/g, '[OK]')
    .replace(/[✗✘×]/g, 'x')
    .replace(/[☐]/g, '[ ]')
    .replace(/[☑]/g, '[X]')
    .replace(/[—–]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/\u00a0/g, ' ')
    .replace(/[^\x09\x0a\x20-\x7e\x80-\xff€ŒœŠšŸŽž]/g, ' ');
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = toWinAnsiSafe(text);
  const out: string[] = [];
  for (const rawLine of safe.split('\n')) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let current = words[0]!;
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        out.push(current);
        current = words[i]!;
      }
    }
    out.push(current);
  }
  return out;
}

export async function buildRealPdfBuffer(payload: DocumentExportPayload): Promise<Buffer> {
  const { style } = payload;
  const pdf = await PDFDocument.create();
  pdf.setTitle(toWinAnsiSafe(payload.title));
  pdf.setAuthor(toWinAnsiSafe(payload.tenantName));
  pdf.setSubject(toWinAnsiSafe(`${payload.docCode} v${payload.semver} - ${DOCUMENT_CLASSIFICATION_LABEL[payload.classification]}`));
  pdf.setCreator(toWinAnsiSafe(payload.tenantName));

  const fontPair =
    style.fontFamily === 'serif'
      ? { reg: StandardFonts.TimesRoman, bold: StandardFonts.TimesRomanBold }
      : style.fontFamily === 'mono'
        ? { reg: StandardFonts.Courier, bold: StandardFonts.CourierBold }
        : { reg: StandardFonts.Helvetica, bold: StandardFonts.HelveticaBold };

  const fontReg = await pdf.embedFont(fontPair.reg);
  const fontBold = await pdf.embedFont(fontPair.bold);

  const [ar, ag, ab] = hexToRgbTuple(style.accentColor);
  const accentRgb = rgb(ar, ag, ab);
  const inkRgb = rgb(0.08, 0.1, 0.14);
  const mutedRgb = rgb(0.4, 0.45, 0.52);
  const borderRgb = rgb(0.82, 0.85, 0.89);
  const tintRgb = rgb(0.95, 0.96, 0.98);

  const pageW = style.orientation === 'paysage' ? 841.89 : 595.28;
  const pageH = style.orientation === 'paysage' ? 595.28 : 841.89;
  const margin = style.margins === 'etroites' ? 38 : style.margins === 'larges' ? 68 : 50;
  const contentW = pageW - margin * 2;
  const baseSize = Math.max(8.5, Math.min(13, style.fontSizePt));
  const lineH = baseSize * style.lineHeight;
  const footerY = 30;
  const minY = footerY + 28;

  const logoImgData = style.showLogo ? parseDataUrlImage(payload.tenantLogo) : null;
  const embeddedLogo = logoImgData
    ? logoImgData.type === 'png'
      ? await pdf.embedPng(logoImgData.bytes).catch(() => null)
      : await pdf.embedJpg(logoImgData.bytes).catch(() => null)
    : null;

  const classLabel = DOCUMENT_CLASSIFICATION_LABEL[payload.classification].toUpperCase();
  const effectiveFooter = toWinAnsiSafe(
    style.footerText.trim() || payload.tenantFooterText || `${payload.tenantName} - ${payload.docCode}`,
  );

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = pageH - margin;

  function addPage(isFirst: boolean): void {
    page = pdf.addPage([pageW, pageH]);
    pages.push(page);
    y = pageH - margin;

    if (style.watermarkText.trim()) {
      const wm = toWinAnsiSafe(style.watermarkText.trim().toUpperCase());
      page.drawText(wm, {
        x: pageW * 0.2,
        y: pageH * 0.4,
        size: 46,
        font: fontBold,
        color: rgb(0.9, 0.91, 0.93),
        rotate: degrees(32),
      });
    }

    if (isFirst && style.showCartouche) {
      const headerH = 62;
      if (style.layout === 'moderne') {
        page.drawRectangle({ x: 0, y: pageH - headerH - 12, width: pageW, height: headerH + 12, color: accentRgb });
      } else if (style.layout === 'classique' || style.layout === 'officiel') {
        page.drawRectangle({ x: margin, y: pageH - margin - headerH + 12, width: contentW, height: headerH, color: tintRgb, borderColor: borderRgb, borderWidth: 0.8 });
        page.drawLine({
          start: { x: margin, y: pageH - margin - headerH + 12 },
          end: { x: pageW - margin, y: pageH - margin - headerH + 12 },
          thickness: style.layout === 'officiel' ? 2.5 : 2,
          color: accentRgb,
        });
      }

      const fgPrimary = style.layout === 'moderne' ? rgb(1, 1, 1) : inkRgb;
      const fgMuted = style.layout === 'moderne' ? rgb(0.86, 0.9, 0.95) : mutedRgb;

      let textStartX = margin + 12;
      if (embeddedLogo) {
        const targetH = Math.min(34, Math.max(18, style.logoHeightPx * 0.72));
        const scale = targetH / embeddedLogo.height;
        const drawW = Math.min(130, embeddedLogo.width * scale);
        const drawH = drawW / (embeddedLogo.width / embeddedLogo.height);
        page.drawImage(embeddedLogo, {
          x: margin + 10,
          y: pageH - margin - 26 - drawH / 2 + 12,
          width: drawW,
          height: drawH,
        });
        textStartX = margin + 18 + drawW;
      }

      page.drawText(toWinAnsiSafe(style.headerNote.trim() || `${payload.tenantName.toUpperCase()} - DOCUMENT MAITRISE`), {
        x: textStartX,
        y: pageH - margin - 10,
        size: 8.5,
        font: fontBold,
        color: fgMuted,
      });
      page.drawText(toWinAnsiSafe(`${payload.docCode} - ${payload.docTypeLabel} - v${payload.semver}`), {
        x: textStartX,
        y: pageH - margin - 26,
        size: 11,
        font: fontBold,
        color: fgPrimary,
      });
      if (style.showClassificationBanner) {
        const cw = fontBold.widthOfTextAtSize(classLabel, 8.5) + 14;
        page.drawRectangle({
          x: pageW - margin - cw - 8,
          y: pageH - margin - 24,
          width: cw,
          height: 16,
          color: style.layout === 'moderne' ? rgb(1, 1, 1) : accentRgb,
        });
        page.drawText(classLabel, {
          x: pageW - margin - cw - 1,
          y: pageH - margin - 19,
          size: 8.5,
          font: fontBold,
          color: style.layout === 'moderne' ? accentRgb : rgb(1, 1, 1),
        });
      }
      y = pageH - margin - headerH - 12;
    } else if (!isFirst) {
      page.drawText(toWinAnsiSafe(`${payload.tenantName} - ${payload.docCode} v${payload.semver}`), {
        x: margin,
        y: pageH - 26,
        size: 8,
        font: fontReg,
        color: mutedRgb,
      });
      page.drawLine({
        start: { x: margin, y: pageH - 32 },
        end: { x: pageW - margin, y: pageH - 32 },
        thickness: 0.5,
        color: borderRgb,
      });
      y = pageH - margin;
    }
  }

  function ensureSpace(needed: number): void {
    if (y - needed < minY) addPage(false);
  }

  addPage(true);

  const blocks = parseHtmlBlocks(payload.html);
  for (const b of blocks) {
    if (b.kind === 'pageBreak') {
      addPage(false);
    } else if (b.kind === 'hr') {
      ensureSpace(16);
      y -= 6;
      page.drawLine({ start: { x: margin, y }, end: { x: pageW - margin, y }, thickness: 0.8, color: borderRgb });
      y -= 10;
    } else if (b.kind === 'heading') {
      const sz = b.level === 1 ? baseSize * 1.55 : b.level === 2 ? baseSize * 1.28 : baseSize * 1.1;
      const lines = wrapText(b.text, fontBold, sz, contentW);
      ensureSpace(lines.length * (sz * 1.35) + 18);
      y -= b.level === 1 ? 10 : 8;
      for (const ln of lines) {
        page.drawText(ln, { x: margin, y, size: sz, font: fontBold, color: b.level <= 2 ? accentRgb : inkRgb });
        y -= sz * 1.32;
      }
      if (b.level === 2) {
        page.drawLine({ start: { x: margin, y: y + 4 }, end: { x: pageW - margin, y: y + 4 }, thickness: 0.7, color: borderRgb });
        y -= 4;
      }
      y -= 4;
    } else if (b.kind === 'paragraph') {
      const fullText = b.spans.map((s) => s.text).join('');
      const allBold = b.spans.length > 0 && b.spans.every((s) => s.bold);
      const useFont = allBold ? fontBold : fontReg;
      const lines = wrapText(fullText, useFont, baseSize, contentW);
      for (const ln of lines) {
        ensureSpace(lineH);
        const w = useFont.widthOfTextAtSize(ln, baseSize);
        const x =
          b.align === 'center'
            ? margin + (contentW - w) / 2
            : b.align === 'right'
              ? pageW - margin - w
              : margin;
        page.drawText(ln, { x, y, size: baseSize, font: useFont, color: inkRgb });
        y -= lineH;
      }
      y -= 5;
    } else if (b.kind === 'blockquote') {
      const lines = wrapText(b.text, fontReg, baseSize * 0.95, contentW - 24);
      const boxH = lines.length * (lineH * 0.95) + 16;
      ensureSpace(boxH + 8);
      page.drawRectangle({ x: margin, y: y - boxH + 10, width: contentW, height: boxH, color: tintRgb });
      page.drawRectangle({ x: margin, y: y - boxH + 10, width: 3.5, height: boxH, color: accentRgb });
      let ty = y - 2;
      for (const ln of lines) {
        page.drawText(ln, { x: margin + 12, y: ty, size: baseSize * 0.95, font: fontReg, color: inkRgb });
        ty -= lineH * 0.95;
      }
      y -= boxH + 8;
    } else if (b.kind === 'list') {
      b.items.forEach((it, idx) => {
        const prefix =
          it.checked !== undefined ? (it.checked ? '[X] ' : '[ ] ') : b.ordered ? `${idx + 1}. ` : '- ';
        const lines = wrapText(`${prefix}${it.text}`, fontReg, baseSize, contentW - 14);
        for (const ln of lines) {
          ensureSpace(lineH);
          page.drawText(ln, { x: margin + 10, y, size: baseSize, font: fontReg, color: inkRgb });
          y -= lineH;
        }
      });
      y -= 5;
    } else if (b.kind === 'table') {
      const colCount = Math.max(1, ...b.rows.map((r) => r.cells.length));
      const colW = contentW / colCount;
      const cellSize = Math.max(8, baseSize - 1.2);
      const cellLh = cellSize * 1.35;

      for (const row of b.rows) {
        const wrappedCells = Array.from({ length: colCount }, (_, ci) => {
          const text = row.cells[ci]?.text ?? '';
          return wrapText(text, row.isHeader ? fontBold : fontReg, cellSize, colW - 10);
        });
        const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
        const rowH = maxLines * cellLh + 10;
        ensureSpace(rowH + 4);

        for (let ci = 0; ci < colCount; ci += 1) {
          const cx = margin + ci * colW;
          page.drawRectangle({
            x: cx,
            y: y - rowH + 10,
            width: colW,
            height: rowH,
            color: row.isHeader ? tintRgb : rgb(1, 1, 1),
            borderColor: borderRgb,
            borderWidth: 0.6,
          });
          let cy = y - 2;
          for (const ln of wrappedCells[ci]!) {
            page.drawText(ln, {
              x: cx + 5,
              y: cy,
              size: cellSize,
              font: row.isHeader ? fontBold : fontReg,
              color: row.isHeader ? accentRgb : inkRgb,
            });
            cy -= cellLh;
          }
        }
        y -= rowH;
      }
      y -= 10;
    }
  }

  // Pied de page sur chaque page avec numérotation X / N + SHA-256
  const totalPages = pages.length;
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: margin, y: footerY + 12 }, end: { x: pageW - margin, y: footerY + 12 }, thickness: 0.5, color: borderRgb });
    const leftTxt = payload.bodySha256
      ? `${effectiveFooter}  |  SHA-256 ${payload.bodySha256.slice(0, 12)}`
      : effectiveFooter;
    p.drawText(leftTxt.slice(0, 110), { x: margin, y: footerY, size: 7.5, font: fontReg, color: mutedRgb });
    if (style.showPageNumbers) {
      const pTxt = `Page ${i + 1} / ${totalPages}`;
      const pw = fontBold.widthOfTextAtSize(pTxt, 8);
      p.drawText(pTxt, { x: pageW - margin - pw, y: footerY, size: 8, font: fontBold, color: mutedRgb });
    }
  });

  return Buffer.from(await pdf.save());
}

// ── 3. EXPORT HTML AUTONOME A4 ───────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildStandaloneHtml(payload: DocumentExportPayload): string {
  const { style } = payload;
  const classLabel = DOCUMENT_CLASSIFICATION_LABEL[payload.classification].toUpperCase();
  const effectiveFooter = style.footerText.trim() || payload.tenantFooterText || `${payload.tenantName} · ${payload.docCode}`;
  const fontMap: Record<DocumentStyleConfig['fontFamily'], string> = {
    sans: "'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif",
    serif: "Georgia, 'Times New Roman', serif",
    corporate: "'Segoe UI', Calibri, Arial, sans-serif",
    mono: "'IBM Plex Mono', Consolas, monospace",
  };
  const marginMm = style.margins === 'etroites' ? '14mm' : style.margins === 'larges' ? '26mm' : '20mm';
  const logoHtml = style.showLogo && payload.tenantLogo
    ? `<img src="${payload.tenantLogo}" alt="${esc(payload.tenantName)}" style="height:${style.logoHeightPx}px;width:auto;max-width:180px;object-fit:contain;" />`
    : style.showLogo
      ? `<span style="background:${style.accentColor};color:#fff;padding:4px 10px;border-radius:6px;font-weight:700;font-size:12px;">${esc(payload.tenantName)}</span>`
      : '';

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<title>${esc(payload.title)} — ${esc(payload.tenantName)}</title>
<style>
  @page { size: A4 ${style.orientation === 'paysage' ? 'landscape' : 'portrait'}; margin: ${marginMm}; }
  body { font-family: ${fontMap[style.fontFamily]}; font-size: ${style.fontSizePt}pt; line-height: ${style.lineHeight}; color: #111827; max-width: ${style.orientation === 'paysage' ? '270mm' : '190mm'}; margin: 0 auto; padding: 20px; background: #fff; }
  .head { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 14px 18px; border-radius: 8px; margin-bottom: 22px; background: ${style.layout === 'moderne' ? style.accentColor : '#f8fafc'}; color: ${style.layout === 'moderne' ? '#fff' : '#111827'}; border-bottom: 3px solid ${style.accentColor}; }
  h1 { color: ${style.accentColor}; font-size: 1.75em; }
  h2 { color: ${style.accentColor}; font-size: 1.3em; border-bottom: 1.5px solid #e2e8f0; padding-bottom: 4px; margin-top: 22px; }
  h3 { font-size: 1.08em; margin-top: 16px; }
  table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 0.92em; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; color: ${style.accentColor}; font-weight: 600; }
  blockquote { margin: 12px 0; padding: 10px 14px; border-left: 4px solid ${style.accentColor}; background: #f8fafc; }
  .foot { margin-top: 32px; padding-top: 10px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 9pt; color: #64748b; }
  .doc-page-break { page-break-after: always; visibility: hidden; height: 0; }
</style>
</head>
<body>
  ${style.showCartouche ? `<header class="head"><div style="display:flex;align-items:center;gap:14px;">${logoHtml}<div><div style="font-size:9pt;opacity:.78;letter-spacing:.08em;">${esc(style.headerNote.trim() || `${payload.tenantName.toUpperCase()} · DOCUMENT MAÎTRISÉ`)}</div><strong>${esc(payload.docCode)} · ${esc(payload.docTypeLabel)} · v${esc(payload.semver)}</strong></div></div>${style.showClassificationBanner ? `<span style="font-size:8.5pt;font-weight:700;padding:3px 10px;border-radius:999px;border:1px solid currentColor;">${esc(classLabel)}</span>` : ''}</header>` : ''}
  <main>${payload.html}</main>
  <footer class="foot"><span>${esc(effectiveFooter)}</span><span>${payload.bodySha256 ? `SHA-256 ${payload.bodySha256.slice(0, 12)}` : ''}</span></footer>
</body>
</html>`;
}

export function buildMarkdownExport(payload: DocumentExportPayload): string {
  const classLabel = DOCUMENT_CLASSIFICATION_LABEL[payload.classification];
  return `# ${payload.title}\n\n> ${payload.tenantName} · ${payload.docCode} · v${payload.semver} · ${classLabel}\n\n${htmlToMarkdown(payload.html)}`;
}
