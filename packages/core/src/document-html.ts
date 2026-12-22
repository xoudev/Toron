// Règles de sûreté du HTML documentaire, et conversions en Markdown ou en
// texte. Tout part de l'arbre de document-ast.ts : une suite de remplacements
// par expressions régulières se contourne par imbrication, une liste de ce qui
// est permis ne se contourne pas. Le navigateur (lib/sanitize-html.ts) applique
// les mêmes listes sur son propre DOM.

import { decodeHtmlEntities, parseHtmlTree, VOID_TAGS, type HtmlElement, type HtmlNode } from './document-ast.ts';

const TAG_NAMES = [
  'p', 'br', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li',
  'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'mark', 'sup', 'sub', 'code', 'pre',
  'font', 'a', 'blockquote', 'hr', 'img', 'label', 'input',
  'table', 'thead', 'tbody', 'tfoot', 'colgroup', 'col', 'tr', 'td', 'th',
] as const;

/** Balises supprimées avec leur contenu, jamais remonté en texte. */
export const DROPPED_DOCUMENT_TAGS: ReadonlySet<string> = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template', 'head', 'title',
]);

const ATTRIBUTES_BY_TAG: Readonly<Record<string, readonly string[]>> = {
  a: ['href', 'title', 'name'],
  font: ['color', 'size', 'face'],
  td: ['colspan', 'rowspan', 'colwidth', 'data-background-color'],
  th: ['colspan', 'rowspan', 'colwidth', 'data-background-color'],
  col: ['span'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  ul: ['data-type'],
  li: ['data-type', 'data-checked'],
  mark: ['data-color'],
  input: ['type', 'checked', 'disabled'],
  pre: ['data-language'],
  code: ['data-language'],
  div: ['data-page-break', 'data-callout', 'data-callout-title', 'class'],
  h1: ['id'],
  h2: ['id'],
  h3: ['id'],
  h4: ['id'],
};

/** Balise permise → ses attributs permis, `style` compris. */
const POLICY: ReadonlyMap<string, { tag: string; attributes: ReadonlySet<string> }> = new Map(
  TAG_NAMES.map((tag) => [tag, { tag, attributes: new Set(['style', ...(ATTRIBUTES_BY_TAG[tag] ?? [])]) }]),
);

const SAFE_DIV_CLASSES = new Set([
  'doc-callout', 'doc-callout--info', 'doc-callout--warning', 'doc-callout--critical', 'doc-callout--success', 'doc-page-break',
]);
const SAFE_ANCHOR = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_RASTER = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_STYLE_PROPS = new Set([
  'color', 'background-color', 'text-align', 'font-weight', 'font-style',
  'text-decoration', 'text-decoration-line', 'font-size', 'font-family', 'line-height',
  'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
  'padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
  'border', 'border-left', 'border-right', 'border-top', 'border-bottom', 'border-collapse', 'border-radius',
  'width', 'min-width', 'max-width', 'height', 'vertical-align', 'list-style-type', 'page-break-after',
]);
// url(), expression(), échappements CSS (\) et commentaires (/*) compris.
const UNSAFE_STYLE_VALUE = /[\\]|\/\*|url\s*\(|expression|javascript:|vbscript:|behavior\s*:|@import/;

export function isAllowedDocumentTag(tag: string): boolean {
  return POLICY.has(tag);
}

/** Le navigateur ignore les blancs et caractères de contrôle d'une adresse : « java\tscript: » s'exécute. */
function compactUrl(raw: string): string {
  return Array.from(raw).filter((c) => c > ' ' && c !== '\u007f').join('');
}

/** Chemin interne : « //hôte » et « /\hôte » mènent à un autre site. */
function isLocalPath(url: string): boolean {
  return url.startsWith('/') && url[1] !== '/' && url[1] !== '\\';
}

export function isSafeDocumentHref(raw: string): boolean {
  const url = compactUrl(raw);
  return /^(?:https?:|mailto:|#)/i.test(url) || isLocalPath(url);
}

function isSafeImageSource(raw: string): boolean {
  const url = compactUrl(raw);
  return /^https?:\/\//i.test(url) || isLocalPath(url) || SAFE_RASTER.test(url);
}

function safeStyle(style: string): string {
  return style
    .split(';')
    .map((declaration) => declaration.trim())
    .filter((declaration) => {
      const colon = declaration.indexOf(':');
      if (colon <= 0 || !SAFE_STYLE_PROPS.has(declaration.slice(0, colon).trim().toLowerCase())) return false;
      return !UNSAFE_STYLE_VALUE.test(declaration.slice(colon + 1).toLowerCase());
    })
    .join('; ');
}

/** Valeur à conserver pour cet attribut (déjà décodée), ou null s'il est à retirer. */
export function safeDocumentAttribute(tag: string, name: string, value: string): string | null {
  if (!POLICY.get(tag)?.attributes.has(name)) return null;
  switch (name) {
    case 'style':
      return safeStyle(value) || null;
    case 'href':
      return isSafeDocumentHref(value) ? value.trim() : null;
    case 'src':
      return isSafeImageSource(value) ? value.trim() : null;
    case 'type':
      return 'checkbox';
    case 'id':
    case 'name':
      return SAFE_ANCHOR.test(value) ? value : null;
    case 'class':
      return value.split(/\s+/).filter((c) => SAFE_DIV_CLASSES.has(c)).join(' ') || null;
    default:
      return value;
  }
}

function escapeText(raw: string): string {
  return raw.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function openingTag(tag: string, el: HtmlElement): string {
  const attributes: string[] = [];
  for (const [name, raw] of el.attrs) {
    const value = safeDocumentAttribute(tag, name, raw);
    if (value === null) continue;
    attributes.push(` ${name}="${escapeAttribute(value)}"`);
    if (name === 'href' && !value.startsWith('#')) attributes.push(' rel="noopener noreferrer"');
  }
  return `<${tag}${attributes.join('')}>`;
}

/**
 * Désinfecte un fragment HTML avant stockage ou export : seuls subsistent les
 * balises, attributs, styles et adresses permis ci-dessus. Une balise de mise
 * en forme inconnue disparaît, son texte reste.
 */
export function hardenDocumentHtml(html: string): string {
  const out: string[] = [];
  // Pile explicite : la profondeur du document ne consomme pas la pile d'appels.
  const work: (HtmlNode | string)[] = parseHtmlTree(html).reverse();
  for (let node = work.pop(); node !== undefined; node = work.pop()) {
    if (typeof node === 'string') {
      out.push(node);
      continue;
    }
    if (node.nodeType === 'text') {
      out.push(escapeText(node.value));
      continue;
    }
    if (DROPPED_DOCUMENT_TAGS.has(node.tag)) continue;
    const tag = POLICY.get(node.tag)?.tag;
    if (tag !== undefined) {
      out.push(openingTag(tag, node));
      if (VOID_TAGS.has(tag)) continue;
      work.push(`</${tag}>`);
    }
    for (let i = node.children.length - 1; i >= 0; i -= 1) work.push(node.children[i]!);
  }
  return out.join('');
}

// ── Texte brut et Markdown ───────────────────────────────────────────────

const BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'blockquote', 'pre', 'table', 'ul', 'ol']);

function rawText(nodes: readonly HtmlNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.nodeType === 'text') out += decodeHtmlEntities(node.value);
    else if (DROPPED_DOCUMENT_TAGS.has(node.tag)) continue;
    else if (node.tag === 'br') out += '\n';
    else if (node.tag === 'td' || node.tag === 'th') out += `${rawText(node.children)} `;
    else out += BLOCK_TAGS.has(node.tag) ? `${rawText(node.children)}\n` : rawText(node.children);
  }
  return out;
}

function tidyLines(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Texte lisible d'un document : une ligne par bloc, entités décodées une seule fois. */
export function htmlToPlainText(html: string): string {
  return tidyLines(rawText(parseHtmlTree(html)).replace(/[ \t]+/g, ' '));
}

/** « <script> » écrit dans un texte ne doit pas redevenir une balise dans le Markdown affiché. */
function markdownText(text: string): string {
  return text.replace(/<(?=[a-z!/?])/gi, '&lt;');
}

function oneLine(nodes: readonly HtmlNode[]): string {
  return markdownText(rawText(nodes).replace(/\s+/g, ' ').trim());
}

function tableRows(nodes: readonly HtmlNode[]): string[][] {
  const rows: string[][] = [];
  for (const node of nodes) {
    if (node.nodeType !== 'element') continue;
    if (node.tag !== 'tr') {
      rows.push(...tableRows(node.children));
      continue;
    }
    const cells = node.children
      .filter((c): c is HtmlElement => c.nodeType === 'element' && (c.tag === 'td' || c.tag === 'th'))
      .map((c) => oneLine(c.children).replace(/\\/g, '\\\\').replace(/\|/g, '\\|'));
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function markdownTable(nodes: readonly HtmlNode[]): string {
  const [head, ...rows] = tableRows(nodes);
  if (!head) return '';
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return `\n${[line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n')}\n\n`;
}

function markdownNode(node: HtmlNode): string {
  if (node.nodeType === 'text') return markdownText(decodeHtmlEntities(node.value));
  if (DROPPED_DOCUMENT_TAGS.has(node.tag)) return '';
  const inner = () => node.children.map(markdownNode).join('');
  switch (node.tag) {
    case 'br':
      return '\n';
    case 'hr':
      return '\n---\n\n';
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
      return `${'#'.repeat(Number(node.tag[1]))} ${oneLine(node.children)}\n\n`;
    case 'blockquote':
      return `> ${oneLine(node.children)}\n\n`;
    case 'table':
      return markdownTable(node.children);
    case 'li':
      return `- ${oneLine(node.children)}\n`;
    case 'ul':
    case 'ol':
      return `${inner()}\n`;
    case 'a': {
      const href = node.attrs.get('href') ?? '';
      const text = oneLine(node.children);
      return isSafeDocumentHref(href) ? `[${text}](${compactUrl(href).replace(/[()<>]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})` : text;
    }
    case 'strong':
    case 'b':
      return `**${inner()}**`;
    case 'em':
    case 'i':
      return `*${inner()}*`;
    case 'p':
      return `${inner()}\n\n`;
    default:
      return inner();
  }
}

/** Conversion légère HTML documentaire → Markdown (export .md). */
export function htmlToMarkdown(html: string): string {
  return `${tidyLines(parseHtmlTree(html).map(markdownNode).join(''))}\n`;
}
