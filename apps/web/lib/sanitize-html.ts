// Assainisseur HTML côté client (allowlist), utilisé avant l'enregistrement et
// avant tout rendu du contenu documentaire. S'appuie sur le parseur DOM d'un
// <template> (inerte : les <img onerror> ne s'exécutent pas au parsing) pour
// une désinfection fiable. Le durcissement serveur (hardenDocumentHtml) est la
// défense en profondeur.

const ALLOWED_TAGS = new Set([
  'p', 'br', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li',
  'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'mark', 'sup', 'sub', 'code', 'pre',
  'font', 'a', 'blockquote', 'hr', 'img', 'label', 'input',
  'table', 'thead', 'tbody', 'tfoot', 'colgroup', 'col', 'tr', 'td', 'th',
]);
// Balises dont tout le sous-arbre doit être supprimé (jamais remonté en texte).
const DROP_SUBTREE_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template', 'head', 'title',
]);
const ATTRS_BY_TAG: Record<string, Set<string>> = {
  a: new Set(['href', 'title', 'name']),
  font: new Set(['color', 'size', 'face']),
  td: new Set(['colspan', 'rowspan', 'colwidth', 'data-background-color']),
  th: new Set(['colspan', 'rowspan', 'colwidth', 'data-background-color']),
  col: new Set(['span']),
  img: new Set(['src', 'alt', 'title', 'width', 'height']),
  ul: new Set(['data-type']),
  li: new Set(['data-type', 'data-checked']),
  mark: new Set(['data-color']),
  input: new Set(['type', 'checked', 'disabled']),
  pre: new Set(['data-language']),
  code: new Set(['data-language']),
  div: new Set(['data-page-break', 'data-callout', 'data-callout-title']),
};
const SAFE_DIV_CLASSES = new Set([
  'doc-callout',
  'doc-callout--info',
  'doc-callout--warning',
  'doc-callout--critical',
  'doc-callout--success',
  'doc-page-break',
]);
// Balises pouvant porter un id (ancres du sommaire cliquable).
const ID_ALLOWED_TAGS = new Set(['h1', 'h2', 'h3', 'h4']);
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_IMG_SRC = /^(?:https?:\/\/|\/(?!\/)|data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$)/i;
const ALLOWED_STYLE_PROPS = new Set([
  'color', 'background-color', 'text-align', 'font-weight', 'font-style',
  'text-decoration', 'font-size', 'font-family', 'line-height',
  'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
  'padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
  'border', 'border-left', 'border-right', 'border-top', 'border-bottom', 'border-collapse', 'border-radius',
  'width', 'min-width', 'max-width', 'height', 'vertical-align', 'list-style-type', 'page-break-after',
]);

function filterStyle(style: string): string {
  return style
    .split(';')
    .map((decl) => decl.trim())
    .filter(Boolean)
    .filter((decl) => {
      const colon = decl.indexOf(':');
      if (colon <= 0) return false;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const value = decl.slice(colon + 1).toLowerCase();
      if (!ALLOWED_STYLE_PROPS.has(prop)) return false;
      // Bloque url(), expression(), javascript:, échappements CSS (\), commentaires (/*) et @import.
      if (/[\\]|\/\*|url\s*\(|expression|javascript:|vbscript:|behavior\s*:|@import/.test(value)) return false;
      return true;
    })
    .join('; ');
}

function cleanNode(node: Node): void {
  Array.from(node.childNodes).forEach((child) => {
    if (child.nodeType === Node.COMMENT_NODE) {
      node.removeChild(child);
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (DROP_SUBTREE_TAGS.has(tag)) {
      node.removeChild(el);
      return;
    }
    cleanNode(el); // désinfecte le sous-arbre d'abord
    if (!ALLOWED_TAGS.has(tag)) {
      // Balise de mise en forme inconnue : on remonte ses enfants (déjà propres) et on la retire.
      while (el.firstChild) node.insertBefore(el.firstChild, el);
      node.removeChild(el);
      return;
    }
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (name === 'style') {
        const filtered = filterStyle(attr.value);
        if (filtered) el.setAttribute('style', filtered);
        else el.removeAttribute('style');
        return;
      }
      if (name === 'href') {
        const v = attr.value.trim();
        // Refuse javascript:, data:, vbscript: ET les URLs protocol-relative (//evil.tld).
        const isSafe = /^(https?:|mailto:|#)/i.test(v) || (v.startsWith('/') && !v.startsWith('//'));
        if (!isSafe) {
          el.removeAttribute('href');
        } else if (!v.startsWith('#')) {
          el.setAttribute('rel', 'noopener noreferrer');
        }
        return;
      }
      if (name === 'src' && tag === 'img') {
        const v = attr.value.trim();
        if (!SAFE_IMG_SRC.test(v)) el.removeAttribute('src');
        return;
      }
      if (tag === 'input' && name === 'type' && attr.value.toLowerCase() !== 'checkbox') {
        el.setAttribute('type', 'checkbox');
        return;
      }
      if (name === 'id') {
        // id conservé uniquement sur les titres et s'il est sûr (ancres du sommaire).
        if (!(ID_ALLOWED_TAGS.has(tag) && SAFE_ID.test(attr.value))) el.removeAttribute('id');
        return;
      }
      if (name === 'name' && tag === 'a') {
        if (!SAFE_ID.test(attr.value)) el.removeAttribute('name');
        return;
      }
      if (name === 'class' && tag === 'div') {
        const safe = attr.value
          .split(/\s+/)
          .filter((cls) => SAFE_DIV_CLASSES.has(cls));
        if (safe.length > 0) el.setAttribute('class', safe.join(' '));
        else el.removeAttribute('class');
        return;
      }
      if (!(ATTRS_BY_TAG[tag]?.has(name))) el.removeAttribute(attr.name);
    });
  });
}

/** Désinfecte un fragment HTML (allowlist de balises/attributs/styles). */
export function sanitizeDocumentHtml(html: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  cleanNode(tpl.content);
  return tpl.innerHTML;
}
