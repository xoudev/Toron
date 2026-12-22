// Assainisseur HTML côté client, utilisé avant l'enregistrement et avant tout
// rendu du contenu documentaire. S'appuie sur le parseur DOM d'un <template>
// (inerte : les <img onerror> ne s'exécutent pas au parsing). Les listes de ce
// qui est permis sont celles du serveur (hardenDocumentHtml, @toron/core).

import { DROPPED_DOCUMENT_TAGS, isAllowedDocumentTag, safeDocumentAttribute } from '@toron/core';

function cleanNode(node: Node): void {
  Array.from(node.childNodes).forEach((child) => {
    if (child.nodeType === Node.COMMENT_NODE) {
      node.removeChild(child);
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (DROPPED_DOCUMENT_TAGS.has(tag)) {
      node.removeChild(el);
      return;
    }
    cleanNode(el); // désinfecte le sous-arbre d'abord
    if (!isAllowedDocumentTag(tag)) {
      // Balise de mise en forme inconnue : on remonte ses enfants (déjà propres) et on la retire.
      while (el.firstChild) node.insertBefore(el.firstChild, el);
      node.removeChild(el);
      return;
    }
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      const value = safeDocumentAttribute(tag, name, attr.value);
      if (value === null) {
        el.removeAttribute(attr.name);
        return;
      }
      if (value !== attr.value) el.setAttribute(name, value);
      if (name === 'href' && !value.startsWith('#')) el.setAttribute('rel', 'noopener noreferrer');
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
