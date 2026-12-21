'use client';

import {
  DOCUMENT_TEMPLATE_CATALOG,
  TEMPLATE_CATEGORY_LABEL,
  buildDocumentExportFilename,
  htmlToMarkdown,
  type DocCalloutTone,
  type DocumentClassification,
  type DocumentStyleConfig,
  type DocumentType,
  type DocumentVersionStatus,
  type RichDocumentTemplate,
  type TemplateCategory,
} from '@toron/core';
import { Dialog, ThemeToggle } from '@toron/ui';
import CharacterCount from '@tiptap/extension-character-count';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Table, TableRow } from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import TextAlign from '@tiptap/extension-text-align';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { diffWords } from 'diff';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';

import { sanitizeDocumentHtml } from '@/lib/sanitize-html';
import {
  CALLOUT_DEFAULT_TITLES,
  Callout,
  PageBreak,
  StyledTableCell,
  StyledTableHeader,
} from '@/lib/tiptap-extensions';

import {
  getVersionSnapshotAction,
  publishVersionAction,
  submitVersionForReviewAction,
  updateDocumentStyleAction,
  writeVersionAction,
} from '../../document-actions';

import { SlashMenu } from './slash-menu';
import { StudioInspector, type StudioVersionItem } from './studio-inspector';
import { StudioPaper } from './studio-paper';

export type { StudioVersionItem };

interface OutlineItem {
  id: string;
  level: 1 | 2 | 3;
  text: string;
}

const TEXT_COLORS = [
  { label: 'Encre', value: '#111827' },
  { label: 'Ardoise', value: '#475569' },
  { label: 'Marine', value: '#1D4ED8' },
  { label: 'Forêt', value: '#047857' },
  { label: 'Ambre', value: '#B45309' },
  { label: 'Rouge', value: '#B91C1C' },
  { label: 'Violet', value: '#6D28D9' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Jaune', value: '#FEF08A' },
  { label: 'Bleu', value: '#DBEAFE' },
  { label: 'Vert', value: '#DCFCE7' },
  { label: 'Ambre', value: '#FEF3C7' },
  { label: 'Corail', value: '#FEE2E2' },
];

const CELL_BG_COLORS = [
  { label: 'Aucun', value: '' },
  { label: 'Ardoise', value: '#F8FAFC' },
  { label: 'Bleu doux', value: '#EFF6FF' },
  { label: 'Vert doux', value: '#ECFDF5' },
  { label: 'Ambre doux', value: '#FFFBEB' },
  { label: 'Rouge doux', value: '#FEF2F2' },
];

function stripHtmlForDiff(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h1|h2|h3|h4|li|tr|blockquote|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function DocumentEditor({
  slug,
  documentId,
  docCode,
  title,
  docType,
  docTypeLabel,
  classification,
  classificationLabel,
  processName,
  ownerName,
  reviewDue,
  tenantName,
  tenantLogo,
  tenantBrandColor,
  tenantFooterText,
  tenantLegalMention,
  orgDefaultStyle,
  initialStyle,
  initialBody,
  versions,
  latestVersionId,
  nextSemver,
  latestStatus,
  canApprove,
}: {
  slug: string;
  documentId: string;
  docCode: string;
  title: string;
  docType: DocumentType;
  docTypeLabel: string;
  classification: DocumentClassification;
  classificationLabel: string;
  processName: string | null;
  ownerName: string | null;
  reviewDue: string | null;
  tenantName: string;
  tenantLogo: string | null;
  tenantBrandColor: string | null;
  tenantFooterText: string | null;
  tenantLegalMention: string | null;
  orgDefaultStyle: DocumentStyleConfig;
  initialStyle: DocumentStyleConfig;
  initialBody: string;
  versions: StudioVersionItem[];
  latestVersionId: string | null;
  nextSemver: string;
  hasDraft: boolean;
  latestStatus: DocumentVersionStatus | null;
  canApprove: boolean;
  entityMeta: string;
}) {
  const router = useRouter();
  const draftStorageKey = `toron-doc-autosave:${documentId}`;
  const latestVersion = versions[0] ?? null;

  // Une version publiee (ou en approbation) s'ouvre en lecture scellee jusqu'a creation d'un brouillon.
  const startsReadOnly = latestVersion !== null && (latestVersion.status === 'publie' || latestVersion.status === 'en_revue');

  const [isCreatingDraft, setIsCreatingDraft] = useState(!startsReadOnly);
  const readOnly = startsReadOnly && !isCreatingDraft;

  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [semver, setSemver] = useState(nextSemver);
  const [changeNote, setChangeNote] = useState('');
  const [showNoteBar, setShowNoteBar] = useState(false);
  const [style, setStyle] = useState<DocumentStyleConfig>(initialStyle);

  const [outlineOpen, setOutlineOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [openMenu, setOpenMenu] = useState<'export' | 'insert' | 'color' | 'highlight' | null>(null);

  const [dirty, setDirty] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [words, setWords] = useState(0);
  const [chars, setChars] = useState(0);
  const [estimatedPages, setEstimatedPages] = useState(1);
  const [inTable, setInTable] = useState(false);
  const [activeCallout, setActiveCallout] = useState<{ tone: DocCalloutTone; title: string } | null>(null);
  const [previewHtml, setPreviewHtml] = useState(initialBody);
  const [recoverable, setRecoverable] = useState<{ html: string; savedAt: string } | null>(null);

  // Modales natives Toron (zero window.prompt / window.confirm)
  const [linkModal, setLinkModal] = useState<{ url: string } | null>(null);
  const [imageModal, setImageModal] = useState<{ url: string; alt: string } | null>(null);
  const [templatesModal, setTemplatesModal] = useState(false);
  const [tplCat, setTplCat] = useState<'tous' | TemplateCategory>('tous');
  const [findOpen, setFindOpen] = useState(false);
  const [findTerm, setFindTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');

  const [previewSnapshot, setPreviewSnapshot] = useState<{
    semver: string;
    body: string;
    changeNote: string | null;
    bodySha256: string | null;
    createdByName: string | null;
    createdAt: string;
  } | null>(null);
  const [diffModal, setDiffModal] = useState<{
    fromSemver: string;
    toLabel: string;
    fromText: string;
    toText: string;
  } | null>(null);

  const paperRef = useRef<HTMLDivElement>(null);

  const syncOutlineFromDom = useCallback(() => {
    const root = paperRef.current?.querySelector('.ProseMirror') ?? paperRef.current?.querySelector('.doc-preview-prose');
    if (!root) return;
    const items: OutlineItem[] = [];
    root.querySelectorAll('h1, h2, h3').forEach((h, i) => {
      const txt = h.textContent?.trim() ?? '';
      if (!txt) return;
      const id = h.id || `sec-${i + 1}`;
      if (!h.id) h.id = id;
      items.push({ id, level: Number(h.tagName.slice(1)) as 1 | 2 | 3, text: txt });
    });
    setOutline(items);
  }, []);

  const editor = useEditor({
    immediatelyRender: false,
    editable: !readOnly,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
      }),
      Underline,
      Superscript,
      Subscript,
      TextStyle,
      Color,
      FontFamily,
      FontSize,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
      }),
      Image.configure({
        inline: false,
        allowBase64: true,
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({
        resizable: true,
        allowTableNodeSelection: true,
      }),
      TableRow,
      StyledTableHeader,
      StyledTableCell,
      Callout,
      PageBreak,
      Placeholder.configure({
        placeholder: 'Rédigez votre document ou tapez / pour insérer un bloc…',
      }),
      CharacterCount,
    ],
    content: initialBody,
    editorProps: {
      attributes: {
        class: 'doc-tiptap-prose',
        spellcheck: 'true',
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      setPreviewHtml(html);
      setDirty(true);
      setSavedMsg(null);
      setChars(ed.storage.characterCount?.characters?.() ?? 0);
      setWords(ed.storage.characterCount?.words?.() ?? 0);
      syncOutlineFromDom();
      try {
        localStorage.setItem(draftStorageKey, JSON.stringify({ html, savedAt: new Date().toISOString() }));
      } catch {
        // quota localStorage atteint
      }
    },
    onSelectionUpdate: ({ editor: ed }) => {
      setInTable(ed.isActive('table'));
      if (ed.isActive('callout')) {
        const attrs = ed.getAttributes('callout') as { tone?: DocCalloutTone; title?: string };
        setActiveCallout({
          tone: attrs.tone ?? 'info',
          title: typeof attrs.title === 'string' ? attrs.title : '',
        });
      } else {
        setActiveCallout(null);
      }
    },
  });

  // Synchronise le mode editable de TipTap quand on passe d'une version publiee a un nouveau brouillon.
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  useEffect(() => {
    if (!editor) return;
    setChars(editor.storage.characterCount?.characters?.() ?? 0);
    setWords(editor.storage.characterCount?.words?.() ?? 0);
    setInTable(editor.isActive('table'));
    const timer = setTimeout(syncOutlineFromDom, 90);
    if (!readOnly) {
      try {
        const raw = localStorage.getItem(draftStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as { html?: string; savedAt?: string };
          if (parsed.html && parsed.html.trim() && parsed.html !== initialBody) {
            setRecoverable({ html: parsed.html, savedAt: parsed.savedAt ?? '' });
          }
        }
      } catch {
        // ignore
      }
    }
    return () => clearTimeout(timer);
  }, [editor, draftStorageKey, initialBody, readOnly, syncOutlineFromDom]);

  // Re-synchronise le sommaire apres bascule Edition / Apercu A4.
  useEffect(() => {
    const t = setTimeout(syncOutlineFromDom, 60);
    return () => clearTimeout(t);
  }, [mode, syncOutlineFromDom]);

  // Ferme les popovers au clic exterieur ou Echap.
  useEffect(() => {
    if (!openMenu) return;
    function onDocDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-studio-popover]')) return;
      setOpenMenu(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpenMenu(null);
    }
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  // Protection contre la perte de modifications non enregistrees.
  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  function getCleanHtml(): string {
    const raw = editor?.getHTML() ?? previewHtml;
    return sanitizeDocumentHtml(raw);
  }

  function updateStyle<K extends keyof DocumentStyleConfig>(key: K, value: DocumentStyleConfig[K]) {
    setStyle((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }

  function saveStyleOnly() {
    setError(null);
    setSavedMsg(null);
    start(async () => {
      const res = await updateDocumentStyleAction(slug, { documentId, styleConfig: style });
      if (res.ok) {
        setSavedMsg('Style enregistré sur la fiche documentaire.');
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  function startNewDraftFromPublished() {
    setIsCreatingDraft(true);
    setMode('edit');
    setSemver(nextSemver);
    setShowNoteBar(true);
    setSavedMsg(`Brouillon v${nextSemver} initialisé. Rédigez puis enregistrez pour sceller la révision.`);
    setTimeout(() => {
      editor?.commands.focus();
    }, 60);
  }

  const saveVersion = useCallback(
    (actionMode: 'draft' | 'review' | 'publish') => {
      if (!editor || readOnly) return;
      setError(null);
      setSavedMsg(null);
      const html = sanitizeDocumentHtml(editor.getHTML());
      start(async () => {
        const res = await writeVersionAction(slug, {
          documentId,
          semver,
          body: html,
          changeNote: changeNote.trim() || null,
          styleConfig: style,
        });
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        const vid = res.data.versionId;
        try {
          localStorage.removeItem(draftStorageKey);
        } catch {
          // ignore
        }
        setRecoverable(null);
        setDirty(false);
        setChangeNote('');
        setShowNoteBar(false);

        if (actionMode === 'publish') {
          const pub = await publishVersionAction(slug, { versionId: vid });
          if (!pub.ok) {
            setError(pub.error.message);
            return;
          }
          setIsCreatingDraft(false);
          setSavedMsg(`Version v${semver} publiée et scellée SHA-256.`);
          router.refresh();
          return;
        }
        if (actionMode === 'review') {
          const sub = await submitVersionForReviewAction(slug, { versionId: vid });
          if (!sub.ok) {
            setError(sub.error.message);
            return;
          }
          setIsCreatingDraft(false);
          setSavedMsg(`Version v${semver} soumise pour approbation.`);
          router.refresh();
          return;
        }
        setSavedMsg(`Brouillon v${semver} enregistré (empreinte SHA-256).`);
        router.refresh();
      });
    },
    [editor, readOnly, slug, documentId, semver, changeNote, style, draftStorageKey, router],
  );

  // Raccourcis Ctrl+S / Cmd+S et Ctrl+H.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!readOnly) saveVersion('draft');
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        if (!readOnly) setFindOpen((v) => !v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readOnly, saveVersion]);

  const activeVersionId = !dirty ? latestVersionId : null;
  const displayedSemver = readOnly && latestVersion ? latestVersion.semver : semver;
  const displayedStatus: DocumentVersionStatus | null = readOnly ? latestStatus : 'brouillon';
  const displayedSha = readOnly && latestVersion ? latestVersion.bodySha256 : null;

  async function handleExport(format: 'pdf' | 'docx') {
    setOpenMenu(null);
    setError(null);

    // Si aucun changement non enregistre et une version existe, telechargement direct via la route versionnee.
    if (activeVersionId && !dirty) {
      window.location.assign(`/t/${slug}/documents/${activeVersionId}/export?format=${format}`);
      return;
    }

    // Sinon export fidele a la volee depuis le brouillon courant via POST export-preview.
    setExporting(format);
    try {
      const body = getCleanHtml();
      const res = await fetch(`/t/${slug}/documents/export-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          title,
          docCode,
          docTypeLabel,
          classification,
          semver: displayedSemver,
          ownerName,
          reviewDue,
          html: body,
          styleConfig: style,
          format,
        }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => 'Erreur export');
        setError(`Export ${format.toUpperCase()} impossible : ${txt.slice(0, 140)}`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildDocumentExportFilename(tenantName, docCode, title, displayedSemver, format);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      setError(`L’export ${format.toUpperCase()} a échoué. Réessayez.`);
    } finally {
      setExporting(null);
    }
  }

  function handlePrint() {
    setOpenMenu(null);
    const prevMode = mode;
    if (prevMode !== 'preview') {
      setPreviewHtml(getCleanHtml());
      setMode('preview');
      setTimeout(() => {
        window.print();
      }, 120);
    } else {
      window.print();
    }
  }

  function handleDownloadMarkdown() {
    setOpenMenu(null);
    const md = `# ${title}\n\n> ${tenantName} · ${docCode} · v${displayedSemver} · ${classificationLabel}\n\n${htmlToMarkdown(getCleanHtml())}`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = buildDocumentExportFilename(tenantName, docCode, title, displayedSemver, 'md');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function insertIsoBlock(kind: 'raci' | 'revisions' | 'checklist' | 'toc') {
    if (!editor || readOnly) return;
    const today = new Date().toLocaleDateString('fr-FR');
    const snippets: Record<typeof kind, string> = {
      raci:
        '<h3>Matrice de responsabilités (RACI)</h3><table><tbody><tr><th>Activité</th><th>Responsable (R)</th><th>Approbateur (A)</th><th>Consulté (C)</th><th>Informé (I)</th></tr><tr><td>Rédaction &amp; mise à jour</td><td>Rédacteur</td><td>Direction</td><td>Pilote processus</td><td>Équipes</td></tr><tr><td>Application &amp; contrôle</td><td>Équipe opérationnelle</td><td>Responsable</td><td>Qualité / RSSI</td><td>Direction</td></tr></tbody></table><p></p>',
      revisions: `<h3>Historique des révisions</h3><table><tbody><tr><th>Version</th><th>Date</th><th>Auteur</th><th>Nature de la modification</th></tr><tr><td>v${escapeHtml(semver)}</td><td>${today}</td><td>${escapeHtml(ownerName ?? 'Rédacteur')}</td><td>Création / révision maîtrisée</td></tr></tbody></table><p></p>`,
      checklist:
        '<h3>Liste de vérification (Audit)</h3><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Document revu et validé par le propriétaire désigné</p></li><li data-type="taskItem" data-checked="false"><p>Exigences applicables rattachées dans la Déclaration d’applicabilité</p></li><li data-type="taskItem" data-checked="false"><p>Preuves d’application archivées au coffre</p></li></ul><p></p>',
      toc: `<h2>Sommaire</h2><ol>${outline.map((h) => `<li>${escapeHtml(h.text)}</li>`).join('') || '<li>Objet et périmètre</li><li>Exigences et responsabilités</li><li>Révision</li>'}</ol><hr /><p></p>`,
    };
    editor.chain().focus().insertContent(snippets[kind]).run();
  }

  function applyFindReplace(replaceAll: boolean) {
    if (!editor || !findTerm.trim() || readOnly) return;
    const html = editor.getHTML();
    const escaped = findTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, replaceAll ? 'g' : '');
    const next = html.replace(regex, escapeHtml(replaceTerm));
    if (next !== html) {
      editor.commands.setContent(next);
      setDirty(true);
    }
  }

  function openVersionPreview(v: StudioVersionItem) {
    setError(null);
    start(async () => {
      const res = await getVersionSnapshotAction(slug, { versionId: v.id });
      if (!res.ok || !res.data.snapshot?.body) {
        setError(res.ok ? 'Cette version ne contient pas de texte rédigé.' : res.error.message);
        return;
      }
      const s = res.data.snapshot;
      setPreviewSnapshot({
        semver: s.semver,
        body: s.body ?? '',
        changeNote: s.changeNote,
        bodySha256: s.bodySha256,
        createdByName: s.createdByName,
        createdAt: new Date(s.createdAt).toLocaleString('fr-FR'),
      });
    });
  }

  function openVersionDiff(v: StudioVersionItem) {
    if (!editor) return;
    setError(null);
    start(async () => {
      const res = await getVersionSnapshotAction(slug, { versionId: v.id });
      if (!res.ok || !res.data.snapshot?.body) {
        setError(res.ok ? 'Impossible de comparer une version sans contenu texte.' : res.error.message);
        return;
      }
      setDiffModal({
        fromSemver: `v${res.data.snapshot.semver}`,
        toLabel: `Éditeur actuel (v${displayedSemver})`,
        fromText: stripHtmlForDiff(res.data.snapshot.body),
        toText: stripHtmlForDiff(editor.getHTML()),
      });
    });
  }

  function restoreVersion(v: StudioVersionItem) {
    if (!editor || readOnly) return;
    setError(null);
    start(async () => {
      const res = await getVersionSnapshotAction(slug, { versionId: v.id });
      if (!res.ok || !res.data.snapshot?.body) {
        setError(res.ok ? 'Cette version ne peut pas être restaurée dans l’éditeur.' : res.error.message);
        return;
      }
      editor.commands.setContent(res.data.snapshot.body);
      setPreviewHtml(res.data.snapshot.body);
      setStyle(res.data.snapshot.styleConfig);
      setChangeNote(`Restauration depuis v${v.semver}`);
      setShowNoteBar(true);
      setDirty(true);
      setSavedMsg(`Contenu et style de la v${v.semver} chargés. Enregistrez pour créer la v${semver}.`);
    });
  }

  function onImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !editor || readOnly) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Format d’image accepté : PNG, JPEG, WebP ou GIF.');
      return;
    }
    if (file.size > 1_500_000) {
      setError('Image trop volumineuse (1,5 Mo maximum).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        editor.chain().focus().setImage({ src: reader.result, alt: file.name }).run();
        setImageModal(null);
      }
    };
    reader.readAsDataURL(file);
  }

  function applyTemplate(tpl: RichDocumentTemplate) {
    if (!editor || readOnly) return;
    editor.commands.setContent(tpl.html);
    setPreviewHtml(tpl.html);
    setDirty(true);
    setTemplatesModal(false);
    setSavedMsg(`Modèle « ${tpl.title} » inséré.`);
  }

  const diffParts = useMemo(() => {
    if (!diffModal) return [];
    return diffWords(diffModal.fromText, diffModal.toText);
  }, [diffModal]);

  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const p of diffParts) {
      const count = p.value.trim() ? p.value.trim().split(/\s+/).length : 0;
      if (p.added) added += count;
      else if (p.removed) removed += count;
    }
    return { added, removed };
  }, [diffParts]);

  const activeBlock = editor?.isActive('heading', { level: 1 })
    ? 'h1'
    : editor?.isActive('heading', { level: 2 })
      ? 'h2'
      : editor?.isActive('heading', { level: 3 })
        ? 'h3'
        : editor?.isActive('bulletList')
          ? 'bullet'
          : editor?.isActive('orderedList')
            ? 'ordered'
            : editor?.isActive('taskList')
              ? 'task'
              : editor?.isActive('blockquote')
                ? 'blockquote'
                : editor?.isActive('codeBlock')
                  ? 'code'
                  : 'p';

  const filteredTemplates =
    tplCat === 'tous' ? DOCUMENT_TEMPLATE_CATALOG : DOCUMENT_TEMPLATE_CATALOG.filter((t) => t.category === tplCat);

  const statusPillLabel =
    displayedStatus === 'publie' ? 'Publiée' : displayedStatus === 'en_revue' ? 'En approbation' : 'Brouillon';

  return (
    <div className="doc-studio-shell">
      {/* 1. Barre superieure epuree 52px */}
      <header className="doc-studio-topbar">
        <div className="doc-topbar-left">
          <a className="doc-back-link" href={`/t/${slug}/documents`}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10 3.5 5.5 8 10 12.5" />
            </svg>
            <span>Documents</span>
          </a>
          <span className="doc-topbar-sep" />
          <span className="ds-id">{docCode}</span>
          <h1 className="doc-studio-title" title={title}>{title}</h1>
          <span className={`doc-status doc-status--${displayedStatus ?? 'brouillon'}`}>
            v{displayedSemver} · {statusPillLabel}
          </span>
          <span className={`doc-class doc-class--${classification}`}>{classificationLabel}</span>
        </div>

        <div className="doc-topbar-center">
          <div className="doc-mode-seg" role="tablist" aria-label="Mode d’affichage">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'edit'}
              className={mode === 'edit' ? 'is-active' : undefined}
              onClick={() => setMode('edit')}
            >
              Édition
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'preview'}
              className={mode === 'preview' ? 'is-active' : undefined}
              onClick={() => {
                setPreviewHtml(getCleanHtml());
                setMode('preview');
              }}
            >
              Aperçu A4
            </button>
          </div>
          <span className={`doc-save-state${dirty ? ' is-dirty' : ''}`}>
            <span className="doc-save-dot" aria-hidden="true" />
            {dirty ? 'Non enregistré' : 'Enregistré'}
          </span>
        </div>

        <div className="doc-topbar-right">
          {/* Menu Exporter */}
          <div className="doc-popover-wrap" data-studio-popover>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-expanded={openMenu === 'export'}
              aria-haspopup="menu"
              disabled={exporting !== null}
              onClick={() => setOpenMenu((m) => (m === 'export' ? null : 'export'))}
            >
              {exporting ? `Export ${exporting.toUpperCase()}…` : 'Exporter'}
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ marginLeft: 4 }}>
                <path d="M4.5 6.5 8 10l3.5-3.5" />
              </svg>
            </button>
            {openMenu === 'export' ? (
              <div className="doc-dropdown-menu is-right" role="menu">
                <button type="button" role="menuitem" onClick={() => handleExport('pdf')}>
                  <span>PDF vectoriel (.pdf)</span>
                  <small>A4 · Polices intégrées</small>
                </button>
                <button type="button" role="menuitem" onClick={() => handleExport('docx')}>
                  <span>Word natif (.docx)</span>
                  <small>Éditable · Charte exacte</small>
                </button>
                <div className="doc-dropdown-divider" />
                <button type="button" role="menuitem" onClick={handlePrint}>
                  <span>Imprimer / PDF natif</span>
                  <small>Ctrl+P</small>
                </button>
                <button type="button" role="menuitem" onClick={handleDownloadMarkdown}>
                  <span>Markdown (.md)</span>
                  <small>Texte structuré</small>
                </button>
              </div>
            ) : null}
          </div>

          {readOnly ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={startNewDraftFromPublished}>
              Nouvelle version v{nextSemver}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={pending}
                onClick={() => saveVersion('draft')}
                title="Enregistrer le brouillon (Ctrl+S)"
              >
                {pending ? 'Enregistrement…' : 'Enregistrer'}
              </button>
              {canApprove ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={pending}
                  onClick={() => saveVersion('publish')}
                >
                  Publier
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={pending}
                  onClick={() => saveVersion('review')}
                >
                  Soumettre
                </button>
              )}
            </>
          )}

          <button
            type="button"
            className={`doc-icon-toggle${outlineOpen ? ' is-on' : ''}`}
            title={outlineOpen ? 'Masquer le sommaire' : 'Afficher le sommaire'}
            aria-label="Basculer le sommaire"
            onClick={() => setOutlineOpen((v) => !v)}
          >
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2.5 4h11M2.5 8h8M2.5 12h10" />
            </svg>
          </button>

          <button
            type="button"
            className={`doc-icon-toggle${inspectorOpen ? ' is-on' : ''}`}
            title={inspectorOpen ? 'Masquer l’inspecteur' : 'Afficher l’inspecteur'}
            aria-label="Basculer l’inspecteur"
            onClick={() => setInspectorOpen((v) => !v)}
          >
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
              <path d="M9.5 2.5v11" />
            </svg>
          </button>

          <ThemeToggle />
        </div>
      </header>

      {/* Banniere version publiee / scellee en lecture seule */}
      {readOnly && latestVersion ? (
        <div className="doc-readonly-banner">
          <span className="doc-readonly-copy">
            <strong>
              Version v{latestVersion.semver} {latestVersion.status === 'publie' ? 'publiée et scellée' : 'en cours d’approbation'}
              {latestVersion.bodySha256 ? ` SHA-256 (${latestVersion.bodySha256.slice(0, 8)})` : ''}
            </strong>
            <span> · Créez un brouillon v{nextSemver} pour modifier le contenu.</span>
          </span>
          <button type="button" className="btn btn-primary btn-sm" onClick={startNewDraftFromPublished}>
            Créer un brouillon v{nextSemver}
          </button>
        </div>
      ) : null}

      {/* Banniere recuperation brouillon local */}
      {recoverable && !readOnly ? (
        <div className="doc-notice-banner">
          <span>
            Brouillon local non enregistré détecté ({recoverable.savedAt ? new Date(recoverable.savedAt).toLocaleString('fr-FR') : 'récent'}).
          </span>
          <div className="doc-notice-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                editor?.commands.setContent(recoverable.html);
                setPreviewHtml(recoverable.html);
                setDirty(true);
                setRecoverable(null);
              }}
            >
              Restaurer
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                try {
                  localStorage.removeItem(draftStorageKey);
                } catch {
                  // ignore
                }
                setRecoverable(null);
              }}
            >
              Ignorer
            </button>
          </div>
        </div>
      ) : null}

      {/* Retours erreur / confirmation */}
      {error ? (
        <div className="doc-feedback-banner is-error" role="alert">
          <span>{error}</span>
          <button type="button" className="doc-banner-close" onClick={() => setError(null)} aria-label="Fermer">×</button>
        </div>
      ) : null}
      {savedMsg ? (
        <div className="doc-feedback-banner is-ok" role="status">
          <span>{savedMsg}</span>
          <button type="button" className="doc-banner-close" onClick={() => setSavedMsg(null)} aria-label="Fermer">×</button>
        </div>
      ) : null}

      {/* 2. Barre de mise en forme monoligne (masquee en Apercu A4 et en lecture seule) */}
      {editor && mode === 'edit' && !readOnly ? (
        <div className="doc-format-bar" role="toolbar" aria-label="Mise en forme">
          <div className="doc-fb-group">
            <button
              type="button"
              className="doc-fb-btn"
              title="Annuler (Ctrl+Z)"
              disabled={!editor.can().undo()}
              onClick={() => editor.chain().focus().undo().run()}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4.5 6.5H10a3.2 3.2 0 1 1 0 6.4H7.5M4.5 6.5 7 4M4.5 6.5 7 9" />
              </svg>
            </button>
            <button
              type="button"
              className="doc-fb-btn"
              title="Rétablir (Ctrl+Y)"
              disabled={!editor.can().redo()}
              onClick={() => editor.chain().focus().redo().run()}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11.5 6.5H6a3.2 3.2 0 1 0 0 6.4h2.5M11.5 6.5 9 4M11.5 6.5 9 9" />
              </svg>
            </button>
          </div>

          <span className="doc-fb-sep" />

          <select
            className="doc-fb-select"
            aria-label="Type de bloc"
            value={activeBlock}
            onChange={(e) => {
              const v = e.target.value;
              const ch = editor.chain().focus();
              if (v === 'p') ch.setParagraph().run();
              else if (v === 'h1') ch.setHeading({ level: 1 }).run();
              else if (v === 'h2') ch.setHeading({ level: 2 }).run();
              else if (v === 'h3') ch.setHeading({ level: 3 }).run();
              else if (v === 'bullet') ch.toggleBulletList().run();
              else if (v === 'ordered') ch.toggleOrderedList().run();
              else if (v === 'task') ch.toggleTaskList().run();
              else if (v === 'blockquote') ch.toggleBlockquote().run();
              else if (v === 'code') ch.toggleCodeBlock().run();
            }}
          >
            <option value="p">Paragraphe</option>
            <option value="h1">Titre 1</option>
            <option value="h2">Titre 2</option>
            <option value="h3">Titre 3</option>
            <option value="bullet">Liste à puces</option>
            <option value="ordered">Liste numérotée</option>
            <option value="task">Liste de tâches</option>
            <option value="blockquote">Citation</option>
            <option value="code">Bloc de code</option>
          </select>

          <span className="doc-fb-sep" />

          <div className="doc-fb-group">
            <button type="button" className={`doc-fb-btn${editor.isActive('bold') ? ' is-on' : ''}`} title="Gras (Ctrl+B)" onClick={() => editor.chain().focus().toggleBold().run()}>
              <b>B</b>
            </button>
            <button type="button" className={`doc-fb-btn${editor.isActive('italic') ? ' is-on' : ''}`} title="Italique (Ctrl+I)" onClick={() => editor.chain().focus().toggleItalic().run()}>
              <i>I</i>
            </button>
            <button type="button" className={`doc-fb-btn${editor.isActive('underline') ? ' is-on' : ''}`} title="Souligné (Ctrl+U)" onClick={() => editor.chain().focus().toggleUnderline().run()}>
              <u>U</u>
            </button>
            <button type="button" className={`doc-fb-btn${editor.isActive('strike') ? ' is-on' : ''}`} title="Barré" onClick={() => editor.chain().focus().toggleStrike().run()}>
              <s>S</s>
            </button>
            <button type="button" className={`doc-fb-btn is-mono${editor.isActive('code') ? ' is-on' : ''}`} title="Code en ligne" onClick={() => editor.chain().focus().toggleCode().run()}>
              {'</>'}
            </button>
          </div>

          <span className="doc-fb-sep" />

          <div className="doc-fb-group">
            <button type="button" className={`doc-fb-btn${editor.isActive({ textAlign: 'left' }) ? ' is-on' : ''}`} title="Aligner à gauche" onClick={() => editor.chain().focus().setTextAlign('left').run()}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2.5 4h11M2.5 8h7.5M2.5 12h9.5" /></svg>
            </button>
            <button type="button" className={`doc-fb-btn${editor.isActive({ textAlign: 'center' }) ? ' is-on' : ''}`} title="Centrer" onClick={() => editor.chain().focus().setTextAlign('center').run()}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2.5 4h11M4.2 8h7.6M3.2 12h9.6" /></svg>
            </button>
            <button type="button" className={`doc-fb-btn${editor.isActive({ textAlign: 'right' }) ? ' is-on' : ''}`} title="Aligner à droite" onClick={() => editor.chain().focus().setTextAlign('right').run()}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2.5 4h11M6 8h7.5M4 12h9.5" /></svg>
            </button>
            <button type="button" className={`doc-fb-btn${editor.isActive({ textAlign: 'justify' }) ? ' is-on' : ''}`} title="Justifier" onClick={() => editor.chain().focus().setTextAlign('justify').run()}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" /></svg>
            </button>
          </div>

          <span className="doc-fb-sep" />

          {/* Popover Couleur texte */}
          <div className="doc-popover-wrap" data-studio-popover>
            <button
              type="button"
              className={`doc-fb-btn${openMenu === 'color' ? ' is-on' : ''}`}
              title="Couleur du texte"
              onClick={() => setOpenMenu((m) => (m === 'color' ? null : 'color'))}
            >
              <span className="doc-color-glyph">A</span>
            </button>
            {openMenu === 'color' ? (
              <div className="doc-swatch-popover">
                <div className="doc-swatch-title">Couleur du texte</div>
                <div className="doc-swatch-row">
                  {TEXT_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className="doc-swatch-chip"
                      style={{ backgroundColor: c.value }}
                      title={c.label}
                      onClick={() => {
                        editor.chain().focus().setColor(c.value).run();
                        setOpenMenu(null);
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className="doc-swatch-chip is-clear"
                    title="Réinitialiser"
                    onClick={() => {
                      editor.chain().focus().unsetColor().run();
                      setOpenMenu(null);
                    }}
                  />
                </div>
              </div>
            ) : null}
          </div>

          {/* Popover Surlignage */}
          <div className="doc-popover-wrap" data-studio-popover>
            <button
              type="button"
              className={`doc-fb-btn${editor.isActive('highlight') || openMenu === 'highlight' ? ' is-on' : ''}`}
              title="Surlignage"
              onClick={() => setOpenMenu((m) => (m === 'highlight' ? null : 'highlight'))}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="m9.5 3.5 3 3-6 6H3.5v-3l6-6Z" />
                <path d="M2.5 14h11" />
              </svg>
            </button>
            {openMenu === 'highlight' ? (
              <div className="doc-swatch-popover">
                <div className="doc-swatch-title">Surlignage</div>
                <div className="doc-swatch-row">
                  {HIGHLIGHT_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className="doc-swatch-chip"
                      style={{ backgroundColor: c.value }}
                      title={c.label}
                      onClick={() => {
                        editor.chain().focus().toggleHighlight({ color: c.value }).run();
                        setOpenMenu(null);
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className="doc-swatch-chip is-clear"
                    title="Effacer le surlignage"
                    onClick={() => {
                      editor.chain().focus().unsetHighlight().run();
                      setOpenMenu(null);
                    }}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className={`doc-fb-btn${editor.isActive('link') ? ' is-on' : ''}`}
            title="Lien hypertexte"
            onClick={() => {
              const prev = (editor.getAttributes('link').href as string | undefined) ?? '';
              setLinkModal({ url: prev });
            }}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6.8 9.2 9.2 6.8M5.6 11.4l-1 1a2.3 2.3 0 0 1-3.2-3.2l1.8-1.8a2.3 2.3 0 0 1 3.2 0M10.4 4.6l1-1a2.3 2.3 0 0 1 3.2 3.2l-1.8 1.8a2.3 2.3 0 0 1-3.2 0" />
            </svg>
          </button>

          <span className="doc-fb-sep" />

          {/* Menu + Inserer */}
          <div className="doc-popover-wrap" data-studio-popover>
            <button
              type="button"
              className={`doc-fb-insert-btn${openMenu === 'insert' ? ' is-on' : ''}`}
              onClick={() => setOpenMenu((m) => (m === 'insert' ? null : 'insert'))}
            >
              + Insérer
              <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4.5 6.5 8 10l3.5-3.5" />
              </svg>
            </button>
            {openMenu === 'insert' ? (
              <div className="doc-dropdown-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
                    setOpenMenu(null);
                  }}
                >
                  <span>Tableau 3×3</span>
                  <small>Avec en-tête</small>
                </button>
                <div className="doc-dropdown-divider" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    editor.chain().focus().setCallout({ tone: 'info', title: CALLOUT_DEFAULT_TITLES.info }).run();
                    setOpenMenu(null);
                  }}
                >
                  <span>Encadré Information</span>
                  <small>Note ISO</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    editor.chain().focus().setCallout({ tone: 'warning', title: CALLOUT_DEFAULT_TITLES.warning }).run();
                    setOpenMenu(null);
                  }}
                >
                  <span>Encadré Attention</span>
                  <small>Vigilance</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    editor.chain().focus().setCallout({ tone: 'critical', title: CALLOUT_DEFAULT_TITLES.critical }).run();
                    setOpenMenu(null);
                  }}
                >
                  <span>Encadré Critique</span>
                  <small>Exigence</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    editor.chain().focus().setCallout({ tone: 'success', title: CALLOUT_DEFAULT_TITLES.success }).run();
                    setOpenMenu(null);
                  }}
                >
                  <span>Encadré Conforme</span>
                  <small>Bonne pratique</small>
                </button>
                <div className="doc-dropdown-divider" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setImageModal({ url: '', alt: '' });
                    setOpenMenu(null);
                  }}
                >
                  <span>Image</span>
                  <small>PNG, JPEG, WebP</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    editor.chain().focus().setHorizontalRule().run();
                    setOpenMenu(null);
                  }}
                >
                  <span>Séparateur</span>
                  <small>Filet horizontal</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    editor.chain().focus().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).run();
                    setOpenMenu(null);
                  }}
                >
                  <span>Saut de page A4</span>
                  <small>Nouvelle page</small>
                </button>
                <div className="doc-dropdown-divider" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTemplatesModal(true);
                    setOpenMenu(null);
                  }}
                >
                  <span>Modèle ISO…</span>
                  <small>12 modèles auditables</small>
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className={`doc-fb-btn${findOpen ? ' is-on' : ''}`}
            title="Rechercher / Remplacer (Ctrl+H)"
            onClick={() => setFindOpen((v) => !v)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <circle cx="7.2" cy="7.2" r="4.5" />
              <path d="m10.7 10.7 2.8 2.8" />
            </svg>
          </button>

          <button
            type="button"
            className={`doc-fb-btn${showNoteBar ? ' is-on' : ''}`}
            title="Numéro de version & note de révision"
            onClick={() => setShowNoteBar((v) => !v)}
          >
            <span className="doc-fb-ver-tag">v{semver}</span>
          </button>

          <span className="doc-fb-spacer" />
          <span className="doc-slash-hint">Tapez <kbd>/</kbd> pour insérer</span>
        </div>
      ) : null}

      {/* Barre de note de version & semver (compacte, depliable ou auto quand dirty) */}
      {!readOnly && (showNoteBar || dirty) && mode === 'edit' ? (
        <div className="doc-save-bar">
          <label className="doc-save-ver">
            <span>Version</span>
            <input
              value={semver}
              onChange={(e) => setSemver(e.target.value)}
              aria-label="Numéro de version"
            />
          </label>
          <input
            className="doc-save-note"
            value={changeNote}
            onChange={(e) => setChangeNote(e.target.value)}
            placeholder="Note de version facultative (ex. Mise à jour clauses A.8.24 et revue annuelle)…"
            aria-label="Note de version"
          />
          <span className="doc-save-shortcut">Ctrl+S</span>
        </div>
      ) : null}

      {/* Barre Rechercher / Remplacer */}
      {findOpen && !readOnly && mode === 'edit' ? (
        <div className="doc-find-strip">
          <input
            value={findTerm}
            onChange={(e) => setFindTerm(e.target.value)}
            placeholder="Rechercher dans le document…"
            aria-label="Rechercher"
          />
          <input
            value={replaceTerm}
            onChange={(e) => setReplaceTerm(e.target.value)}
            placeholder="Remplacer par…"
            aria-label="Remplacer par"
          />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => applyFindReplace(false)}>
            Remplacer
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => applyFindReplace(true)}>
            Tout remplacer
          </button>
          <button type="button" className="doc-banner-close" onClick={() => setFindOpen(false)} aria-label="Fermer">×</button>
        </div>
      ) : null}

      {/* 3. Espace de travail 3 colonnes : Sommaire | Feuille A4 | Inspecteur */}
      <div
        className={`doc-studio-workspace${outlineOpen ? ' has-outline' : ''}${inspectorOpen ? ' has-inspector' : ''}`}
      >
        {/* Sommaire pliable a gauche */}
        {outlineOpen ? (
          <aside className="doc-outline-pane" aria-label="Sommaire du document">
            <div className="doc-outline-head">
              <span>Sommaire</span>
              <span className="doc-outline-count">{outline.length}</span>
            </div>
            <nav className="doc-outline-nav">
              {outline.length === 0 ? (
                <p className="doc-outline-empty">
                  Ajoutez des titres (Titre 1, Titre 2…) pour structurer le sommaire.
                </p>
              ) : (
                outline.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`doc-outline-link is-l${item.level}`}
                    title={item.text}
                    onClick={() => {
                      const target = paperRef.current?.querySelector(`#${CSS.escape(item.id)}`);
                      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                  >
                    {item.text}
                  </button>
                ))
              )}
            </nav>
            <div className="doc-outline-foot">
              <span>{words} mots</span>
              <span>·</span>
              <span>{estimatedPages} page{estimatedPages > 1 ? 's' : ''} A4</span>
            </div>
          </aside>
        ) : null}

        {/* Centre : barres contextuelles flottantes + Feuille A4 */}
        <div className="doc-canvas-column">
          {/* Barre contextuelle TABLEAU (uniquement quand curseur dans un tableau) */}
          {editor && inTable && mode === 'edit' && !readOnly ? (
            <div className="doc-context-bar" role="toolbar" aria-label="Outils de tableau">
              <span className="doc-context-tag">Tableau</span>
              <button type="button" className="doc-ctx-btn" onClick={() => editor.chain().focus().addColumnBefore().run()}>+ Col avant</button>
              <button type="button" className="doc-ctx-btn" onClick={() => editor.chain().focus().addColumnAfter().run()}>+ Col après</button>
              <button type="button" className="doc-ctx-btn" onClick={() => editor.chain().focus().addRowBefore().run()}>+ Ligne avant</button>
              <button type="button" className="doc-ctx-btn" onClick={() => editor.chain().focus().addRowAfter().run()}>+ Ligne après</button>
              <span className="doc-fb-sep" />
              <button type="button" className="doc-ctx-btn" onClick={() => editor.chain().focus().toggleHeaderRow().run()}>En-tête</button>
              <button type="button" className="doc-ctx-btn" onClick={() => editor.chain().focus().mergeOrSplit().run()}>Fusionner/Scinder</button>
              <span className="doc-fb-sep" />
              <span className="doc-ctx-swatches" aria-label="Couleur de cellule">
                {CELL_BG_COLORS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    className={`doc-swatch-chip is-sm${c.value === '' ? ' is-clear' : ''}`}
                    style={c.value ? { backgroundColor: c.value } : undefined}
                    title={`Cellule : ${c.label}`}
                    onClick={() => editor.chain().focus().setCellAttribute('backgroundColor', c.value || null).run()}
                  />
                ))}
              </span>
              <span className="doc-fb-sep" />
              <button type="button" className="doc-ctx-btn is-danger" onClick={() => editor.chain().focus().deleteColumn().run()}>Suppr. col</button>
              <button type="button" className="doc-ctx-btn is-danger" onClick={() => editor.chain().focus().deleteRow().run()}>Suppr. ligne</button>
              <button type="button" className="doc-ctx-btn is-danger" onClick={() => editor.chain().focus().deleteTable().run()}>Suppr. tableau</button>
            </div>
          ) : null}

          {/* Barre contextuelle ENCADRE CALLOUT */}
          {editor && activeCallout && mode === 'edit' && !readOnly ? (
            <div className="doc-context-bar" role="toolbar" aria-label="Outils d’encadré">
              <span className="doc-context-tag">Encadré</span>
              {(['info', 'warning', 'critical', 'success'] as DocCalloutTone[]).map((tone) => (
                <button
                  key={tone}
                  type="button"
                  className={`doc-ctx-btn${activeCallout.tone === tone ? ' is-on' : ''}`}
                  onClick={() => {
                    editor.chain().focus().updateCallout({ tone }).run();
                    setActiveCallout((prev) => (prev ? { ...prev, tone } : prev));
                  }}
                >
                  {tone === 'info' ? 'Info' : tone === 'warning' ? 'Attention' : tone === 'critical' ? 'Critique' : 'Conforme'}
                </button>
              ))}
              <input
                type="text"
                className="doc-ctx-input"
                value={activeCallout.title}
                placeholder="Titre de l’encadré…"
                aria-label="Titre de l’encadré"
                onChange={(e) => {
                  const nextTitle = e.target.value;
                  setActiveCallout((prev) => (prev ? { ...prev, title: nextTitle } : prev));
                  editor.commands.updateCallout({ title: nextTitle });
                }}
              />
              <button
                type="button"
                className="doc-ctx-btn is-danger"
                onClick={() => editor.chain().focus().unsetCallout().run()}
              >
                Retirer
              </button>
            </div>
          ) : null}

          <StudioPaper
            style={style}
            classification={classification}
            title={title}
            docCode={docCode}
            docTypeLabel={docTypeLabel}
            semver={displayedSemver}
            status={displayedStatus}
            tenantName={tenantName}
            tenantLogo={tenantLogo}
            tenantFooterText={tenantFooterText}
            tenantLegalMention={tenantLegalMention}
            ownerName={ownerName}
            reviewDue={reviewDue}
            bodySha256={displayedSha}
            mode={mode}
            previewHtml={previewHtml}
            paperRef={paperRef}
            onEstimatedPagesChange={setEstimatedPages}
          >
            <EditorContent editor={editor} />
          </StudioPaper>

          <SlashMenu editor={editor} enabled={mode === 'edit' && !readOnly} />
        </div>

        {/* Inspecteur pliable a droite */}
        {inspectorOpen ? (
          <StudioInspector
            slug={slug}
            docCode={docCode}
            docTypeLabel={docTypeLabel}
            classification={classification}
            classificationLabel={classificationLabel}
            processName={processName}
            ownerName={ownerName}
            reviewDue={reviewDue}
            tenantBrandColor={tenantBrandColor}
            orgDefaultStyle={orgDefaultStyle}
            style={style}
            versions={versions}
            activeVersionId={latestVersionId}
            words={words}
            chars={chars}
            estimatedPages={estimatedPages}
            pending={pending}
            readOnly={readOnly}
            onStyleChange={updateStyle}
            onApplyOrgStyle={() => {
              setStyle(orgDefaultStyle);
              setDirty(true);
              setSavedMsg('Charte de l’entreprise appliquée en aperçu.');
            }}
            onSaveStyle={saveStyleOnly}
            onPreviewVersion={openVersionPreview}
            onDiffVersion={openVersionDiff}
            onRestoreVersion={restoreVersion}
            onOpenTemplates={() => setTemplatesModal(true)}
            onInsertIsoBlock={insertIsoBlock}
          />
        ) : null}
      </div>

      {/* Modale Lien */}
      {linkModal && editor ? (
        <Dialog title="Insérer ou modifier un lien" onClose={() => setLinkModal(null)}>
          <label className="field">
            URL (https://, mailto: ou #ancre)
            <input
              type="url"
              value={linkModal.url}
              onChange={(e) => setLinkModal({ url: e.target.value })}
              placeholder="https://…"
              autoFocus
            />
          </label>
          <div className="dialog-actions">
            {editor.isActive('link') ? (
              <button
                type="button"
                className="btn btn-danger-ghost btn-sm"
                onClick={() => {
                  editor.chain().focus().unsetLink().run();
                  setLinkModal(null);
                }}
              >
                Supprimer le lien
              </button>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLinkModal(null)}>Annuler</button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                const u = linkModal.url.trim();
                if (!u) editor.chain().focus().unsetLink().run();
                else if (/^(https?:|mailto:|#|\/)/i.test(u)) editor.chain().focus().setLink({ href: u }).run();
                else setError('URL non autorisée : utilisez https://, mailto: ou #ancre.');
                setLinkModal(null);
              }}
            >
              Appliquer
            </button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Image */}
      {imageModal && editor ? (
        <Dialog title="Insérer une image" onClose={() => setImageModal(null)}>
          <label className="field">
            Téléverser depuis l’ordinateur (PNG, JPEG, WebP · 1,5 Mo max)
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={onImageUpload} />
          </label>
          <label className="field">
            Ou saisir une URL d’image (https://)
            <input
              value={imageModal.url}
              onChange={(e) => setImageModal({ ...imageModal, url: e.target.value })}
              placeholder="https://…"
            />
          </label>
          <label className="field">
            Texte alternatif
            <input
              value={imageModal.alt}
              onChange={(e) => setImageModal({ ...imageModal, alt: e.target.value })}
              placeholder="Ex. Schéma d’architecture réseau"
            />
          </label>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImageModal(null)}>Annuler</button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!imageModal.url.trim()}
              onClick={() => {
                const u = imageModal.url.trim();
                if (!/^https?:\/\//i.test(u)) {
                  setError('URL d’image invalide (https:// requis).');
                  return;
                }
                editor.chain().focus().setImage({ src: u, alt: imageModal.alt.trim() || undefined }).run();
                setImageModal(null);
              }}
            >
              Insérer
            </button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Modeles ISO */}
      {templatesModal ? (
        <Dialog title="Bibliothèque de modèles ISO / SMSI / QMS" onClose={() => setTemplatesModal(false)}>
          <p className="risk-mut-hint" style={{ marginTop: 0 }}>
            Remplace le contenu courant dans l’éditeur par une structure auditable. Votre charte visuelle est conservée.
          </p>
          <div className="ds-tabs" style={{ marginBottom: 8 }}>
            <button type="button" className={`ds-tab${tplCat === 'tous' ? ' is-active' : ''}`} onClick={() => setTplCat('tous')}>
              Tous ({DOCUMENT_TEMPLATE_CATALOG.length})
            </button>
            {(Object.keys(TEMPLATE_CATEGORY_LABEL) as TemplateCategory[]).map((c) => (
              <button key={c} type="button" className={`ds-tab${tplCat === c ? ' is-active' : ''}`} onClick={() => setTplCat(c)}>
                {TEMPLATE_CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
          <div className="tpl-list">
            {filteredTemplates.map((t) => (
              <div key={t.key} className={`tpl-card${t.docType === docType ? ' is-match' : ''}`}>
                <div>
                  <div className="tpl-card-head">
                    <strong>{t.title}</strong>
                    <span className="ds-chip">{t.normRef}</span>
                  </div>
                  <p className="ds-muted" style={{ fontSize: 12, margin: '3px 0 0' }}>{t.description}</p>
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => applyTemplate(t)}>
                  Utiliser
                </button>
              </div>
            ))}
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTemplatesModal(false)}>Fermer</button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Apercu d'une version historique */}
      {previewSnapshot ? (
        <Dialog title={`Aperçu version v${previewSnapshot.semver}`} onClose={() => setPreviewSnapshot(null)}>
          <p className="risk-mut-hint" style={{ marginTop: 0 }}>
            {previewSnapshot.createdByName ?? 'Auteur'} · {previewSnapshot.createdAt}
            {previewSnapshot.bodySha256 ? ` · SHA-256 ${previewSnapshot.bodySha256.slice(0, 12)}` : ''}
          </p>
          {previewSnapshot.changeNote ? (
            <p className="ds-muted" style={{ fontSize: 12, marginTop: 0 }}>Note : {previewSnapshot.changeNote}</p>
          ) : null}
          <div className="doc-body-view" dangerouslySetInnerHTML={{ __html: sanitizeDocumentHtml(previewSnapshot.body) }} />
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewSnapshot(null)}>Fermer</button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Comparaison (Diff visuel) */}
      {diffModal ? (
        <Dialog title={`Comparer ${diffModal.fromSemver} et ${diffModal.toLabel}`} onClose={() => setDiffModal(null)}>
          <div style={{ display: 'flex', gap: 10, marginBottom: 10, fontSize: 12 }}>
            <span className="doc-diff-add">+{diffStats.added} mots ajoutés</span>
            <span className="doc-diff-del">-{diffStats.removed} mots supprimés</span>
          </div>
          <div className="doc-diff-view">
            {diffParts.map((part, idx) =>
              part.added ? (
                <ins key={idx} className="doc-diff-add">{part.value}</ins>
              ) : part.removed ? (
                <del key={idx} className="doc-diff-del">{part.value}</del>
              ) : (
                <span key={idx}>{part.value}</span>
              ),
            )}
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDiffModal(null)}>Fermer</button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
