'use client';

import type { Editor } from '@tiptap/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { CALLOUT_DEFAULT_TITLES } from '@/lib/tiptap-extensions';

interface SlashCommandItem {
  id: string;
  group: 'Structure' | 'Blocs' | 'Encadrés ISO';
  label: string;
  description: string;
  keywords: string;
  icon: React.ReactNode;
  run: (editor: Editor) => void;
}

function normalizeSearch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const SLASH_ITEMS: readonly SlashCommandItem[] = [
  {
    id: 'h1',
    group: 'Structure',
    label: 'Titre 1',
    description: 'Section principale du document',
    keywords: 'h1 titre grand section heading 1',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 3.5v9M8 3.5v9M2.5 8H8M11.5 5.5l1.5-1.5v8.5" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setHeading({ level: 1 }).run();
    },
  },
  {
    id: 'h2',
    group: 'Structure',
    label: 'Titre 2',
    description: 'Sous-section structurée',
    keywords: 'h2 titre sous-section heading 2',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 3.5v9M7 3.5v9M2 8h5M10.2 6.2a1.9 1.9 0 0 1 3.6.7c0 1.4-2.1 2.4-3.7 4.6h3.9" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setHeading({ level: 2 }).run();
    },
  },
  {
    id: 'h3',
    group: 'Structure',
    label: 'Titre 3',
    description: 'Sous-titre de détail',
    keywords: 'h3 titre detail heading 3',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 3.5v9M7 3.5v9M2 8h5M10.3 5.5h3.2l-1.7 2.4a1.9 1.9 0 1 1-1.6 3.2" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setHeading({ level: 3 }).run();
    },
  },
  {
    id: 'paragraph',
    group: 'Structure',
    label: 'Paragraphe',
    description: 'Texte courant standard',
    keywords: 'p paragraphe texte normal body',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6.5 9.5H5.2a2.7 2.7 0 0 1 0-5.4H12M8.5 4.1v8.4M11 4.1v8.4" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setParagraph().run();
    },
  },
  {
    id: 'bulletList',
    group: 'Blocs',
    label: 'Liste à puces',
    description: 'Énumération simple',
    keywords: 'ul liste puces bullet points',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <circle cx="3" cy="4.5" r="0.9" fill="currentColor" stroke="none" />
        <circle cx="3" cy="8" r="0.9" fill="currentColor" stroke="none" />
        <circle cx="3" cy="11.5" r="0.9" fill="currentColor" stroke="none" />
        <path d="M6 4.5h7.5M6 8h7.5M6 11.5h7.5" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().toggleBulletList().run();
    },
  },
  {
    id: 'orderedList',
    group: 'Blocs',
    label: 'Liste numérotée',
    description: 'Étapes séquentielles ordonnées',
    keywords: 'ol liste numerotee etapes ordered',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M2.5 3.6h1v2.6M2.2 8.2h1.8l-1.8 2h1.9M6 4.5h7.5M6 8h7.5M6 11.5h7.5" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().toggleOrderedList().run();
    },
  },
  {
    id: 'taskList',
    group: 'Blocs',
    label: 'Liste de tâches',
    description: 'Points de contrôle cochables',
    keywords: 'task checklist taches audit cases cocher',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.2" y="3" width="4.2" height="4.2" rx="1" />
        <path d="M3.2 5.2l.8.8 1.5-1.6M8.5 5.1h5.3M2.2 10.5h4.2M8.5 10.5h5.3" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().toggleTaskList().run();
    },
  },
  {
    id: 'table',
    group: 'Blocs',
    label: 'Tableau 3×3',
    description: 'Tableau structuré avec en-tête',
    keywords: 'table tableau grille raci matrice 3x3',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
        <path d="M2 6h12M2 9.5h12M6 6v7.5M10 6v7.5" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    },
  },
  {
    id: 'callout-info',
    group: 'Encadrés ISO',
    label: 'Encadré Information',
    description: 'Note normative ou précision utile',
    keywords: 'encadre callout info information note iso',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="#2563EB" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="8" cy="8" r="5.8" />
        <path d="M8 7.3v3.4M8 5.2h.01" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setCallout({ tone: 'info', title: CALLOUT_DEFAULT_TITLES.info }).run();
    },
  },
  {
    id: 'callout-warning',
    group: 'Encadrés ISO',
    label: 'Encadré Attention',
    description: 'Point de vigilance ou dérogation',
    keywords: 'encadre callout attention warning vigilance alerte',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="#D97706" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 2.5 14 13H2L8 2.5Z" />
        <path d="M8 6.5v3M8 11.2h.01" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setCallout({ tone: 'warning', title: CALLOUT_DEFAULT_TITLES.warning }).run();
    },
  },
  {
    id: 'callout-critical',
    group: 'Encadrés ISO',
    label: 'Encadré Critique',
    description: 'Exigence obligatoire ou délai légal',
    keywords: 'encadre callout critique critical danger obligatoire',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="#DC2626" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5.5 2.2h5l3.3 3.3v5l-3.3 3.3h-5L2.2 10.5v-5L5.5 2.2Z" />
        <path d="M8 5.5v3.2M8 10.8h.01" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setCallout({ tone: 'critical', title: CALLOUT_DEFAULT_TITLES.critical }).run();
    },
  },
  {
    id: 'callout-success',
    group: 'Encadrés ISO',
    label: 'Encadré Conforme',
    description: 'Bonne pratique ou contrôle validé',
    keywords: 'encadre callout conforme success pratique valide',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="#059669" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="8" cy="8" r="5.8" />
        <path d="M5.5 8.1 7.2 9.8 10.7 6.2" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setCallout({ tone: 'success', title: CALLOUT_DEFAULT_TITLES.success }).run();
    },
  },
  {
    id: 'blockquote',
    group: 'Blocs',
    label: 'Citation',
    description: 'Extrait de texte ou référence',
    keywords: 'citation quote blockquote extrait',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M3 3.5v9M6.5 5h6.5M6.5 8h5.5M6.5 11h4" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().toggleBlockquote().run();
    },
  },
  {
    id: 'codeBlock',
    group: 'Blocs',
    label: 'Bloc de code',
    description: 'Extrait technique à chasse fixe',
    keywords: 'code pre snippet technique mono',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3.5l-2 9" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().toggleCodeBlock().run();
    },
  },
  {
    id: 'hr',
    group: 'Blocs',
    label: 'Séparateur',
    description: 'Filet horizontal discret',
    keywords: 'hr separateur ligne divider',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M2 8h12" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().setHorizontalRule().run();
    },
  },
  {
    id: 'pageBreak',
    group: 'Blocs',
    label: 'Saut de page A4',
    description: 'Force une nouvelle page à l’export',
    keywords: 'saut page break a4 pdf impression',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 2.5h9v3h-9zM3.5 10.5h9v3h-9zM2 8h2.5M6.8 8h2.4M11.5 8H14" />
      </svg>
    ),
    run: (ed) => {
      ed.chain().focus().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).run();
    },
  },
];

interface SlashTriggerState {
  query: string;
  rangeFrom: number;
  rangeTo: number;
  left: number;
  top: number;
  openUp: boolean;
}

export function SlashMenu({ editor, enabled = true }: { editor: Editor | null; enabled?: boolean }) {
  const [trigger, setTrigger] = useState<SlashTriggerState | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dismissedPosRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    if (!trigger) return [];
    const q = normalizeSearch(trigger.query);
    if (!q) return SLASH_ITEMS;
    return SLASH_ITEMS.filter((item) => {
      const hay = normalizeSearch(`${item.label} ${item.description} ${item.keywords}`);
      return hay.includes(q);
    });
  }, [trigger]);

  const safeSelected = filtered.length > 0 ? Math.min(selectedIndex, filtered.length - 1) : 0;

  const executeItem = useCallback(
    (item: SlashCommandItem) => {
      if (!editor || !trigger) return;
      editor
        .chain()
        .focus()
        .deleteRange({ from: trigger.rangeFrom, to: trigger.rangeTo })
        .run();
      item.run(editor);
      setTrigger(null);
      dismissedPosRef.current = null;
    },
    [editor, trigger],
  );

  // Detecte "/" en debut de ligne ou apres un espace dans un bloc texte editable.
  useEffect(() => {
    if (!editor || !enabled) {
      setTrigger(null);
      return;
    }

    const evaluate = () => {
      if (!editor.isEditable || !editor.isFocused) {
        setTrigger(null);
        return;
      }
      if (editor.isActive('codeBlock')) {
        setTrigger(null);
        return;
      }
      const { selection } = editor.state;
      if (!selection.empty) {
        setTrigger(null);
        return;
      }
      const { $from } = selection;
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
      const match = /(?:^|\s)\/([^\s/]*)$/.exec(textBefore);
      if (!match) {
        dismissedPosRef.current = null;
        setTrigger(null);
        return;
      }

      const query = match[1] ?? '';
      const slashLen = query.length + 1;
      const rangeFrom = selection.from - slashLen;
      const rangeTo = selection.from;

      if (dismissedPosRef.current === rangeFrom) {
        return;
      }

      try {
        const coords = editor.view.coordsAtPos(rangeFrom);
        const menuW = 296;
        const menuMaxH = 340;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const left = Math.max(12, Math.min(coords.left, vw - menuW - 12));
        const spaceBelow = vh - coords.bottom;
        const openUp = spaceBelow < Math.min(menuMaxH, 260) && coords.top > 260;
        const top = openUp ? coords.top - 6 : coords.bottom + 6;

        setTrigger((prev) => {
          if (prev && prev.query !== query) setSelectedIndex(0);
          if (!prev) setSelectedIndex(0);
          return { query, rangeFrom, rangeTo, left, top, openUp };
        });
      } catch {
        setTrigger(null);
      }
    };

    const onBlur = () => {
      // Laisse le mousedown sur un item du menu se declencher avant fermeture.
      setTimeout(() => {
        if (!editor.isFocused) setTrigger(null);
      }, 140);
    };

    editor.on('transaction', evaluate);
    editor.on('selectionUpdate', evaluate);
    editor.on('blur', onBlur);
    return () => {
      editor.off('transaction', evaluate);
      editor.off('selectionUpdate', evaluate);
      editor.off('blur', onBlur);
    };
  }, [editor, enabled]);

  // Navigation clavier capturee avant ProseMirror quand le menu est ouvert.
  useEffect(() => {
    if (!trigger) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dismissedPosRef.current = trigger?.rangeFrom ?? null;
        setTrigger(null);
        return;
      }
      if (filtered.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) => (i + 1) % filtered.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        const chosen = filtered[safeSelected];
        if (chosen) executeItem(chosen);
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [trigger, filtered, safeSelected, executeItem]);

  useEffect(() => {
    if (!trigger || !listRef.current) return;
    const active = listRef.current.querySelector<HTMLElement>('[data-slash-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [safeSelected, trigger]);

  if (!trigger || !enabled || typeof document === 'undefined') return null;

  // Groupement propre des items filtres tout en conservant l'index global clavier.
  const groups: { title: string; items: { item: SlashCommandItem; idx: number }[] }[] = [];
  filtered.forEach((item, idx) => {
    const existing = groups.find((g) => g.title === item.group);
    if (existing) existing.items.push({ item, idx });
    else groups.push({ title: item.group, items: [{ item, idx }] });
  });

  return createPortal(
    <div
      className="doc-slash-popover"
      role="listbox"
      aria-label="Insérer un bloc"
      style={{
        position: 'fixed',
        left: trigger.left,
        top: trigger.openUp ? undefined : trigger.top,
        bottom: trigger.openUp ? window.innerHeight - trigger.top : undefined,
        zIndex: 140,
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="doc-slash-head">
        <span>Insérer un bloc</span>
        {trigger.query ? <span className="doc-slash-query">/{trigger.query}</span> : <span className="doc-slash-kbd">↑↓ · Entrée</span>}
      </div>
      <div className="doc-slash-list" ref={listRef}>
        {filtered.length === 0 ? (
          <div className="doc-slash-empty">Aucun bloc pour « /{trigger.query} »</div>
        ) : (
          groups.map((grp) => (
            <div key={grp.title} className="doc-slash-group">
              <div className="doc-slash-group-label">{grp.title}</div>
              {grp.items.map(({ item, idx }) => {
                const isActive = idx === safeSelected;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-slash-active={isActive ? 'true' : undefined}
                    className={`doc-slash-item${isActive ? ' is-active' : ''}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      executeItem(item);
                    }}
                  >
                    <span className="doc-slash-icon" aria-hidden="true">{item.icon}</span>
                    <span className="doc-slash-copy">
                      <span className="doc-slash-label">{item.label}</span>
                      <span className="doc-slash-desc">{item.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>,
    document.body,
  );
}
