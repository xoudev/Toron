import {
  blendHexWithWhite,
  computeDocumentSpec,
  hexToRgb,
  parseDocumentAst,
  type DocBlock,
  type DocumentClassification,
  type DocumentDesignSpec,
  type DocumentStyleConfig,
  type InlineRun,
} from '@toron/core';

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

export interface RasterImageInfo {
  type: 'png' | 'jpg';
  bytes: Uint8Array;
  width: number;
  height: number;
}

const DATA_URL_RASTER_RE = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i;

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  const clean = b64.replace(/\s+/g, '');
  if (!clean) return null;
  try {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) >>> 0) +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  );
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[i] !== sig[i]) return null;
  }
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (width <= 0 || height <= 0 || width > 20000 || height > 20000) return null;
  return { width, height };
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset]!;
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker >= 0xd0 && marker <= 0xd8) continue;
    if (offset + 1 >= bytes.length) break;
    const segLen = readUint16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7 && offset + 6 < bytes.length) {
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    offset += segLen;
  }
  return null;
}

/**
 * Decode un data URL PNG/JPEG en octets bruts et dimensions intrinseques.
 * Ignore proprement WebP, SVG ou donnees corrompues sans jamais lever d'exception.
 */
export function parseRasterDataUrl(dataUrl: string | null | undefined): RasterImageInfo | null {
  if (!dataUrl) return null;
  const match = DATA_URL_RASTER_RE.exec(dataUrl.trim());
  if (!match) return null;
  const kind = match[1]!.toLowerCase() === 'png' ? 'png' : 'jpg';
  const bytes = decodeBase64ToBytes(match[2]!);
  if (!bytes || bytes.length < 16) return null;
  const dims = kind === 'png' ? parsePngDimensions(bytes) : parseJpegDimensions(bytes);
  if (!dims) return null;
  return { type: kind, bytes, width: dims.width, height: dims.height };
}

/** Formate une date ISO YYYY-MM-DD ou Date en DD/MM/YYYY francais sans exception. */
export function formatReviewDateFr(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return '-';
  const trimmed = raw.trim();
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoDay) {
    return `${isoDay[3]}/${isoDay[2]}/${isoDay[1]}`;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

export function resolveEffectiveFooter(payload: DocumentExportPayload): string {
  const custom = payload.style.footerText.trim();
  if (custom) return custom;
  const tenant = payload.tenantFooterText?.trim();
  if (tenant) return tenant;
  return `${payload.tenantName} · ${payload.docCode}`;
}

export function isLightHex(hex: string): boolean {
  const { r, g, b } = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.68;
}

export function shortSha256(hash: string | null | undefined): string | null {
  if (!hash) return null;
  const clean = hash.trim();
  if (!clean) return null;
  return clean.slice(0, 8);
}

// ── Rendu HTML5 A4 Print Preview (parite Editor / PDF / DOCX) ────────────

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(raw: string): string {
  return escapeHtml(raw);
}

function renderInlineRunsHtml(runs: readonly InlineRun[], spec: DocumentDesignSpec): string {
  return runs
    .map((run) => {
      let content = escapeHtml(run.text).replace(/\n/g, '<br />');
      if (run.code) {
        content = `<code class="doc-inline-code">${content}</code>`;
      }
      if (run.sub) content = `<sub>${content}</sub>`;
      if (run.sup) content = `<sup>${content}</sup>`;
      if (run.bold) content = `<strong>${content}</strong>`;
      if (run.italic) content = `<em>${content}</em>`;
      if (run.underline) content = `<u>${content}</u>`;
      if (run.strike) content = `<s>${content}</s>`;

      const styles: string[] = [];
      if (run.color) styles.push(`color:${escapeAttr(run.color)}`);
      if (run.highlight) {
        styles.push(`background-color:${escapeAttr(run.highlight)};padding:0 2px;border-radius:2px`);
      }
      if (styles.length > 0) {
        content = `<span style="${styles.join(';')}">${content}</span>`;
      }
      if (run.href) {
        content = `<a href="${escapeAttr(run.href)}" style="color:${escapeAttr(spec.colors.accent)};text-decoration:underline" rel="noopener noreferrer">${content}</a>`;
      }
      return content;
    })
    .join('');
}

function renderBlockHtml(block: DocBlock, spec: DocumentDesignSpec): string {
  switch (block.type) {
    case 'pageBreak':
      return '<div class="doc-page-break" aria-hidden="true"></div>';
    case 'hr':
      return '<hr class="doc-hr" />';
    case 'heading': {
      const tag = `h${block.level}`;
      const alignStyle = block.align ? ` style="text-align:${block.align}"` : '';
      return `<${tag} class="doc-h${block.level}"${alignStyle}>${renderInlineRunsHtml(block.runs, spec)}</${tag}>`;
    }
    case 'paragraph': {
      const alignStyle = block.align ? ` style="text-align:${block.align}"` : '';
      return `<p class="doc-p"${alignStyle}>${renderInlineRunsHtml(block.runs, spec)}</p>`;
    }
    case 'callout': {
      const tone = spec.callouts[block.tone];
      const title = block.title?.trim() || tone.label;
      const body = block.paragraphs
        .map((p) => `<p class="doc-callout-p">${renderInlineRunsHtml(p, spec)}</p>`)
        .join('');
      const subtleBorder = blendHexWithWhite(tone.border, 0.22);
      return `<div class="doc-callout doc-callout--${block.tone}" style="background:${tone.bg};border:1px solid ${subtleBorder};border-left:3pt solid ${tone.border}">` +
        `<div class="doc-callout-title" style="color:${tone.titleColor}">${escapeHtml(title)}</div>` +
        `${body}</div>`;
    }
    case 'blockquote': {
      const body = block.paragraphs
        .map((p) => `<p>${renderInlineRunsHtml(p, spec)}</p>`)
        .join('');
      return `<blockquote class="doc-blockquote">${body}</blockquote>`;
    }
    case 'list': {
      if (block.kind === 'task') {
        const items = block.items
          .map((item) => {
            const box = item.checked
              ? `<span class="doc-task-box is-checked" style="background:${spec.colors.accent};border-color:${spec.colors.accent};color:#ffffff">&#10003;</span>`
              : `<span class="doc-task-box"></span>`;
            const textCls = item.checked ? 'doc-task-text is-checked' : 'doc-task-text';
            return `<li class="doc-task-item">${box}<span class="${textCls}">${renderInlineRunsHtml(item.runs, spec)}</span></li>`;
          })
          .join('');
        return `<ul class="doc-task-list">${items}</ul>`;
      }
      const tag = block.kind === 'ordered' ? 'ol' : 'ul';
      const items = block.items
        .map((item) => `<li>${renderInlineRunsHtml(item.runs, spec)}</li>`)
        .join('');
      return `<${tag} class="doc-list doc-list--${block.kind}">${items}</${tag}>`;
    }
    case 'table': {
      const headerRows = block.rows.filter((r) => r.isHeader);
      const bodyRows = block.rows.filter((r) => !r.isHeader);
      const renderRow = (row: (typeof block.rows)[number]) => {
        const tag = row.isHeader ? 'th' : 'td';
        const cells = row.cells
          .map((cell) => {
            const styles: string[] = [];
            if (!row.isHeader && cell.bg) styles.push(`background-color:${escapeAttr(cell.bg)}`);
            if (cell.align) styles.push(`text-align:${cell.align}`);
            const styleAttr = styles.length > 0 ? ` style="${styles.join(';')}"` : '';
            const spanAttr = cell.colspan && cell.colspan > 1 ? ` colspan="${cell.colspan}"` : '';
            return `<${tag}${spanAttr}${styleAttr}>${renderInlineRunsHtml(cell.runs, spec)}</${tag}>`;
          })
          .join('');
        return `<tr>${cells}</tr>`;
      };
      const thead = headerRows.length > 0 ? `<thead>${headerRows.map(renderRow).join('')}</thead>` : '';
      const tbody = bodyRows.length > 0 ? `<tbody>${bodyRows.map(renderRow).join('')}</tbody>` : '';
      return `<table class="doc-table doc-table--${spec.preset.tableHeaderFill}">${thead}${tbody}</table>`;
    }
    case 'codeBlock': {
      const langBadge = block.language
        ? `<div class="doc-code-lang">${escapeHtml(block.language)}</div>`
        : '';
      return `<div class="doc-code-card">${langBadge}<pre class="doc-pre"><code>${escapeHtml(block.code)}</code></pre></div>`;
    }
    case 'image': {
      const alt = block.alt ? escapeAttr(block.alt) : '';
      const caption = block.alt ? `<figcaption class="doc-figcaption">${escapeHtml(block.alt)}</figcaption>` : '';
      return `<figure class="doc-figure"><img src="${escapeAttr(block.src)}" alt="${alt}" />${caption}</figure>`;
    }
  }
}

function renderLogoHtml(payload: DocumentExportPayload, spec: DocumentDesignSpec): string {
  if (!payload.style.showLogo || !payload.tenantLogo) return '';
  if (!/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(payload.tenantLogo.trim())) {
    return '';
  }
  const hPx = Math.min(64, Math.max(20, payload.style.logoHeightPx));
  return `<img class="doc-logo" src="${escapeAttr(payload.tenantLogo.trim())}" alt="${escapeAttr(payload.tenantName)}" style="height:${hPx}px;max-height:${hPx}px;width:auto;max-width:190px;object-fit:contain;" />`;
}

function renderClassificationPillHtml(spec: DocumentDesignSpec, show: boolean): string {
  if (!show) return '';
  const c = spec.classification;
  return `<span class="doc-class-pill" style="background:${c.bg};color:${c.fg};border:1px solid ${c.border}">${escapeHtml(c.label.toUpperCase())}</span>`;
}

function renderMastheadHtml(payload: DocumentExportPayload, spec: DocumentDesignSpec): string {
  if (!payload.style.showCartouche) return '';

  const { style } = payload;
  const kicker = style.headerNote.trim() || `${payload.tenantName} · ${payload.docTypeLabel}`;
  const logoHtml = renderLogoHtml(payload, spec);
  const classPill = renderClassificationPillHtml(spec, style.showClassificationBanner);
  const owner = payload.ownerName?.trim() || '-';
  const review = formatReviewDateFr(payload.reviewDue);
  const logoPos = style.logoPosition;

  const metaCols = [
    { label: 'RÉFÉRENCE', value: payload.docCode },
    { label: 'VERSION', value: `v${payload.semver}` },
    { label: 'PROPRIÉTAIRE', value: owner },
    { label: 'PROCHAINE REVUE', value: review },
  ];

  const renderTopHeaderBlock = (titleClass: string) => {
    if (logoPos === 'centre') {
      return (
        `<div class="doc-mh-top is-center">` +
        `${logoHtml ? `<div class="doc-mh-logo-center">${logoHtml}</div>` : ''}` +
        `<div class="doc-mh-kicker-row"><span class="doc-mh-kicker">${escapeHtml(kicker.toUpperCase())}</span>${classPill}</div>` +
        `<div class="${titleClass}">${escapeHtml(payload.title)}</div>` +
        `</div>`
      );
    }
    if (logoPos === 'droite') {
      return (
        `<div class="doc-mh-top is-right">` +
        `<div class="doc-mh-titles">` +
        `<div class="doc-mh-kicker-row"><span class="doc-mh-kicker">${escapeHtml(kicker.toUpperCase())}</span>${classPill}</div>` +
        `<div class="${titleClass}">${escapeHtml(payload.title)}</div>` +
        `</div>` +
        `${logoHtml ? `<div class="doc-mh-logo">${logoHtml}</div>` : ''}` +
        `</div>`
      );
    }
    return (
      `<div class="doc-mh-top is-left">` +
      `<div class="doc-mh-left-group">` +
      `${logoHtml ? `<div class="doc-mh-logo">${logoHtml}</div>` : ''}` +
      `<div class="doc-mh-titles">` +
      `<div class="doc-mh-kicker">${escapeHtml(kicker.toUpperCase())}</div>` +
      `<div class="${titleClass}">${escapeHtml(payload.title)}</div>` +
      `</div>` +
      `</div>` +
      `${classPill ? `<div class="doc-mh-badge">${classPill}</div>` : ''}` +
      `</div>`
    );
  };

  if (style.layout === 'moderne') {
    const pills = metaCols
      .map(
        (m) =>
          `<span class="doc-meta-chip"><span class="doc-meta-chip-k">${escapeHtml(m.label)}</span> <strong>${escapeHtml(m.value)}</strong></span>`,
      )
      .join('');
    return (
      `<header class="doc-masthead doc-masthead--moderne">` +
      `<div class="doc-moderne-inner">` +
      renderTopHeaderBlock('doc-mh-title') +
      `<div class="doc-meta-strip">${pills}</div>` +
      `</div>` +
      `</header>`
    );
  }

  if (style.layout === 'officiel') {
    const gridCells = metaCols
      .map(
        (m) =>
          `<div class="doc-meta-cell"><div class="doc-meta-label">${escapeHtml(m.label)}</div><div class="doc-meta-val">${escapeHtml(m.value)}</div></div>`,
      )
      .join('');
    return (
      `<header class="doc-masthead doc-masthead--officiel">` +
      `<div class="doc-officiel-bar"></div>` +
      `<div class="doc-officiel-subrule"></div>` +
      `<div class="doc-officiel-body">${renderTopHeaderBlock('doc-mh-title')}</div>` +
      `<div class="doc-meta-grid doc-meta-grid--officiel">${gridCells}</div>` +
      `</header>`
    );
  }

  if (style.layout === 'minimal') {
    const topLineLeft = `${payload.tenantName.toUpperCase()} · ${payload.docCode} · v${payload.semver}`;
    return (
      `<header class="doc-masthead doc-masthead--minimal">` +
      `${logoHtml ? `<div class="doc-minimal-logo is-${logoPos}">${logoHtml}</div>` : ''}` +
      `<div class="doc-minimal-top">` +
      `<span class="doc-minimal-meta">${escapeHtml(topLineLeft)}</span>` +
      `${classPill}` +
      `</div>` +
      `<div class="doc-mh-title doc-mh-title--minimal">${escapeHtml(payload.title)}</div>` +
      `<div class="doc-minimal-sub">${escapeHtml(payload.docTypeLabel)} · Propriétaire : ${escapeHtml(owner)} · Revue : ${escapeHtml(review)}</div>` +
      `</header>`
    );
  }

  // Default: classique (ISO Officiel)
  const gridCells = metaCols
    .map(
      (m) =>
        `<div class="doc-meta-cell"><div class="doc-meta-label">${escapeHtml(m.label)}</div><div class="doc-meta-val">${escapeHtml(m.value)}</div></div>`,
    )
    .join('');
  return (
    `<header class="doc-masthead doc-masthead--classique">` +
    `<div class="doc-classique-top">${renderTopHeaderBlock('doc-mh-title')}</div>` +
    `<div class="doc-meta-grid">${gridCells}</div>` +
    `</header>`
  );
}

/**
 * Genere un document HTML5 A4 autonome pret pour l'aperçu navigateur et
 * l'impression PDF native, aligne 1:1 sur `computeDocumentSpec`.
 */
export function generateDocumentPrintHtml(payload: DocumentExportPayload): string {
  const spec = computeDocumentSpec(payload.style, payload.classification);
  const blocks = parseDocumentAst(payload.html);
  const bodyHtml = blocks.map((b) => renderBlockHtml(b, spec)).join('\n');
  const mastheadHtml = renderMastheadHtml(payload, spec);

  const effectiveFooter = resolveEffectiveFooter(payload);
  const footerLeft = payload.tenantLegalMention?.trim()
    ? `${effectiveFooter} · ${payload.tenantLegalMention.trim()}`
    : effectiveFooter;
  const sha = shortSha256(payload.bodySha256);
  const footerRightParts: string[] = [];
  if (sha) footerRightParts.push(`SHA-256 ${sha}`);
  if (payload.style.showPageNumbers) footerRightParts.push(`v${payload.semver}`);
  const footerRight = footerRightParts.join(' · ');

  const watermark = payload.style.watermarkText.trim();
  const accentTextOnSolid = isLightHex(spec.colors.accent) ? spec.colors.ink : '#FFFFFF';
  const orientationCss = spec.page.orientation === 'paysage' ? 'landscape' : 'portrait';

  const h2Css =
    spec.preset.h2Style === 'left_accent_bar'
      ? `border-left: 3pt solid ${spec.colors.accent}; padding-left: 9pt; color: ${spec.colors.ink};`
      : spec.preset.h2Style === 'double_rule'
        ? `color: ${spec.colors.accent}; padding-bottom: 4pt; border-bottom: 1.5pt double ${spec.colors.accent};`
        : spec.preset.h2Style === 'underline_rule'
          ? `color: ${spec.colors.accent}; padding-bottom: 4pt; border-bottom: 0.75pt solid ${spec.colors.accentBorder};`
          : `color: ${spec.colors.ink};`;

  const thCss =
    spec.preset.tableHeaderFill === 'accent_solid'
      ? `background: ${spec.colors.accent}; color: ${accentTextOnSolid}; border-bottom: 1pt solid ${spec.colors.accent};`
      : spec.preset.tableHeaderFill === 'neutral_slate'
        ? `background: #F1F5F9; color: ${spec.colors.ink}; border-bottom: 1pt solid ${spec.colors.borderStrong};`
        : spec.preset.tableHeaderFill === 'hairline_only'
          ? `background: #FFFFFF; color: ${spec.colors.secondary}; border-bottom: 1.25pt solid ${spec.colors.borderStrong};`
          : `background: ${spec.colors.softAccentTint}; color: ${spec.colors.accent}; border-bottom: 1pt solid ${spec.colors.accentBorder};`;

  const css = `
    @page {
      size: A4 ${orientationCss};
      margin: ${spec.page.marginTopMm}mm ${spec.page.marginRightMm}mm ${spec.page.marginBottomMm}mm ${spec.page.marginLeftMm}mm;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #E8ECF1;
      color: ${spec.colors.ink};
      font-family: ${spec.fonts.cssFamily};
      font-size: ${spec.typography.bodyPt}pt;
      line-height: ${spec.typography.lineHeight};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .doc-sheet {
      position: relative;
      width: ${spec.page.widthMm}mm;
      min-height: ${spec.page.heightMm}mm;
      margin: 18px auto;
      padding: ${spec.page.marginTopMm}mm ${spec.page.marginRightMm}mm ${spec.page.marginBottomMm}mm ${spec.page.marginLeftMm}mm;
      background: #FFFFFF;
      box-shadow: 0 2px 16px rgba(15, 23, 42, 0.12);
      display: flex;
      flex-direction: column;
    }
    .doc-watermark {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 0;
      overflow: hidden;
    }
    .doc-watermark span {
      font-size: 54pt;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: ${spec.colors.ink};
      opacity: 0.065;
      transform: rotate(-35deg);
      white-space: nowrap;
    }
    .doc-content { position: relative; z-index: 1; flex: 1; }

    /* Mastheads (4 presets) */
    .doc-masthead { margin-bottom: 18pt; position: relative; z-index: 1; }
    .doc-mh-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12pt; }
    .doc-mh-top.is-center { flex-direction: column; align-items: center; text-align: center; }
    .doc-mh-left-group { display: flex; align-items: center; gap: 12pt; min-width: 0; flex: 1; }
    .doc-mh-titles { min-width: 0; flex: 1; }
    .doc-mh-kicker-row { display: flex; align-items: center; gap: 8pt; flex-wrap: wrap; }
    .doc-mh-top.is-center .doc-mh-kicker-row { justify-content: center; }
    .doc-mh-kicker {
      font-size: ${spec.typography.metaPt}pt;
      font-weight: 600;
      letter-spacing: 0.07em;
      color: ${spec.colors.muted};
    }
    .doc-mh-title {
      font-size: ${spec.typography.docTitlePt}pt;
      font-weight: 700;
      line-height: 1.22;
      color: ${spec.colors.ink};
      margin-top: 3pt;
    }
    .doc-class-pill {
      display: inline-block;
      font-size: 7.5pt;
      font-weight: 700;
      letter-spacing: 0.06em;
      padding: 2.5pt 8pt;
      border-radius: 999px;
      white-space: nowrap;
    }

    /* Preset: classique */
    .doc-masthead--classique {
      border: 0.75pt solid ${spec.colors.borderStrong};
      border-radius: 3pt;
      overflow: hidden;
    }
    .doc-classique-top { padding: 12pt 14pt; background: #FFFFFF; }
    .doc-meta-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      border-top: 0.75pt solid ${spec.colors.border};
    }
    .doc-meta-cell {
      padding: 6pt 10pt;
      border-right: 0.75pt solid ${spec.colors.border};
      background: #FFFFFF;
    }
    .doc-meta-cell:last-child { border-right: none; }
    .doc-meta-label {
      font-size: 7pt;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: ${spec.colors.muted};
      background: ${spec.colors.subtleBg};
      margin: -6pt -10pt 4pt -10pt;
      padding: 4pt 10pt;
      border-bottom: 0.5pt solid ${spec.colors.border};
    }
    .doc-meta-val {
      font-size: 8.5pt;
      font-weight: 700;
      color: ${spec.colors.ink};
      word-break: break-word;
    }

    /* Preset: moderne */
    .doc-masthead--moderne {
      padding-bottom: 12pt;
      border-bottom: 0.75pt solid ${spec.colors.border};
    }
    .doc-moderne-inner {
      border-left: 3.5pt solid ${spec.colors.accent};
      padding: 2pt 0 2pt 12pt;
    }
    .doc-masthead--moderne .doc-mh-kicker { color: ${spec.colors.accent}; }
    .doc-meta-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 6pt;
      margin-top: 10pt;
    }
    .doc-meta-chip {
      display: inline-flex;
      align-items: center;
      gap: 4pt;
      font-size: 8pt;
      padding: 2.5pt 7pt;
      border-radius: 4pt;
      background: ${spec.colors.subtleBg};
      border: 0.5pt solid ${spec.colors.border};
      color: ${spec.colors.ink};
    }
    .doc-meta-chip-k {
      font-size: 7pt;
      font-weight: 600;
      letter-spacing: 0.05em;
      color: ${spec.colors.muted};
    }

    /* Preset: officiel */
    .doc-masthead--officiel {
      border-bottom: 0.75pt solid ${spec.colors.borderStrong};
      padding-bottom: 0;
    }
    .doc-officiel-bar { height: 4pt; background: ${spec.colors.accent}; }
    .doc-officiel-subrule { height: 0.75pt; background: ${spec.colors.accentBorder}; margin-top: 2pt; }
    .doc-officiel-body { padding: 12pt 2pt 10pt 2pt; }
    .doc-meta-grid--officiel {
      border-top: 0.75pt solid ${spec.colors.borderStrong};
      border-left: 0.75pt solid ${spec.colors.border};
      border-right: 0.75pt solid ${spec.colors.border};
    }

    /* Preset: minimal */
    .doc-masthead--minimal {
      padding-bottom: 12pt;
      border-bottom: 0.75pt solid ${spec.colors.border};
    }
    .doc-minimal-logo { margin-bottom: 8pt; display: flex; }
    .doc-minimal-logo.is-centre { justify-content: center; }
    .doc-minimal-logo.is-droite { justify-content: flex-end; }
    .doc-minimal-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8pt;
      padding-bottom: 6pt;
      border-bottom: 0.5pt solid ${spec.colors.border};
      margin-bottom: 10pt;
    }
    .doc-minimal-meta {
      font-size: 7.5pt;
      font-weight: 600;
      letter-spacing: 0.08em;
      color: ${spec.colors.muted};
    }
    .doc-mh-title--minimal { font-size: ${spec.typography.docTitlePt}pt; margin-top: 0; }
    .doc-minimal-sub { font-size: 8.5pt; color: ${spec.colors.muted}; margin-top: 5pt; }

    /* Headings & Typography */
    .doc-h1 {
      font-size: ${spec.typography.h1Pt}pt;
      font-weight: 700;
      color: ${spec.colors.accent};
      margin: 16pt 0 7pt 0;
      line-height: 1.25;
      break-after: avoid;
      page-break-after: avoid;
    }
    .doc-h2 {
      font-size: ${spec.typography.h2Pt}pt;
      font-weight: 700;
      margin: 15pt 0 6pt 0;
      line-height: 1.28;
      break-after: avoid;
      page-break-after: avoid;
      ${h2Css}
    }
    .doc-h3 {
      font-size: ${spec.typography.h3Pt}pt;
      font-weight: 600;
      color: ${spec.colors.ink};
      margin: 12pt 0 4pt 0;
      line-height: 1.32;
      break-after: avoid;
      page-break-after: avoid;
    }
    .doc-h4 {
      font-size: ${spec.typography.h4Pt}pt;
      font-weight: 600;
      color: ${spec.colors.secondary};
      margin: 10pt 0 4pt 0;
      break-after: avoid;
      page-break-after: avoid;
    }
    .doc-p { margin: 0 0 7pt 0; }
    .doc-inline-code {
      font-family: "IBM Plex Mono", Consolas, monospace;
      font-size: 0.88em;
      background: ${spec.colors.codeBg};
      padding: 1pt 3.5pt;
      border-radius: 3pt;
      color: ${spec.colors.ink};
    }

    /* Callouts & Blockquotes */
    .doc-callout {
      padding: 9pt 12pt;
      border-radius: 4pt;
      margin: 10pt 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .doc-callout-title {
      font-size: ${spec.typography.bodyPt}pt;
      font-weight: 700;
      margin-bottom: 3pt;
    }
    .doc-callout-p { margin: 2pt 0; }
    .doc-blockquote {
      margin: 10pt 0;
      padding: 7pt 12pt;
      border-left: 2.5pt solid ${spec.colors.accentBorder};
      background: ${spec.colors.subtleBg};
      color: ${spec.colors.secondary};
      font-style: italic;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .doc-blockquote p { margin: 2pt 0; }

    /* Lists & Task Lists */
    .doc-list { margin: 4pt 0 8pt 0; padding-left: 18pt; }
    .doc-list li { margin: 3pt 0; }
    .doc-task-list { list-style: none; margin: 4pt 0 8pt 0; padding-left: 0; }
    .doc-task-item { display: flex; align-items: flex-start; gap: 7pt; margin: 3.5pt 0; }
    .doc-task-box {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 10pt;
      height: 10pt;
      margin-top: 2.5pt;
      border: 1pt solid #94A3B8;
      border-radius: 2pt;
      font-size: 7.5pt;
      font-weight: 700;
      flex-shrink: 0;
    }
    .doc-task-text.is-checked { color: ${spec.colors.secondary}; }

    /* Enterprise Clean Tables */
    .doc-table {
      width: 100%;
      border-collapse: collapse;
      margin: 10pt 0 12pt 0;
      font-size: ${spec.typography.tablePt}pt;
    }
    .doc-table thead { display: table-header-group; }
    .doc-table tr { break-inside: avoid; page-break-inside: avoid; }
    .doc-table th, .doc-table td {
      padding: 6pt 8pt;
      text-align: left;
      vertical-align: top;
      border: none;
      border-bottom: 0.5pt solid ${spec.colors.border};
    }
    .doc-table th {
      font-weight: 700;
      ${thCss}
    }

    /* Code Blocks, Figures, HR, Page Breaks */
    .doc-code-card {
      background: ${spec.colors.codeBg};
      border: 0.5pt solid ${spec.colors.border};
      border-radius: 4pt;
      margin: 10pt 0;
      overflow: hidden;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .doc-code-lang {
      font-family: "IBM Plex Mono", Consolas, monospace;
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: ${spec.colors.muted};
      padding: 4pt 10pt;
      border-bottom: 0.5pt solid ${spec.colors.border};
      background: ${spec.colors.subtleBg};
    }
    .doc-pre {
      margin: 0;
      padding: 8pt 10pt;
      font-family: "IBM Plex Mono", Consolas, monospace;
      font-size: ${Math.max(7.5, spec.typography.bodyPt * 0.85)}pt;
      line-height: 1.45;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .doc-figure { margin: 10pt 0; text-align: center; break-inside: avoid; page-break-inside: avoid; }
    .doc-figure img { max-width: 100%; max-height: 120mm; height: auto; object-fit: contain; }
    .doc-figcaption { font-size: ${spec.typography.metaPt}pt; color: ${spec.colors.muted}; font-style: italic; margin-top: 4pt; }
    .doc-hr { border: none; border-top: 0.75pt solid ${spec.colors.border}; margin: 12pt 0; }
    .doc-page-break { break-after: page; page-break-after: always; height: 0; }

    /* Running Footer */
    .doc-footer {
      position: relative;
      z-index: 1;
      margin-top: 22pt;
      padding-top: 8pt;
      border-top: 0.5pt solid ${spec.colors.border};
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12pt;
      font-size: ${spec.typography.footerPt}pt;
      color: ${spec.colors.muted};
    }

    @media print {
      html, body { background: #FFFFFF; }
      .doc-sheet {
        width: auto;
        min-height: auto;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  `;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(payload.title)} - ${escapeHtml(payload.tenantName)}</title>
<style>${css}</style>
</head>
<body>
  ${watermark ? `<div class="doc-watermark" aria-hidden="true"><span>${escapeHtml(watermark)}</span></div>` : ''}
  <article class="doc-sheet">
    ${mastheadHtml}
    <main class="doc-content">
      ${bodyHtml}
    </main>
    <footer class="doc-footer">
      <span>${escapeHtml(footerLeft)}</span>
      <span>${escapeHtml(footerRight)}</span>
    </footer>
  </article>
</body>
</html>`;
}
