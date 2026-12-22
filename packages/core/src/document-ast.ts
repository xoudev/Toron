/**
 * Parseur HTML documentaire déterministe et sans dépendance vers un AST riche
 * partagé entre le Studio A4 (TipTap), l'export PDF vectoriel (`pdf-lib`) et
 * l'export Word natif (`.docx`).
 */

export type DocAlign = 'left' | 'center' | 'right' | 'justify';
export type DocCalloutTone = 'info' | 'warning' | 'critical' | 'success';
export type DocListKind = 'bullet' | 'ordered' | 'task';

export interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  highlight?: string;
  href?: string;
  sub?: boolean;
  sup?: boolean;
}

export interface DocListItem {
  runs: InlineRun[];
  checked?: boolean;
}

export interface DocTableCell {
  runs: InlineRun[];
  bg?: string;
  align?: DocAlign;
  colspan?: number;
}

export interface DocTableRow {
  isHeader: boolean;
  cells: DocTableCell[];
}

export type DocBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; align?: DocAlign; runs: InlineRun[] }
  | { type: 'paragraph'; align?: DocAlign; runs: InlineRun[] }
  | { type: 'callout'; tone: DocCalloutTone; title?: string; paragraphs: InlineRun[][] }
  | { type: 'blockquote'; paragraphs: InlineRun[][] }
  | { type: 'list'; kind: DocListKind; items: DocListItem[] }
  | { type: 'table'; rows: DocTableRow[] }
  | { type: 'codeBlock'; language?: string; code: string }
  | { type: 'image'; src: string; alt?: string }
  | { type: 'hr' }
  | { type: 'pageBreak' };

// ── Décodage d'entités HTML ──────────────────────────────────────────────

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201d',
  ldquo: '\u201c',
  laquo: '\u00ab',
  raquo: '\u00bb',
  euro: '\u20ac',
  oelig: '\u0153',
  OElig: '\u0152',
  hellip: '\u2026',
  bull: '\u2022',
  middot: '\u00b7',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  sect: '\u00a7',
  deg: '\u00b0',
  ge: '\u2265',
  le: '\u2264',
  rarr: '\u2192',
  larr: '\u2190',
  harr: '\u2194',
  times: '\u00d7',
  plusmn: '\u00b1',
  mdash: '-',
  ndash: '-',
  eacute: '\u00e9',
  egrave: '\u00e8',
  ecirc: '\u00ea',
  euml: '\u00eb',
  agrave: '\u00e0',
  acirc: '\u00e2',
  ccedil: '\u00e7',
  ugrave: '\u00f9',
  ucirc: '\u00fb',
  icirc: '\u00ee',
  iuml: '\u00ef',
  ocirc: '\u00f4',
  Eacute: '\u00c9',
  Egrave: '\u00c8',
  Agrave: '\u00c0',
  Ccedil: '\u00c7',
};

export function decodeHtmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([a-zA-Z][a-zA-Z0-9]{1,12}));/g, (full, hex?: string, dec?: string, name?: string) => {
    if (hex) {
      const cp = Number.parseInt(hex, 16);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return full;
        }
      }
      return full;
    }
    if (dec) {
      const cp = Number.parseInt(dec, 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return full;
        }
      }
      return full;
    }
    if (name) {
      if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) {
        return NAMED_ENTITIES[name]!;
      }
      const lower = name.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
        return NAMED_ENTITIES[lower]!;
      }
    }
    return full;
  });
}

// ── Normalisation CSS et validation de sécurité ──────────────────────────

export function normalizeCssColor(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  const hex6 = /^#([0-9a-fA-F]{6})$/.exec(s);
  if (hex6) return `#${hex6[1]!.toLowerCase()}`;
  const hex3 = /^#([0-9a-fA-F]{3})$/.exec(s);
  if (hex3) {
    const [r, g, b] = hex3[1]!.toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(s);
  if (rgbMatch) {
    const alpha = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (!Number.isFinite(alpha) || alpha <= 0) return undefined;
    const clamp255 = (n: number) => Math.max(0, Math.min(255, n));
    const r = clamp255(Number(rgbMatch[1])).toString(16).padStart(2, '0');
    const g = clamp255(Number(rgbMatch[2])).toString(16).padStart(2, '0');
    const b = clamp255(Number(rgbMatch[3])).toString(16).padStart(2, '0');
    return `#${r}${g}${b}`;
  }
  return undefined;
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

export function isSafeRasterDataUrl(src: string | undefined): boolean {
  if (!src) return false;
  return SAFE_DATA_IMAGE_RE.test(src.trim());
}

function sanitizeHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const clean = href.trim();
  if (/^(?:https?:\/\/|mailto:|#)/i.test(clean)) return clean;
  return undefined;
}

function parseStyleDeclarations(style: string | undefined): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  if (!style) return out;
  for (const part of style.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (key && val) out.set(key, val);
  }
  return out;
}

function extractAlign(attrs: ReadonlyMap<string, string>): DocAlign | undefined {
  const styles = parseStyleDeclarations(attrs.get('style'));
  const raw = (styles.get('text-align') ?? attrs.get('align') ?? '').trim().toLowerCase();
  if (raw === 'left' || raw === 'center' || raw === 'right' || raw === 'justify') {
    return raw;
  }
  return undefined;
}

// ── Arbre DOM léger et linéaire O(n) ─────────────────────────────────────

export type HtmlNode = HtmlElement | HtmlText;

export interface HtmlText {
  nodeType: 'text';
  value: string;
}

export interface HtmlElement {
  nodeType: 'element';
  tag: string;
  attrs: ReadonlyMap<string, string>;
  children: HtmlNode[];
}

export const VOID_TAGS: ReadonlySet<string> = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const IGNORED_RAW_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'template',
  'svg',
  'math',
  'head',
]);

/** Position qui suit la prochaine balise fermante `tag`, attributs compris (« </script x> » ferme aussi), ou la fin du texte. */
function indexAfterClosingTag(html: string, tag: string, from: number): number {
  const closeRe = /<\s*\/\s*([a-z]+)(?=[\s/>])/gi;
  closeRe.lastIndex = from;
  let match = closeRe.exec(html);
  while (match && match[1]!.toLowerCase() !== tag) match = closeRe.exec(html);
  const end = match ? html.indexOf('>', closeRe.lastIndex) : -1;
  return end === -1 ? html.length : end + 1;
}

const INLINE_TAGS = new Set([
  'a',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'del',
  'code',
  'kbd',
  'mark',
  'span',
  'sub',
  'sup',
  'small',
  'label',
]);

const AUTO_CLOSE_SIBLINGS: Record<string, Set<string>> = {
  p: new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'blockquote', 'pre', 'hr', 'div']),
  li: new Set(['li']),
  td: new Set(['td', 'th', 'tr']),
  th: new Set(['td', 'th', 'tr']),
  tr: new Set(['tr']),
};

function parseAttributes(rawAttrs: string): ReadonlyMap<string, string> {
  const attrs = new Map<string, string>();
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of rawAttrs.matchAll(re)) {
    const name = m[1]!.toLowerCase();
    const rawVal = m[2] ?? m[3] ?? m[4] ?? '';
    // Comme un navigateur : la première occurrence d'un attribut l'emporte.
    if (!attrs.has(name)) attrs.set(name, decodeHtmlEntities(rawVal));
  }
  return attrs;
}

// Au-delà, les balises sont mises à plat : un document réel ne dépasse pas une
// vingtaine de niveaux, et l'analyse reste linéaire sur une imbrication hostile.
const MAX_DEPTH = 200;

export function parseHtmlTree(html: string): HtmlNode[] {
  const root: HtmlElement = { nodeType: 'element', tag: 'root', attrs: new Map(), children: [] };
  const stack: HtmlElement[] = [root];
  const len = html.length;
  let i = 0;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      const text = html.slice(i);
      if (text) stack[stack.length - 1]!.children.push({ nodeType: 'text', value: text });
      break;
    }
    if (lt > i) {
      stack[stack.length - 1]!.children.push({ nodeType: 'text', value: html.slice(i, lt) });
    }

    // Commentaires HTML
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // DOCTYPE ou instructions XML
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Cherche la fin de balise en respectant les guillemets d'attributs
    let j = lt + 1;
    let quote: string | null = null;
    while (j < len) {
      const ch = html[j]!;
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j += 1;
    }

    if (j >= len) {
      // Balise malformée non refermée : conserve le reste en texte brut
      stack[stack.length - 1]!.children.push({ nodeType: 'text', value: html.slice(lt) });
      break;
    }

    const rawTag = html.slice(lt + 1, j).trim();
    i = j + 1;
    if (!rawTag) continue;

    // Balise fermante
    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      if (!closeName) continue;
      for (let k = stack.length - 1; k >= 1; k -= 1) {
        if (stack[k]!.tag === closeName) {
          stack.length = k;
          break;
        }
      }
      continue;
    }

    // Balise ouvrante
    const selfClosing = rawTag.endsWith('/');
    const cleaned = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const tagMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*)$/.exec(cleaned);
    if (!tagMatch) {
      stack[stack.length - 1]!.children.push({ nodeType: 'text', value: html.slice(lt, j + 1) });
      continue;
    }

    const tag = tagMatch[1]!.toLowerCase();
    const attrs = parseAttributes(tagMatch[2] ?? '');

    // Balises exécutables / non documentaires : sauter jusqu'à la balise fermante
    if (IGNORED_RAW_TAGS.has(tag)) {
      if (!selfClosing && !VOID_TAGS.has(tag)) {
        i = indexAfterClosingTag(html, tag, i);
      }
      continue;
    }

    // Fermeture implicite pour HTML malformé (ex. <p>A <b>gras<p>B, <li>1<li>2)
    while (stack.length > 1) {
      let closeIdx = -1;
      for (let k = stack.length - 1; k >= 1; k -= 1) {
        const ancestorTag = stack[k]!.tag;
        const closers = AUTO_CLOSE_SIBLINGS[ancestorTag];
        if (closers && closers.has(tag)) {
          closeIdx = k;
          break;
        }
        if (!INLINE_TAGS.has(ancestorTag)) break;
      }
      if (closeIdx !== -1) {
        stack.length = closeIdx;
      } else {
        break;
      }
    }

    const el: HtmlElement = { nodeType: 'element', tag, attrs, children: [] };
    stack[stack.length - 1]!.children.push(el);

    if (!selfClosing && !VOID_TAGS.has(tag) && stack.length < MAX_DEPTH) {
      stack.push(el);
    }
  }

  return root.children;
}

// ── Extraction des runs inline ───────────────────────────────────────────

type InlineMarks = Omit<InlineRun, 'text'>;

function sameMarks(a: InlineRun, b: InlineRun): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strike) === Boolean(b.strike) &&
    Boolean(a.code) === Boolean(b.code) &&
    a.color === b.color &&
    a.highlight === b.highlight &&
    a.href === b.href &&
    Boolean(a.sub) === Boolean(b.sub) &&
    Boolean(a.sup) === Boolean(b.sup)
  );
}

function buildRun(text: string, marks: InlineMarks): InlineRun {
  const run: InlineRun = { text };
  if (marks.bold) run.bold = true;
  if (marks.italic) run.italic = true;
  if (marks.underline) run.underline = true;
  if (marks.strike) run.strike = true;
  if (marks.code) run.code = true;
  if (marks.color) run.color = marks.color;
  if (marks.highlight) run.highlight = marks.highlight;
  if (marks.href) run.href = marks.href;
  if (marks.sub) run.sub = true;
  if (marks.sup) run.sup = true;
  return run;
}

function mergeMarksFromElement(el: HtmlElement, base: InlineMarks): InlineMarks {
  const next: InlineMarks = { ...base };
  const styles = parseStyleDeclarations(el.attrs.get('style'));

  switch (el.tag) {
    case 'strong':
    case 'b':
      next.bold = true;
      break;
    case 'em':
    case 'i':
      next.italic = true;
      break;
    case 'u':
      next.underline = true;
      break;
    case 's':
    case 'strike':
    case 'del':
      next.strike = true;
      break;
    case 'code':
    case 'kbd':
      next.code = true;
      break;
    case 'sub':
      next.sub = true;
      break;
    case 'sup':
      next.sup = true;
      break;
    case 'mark': {
      const hl =
        normalizeCssColor(styles.get('background-color')) ??
        normalizeCssColor(el.attrs.get('data-color')) ??
        '#fef08a';
      next.highlight = hl;
      break;
    }
    case 'a': {
      const safe = sanitizeHref(el.attrs.get('href'));
      if (safe) next.href = safe;
      break;
    }
    default:
      break;
  }

  const fg = normalizeCssColor(styles.get('color'));
  if (fg) next.color = fg;

  const bg = normalizeCssColor(styles.get('background-color'));
  if (bg && el.tag !== 'mark') next.highlight = bg;

  const fw = styles.get('font-weight')?.toLowerCase();
  if (fw === 'bold' || fw === 'bolder' || (fw !== undefined && Number(fw) >= 600)) {
    next.bold = true;
  }

  const fs = styles.get('font-style')?.toLowerCase();
  if (fs === 'italic' || fs === 'oblique') {
    next.italic = true;
  }

  const td = styles.get('text-decoration')?.toLowerCase() ?? styles.get('text-decoration-line')?.toLowerCase();
  if (td) {
    if (td.includes('underline')) next.underline = true;
    if (td.includes('line-through')) next.strike = true;
  }

  return next;
}

function normalizeAndTrimRuns(rawRuns: InlineRun[]): InlineRun[] {
  const merged: InlineRun[] = [];
  for (const r of rawRuns) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && sameMarks(prev, r)) {
      prev.text += r.text;
    } else {
      merged.push({ ...r });
    }
  }

  // Nettoie les espaces de début/fin sur l'ensemble du paragraphe
  while (merged.length > 0) {
    const first = merged[0]!;
    first.text = first.text.replace(/^[ \t]+/, '');
    if (!first.text) merged.shift();
    else break;
  }
  while (merged.length > 0) {
    const last = merged[merged.length - 1]!;
    last.text = last.text.replace(/[ \t]+$/, '');
    if (!last.text) merged.pop();
    else break;
  }

  // Vérifie qu'il reste au moins un caractère visible
  if (!merged.some((r) => r.text.trim().length > 0)) return [];
  return merged;
}

function collectInlineRuns(nodes: readonly HtmlNode[], marks: InlineMarks, out: InlineRun[]): void {
  for (const node of nodes) {
    if (node.nodeType === 'text') {
      const decoded = decodeHtmlEntities(node.value).replace(/\r\n/g, '\n');
      const collapsed = decoded.replace(/[ \t\n]+/g, ' ');
      if (collapsed) out.push(buildRun(collapsed, marks));
      continue;
    }

    if (node.tag === 'br') {
      out.push(buildRun('\n', marks));
      continue;
    }

    // Ignore les inputs de case à cocher TipTap
    if (node.tag === 'input' || node.tag === 'img') continue;

    if (node.tag === 'label' && node.children.every((c) => c.nodeType === 'element' && (c.tag === 'input' || (c.tag === 'span' && c.children.length === 0)))) {
      continue;
    }

    const nextMarks = mergeMarksFromElement(node, marks);
    collectInlineRuns(node.children, nextMarks, out);
  }
}

function extractInlineRuns(nodes: readonly HtmlNode[]): InlineRun[] {
  const out: InlineRun[] = [];
  collectInlineRuns(nodes, {}, out);
  return normalizeAndTrimRuns(out);
}

function extractRawCodeText(nodes: readonly HtmlNode[]): string {
  let acc = '';
  for (const node of nodes) {
    if (node.nodeType === 'text') {
      acc += decodeHtmlEntities(node.value);
    } else if (node.tag === 'br') {
      acc += '\n';
    } else {
      acc += extractRawCodeText(node.children);
    }
  }
  return acc.replace(/\r\n/g, '\n');
}

// ── Conversion de l'arbre vers DocBlock[] ────────────────────────────────

const CALLOUT_TONES = new Set<DocCalloutTone>(['info', 'warning', 'critical', 'success']);

const BLOCK_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'blockquote',
  'ul',
  'ol',
  'table',
  'pre',
  'hr',
  'figure',
]);

function extractParagraphGroup(nodes: readonly HtmlNode[]): InlineRun[][] {
  const paragraphs: InlineRun[][] = [];
  let inlineBuf: HtmlNode[] = [];

  const flushInline = () => {
    if (inlineBuf.length === 0) return;
    const runs = extractInlineRuns(inlineBuf);
    if (runs.length > 0) paragraphs.push(runs);
    inlineBuf = [];
  };

  for (const node of nodes) {
    if (node.nodeType === 'element' && BLOCK_TAGS.has(node.tag)) {
      flushInline();
      if (node.tag === 'p' || node.tag === 'h1' || node.tag === 'h2' || node.tag === 'h3' || node.tag === 'h4' || node.tag === 'h5' || node.tag === 'h6') {
        const runs = extractInlineRuns(node.children);
        if (runs.length > 0) paragraphs.push(runs);
      } else if (node.tag === 'ul' || node.tag === 'ol') {
        for (const child of node.children) {
          if (child.nodeType === 'element' && child.tag === 'li') {
            const runs = extractInlineRuns(child.children);
            if (runs.length > 0) paragraphs.push(runs);
          }
        }
      } else {
        paragraphs.push(...extractParagraphGroup(node.children));
      }
    } else {
      inlineBuf.push(node);
    }
  }
  flushInline();
  return paragraphs;
}

function parseListBlock(el: HtmlElement): DocBlock | null {
  const isTaskList =
    el.attrs.get('data-type')?.toLowerCase() === 'tasklist' ||
    el.children.some(
      (c) =>
        c.nodeType === 'element' &&
        c.tag === 'li' &&
        (c.attrs.get('data-type')?.toLowerCase() === 'taskitem' || c.attrs.get('data-checked') !== undefined),
    );
  const kind: DocListKind = isTaskList ? 'task' : el.tag === 'ol' ? 'ordered' : 'bullet';
  const items: DocListItem[] = [];

  const findCheckboxChecked = (nodes: readonly HtmlNode[]): boolean | undefined => {
    for (const n of nodes) {
      if (n.nodeType === 'element') {
        if (n.tag === 'input' && n.attrs.get('type')?.toLowerCase() === 'checkbox') {
          return n.attrs.has('checked');
        }
        const nested = findCheckboxChecked(n.children);
        if (nested !== undefined) return nested;
      }
    }
    return undefined;
  };

  for (const child of el.children) {
    if (child.nodeType !== 'element' || child.tag !== 'li') continue;
    const paragraphs = extractParagraphGroup(child.children);
    const runs: InlineRun[] = [];
    paragraphs.forEach((pRuns, idx) => {
      if (idx > 0) runs.push({ text: '\n' });
      runs.push(...pRuns);
    });
    const normalized = normalizeAndTrimRuns(runs);
    if (normalized.length === 0) continue;

    if (kind === 'task') {
      const checkedAttr = child.attrs.get('data-checked')?.toLowerCase();
      const checked =
        checkedAttr === 'true'
          ? true
          : checkedAttr === 'false'
            ? false
            : (findCheckboxChecked(child.children) ?? false);
      items.push({ runs: normalized, checked });
    } else {
      items.push({ runs: normalized });
    }
  }

  return items.length > 0 ? { type: 'list', kind, items } : null;
}

function parseTableBlock(el: HtmlElement): DocBlock | null {
  const rows: DocTableRow[] = [];

  const collectRows = (nodes: readonly HtmlNode[], inThead: boolean) => {
    for (const node of nodes) {
      if (node.nodeType !== 'element') continue;
      if (node.tag === 'thead') {
        collectRows(node.children, true);
      } else if (node.tag === 'tbody' || node.tag === 'tfoot') {
        collectRows(node.children, false);
      } else if (node.tag === 'tr') {
        const cellEls = node.children.filter(
          (c): c is HtmlElement => c.nodeType === 'element' && (c.tag === 'th' || c.tag === 'td'),
        );
        if (cellEls.length === 0) continue;
        const isHeader = inThead || cellEls.every((c) => c.tag === 'th');
        const cells: DocTableCell[] = cellEls.map((cellEl) => {
          const cellStyles = parseStyleDeclarations(cellEl.attrs.get('style'));
          const bg =
            normalizeCssColor(cellStyles.get('background-color')) ??
            normalizeCssColor(cellEl.attrs.get('data-background-color')) ??
            normalizeCssColor(cellEl.attrs.get('bgcolor'));

          let align = extractAlign(cellEl.attrs);
          if (!align) {
            const firstP = cellEl.children.find((c): c is HtmlElement => c.nodeType === 'element' && c.tag === 'p');
            if (firstP) align = extractAlign(firstP.attrs);
          }

          const rawColspan = Number.parseInt(cellEl.attrs.get('colspan') ?? '', 10);
          const colspan = Number.isFinite(rawColspan) && rawColspan > 1 ? rawColspan : undefined;

          const paragraphs = extractParagraphGroup(cellEl.children);
          const combinedRuns: InlineRun[] = [];
          paragraphs.forEach((pRuns, idx) => {
            if (idx > 0) combinedRuns.push({ text: '\n' });
            combinedRuns.push(...pRuns);
          });
          const runs = normalizeAndTrimRuns(combinedRuns);

          const cell: DocTableCell = { runs };
          if (bg) cell.bg = bg;
          if (align) cell.align = align;
          if (colspan) cell.colspan = colspan;
          return cell;
        });

        rows.push({ isHeader, cells });
      }
    }
  };

  collectRows(el.children, false);
  return rows.length > 0 ? { type: 'table', rows } : null;
}

function parseCodeBlock(el: HtmlElement): DocBlock | null {
  const codeEl = el.children.find((c): c is HtmlElement => c.nodeType === 'element' && c.tag === 'code');
  const classStr = `${codeEl?.attrs.get('class') ?? ''} ${el.attrs.get('class') ?? ''}`;
  const langMatch = /(?:^|\s)language-([a-zA-Z0-9_+-]+)/.exec(classStr);
  const language = langMatch?.[1] ?? codeEl?.attrs.get('data-language') ?? el.attrs.get('data-language') ?? undefined;
  const raw = extractRawCodeText(codeEl ? codeEl.children : el.children);
  const code = raw.replace(/\n$/, '');
  if (!code.trim()) return null;
  return language ? { type: 'codeBlock', language, code } : { type: 'codeBlock', code };
}

function emitParagraphOrImages(nodes: readonly HtmlNode[], align: DocAlign | undefined, out: DocBlock[]): void {
  let inlineBuf: HtmlNode[] = [];

  const flushParagraph = () => {
    if (inlineBuf.length === 0) return;
    const runs = extractInlineRuns(inlineBuf);
    if (runs.length > 0) {
      out.push(align ? { type: 'paragraph', align, runs } : { type: 'paragraph', runs });
    }
    inlineBuf = [];
  };

  for (const node of nodes) {
    if (node.nodeType === 'element' && node.tag === 'img') {
      flushParagraph();
      const src = node.attrs.get('src')?.trim();
      if (isSafeRasterDataUrl(src)) {
        const alt = node.attrs.get('alt')?.trim();
        out.push(alt ? { type: 'image', src: src!, alt } : { type: 'image', src: src! });
      }
      continue;
    }
    inlineBuf.push(node);
  }
  flushParagraph();
}

function convertNodesToBlocks(nodes: readonly HtmlNode[], out: DocBlock[]): void {
  let looseInline: HtmlNode[] = [];

  const flushLoose = () => {
    if (looseInline.length === 0) return;
    emitParagraphOrImages(looseInline, undefined, out);
    looseInline = [];
  };

  for (const node of nodes) {
    if (node.nodeType === 'text') {
      if (node.value.trim()) looseInline.push(node);
      continue;
    }

    const { tag, attrs } = node;

    // Saut de page explicite
    if (
      (tag === 'div' || tag === 'hr') &&
      (attrs.get('data-page-break') === 'true' || attrs.has('data-page-break'))
    ) {
      flushLoose();
      out.push({ type: 'pageBreak' });
      continue;
    }

    // Encadré callout structuré
    if (tag === 'div' && attrs.has('data-callout')) {
      flushLoose();
      const rawTone = attrs.get('data-callout')?.trim().toLowerCase() as DocCalloutTone;
      const tone: DocCalloutTone = CALLOUT_TONES.has(rawTone) ? rawTone : 'info';
      const title = attrs.get('data-callout-title')?.trim() || undefined;
      const paragraphs = extractParagraphGroup(node.children);
      if (title || paragraphs.length > 0) {
        out.push(title ? { type: 'callout', tone, title, paragraphs } : { type: 'callout', tone, paragraphs });
      }
      continue;
    }

    if (tag === 'hr') {
      flushLoose();
      out.push({ type: 'hr' });
      continue;
    }

    if (tag === 'img') {
      flushLoose();
      const src = attrs.get('src')?.trim();
      if (isSafeRasterDataUrl(src)) {
        const alt = attrs.get('alt')?.trim();
        out.push(alt ? { type: 'image', src: src!, alt } : { type: 'image', src: src! });
      }
      continue;
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
      flushLoose();
      const rawLevel = Number(tag[1]);
      const level = (rawLevel > 4 ? 4 : rawLevel) as 1 | 2 | 3 | 4;
      const align = extractAlign(attrs);
      const runs = extractInlineRuns(node.children);
      if (runs.length > 0) {
        out.push(align ? { type: 'heading', level, align, runs } : { type: 'heading', level, runs });
      }
      continue;
    }

    if (tag === 'p') {
      flushLoose();
      emitParagraphOrImages(node.children, extractAlign(attrs), out);
      continue;
    }

    if (tag === 'blockquote') {
      flushLoose();
      const paragraphs = extractParagraphGroup(node.children);
      if (paragraphs.length > 0) out.push({ type: 'blockquote', paragraphs });
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      flushLoose();
      const list = parseListBlock(node);
      if (list) out.push(list);
      continue;
    }

    if (tag === 'table') {
      flushLoose();
      const table = parseTableBlock(node);
      if (table) out.push(table);
      continue;
    }

    if (tag === 'pre') {
      flushLoose();
      const codeBlock = parseCodeBlock(node);
      if (codeBlock) out.push(codeBlock);
      continue;
    }

    if (BLOCK_TAGS.has(tag)) {
      flushLoose();
      convertNodesToBlocks(node.children, out);
      continue;
    }

    // Nœud inline isolé en racine
    looseInline.push(node);
  }

  flushLoose();
}

/**
 * Parse un fragment HTML documentaire (TipTap / modèles ISO / HTML libre) en
 * une liste déterministe de blocs structurés `DocBlock[]`.
 */
export function parseDocumentAst(html: string): DocBlock[] {
  if (!html || !html.trim()) return [];
  const tree = parseHtmlTree(html);
  const blocks: DocBlock[] = [];
  convertNodesToBlocks(tree, blocks);
  return blocks;
}

/** Concatène les runs inline en texte brut lisible (utile pour sommaires / métriques). */
export function inlineRunsToPlainText(runs: readonly InlineRun[]): string {
  return runs.map((r) => r.text).join('');
}
