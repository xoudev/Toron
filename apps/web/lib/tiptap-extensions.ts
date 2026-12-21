import { Node, mergeAttributes } from '@tiptap/core';
import { TableCell, TableHeader } from '@tiptap/extension-table';
import type { DocCalloutTone } from '@toron/core';

const VALID_CALLOUT_TONES = new Set<DocCalloutTone>(['info', 'warning', 'critical', 'success']);

export const CALLOUT_DEFAULT_TITLES: Record<DocCalloutTone, string> = {
  info: 'Information',
  warning: 'Point d\u2019attention',
  critical: 'Exigence critique',
  success: 'Bonne pratique',
};

function normalizeCalloutTone(raw: unknown): DocCalloutTone {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase() as DocCalloutTone;
    if (VALID_CALLOUT_TONES.has(clean)) return clean;
  }
  return 'info';
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (attrs?: { tone?: DocCalloutTone; title?: string }) => ReturnType;
      toggleCallout: (attrs?: { tone?: DocCalloutTone; title?: string }) => ReturnType;
      unsetCallout: () => ReturnType;
      updateCallout: (attrs: Partial<{ tone: DocCalloutTone; title: string }>) => ReturnType;
    };
  }
}

/**
 * Extension TableCell enrichie avec couleur de fond de cellule (style Word / PDF).
 */
export const StyledTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          element.style.backgroundColor || element.getAttribute('data-background-color') || null,
        renderHTML: (attributes: { backgroundColor?: string | null }) => {
          if (!attributes.backgroundColor) return {};
          return {
            style: `background-color: ${attributes.backgroundColor}`,
            'data-background-color': attributes.backgroundColor,
          };
        },
      },
    };
  },
});

export const StyledTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          element.style.backgroundColor || element.getAttribute('data-background-color') || null,
        renderHTML: (attributes: { backgroundColor?: string | null }) => {
          if (!attributes.backgroundColor) return {};
          return {
            style: `background-color: ${attributes.backgroundColor}`,
            'data-background-color': attributes.backgroundColor,
          };
        },
      },
    };
  },
});

/**
 * Noeud Saut de page A4 pour l'impression et les exports PDF / Word.
 */
export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: 'div[data-page-break]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-page-break': 'true',
        class: 'doc-page-break',
        style: 'page-break-after: always',
      }),
      'Saut de page A4',
    ];
  },
});

/**
 * Noeud Encadre Callout ISO / Notion aligne 1-a-1 avec parseDocumentAst (`document-ast.ts`).
 * Rend `<div data-callout="${tone}" data-callout-title="${title}" class="doc-callout doc-callout--${tone}">...</div>`.
 */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      tone: {
        default: 'info' as DocCalloutTone,
        parseHTML: (element: HTMLElement) => normalizeCalloutTone(element.getAttribute('data-callout')),
        renderHTML: (attributes: { tone?: DocCalloutTone }) => ({
          'data-callout': normalizeCalloutTone(attributes.tone),
        }),
      },
      title: {
        default: 'Information',
        parseHTML: (element: HTMLElement) => {
          const explicit = element.getAttribute('data-callout-title');
          if (explicit !== null) return explicit;
          const tone = normalizeCalloutTone(element.getAttribute('data-callout'));
          return CALLOUT_DEFAULT_TITLES[tone];
        },
        renderHTML: (attributes: { title?: string }) => ({
          'data-callout-title': typeof attributes.title === 'string' ? attributes.title : '',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const tone = normalizeCalloutTone(node.attrs.tone);
    const title = typeof node.attrs.title === 'string' ? node.attrs.title : CALLOUT_DEFAULT_TITLES[tone];
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-callout': tone,
        'data-callout-title': title,
        class: `doc-callout doc-callout--${tone}`,
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setCallout:
        (attrs) =>
        ({ commands, state }) => {
          const tone = normalizeCalloutTone(attrs?.tone);
          const title = attrs?.title ?? CALLOUT_DEFAULT_TITLES[tone];
          if (state.selection.empty) {
            return commands.wrapIn(this.name, { tone, title });
          }
          return commands.wrapIn(this.name, { tone, title });
        },
      toggleCallout:
        (attrs) =>
        ({ commands, editor }) => {
          const tone = normalizeCalloutTone(attrs?.tone);
          const title = attrs?.title ?? CALLOUT_DEFAULT_TITLES[tone];
          if (editor.isActive(this.name, { tone })) {
            return commands.lift(this.name);
          }
          if (editor.isActive(this.name)) {
            return commands.updateAttributes(this.name, { tone, title });
          }
          return commands.wrapIn(this.name, { tone, title });
        },
      unsetCallout:
        () =>
        ({ commands }) =>
          commands.lift(this.name),
      updateCallout:
        (attrs) =>
        ({ commands }) => {
          const next: Record<string, string> = {};
          if (attrs.tone !== undefined) next.tone = normalizeCalloutTone(attrs.tone);
          if (attrs.title !== undefined) next.title = attrs.title.slice(0, 120);
          return commands.updateAttributes(this.name, next);
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        if (!editor.isActive(this.name)) return false;
        const { selection } = editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parentOffset !== 0) return false;
        const isEmptyBlock = $from.parent.textContent.length === 0;
        if (isEmptyBlock && $from.index(-1) === 0) {
          return editor.commands.lift(this.name);
        }
        return false;
      },
    };
  },
});
