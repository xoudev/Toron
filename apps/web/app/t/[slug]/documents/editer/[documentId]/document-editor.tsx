'use client';

import {
  DOCUMENT_ACCENT_PRESETS,
  DOCUMENT_FONT_LABELS,
  DOCUMENT_LAYOUT_LABELS,
  DOCUMENT_MARGIN_LABELS,
  DOCUMENT_TEMPLATE_CATALOG,
  TEMPLATE_CATEGORY_LABEL,
  htmlToMarkdown,
  type DocumentClassification,
  type DocumentFontPreset,
  type DocumentLayoutPreset,
  type DocumentLogoPosition,
  type DocumentMarginPreset,
  type DocumentOrientation,
  type DocumentStyleConfig,
  type DocumentType,
  type DocumentVersionStatus,
  type RichDocumentTemplate,
  type TemplateCategory,
} from '@toron/core';
import { Dialog } from '@toron/ui';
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
import { PageBreak, StyledTableCell, StyledTableHeader } from '@/lib/tiptap-extensions';

import {
  getVersionSnapshotAction,
  publishVersionAction,
  submitVersionForReviewAction,
  updateDocumentStyleAction,
  writeVersionAction,
} from '../../document-actions';

export interface StudioVersionItem {
  id: string;
  semver: string;
  status: DocumentVersionStatus;
  hasBody: boolean;
  changeNote: string | null;
  bodySha256: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  createdAt: string;
}

interface OutlineItem {
  id: string;
  level: 1 | 2 | 3;
  text: string;
}

const TEXT_COLORS = [
  { label: 'Encre', value: '#11161c' },
  { label: 'Ardoise', value: '#475569' },
  { label: 'Forêt', value: '#14532d' },
  { label: 'Rouge', value: '#b91c1c' },
  { label: 'Ambre', value: '#b45309' },
  { label: 'Marine', value: '#1d4ed8' },
  { label: 'Violet', value: '#6d28d9' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Jaune', value: '#fef08a' },
  { label: 'Vert', value: '#dcfce7' },
  { label: 'Bleu', value: '#dbeafe' },
  { label: 'Corail', value: '#fee2e2' },
  { label: 'Sable', value: '#f3f1e8' },
];

const CELL_BG_COLORS = [
  { label: 'Aucun', value: '' },
  { label: 'En-tête gris', value: '#f1f5f9' },
  { label: 'Vert doux', value: '#ecfdf5' },
  { label: 'Ambre doux', value: '#fffbeb' },
  { label: 'Rouge doux', value: '#fef2f2' },
  { label: 'Bleu doux', value: '#eff6ff' },
];

const FONT_CSS: Record<DocumentFontPreset, string> = {
  sans: "'IBM Plex Sans', 'Inter', system-ui, -apple-system, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  corporate: "'Segoe UI', Calibri, 'Helvetica Neue', Arial, sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
};

const MARGIN_PX: Record<DocumentMarginPreset, string> = {
  etroites: '28px 34px',
  normales: '42px 52px',
  larges: '56px 68px',
};

const CLASS_BADGE_COLORS: Record<DocumentClassification, { bg: string; fg: string; border: string }> = {
  public: { bg: '#ecfdf5', fg: '#166534', border: '#86efac' },
  interne: { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1' },
  confidentiel: { bg: '#fffbeb', fg: '#92400e', border: '#fcd34d' },
  restreint: { bg: '#fef2f2', fg: '#991b1b', border: '#fca5a5' },
};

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

  const [semver, setSemver] = useState(nextSemver);
  const [changeNote, setChangeNote] = useState('');
  const [style, setStyle] = useState<DocumentStyleConfig>(initialStyle);
  const [railTab, setRailTab] = useState<'plan' | 'style' | 'historique'>('plan');
  const [focusMode, setFocusMode] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [words, setWords] = useState(0);
  const [chars, setChars] = useState(0);
  const [inTable, setInTable] = useState(false);
  const [recoverable, setRecoverable] = useState<{ html: string; savedAt: string } | null>(null);

  // Modales natives Toron (zéro window.prompt / window.confirm)
  const [linkModal, setLinkModal] = useState<{ url: string } | null>(null);
  const [tableModal, setTableModal] = useState<{ rows: number; cols: number; withHeaderRow: boolean } | null>(null);
  const [imageModal, setImageModal] = useState<{ url: string; alt: string } | null>(null);
  const [templatesModal, setTemplatesModal] = useState(false);
  const [tplCat, setTplCat] = useState<'tous' | TemplateCategory>('tous');
  const [findOpen, setFindOpen] = useState(false);
  const [findTerm, setFindTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');

  // Historique / Aperçu / Diff visuel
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

  const editor = useEditor({
    immediatelyRender: false,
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
      PageBreak,
      Placeholder.configure({
        placeholder: 'Commencez la rédaction ou insérez un bloc ISO depuis la barre latérale…',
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
      setDirty(true);
      setSavedMsg(null);
      const html = ed.getHTML();
      const c = ed.storage.characterCount?.characters?.() ?? 0;
      const w = ed.storage.characterCount?.words?.() ?? 0;
      setChars(c);
      setWords(w);
      syncOutlineFromDom();
      try {
        localStorage.setItem(draftStorageKey, JSON.stringify({ html, savedAt: new Date().toISOString() }));
      } catch {
        // quota localStorage plein
      }
    },
    onSelectionUpdate: ({ editor: ed }) => {
      setInTable(ed.isActive('table'));
    },
  });

  const syncOutlineFromDom = useCallback(() => {
    const root = paperRef.current?.querySelector('.ProseMirror');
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

  useEffect(() => {
    if (!editor) return;
    setChars(editor.storage.characterCount?.characters?.() ?? 0);
    setWords(editor.storage.characterCount?.words?.() ?? 0);
    setInTable(editor.isActive('table'));
    const timer = setTimeout(syncOutlineFromDom, 80);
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
    return () => clearTimeout(timer);
  }, [editor, draftStorageKey, initialBody, syncOutlineFromDom]);

  function getCleanHtml(): string {
    const raw = editor?.getHTML() ?? initialBody;
    return sanitizeDocumentHtml(raw);
  }

  function updateStyle<K extends keyof DocumentStyleConfig>(key: K, value: DocumentStyleConfig[K]) {
    setStyle((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }

  function saveStyleOnly() {
    setError(null);
    start(async () => {
      const res = await updateDocumentStyleAction(slug, { documentId, styleConfig: style });
      if (res.ok) {
        setSavedMsg('Style enregistré sur la fiche.');
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  const saveVersion = useCallback(
    (mode: 'draft' | 'review' | 'publish') => {
      if (!editor) return;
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

        if (mode === 'publish') {
          const pub = await publishVersionAction(slug, { versionId: vid });
          if (!pub.ok) {
            setError(pub.error.message);
            return;
          }
          setSavedMsg(`Version v${semver} enregistrée et publiée.`);
          router.refresh();
          return;
        }
        if (mode === 'review') {
          const sub = await submitVersionForReviewAction(slug, { versionId: vid });
          if (!sub.ok) {
            setError(sub.error.message);
            return;
          }
          setSavedMsg(`Version v${semver} soumise pour approbation.`);
          router.refresh();
          return;
        }
        setSavedMsg(`Brouillon v${semver} enregistré (traçabilité SHA-256).`);
        router.refresh();
      });
    },
    [editor, slug, documentId, semver, changeNote, style, draftStorageKey, router],
  );

  // Raccourci Ctrl+S / Cmd+S + Ctrl+F
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveVersion('draft');
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setFindOpen((v) => !v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saveVersion]);

  async function downloadServerExport(format: 'pdf' | 'docx' | 'html') {
    setError(null);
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
          semver,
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
      const safeSlug = title.toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'document';
      a.download = `${safeSlug}-v${semver}.${format}`;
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

  function downloadMarkdown() {
    const md = `# ${title}\n\n> ${tenantName} · ${docCode} · v${semver} · ${classificationLabel}\n\n${htmlToMarkdown(getCleanHtml())}`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/gi, '-') || 'document'}-v${semver}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function insertBlock(kind: 'cartouche' | 'raci' | 'revisions' | 'callout-info' | 'callout-warn' | 'checklist' | 'toc') {
    if (!editor) return;
    const today = new Date().toLocaleDateString('fr-FR');
    const snippets: Record<typeof kind, string> = {
      cartouche: `<table><tbody><tr><th>Référence</th><td>${escapeHtml(docCode)}</td><th>Version</th><td>v${escapeHtml(semver)}</td></tr><tr><th>Organisation</th><td>${escapeHtml(tenantName)}</td><th>Classification</th><td>${escapeHtml(classificationLabel)}</td></tr><tr><th>Propriétaire</th><td>${escapeHtml(ownerName ?? 'À définir')}</td><th>Date</th><td>${today}</td></tr></tbody></table><p></p>`,
      raci: `<h3>Matrice de responsabilités (RACI)</h3><table><tbody><tr><th>Activité</th><th>Responsable (R)</th><th>Approbateur (A)</th><th>Consulté (C)</th><th>Informé (I)</th></tr><tr><td>Rédaction &amp; mise à jour</td><td>Rédacteur</td><td>Direction</td><td>Pilote processus</td><td>Équipes</td></tr><tr><td>Application &amp; contrôle</td><td>Équipe opérationnelle</td><td>Responsable</td><td>Qualité / RSSI</td><td>Direction</td></tr></tbody></table><p></p>`,
      revisions: `<h3>Historique des révisions</h3><table><tbody><tr><th>Version</th><th>Date</th><th>Auteur</th><th>Nature de la modification</th></tr><tr><td>v${escapeHtml(semver)}</td><td>${today}</td><td>${escapeHtml(ownerName ?? 'Rédacteur')}</td><td>Création / révision maîtrisée</td></tr></tbody></table><p></p>`,
      'callout-info': `<blockquote><p><strong>Exigence réglementaire / normative :</strong> Précisez ici la clause ISO 27001 / ISO 9001 / NIS 2 couverte et la preuve attendue en audit.</p></blockquote><p></p>`,
      'callout-warn': `<blockquote><p><strong>Point de vigilance critique :</strong> Toute dérogation à cette règle doit être formalisée dans le registre des dérogations et validée par le RSSI ou la Direction.</p></blockquote><p></p>`,
      checklist: `<h3>Liste de vérification (Audit)</h3><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Document revu et validé par le propriétaire désigné</p></li><li data-type="taskItem" data-checked="false"><p>Exigences applicables rattachées dans la Déclaration d’applicabilité</p></li><li data-type="taskItem" data-checked="false"><p>Preuves d’application archivées au coffre</p></li></ul><p></p>`,
      toc: `<h2>Sommaire</h2><ol>${outline.map((h) => `<li>${escapeHtml(h.text)}</li>`).join('') || '<li>Objet et périmètre</li><li>Exigences et responsabilités</li><li>Révision</li>'}</ol><hr /><p></p>`,
    };
    editor.chain().focus().insertContent(snippets[kind]).run();
  }

  function applyFindReplace(replaceAll: boolean) {
    if (!editor || !findTerm.trim()) return;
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
        toLabel: `Éditeur actuel (v${semver})`,
        fromText: stripHtmlForDiff(res.data.snapshot.body),
        toText: stripHtmlForDiff(editor.getHTML()),
      });
    });
  }

  function restoreVersion(v: StudioVersionItem) {
    if (!editor) return;
    setError(null);
    start(async () => {
      const res = await getVersionSnapshotAction(slug, { versionId: v.id });
      if (!res.ok || !res.data.snapshot?.body) {
        setError(res.ok ? 'Cette version ne peut pas être restaurée dans l’éditeur.' : res.error.message);
        return;
      }
      editor.commands.setContent(res.data.snapshot.body);
      setStyle(res.data.snapshot.styleConfig);
      setChangeNote(`Restauration depuis v${v.semver}`);
      setDirty(true);
      setSavedMsg(`Contenu et style de la v${v.semver} chargés dans l’éditeur. Enregistrez pour créer la v${semver}.`);
    });
  }

  function onImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !editor) return;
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

  const readMin = Math.max(1, Math.round(words / 220));
  const filteredTemplates = tplCat === 'tous'
    ? DOCUMENT_TEMPLATE_CATALOG
    : DOCUMENT_TEMPLATE_CATALOG.filter((t) => t.category === tplCat);

  const classColors = CLASS_BADGE_COLORS[classification];
  const effectiveFooter = style.footerText.trim() || tenantFooterText || `${tenantName} · ${docCode} · Document maîtrisé`;
  const paperMaxWidth = style.orientation === 'paysage' ? 1040 : 810;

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

  const activeHeading = editor?.isActive('heading', { level: 1 })
    ? 'h1'
    : editor?.isActive('heading', { level: 2 })
      ? 'h2'
      : editor?.isActive('heading', { level: 3 })
        ? 'h3'
        : editor?.isActive('heading', { level: 4 })
          ? 'h4'
          : editor?.isActive('blockquote')
            ? 'blockquote'
            : editor?.isActive('codeBlock')
              ? 'code'
              : 'p';

  return (
    <div className={`doc-editor-page${focusMode ? ' is-focus' : ''}`}>
      {/* Barre supérieure du Studio (2 lignes alignées) */}
      <div className="doc-editor-top">
        <div className="doc-editor-top-row">
          <a className="btn btn-ghost btn-sm" href={`/t/${slug}/documents`}>← Documents</a>
          <span className="ds-id">{docCode}</span>
          <span className={`doc-class doc-class--${classification}`}>{classificationLabel}</span>
          <h1 className="doc-editor-title">{title}</h1>
          <span className="spacer" />
          <label className="doc-ver-field">
            <span>v</span>
            <input value={semver} onChange={(e) => setSemver(e.target.value)} aria-label="Numéro de version" />
          </label>
        </div>
        <div className="doc-editor-top-row">
          <input
            className="doc-note-input"
            value={changeNote}
            onChange={(e) => setChangeNote(e.target.value)}
            placeholder="Note de révision (ex. Mise à jour A.8.24)…"
            aria-label="Note de révision"
          />
          <span className="spacer" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFocusMode((v) => !v)}>
            {focusMode ? 'Panneaux' : 'Focus'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={exporting !== null} onClick={() => downloadServerExport('pdf')}>
            {exporting === 'pdf' ? 'PDF…' : 'PDF'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={exporting !== null} onClick={() => downloadServerExport('docx')}>
            {exporting === 'docx' ? 'Word…' : 'Word (.docx)'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={exporting !== null} onClick={() => downloadServerExport('html')}>
            HTML
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={downloadMarkdown}>
            MD
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => saveVersion('draft')}>
            {pending ? 'Enregistrement…' : 'Enregistrer'}
          </button>
          {canApprove ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => saveVersion('publish')}>
              Enregistrer &amp; publier
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => saveVersion('review')}>
              Enregistrer &amp; soumettre
            </button>
          )}
        </div>
      </div>

      {recoverable ? (
        <div className="mut-band" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <p style={{ margin: 0, flex: 1 }}>
            <b>Brouillon local non enregistré détecté</b> ({recoverable.savedAt ? new Date(recoverable.savedAt).toLocaleString('fr-FR') : 'récent'}).
          </p>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              editor?.commands.setContent(recoverable.html);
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
              try { localStorage.removeItem(draftStorageKey); } catch { /* ignore */ }
              setRecoverable(null);
            }}
          >
            Ignorer
          </button>
        </div>
      ) : null}

      {error ? <p className="form-error" role="alert" style={{ marginBottom: 10 }}>{error}</p> : null}
      {savedMsg ? <p className="ack-done" role="status" style={{ marginBottom: 10 }}>{savedMsg}</p> : null}

      {/* Ruban de mise en forme principal (niveau Word / TipTap) */}
      {editor ? (
        <div className="doc-toolbar" role="toolbar" aria-label="Mise en forme du document">
          <div className="doc-tb-group">
            <button type="button" className="doc-tb-btn" title="Annuler (Ctrl+Z)" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>↶</button>
            <button type="button" className="doc-tb-btn" title="Rétablir (Ctrl+Y)" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>↷</button>
          </div>
          <span className="doc-tb-sep" />

          <div className="doc-tb-group">
            <select
              className="doc-tb-select"
              aria-label="Style de bloc"
              value={activeHeading}
              onChange={(e) => {
                const v = e.target.value;
                const ch = editor.chain().focus();
                if (v === 'p') ch.setParagraph().run();
                else if (v === 'h1') ch.setHeading({ level: 1 }).run();
                else if (v === 'h2') ch.setHeading({ level: 2 }).run();
                else if (v === 'h3') ch.setHeading({ level: 3 }).run();
                else if (v === 'h4') ch.setHeading({ level: 4 }).run();
                else if (v === 'blockquote') ch.toggleBlockquote().run();
                else if (v === 'code') ch.toggleCodeBlock().run();
              }}
            >
              <option value="p">Paragraphe</option>
              <option value="h1">Titre 1</option>
              <option value="h2">Titre 2</option>
              <option value="h3">Titre 3</option>
              <option value="h4">Titre 4</option>
              <option value="blockquote">Encadré / Citation</option>
              <option value="code">Bloc code</option>
            </select>

            <select
              className="doc-tb-select"
              aria-label="Police"
              defaultValue=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) editor.chain().focus().unsetFontFamily().run();
                else editor.chain().focus().setFontFamily(v).run();
              }}
            >
              <option value="">Police</option>
              <option value="'IBM Plex Sans', sans-serif">IBM Plex Sans</option>
              <option value="Georgia, serif">Georgia (Serif)</option>
              <option value="Arial, Helvetica, sans-serif">Arial / Corporate</option>
              <option value="'IBM Plex Mono', monospace">IBM Plex Mono</option>
            </select>

            <select
              className="doc-tb-select"
              aria-label="Taille"
              defaultValue=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) editor.chain().focus().unsetFontSize().run();
                else editor.chain().focus().setFontSize(v).run();
              }}
            >
              <option value="">Taille</option>
              {['10px', '11px', '12px', '13px', '14px', '16px', '18px', '22px', '28px'].map((sz) => (
                <option key={sz} value={sz}>{sz}</option>
              ))}
            </select>
          </div>
          <span className="doc-tb-sep" />

          <div className="doc-tb-group">
            <button type="button" className={`doc-tb-btn${editor.isActive('bold') ? ' is-on' : ''}`} title="Gras" onClick={() => editor.chain().focus().toggleBold().run()}><b>G</b></button>
            <button type="button" className={`doc-tb-btn${editor.isActive('italic') ? ' is-on' : ''}`} title="Italique" onClick={() => editor.chain().focus().toggleItalic().run()}><i>I</i></button>
            <button type="button" className={`doc-tb-btn${editor.isActive('underline') ? ' is-on' : ''}`} title="Souligné" onClick={() => editor.chain().focus().toggleUnderline().run()}><u>S</u></button>
            <button type="button" className={`doc-tb-btn${editor.isActive('strike') ? ' is-on' : ''}`} title="Barré" onClick={() => editor.chain().focus().toggleStrike().run()}><s>B</s></button>
            <button type="button" className={`doc-tb-btn${editor.isActive('superscript') ? ' is-on' : ''}`} title="Exposant" onClick={() => editor.chain().focus().toggleSuperscript().run()}>x²</button>
            <button type="button" className={`doc-tb-btn${editor.isActive('subscript') ? ' is-on' : ''}`} title="Indice" onClick={() => editor.chain().focus().toggleSubscript().run()}>x₂</button>
          </div>
          <span className="doc-tb-sep" />

          <div className="doc-tb-group" aria-label="Couleur du texte">
            <span className="doc-tb-label">A</span>
            {TEXT_COLORS.map((c) => (
              <button key={c.value} type="button" className="doc-swatch" style={{ background: c.value }} title={`Couleur : ${c.label}`} onClick={() => editor.chain().focus().setColor(c.value).run()} />
            ))}
            <button type="button" className="doc-swatch is-clear" title="Réinitialiser couleur" onClick={() => editor.chain().focus().unsetColor().run()} />
          </div>
          <span className="doc-tb-sep" />

          <div className="doc-tb-group" aria-label="Surlignage">
            <span className="doc-tb-label">◐</span>
            {HIGHLIGHT_COLORS.map((c) => (
              <button key={c.value} type="button" className="doc-swatch" style={{ background: c.value }} title={`Surligner : ${c.label}`} onClick={() => editor.chain().focus().toggleHighlight({ color: c.value }).run()} />
            ))}
            <button type="button" className="doc-swatch is-clear" title="Retirer surlignage" onClick={() => editor.chain().focus().unsetHighlight().run()} />
          </div>
          <span className="doc-tb-sep" />

          <div className="doc-tb-group">
            <button type="button" className={`doc-tb-btn${editor.isActive('bulletList') ? ' is-on' : ''}`} title="Liste à puces" onClick={() => editor.chain().focus().toggleBulletList().run()}>•-</button>
            <button type="button" className={`doc-tb-btn${editor.isActive('orderedList') ? ' is-on' : ''}`} title="Liste numérotée" onClick={() => editor.chain().focus().toggleOrderedList().run()}>1.</button>
            <button type="button" className={`doc-tb-btn${editor.isActive('taskList') ? ' is-on' : ''}`} title="Cases à cocher" onClick={() => editor.chain().focus().toggleTaskList().run()}>☑</button>
          </div>
          <span className="doc-tb-sep" />

          <div className="doc-tb-group">
            <button type="button" className={`doc-tb-btn${editor.isActive({ textAlign: 'left' }) ? ' is-on' : ''}`} title="Aligner à gauche" onClick={() => editor.chain().focus().setTextAlign('left').run()}>◀</button>
            <button type="button" className={`doc-tb-btn${editor.isActive({ textAlign: 'center' }) ? ' is-on' : ''}`} title="Centrer" onClick={() => editor.chain().focus().setTextAlign('center').run()}>≡</button>
            <button type="button" className={`doc-tb-btn${editor.isActive({ textAlign: 'right' }) ? ' is-on' : ''}`} title="Aligner à droite" onClick={() => editor.chain().focus().setTextAlign('right').run()}>▶</button>
            <button type="button" className={`doc-tb-btn${editor.isActive({ textAlign: 'justify' }) ? ' is-on' : ''}`} title="Justifier" onClick={() => editor.chain().focus().setTextAlign('justify').run()}>▤</button>
          </div>
          <span className="doc-tb-sep" />

          <div className="doc-tb-group">
            <button type="button" className="doc-tb-btn is-wide" onClick={() => setTableModal({ rows: 3, cols: 4, withHeaderRow: true })}>+ Tableau</button>
            <button type="button" className="doc-tb-btn is-wide" onClick={() => setImageModal({ url: '', alt: '' })}>Image</button>
            <button type="button" className="doc-tb-btn is-wide" onClick={() => setLinkModal({ url: editor.getAttributes('link').href ?? 'https://' })}>Lien</button>
            <button type="button" className="doc-tb-btn" title="Ligne horizontale" onClick={() => editor.chain().focus().setHorizontalRule().run()}>―</button>
            <button type="button" className="doc-tb-btn is-wide" title="Saut de page pour PDF / Word" onClick={() => editor.chain().focus().insertContent({ type: 'pageBreak' }).run()}>Saut page</button>
            <button type="button" className="doc-tb-btn" title="Effacer le formatage" onClick={() => editor.chain().focus().clearNodes().unsetAllMarks().run()}>⌫</button>
            <button type="button" className={`doc-tb-btn is-wide${findOpen ? ' is-on' : ''}`} onClick={() => setFindOpen((v) => !v)}>Rechercher</button>
            <button type="button" className="doc-tb-btn is-wide" onClick={() => setTemplatesModal(true)}>Modèles ({DOCUMENT_TEMPLATE_CATALOG.length})</button>
          </div>
        </div>
      ) : null}

      {/* Ruban contextuel TABLEAU (style Word : ajout/suppression colonnes, lignes, fusion, couleur cellule) */}
      {editor && inTable ? (
        <div className="doc-table-ribbon" role="toolbar" aria-label="Outils de tableau">
          <span className="doc-table-ribbon-label">Tableau</span>
          <button type="button" className="doc-tb-btn is-wide" onClick={() => editor.chain().focus().addRowBefore().run()}>+ Ligne haut</button>
          <button type="button" className="doc-tb-btn is-wide" onClick={() => editor.chain().focus().addRowAfter().run()}>+ Ligne bas</button>
          <button type="button" className="doc-tb-btn is-wide" onClick={() => editor.chain().focus().deleteRow().run()}>− Ligne</button>
          <span className="doc-tb-sep" />
          <button type="button" className="doc-tb-btn is-wide" onClick={() => editor.chain().focus().addColumnBefore().run()}>+ Col. gauche</button>
          <button type="button" className="doc-tb-btn is-wide" onClick={() => editor.chain().focus().addColumnAfter().run()}>+ Col. droite</button>
          <button type="button" className="doc-tb-btn is-wide" onClick={() => editor.chain().focus().deleteColumn().run()}>− Colonne</button>
          <span className="doc-tb-sep" />
          <button type="button" className="doc-tb-btn is-wide" disabled={!editor.can().mergeCells()} onClick={() => editor.chain().focus().mergeCells().run()}>Fusionner</button>
          <button type="button" className="doc-tb-btn is-wide" disabled={!editor.can().splitCell()} onClick={() => editor.chain().focus().splitCell().run()}>Scinder</button>
          <button type="button" className="doc-tb-btn is-wide" onClick={() => editor.chain().focus().toggleHeaderRow().run()}>Ligne d’en-tête</button>
          <span className="doc-tb-sep" />
          <span className="doc-tb-label">Fond</span>
          {CELL_BG_COLORS.map((c) => (
            <button
              key={c.label}
              type="button"
              className={`doc-swatch${c.value === '' ? ' is-clear' : ''}`}
              style={c.value ? { background: c.value } : undefined}
              title={`Fond cellule : ${c.label}`}
              onClick={() => editor.chain().focus().setCellAttribute('backgroundColor', c.value || null).run()}
            />
          ))}
          <span className="spacer" />
          <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => editor.chain().focus().deleteTable().run()}>Suppr. tableau</button>
        </div>
      ) : null}

      {/* Barre Rechercher & Remplacer */}
      {findOpen ? (
        <div className="doc-find-bar">
          <input value={findTerm} onChange={(e) => setFindTerm(e.target.value)} placeholder="Rechercher dans le document…" />
          <input value={replaceTerm} onChange={(e) => setReplaceTerm(e.target.value)} placeholder="Remplacer par…" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => applyFindReplace(false)}>Remplacer 1</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => applyFindReplace(true)}>Tout remplacer</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFindOpen(false)}>Fermer</button>
        </div>
      ) : null}

      <div className="doc-studio-grid">
        {!focusMode ? (
          <aside className="doc-rail" aria-label="Panneaux du Studio documentaire">
            {/* Sélecteur d'onglets du rail */}
            <div className="doc-rail-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={railTab === 'plan'} className={railTab === 'plan' ? 'is-active' : ''} onClick={() => setRailTab('plan')}>
                Plan &amp; blocs
              </button>
              <button type="button" role="tab" aria-selected={railTab === 'style'} className={railTab === 'style' ? 'is-active' : ''} onClick={() => setRailTab('style')}>
                Style
              </button>
              <button type="button" role="tab" aria-selected={railTab === 'historique'} className={railTab === 'historique' ? 'is-active' : ''} onClick={() => setRailTab('historique')}>
                Versions ({versions.length})
              </button>
            </div>

            {railTab === 'plan' ? (
              <>
                <div className="doc-rail-card">
                  <p className="doc-rail-title">Plan du document ({outline.length})</p>
                  {outline.length === 0 ? (
                    <p className="ds-muted" style={{ margin: 0, fontSize: 12 }}>Ajoutez des titres (H1, H2, H3) pour générer le plan interactif.</p>
                  ) : (
                    <nav className="doc-outline-list" aria-label="Plan">
                      {outline.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`doc-outline-item is-l${item.level}`}
                          onClick={() => document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        >
                          {item.text}
                        </button>
                      ))}
                    </nav>
                  )}
                </div>

                <div className="doc-rail-card">
                  <p className="doc-rail-title">Blocs intelligents ISO</p>
                  <div className="doc-block-grid">
                    <button type="button" className="doc-block-btn" onClick={() => insertBlock('cartouche')}>+ Cartouche ISO</button>
                    <button type="button" className="doc-block-btn" onClick={() => setTableModal({ rows: 3, cols: 4, withHeaderRow: true })}>+ Tableau</button>
                    <button type="button" className="doc-block-btn" onClick={() => insertBlock('raci')}>+ Matrice RACI</button>
                    <button type="button" className="doc-block-btn" onClick={() => insertBlock('revisions')}>+ Historique</button>
                    <button type="button" className="doc-block-btn" onClick={() => insertBlock('callout-info')}>+ Encadré Exigence</button>
                    <button type="button" className="doc-block-btn" onClick={() => insertBlock('callout-warn')}>+ Encadré Vigilance</button>
                    <button type="button" className="doc-block-btn" onClick={() => insertBlock('checklist')}>+ Checklist</button>
                    <button type="button" className="doc-block-btn" onClick={() => insertBlock('toc')}>+ Sommaire</button>
                  </div>
                </div>

                <div className="doc-rail-card">
                  <p className="doc-rail-title">Métadonnées maîtrisées</p>
                  <dl className="doc-rail-kv">
                    <dt>Code</dt><dd className="ds-mono">{docCode}</dd>
                    <dt>Type</dt><dd>{docTypeLabel}</dd>
                    <dt>Accès</dt><dd>{classificationLabel}</dd>
                    <dt>Propriétaire</dt><dd>{ownerName ?? '-'}</dd>
                    <dt>Processus</dt><dd>{processName ?? '-'}</dd>
                    <dt>Revue</dt><dd>{reviewDue ? new Date(reviewDue).toLocaleDateString('fr-FR') : '-'}</dd>
                    <dt>Dernier état</dt><dd>{latestStatus === 'publie' ? 'Publié' : latestStatus === 'en_revue' ? 'En approbation' : latestStatus === 'brouillon' ? 'Brouillon' : 'Initial'}</dd>
                  </dl>
                </div>
              </>
            ) : null}

            {railTab === 'style' ? (
              <div className="doc-rail-card" style={{ display: 'grid', gap: 12 }}>
                <p className="doc-rail-title" style={{ marginBottom: 0 }}>Personnalisation du document</p>

                {/* Logo entreprise */}
                <div className="doc-style-section">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span className="doc-style-lbl">Logo d’entreprise</span>
                    <a className="link-btn" style={{ fontSize: 11 }} href={`/t/${slug}/parametres`}>
                      {tenantLogo ? 'Changer' : 'Importer'}
                    </a>
                  </div>
                  <label className="ent-inline-check" style={{ minHeight: 28, fontSize: 12 }}>
                    <input type="checkbox" checked={style.showLogo} onChange={(e) => updateStyle('showLogo', e.target.checked)} />
                    <span>Afficher le logo {tenantName}</span>
                  </label>
                  {style.showLogo ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                      <label className="field" style={{ marginBottom: 0 }}>
                        Position
                        <select value={style.logoPosition} onChange={(e) => updateStyle('logoPosition', e.target.value as DocumentLogoPosition)}>
                          <option value="gauche">Gauche</option>
                          <option value="centre">Centré</option>
                          <option value="droite">Droite</option>
                        </select>
                      </label>
                      <label className="field" style={{ marginBottom: 0 }}>
                        Hauteur ({style.logoHeightPx}px)
                        <input type="range" min={24} max={72} value={style.logoHeightPx} onChange={(e) => updateStyle('logoHeightPx', Number(e.target.value))} />
                      </label>
                    </div>
                  ) : null}
                </div>

                {/* Couleur d'accent */}
                <div className="doc-style-section">
                  <span className="doc-style-lbl">Couleur d’accent</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <input
                      type="color"
                      value={style.accentColor}
                      onChange={(e) => updateStyle('accentColor', e.target.value)}
                      style={{ width: 32, height: 28, padding: 1, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface-2)' }}
                    />
                    {DOCUMENT_ACCENT_PRESETS.map((p) => (
                      <button
                        key={p.hex}
                        type="button"
                        className="doc-swatch"
                        style={{ background: p.hex, outline: style.accentColor.toLowerCase() === p.hex ? '2px solid var(--accent)' : undefined }}
                        title={p.label}
                        onClick={() => updateStyle('accentColor', p.hex)}
                      />
                    ))}
                    {tenantBrandColor ? (
                      <button type="button" className="link-btn" style={{ fontSize: 11 }} onClick={() => updateStyle('accentColor', tenantBrandColor)}>
                        Marque
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Mise en page, typo, marges */}
                <label className="field" style={{ marginBottom: 0 }}>
                  Mise en page
                  <select value={style.layout} onChange={(e) => updateStyle('layout', e.target.value as DocumentLayoutPreset)}>
                    {(Object.keys(DOCUMENT_LAYOUT_LABELS) as DocumentLayoutPreset[]).map((k) => (
                      <option key={k} value={k}>{DOCUMENT_LAYOUT_LABELS[k]}</option>
                    ))}
                  </select>
                </label>

                <label className="field" style={{ marginBottom: 0 }}>
                  Typographie
                  <select value={style.fontFamily} onChange={(e) => updateStyle('fontFamily', e.target.value as DocumentFontPreset)}>
                    {(Object.keys(DOCUMENT_FONT_LABELS) as DocumentFontPreset[]).map((k) => (
                      <option key={k} value={k}>{DOCUMENT_FONT_LABELS[k]}</option>
                    ))}
                  </select>
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <label className="field" style={{ marginBottom: 0 }}>
                    Taille ({style.fontSizePt} pt)
                    <select value={String(style.fontSizePt)} onChange={(e) => updateStyle('fontSizePt', Number(e.target.value))}>
                      {[9.5, 10, 10.5, 11, 11.5, 12, 13].map((pt) => <option key={pt} value={pt}>{pt} pt</option>)}
                    </select>
                  </label>
                  <label className="field" style={{ marginBottom: 0 }}>
                    Interligne
                    <select value={String(style.lineHeight)} onChange={(e) => updateStyle('lineHeight', Number(e.target.value))}>
                      {[1.35, 1.5, 1.6, 1.75, 1.9].map((lh) => <option key={lh} value={lh}>{lh}</option>)}
                    </select>
                  </label>
                  <label className="field" style={{ marginBottom: 0 }}>
                    Marges
                    <select value={style.margins} onChange={(e) => updateStyle('margins', e.target.value as DocumentMarginPreset)}>
                      {(Object.keys(DOCUMENT_MARGIN_LABELS) as DocumentMarginPreset[]).map((k) => (
                        <option key={k} value={k}>{DOCUMENT_MARGIN_LABELS[k]}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field" style={{ marginBottom: 0 }}>
                    Orientation
                    <select value={style.orientation} onChange={(e) => updateStyle('orientation', e.target.value as DocumentOrientation)}>
                      <option value="portrait">Portrait A4</option>
                      <option value="paysage">Paysage A4</option>
                    </select>
                  </label>
                </div>

                {/* Options d'en-tête, pied & filigrane */}
                <div className="doc-style-section">
                  <label className="ent-inline-check" style={{ minHeight: 26, fontSize: 12 }}>
                    <input type="checkbox" checked={style.showCartouche} onChange={(e) => updateStyle('showCartouche', e.target.checked)} />
                    <span>Cartouche maîtrisé en tête</span>
                  </label>
                  <label className="ent-inline-check" style={{ minHeight: 26, fontSize: 12 }}>
                    <input type="checkbox" checked={style.showClassificationBanner} onChange={(e) => updateStyle('showClassificationBanner', e.target.checked)} />
                    <span>Badge de classification</span>
                  </label>
                  <label className="ent-inline-check" style={{ minHeight: 26, fontSize: 12 }}>
                    <input type="checkbox" checked={style.showPageNumbers} onChange={(e) => updateStyle('showPageNumbers', e.target.checked)} />
                    <span>Numérotation de pages</span>
                  </label>
                </div>

                <label className="field" style={{ marginBottom: 0 }}>
                  Filigrane diagonal (PDF &amp; aperçu)
                  <input
                    value={style.watermarkText}
                    onChange={(e) => updateStyle('watermarkText', e.target.value)}
                    placeholder="Ex. CONFIDENTIEL, BROUILLON"
                    maxLength={60}
                  />
                </label>

                <label className="field" style={{ marginBottom: 0 }}>
                  Note d’en-tête (facultatif)
                  <input
                    value={style.headerNote}
                    onChange={(e) => updateStyle('headerNote', e.target.value)}
                    placeholder="Ex. Direction Qualité & Sécurité"
                    maxLength={140}
                  />
                </label>

                <label className="field" style={{ marginBottom: 0 }}>
                  Pied de page personnalisé
                  <input
                    value={style.footerText}
                    onChange={(e) => updateStyle('footerText', e.target.value)}
                    placeholder={tenantFooterText || `${tenantName} : Reproduction interdite`}
                    maxLength={200}
                  />
                </label>

                <div style={{ display: 'grid', gap: 6 }}>
                  <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={saveStyleOnly}>
                    Appliquer &amp; mémoriser le style
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={pending}
                    onClick={() => {
                      setStyle(orgDefaultStyle);
                      start(async () => {
                        const res = await updateDocumentStyleAction(slug, { documentId, styleConfig: orgDefaultStyle });
                        if (res.ok) setSavedMsg('Aligné sur la charte entreprise.');
                        else setError(res.error.message);
                      });
                    }}
                  >
                    Aligner sur la charte entreprise
                  </button>
                </div>
              </div>
            ) : null}

            {railTab === 'historique' ? (
              <div className="doc-rail-card" style={{ display: 'grid', gap: 10 }}>
                <p className="doc-rail-title" style={{ marginBottom: 0 }}>Historique traçable ({versions.length})</p>
                {versions.length === 0 ? (
                  <p className="ds-muted" style={{ margin: 0, fontSize: 12 }}>Enregistrez votre première version pour démarrer la piste d’audit.</p>
                ) : (
                  <div className="doc-hist-list">
                    {versions.map((v) => (
                      <div className={`doc-hist-item${v.id === latestVersionId ? ' is-current' : ''}`} key={v.id}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong className="ds-mono" style={{ fontSize: 12 }}>v{v.semver}</strong>
                          <span className={`doc-status doc-status--${v.status}`}>
                            {v.status === 'publie' ? 'Publié' : v.status === 'en_revue' ? 'Approbation' : 'Brouillon'}
                          </span>
                          {v.bodySha256 ? <span className="ds-mono" style={{ marginLeft: 'auto', fontSize: 10 }} title={`SHA-256 : ${v.bodySha256}`}>{v.bodySha256.slice(0, 8)}</span> : null}
                        </div>
                        <div className="ds-muted" style={{ fontSize: 11 }}>
                          {v.createdByName ?? '-'} · {new Date(v.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </div>
                        {v.changeNote ? <div style={{ fontSize: 11.5, color: 'var(--text)' }}>{v.changeNote}</div> : null}
                        {v.hasBody ? (
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                            <button type="button" className="link-btn" style={{ fontSize: 11 }} disabled={pending} onClick={() => openVersionPreview(v)}>Aperçu</button>
                            <button type="button" className="link-btn" style={{ fontSize: 11 }} disabled={pending} onClick={() => openVersionDiff(v)}>Comparer</button>
                            <button type="button" className="link-btn" style={{ fontSize: 11 }} disabled={pending} onClick={() => restoreVersion(v)}>Restaurer</button>
                            <a className="link-btn" style={{ fontSize: 11 }} href={`/t/${slug}/documents/${v.id}/export?format=pdf`}>PDF</a>
                            <a className="link-btn" style={{ fontSize: 11 }} href={`/t/${slug}/documents/${v.id}/export?format=docx`}>DOCX</a>
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </aside>
        ) : null}

        {/* Feuille A4 interactive (avec style personnalisé + logo entreprise) */}
        <div className="doc-paper-wrap">
          <div
            ref={paperRef}
            className={`doc-a4-frame doc-layout--${style.layout}`}
            style={{
              maxWidth: paperMaxWidth,
              '--doc-accent': style.accentColor,
              '--doc-font': FONT_CSS[style.fontFamily],
              '--doc-size': `${style.fontSizePt}pt`,
              '--doc-lh': String(style.lineHeight),
              '--doc-pad': MARGIN_PX[style.margins],
            } as React.CSSProperties}
          >
            {style.watermarkText.trim() ? (
              <div className="doc-watermark" aria-hidden="true">{style.watermarkText.trim()}</div>
            ) : null}

            {/* En-tête de feuille maîtrisée avec logo ENTREPRISE */}
            {style.showCartouche ? (
              <header className={`doc-sheet-cartouche is-logo-${style.logoPosition}`}>
                <div className="doc-sheet-brand">
                  {style.showLogo && tenantLogo ? (
                    <img
                      src={tenantLogo}
                      alt={`Logo ${tenantName}`}
                      className="doc-sheet-logo"
                      style={{ height: style.logoHeightPx }}
                    />
                  ) : style.showLogo ? (
                    <span className="doc-sheet-org-badge" style={{ background: style.accentColor }}>
                      {tenantName}
                    </span>
                  ) : null}
                  <div>
                    <span className="doc-sheet-kicker">
                      {style.headerNote.trim() || `${tenantName.toUpperCase()} · DOCUMENT MAÎTRISÉ`}
                    </span>
                    <strong>{docCode} · {docTypeLabel}</strong>
                  </div>
                </div>
                <div className="doc-sheet-badges">
                  {style.showClassificationBanner ? (
                    <span
                      className="doc-sheet-class"
                      style={{ background: classColors.bg, color: classColors.fg, borderColor: classColors.border }}
                    >
                      {classificationLabel.toUpperCase()}
                    </span>
                  ) : null}
                  <span className="doc-sheet-ver">v{semver}</span>
                </div>
              </header>
            ) : null}

            <div className="doc-editable">
              <EditorContent editor={editor} />
            </div>

            <footer className="doc-sheet-footer">
              <span>{effectiveFooter}</span>
              {tenantLegalMention ? <span className="doc-sheet-legal">{tenantLegalMention}</span> : null}
              {style.showPageNumbers ? <span className="doc-sheet-page">Page 1 / 1</span> : null}
            </footer>
          </div>
        </div>
      </div>

      {/* Barre d'état */}
      <div className="doc-statusbar">
        <span>{words} mot{words > 1 ? 's' : ''} · {chars} caractères · ~{readMin} min de lecture</span>
        <span>{inTable ? 'Curseur dans un tableau (ruban Tableau actif)' : 'Ctrl+S enregistrer · Ctrl+H rechercher'}</span>
        <span>{dirty ? 'Modifications non enregistrées (brouillon local actif)' : 'Synchronisé'}</span>
      </div>

      {/* Modale Lien */}
      {linkModal && editor ? (
        <Dialog title="Insérer un lien hypertexte" onClose={() => setLinkModal(null)}>
          <label className="field">
            Adresse URL (https:// ou mailto:)
            <input
              value={linkModal.url}
              onChange={(e) => setLinkModal({ url: e.target.value })}
              placeholder="https://exemple.fr/procedure"
              autoFocus
            />
          </label>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { editor.chain().focus().unsetLink().run(); setLinkModal(null); }}>Retirer le lien</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLinkModal(null)}>Annuler</button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                const u = linkModal.url.trim();
                if (/^(https?:|mailto:|#)/i.test(u)) {
                  editor.chain().focus().extendMarkRange('link').setLink({ href: u }).run();
                }
                setLinkModal(null);
              }}
            >
              Appliquer
            </button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Tableau */}
      {tableModal && editor ? (
        <Dialog title="Insérer un tableau" onClose={() => setTableModal(null)}>
          <div className="risk-form-grid">
            <label className="field">
              Lignes
              <input type="number" min={1} max={30} value={tableModal.rows} onChange={(e) => setTableModal({ ...tableModal, rows: Number(e.target.value) })} />
            </label>
            <label className="field">
              Colonnes
              <input type="number" min={1} max={12} value={tableModal.cols} onChange={(e) => setTableModal({ ...tableModal, cols: Number(e.target.value) })} />
            </label>
          </div>
          <label className="ent-inline-check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={tableModal.withHeaderRow} onChange={(e) => setTableModal({ ...tableModal, withHeaderRow: e.target.checked })} />
            <span>Inclure une ligne d’en-tête</span>
          </label>
          <p className="risk-mut-hint">Cliquez ensuite dans une cellule pour afficher le ruban Tableau (ajouter/supprimer lignes &amp; colonnes, fusionner, colorer, redimensionner).</p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTableModal(null)}>Annuler</button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                editor.chain().focus().insertTable({
                  rows: Math.max(1, Math.min(30, tableModal.rows)),
                  cols: Math.max(1, Math.min(12, tableModal.cols)),
                  withHeaderRow: tableModal.withHeaderRow,
                }).run();
                setTableModal(null);
              }}
            >
              Insérer
            </button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Image */}
      {imageModal && editor ? (
        <Dialog title="Insérer une image ou un schéma" onClose={() => setImageModal(null)}>
          <div style={{ display: 'grid', gap: 12 }}>
            <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer', justifyContent: 'center' }}>
              Importer depuis votre ordinateur (PNG, JPG, WebP · 1,5 Mo max)
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={onImageUpload} style={{ display: 'none' }} />
            </label>
            <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--text-3)' }}>ou par URL HTTPS</div>
            <label className="field" style={{ marginBottom: 0 }}>
              URL de l’image
              <input value={imageModal.url} onChange={(e) => setImageModal({ ...imageModal, url: e.target.value })} placeholder="https://…" />
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              Texte alternatif (accessibilité)
              <input value={imageModal.alt} onChange={(e) => setImageModal({ ...imageModal, alt: e.target.value })} placeholder="Ex. Schéma réseau DMZ" />
            </label>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImageModal(null)}>Annuler</button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!/^https?:\/\//i.test(imageModal.url.trim())}
              onClick={() => {
                editor.chain().focus().setImage({ src: imageModal.url.trim(), alt: imageModal.alt.trim() }).run();
                setImageModal(null);
              }}
            >
              Insérer l’image
            </button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Bibliothèque 12 modèles */}
      {templatesModal && editor ? (
        <Dialog title="Bibliothèque de modèles ISO / SMSI / QMS" onClose={() => setTemplatesModal(false)}>
          <div className="ds-tabs" style={{ marginBottom: 10 }}>
            <button type="button" className={`ds-tab${tplCat === 'tous' ? ' is-active' : ''}`} onClick={() => setTplCat('tous')}>Tous ({DOCUMENT_TEMPLATE_CATALOG.length})</button>
            {(Object.keys(TEMPLATE_CATEGORY_LABEL) as TemplateCategory[]).map((c) => (
              <button key={c} type="button" className={`ds-tab${tplCat === c ? ' is-active' : ''}`} onClick={() => setTplCat(c)}>
                {TEMPLATE_CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
          <div className="tpl-list">
            {filteredTemplates.map((t: RichDocumentTemplate) => (
              <div className={`tpl-card${t.docType === docType ? ' is-match' : ''}`} key={t.key}>
                <div>
                  <div className="tpl-card-head">
                    <strong>{t.title}</strong>
                    <span className="ds-chip">{t.normRef}</span>
                  </div>
                  <p className="ds-muted" style={{ fontSize: 12, margin: '4px 0 0' }}>{t.description}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    editor.commands.setContent(t.html);
                    setDirty(true);
                    setTemplatesModal(false);
                  }}
                >
                  Charger
                </button>
              </div>
            ))}
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTemplatesModal(false)}>Fermer</button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Aperçu historique */}
      {previewSnapshot ? (
        <Dialog title={`Aperçu historique : v${previewSnapshot.semver}`} onClose={() => setPreviewSnapshot(null)}>
          <div className="ds-muted" style={{ fontSize: 12, marginBottom: 10 }}>
            Par {previewSnapshot.createdByName ?? '-'} · {previewSnapshot.createdAt}
            {previewSnapshot.bodySha256 ? ` · SHA-256 ${previewSnapshot.bodySha256.slice(0, 14)}…` : ''}
            {previewSnapshot.changeNote ? ` · ${previewSnapshot.changeNote}` : ''}
          </div>
          <div className="doc-body-view" style={{ maxHeight: '55vh' }} dangerouslySetInnerHTML={{ __html: sanitizeDocumentHtml(previewSnapshot.body) }} />
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewSnapshot(null)}>Fermer</button>
          </div>
        </Dialog>
      ) : null}

      {/* Modale Comparaison visuelle (Diff) */}
      {diffModal ? (
        <Dialog title={`Comparaison : ${diffModal.fromSemver} → ${diffModal.toLabel}`} onClose={() => setDiffModal(null)}>
          <div style={{ display: 'flex', gap: 12, marginBottom: 10, fontSize: 12 }}>
            <span className="pill pill--ok">+{diffStats.added} mots ajoutés</span>
            <span className="pill pill--danger">−{diffStats.removed} mots supprimés</span>
          </div>
          <div className="doc-diff-view">
            {diffParts.map((part, i) => (
              <span
                key={i}
                className={part.added ? 'doc-diff-add' : part.removed ? 'doc-diff-del' : undefined}
              >
                {part.value}
              </span>
            ))}
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDiffModal(null)}>Fermer</button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
