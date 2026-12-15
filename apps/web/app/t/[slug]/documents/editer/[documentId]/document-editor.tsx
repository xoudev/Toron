'use client';

import {
  DOCUMENT_TEMPLATE_CATALOG,
  TEMPLATE_CATEGORY_LABEL,
  nextSemver as bumpSemver,
  type RichDocumentTemplate,
  type TemplateCategory,
} from '@toron/core';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';

import { exportDocx, exportMarkdown, printDocumentPdf } from '@/lib/document-export';
import { sanitizeDocumentHtml } from '@/lib/sanitize-html';

import { publishVersionAction, submitVersionForReviewAction, writeVersionAction } from '../../document-actions';

const TEXT_COLORS = [
  { value: '#11161c', label: 'Encre' },
  { value: '#2e4300', label: 'Accent Toron' },
  { value: '#434b56', label: 'Ardoise' },
  { value: '#b91c1c', label: 'Rouge' },
  { value: '#166534', label: 'Vert' },
  { value: '#1d4ed8', label: 'Bleu' },
  { value: '#854d0e', label: 'Ambre' },
  { value: '#6b21a8', label: 'Violet' },
];
const HILITE_COLORS = [
  { value: '#f4f6ee', label: 'Accent pâle' },
  { value: '#fef3c7', label: 'Jaune' },
  { value: '#fee2e2', label: 'Rouge pâle' },
  { value: '#dcfce7', label: 'Vert pâle' },
  { value: '#dbeafe', label: 'Bleu pâle' },
  { value: 'transparent', label: 'Aucun' },
];
const FONTS = [
  { label: 'Police', value: '' },
  { label: 'Sans (Moderne)', value: 'Plus Jakarta Sans, Segoe UI, Arial, sans-serif' },
  { label: 'Serif (Éditorial)', value: 'Georgia, Cambria, serif' },
  { label: 'Mono (Technique)', value: 'IBM Plex Mono, Consolas, ui-monospace, monospace' },
];
const SIZES = [
  { label: 'Taille', value: '' },
  { label: 'Petit', value: '2' },
  { label: 'Normal', value: '3' },
  { label: 'Grand', value: '5' },
  { label: 'Très grand', value: '6' },
];
const BLOCKS = [
  { label: 'Paragraphe', value: 'P' },
  { label: 'Titre 1', value: 'H1' },
  { label: 'Titre 2', value: 'H2' },
  { label: 'Titre 3', value: 'H3' },
  { label: 'Citation', value: 'BLOCKQUOTE' },
];

interface OutlineItem {
  id: string;
  level: number;
  text: string;
}

function cmd(command: string, value?: string): void {
  document.execCommand(command, false, value);
}

function statsOf(el: HTMLElement | null): { words: number; chars: number; minutes: number } {
  const t = (el?.textContent ?? '').trim();
  if (!t) return { words: 0, chars: 0, minutes: 0 };
  const words = t.split(/\s+/).length;
  return { words, chars: t.length, minutes: Math.max(1, Math.ceil(words / 220)) };
}

function extractOutline(el: HTMLElement | null): OutlineItem[] {
  if (!el) return [];
  const hs = Array.from(el.querySelectorAll('h1, h2, h3')) as HTMLElement[];
  return hs
    .map((h, i) => {
      const text = (h.textContent ?? '').trim();
      if (!text) return null;
      if (!h.id) h.id = `sec-${i + 1}`;
      return { id: h.id, level: Number(h.tagName[1]), text };
    })
    .filter((x): x is OutlineItem => x !== null);
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtDateFr(d: string | null): string {
  if (!d) return 'Non planifiée';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

export function DocumentEditor({
  slug,
  documentId,
  docCode,
  title,
  docType,
  docTypeLabel,
  processName,
  ownerName,
  reviewDue,
  tenantName,
  initialBody,
  nextSemver,
  hasDraft,
  latestStatus,
  canApprove,
  entityMeta,
}: {
  slug: string;
  documentId: string;
  docCode: string;
  title: string;
  docType: string;
  docTypeLabel: string;
  processName: string | null;
  ownerName: string | null;
  reviewDue: string | null;
  tenantName: string;
  initialBody: string;
  nextSemver: string;
  hasDraft: boolean;
  latestStatus: string | null;
  canApprove: boolean;
  entityMeta: string;
}) {
  const router = useRouter();
  const editorRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<Range | null>(null);
  const storageKey = `toron-doc-autosave:${documentId}`;

  const [semver, setSemver] = useState(nextSemver);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [draft, setDraft] = useState(hasDraft);
  const [stats, setStats] = useState({ words: 0, chars: 0, minutes: 0 });
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [block, setBlock] = useState('P');
  const [active, setActive] = useState({ bold: false, italic: false, underline: false });
  const [focusMode, setFocusMode] = useState(false);
  const [recoveredDraft, setRecoveredDraft] = useState<string | null>(null);

  // Modales intégrées (zéro window.prompt / window.confirm)
  const [linkDialog, setLinkDialog] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [tableDialog, setTableDialog] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tplDialog, setTplDialog] = useState(false);
  const [tplCategory, setTplCategory] = useState<'tous' | TemplateCategory>('tous');
  const [pendingTemplate, setPendingTemplate] = useState<RichDocumentTemplate | null>(null);

  const [pending, start] = useTransition();
  const loaded = useRef(false);

  const syncMeta = useCallback(() => {
    const el = editorRef.current;
    setStats(statsOf(el));
    setOutline(extractOutline(el));
  }, []);

  useEffect(() => {
    if (loaded.current || !editorRef.current) return;
    loaded.current = true;
    const cleanInit = sanitizeDocumentHtml(initialBody);
    editorRef.current.innerHTML = cleanInit;
    syncMeta();
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved && saved.trim() && saved !== cleanInit) {
        setRecoveredDraft(saved);
      }
    } catch {
      // Ignore storage quota / privacy mode
    }
  }, [initialBody, storageKey, syncMeta]);

  const refreshState = useCallback(() => {
    if (!editorRef.current) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount && editorRef.current.contains(sel.anchorNode)) {
      rangeRef.current = sel.getRangeAt(0).cloneRange();
      let b = document.queryCommandValue('formatBlock').toUpperCase();
      if (!b || b === 'DIV') b = 'P';
      setBlock(b);
      setActive({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
      });
    }
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', refreshState);
    return () => document.removeEventListener('selectionchange', refreshState);
  }, [refreshState]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const currentHtml = useCallback((): string => {
    return sanitizeDocumentHtml(editorRef.current?.innerHTML ?? '');
  }, []);

  const onEdit = useCallback(() => {
    syncMeta();
    setStatus(null);
    setDirty(true);
    try {
      const html = currentHtml();
      if (html) localStorage.setItem(storageKey, html);
    } catch {
      // ignore
    }
  }, [currentHtml, storageKey, syncMeta]);

  const saveVersion = useCallback(
    (mode: 'draft' | 'submit' | 'publish') => {
      setError(null);
      setStatus(null);
      const body = currentHtml();
      if (body.replace(/<[^>]*>/g, '').trim().length === 0) {
        setError('Le document est vide.');
        return;
      }
      start(async () => {
        const res = await writeVersionAction(slug, { documentId, semver, body });
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        const vid = res.data.versionId;
        try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
        setRecoveredDraft(null);
        const savedSemver = semver;
        const next = bumpSemver(semver);
        setSemver(next);
        setDirty(currentHtml() !== body);

        if (mode === 'submit') {
          const sub = await submitVersionForReviewAction(slug, { versionId: vid });
          if (sub.ok) {
            setDraft(false);
            setStatus(`Version ${savedSemver} enregistrée et soumise pour approbation.`);
          } else {
            setDraft(true);
            setError(`Version ${savedSemver} enregistrée, mais soumission refusée : ${sub.error.message}`);
          }
        } else if (mode === 'publish') {
          const pub = await publishVersionAction(slug, { versionId: vid });
          if (pub.ok) {
            setDraft(false);
            setStatus(`Version ${savedSemver} enregistrée et publiée (immuable).`);
          } else {
            setDraft(true);
            setError(`Version ${savedSemver} enregistrée, mais publication refusée : ${pub.error.message}`);
          }
        } else {
          setDraft(true);
          setStatus(`Version ${savedSemver} enregistrée en brouillon. Prochaine version : v${next}.`);
        }
        router.refresh();
      });
    },
    [currentHtml, documentId, router, semver, slug, storageKey],
  );

  // Raccourci clavier Ctrl+S / Cmd+S pour enregistrer directement
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!pending) saveVersion('draft');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending, saveVersion]);

  function restoreSelection() {
    const editor = editorRef.current;
    if (!editor || document.activeElement === editor) return;
    editor.focus();
    const range = rangeRef.current;
    const sel = window.getSelection();
    if (range && sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function insertHtmlBlock(rawHtml: string, note?: string) {
    restoreSelection();
    cmd('insertHTML', sanitizeDocumentHtml(rawHtml));
    onEdit();
    if (note) setStatus(note);
  }

  function insertCartouche() {
    const today = new Date().toLocaleDateString('fr-FR');
    insertHtmlBlock(
      `<table><thead><tr><th>Référence</th><th>Type</th><th>Version</th><th>Propriétaire</th><th>Date</th></tr></thead>` +
      `<tbody><tr><td><strong>${esc(docCode)}</strong></td><td>${esc(docTypeLabel)}</td><td>v${esc(semver)}</td><td>${esc(ownerName ?? 'À désigner')}</td><td>${esc(today)}</td></tr></tbody></table><p></p>`,
      'Cartouche documentaire ISO inséré.',
    );
  }

  function insertRaci() {
    insertHtmlBlock(
      '<h3>Matrice de responsabilités (RACI)</h3>' +
      '<table><thead><tr><th>Activité</th><th>Responsable (R)</th><th>Approbateur (A)</th><th>Consulté (C)</th><th>Informé (I)</th></tr></thead>' +
      '<tbody><tr><td>Rédaction &amp; mise à jour</td><td>Rédacteur</td><td>Direction</td><td>Pilote processus</td><td>Équipes</td></tr>' +
      '<tr><td>Application &amp; contrôle</td><td>Équipe opérationnelle</td><td>Responsable</td><td>Qualité / RSSI</td><td>Direction</td></tr></tbody></table><p></p>',
      'Matrice RACI insérée.',
    );
  }

  function insertRevisionLog() {
    const today = new Date().toISOString().slice(0, 10);
    insertHtmlBlock(
      '<h2>Historique des révisions</h2>' +
      '<table><thead><tr><th>Version</th><th>Date</th><th>Auteur</th><th>Nature de la modification</th></tr></thead>' +
      `<tbody><tr><td>${esc(semver)}</td><td>${today}</td><td>${esc(ownerName ?? 'Rédacteur')}</td><td>Mise à jour documentaire.</td></tr></tbody></table><p></p>`,
      'Tableau d’historique des révisions inséré.',
    );
  }

  function insertCallout(kind: 'info' | 'warn') {
    if (kind === 'info') {
      insertHtmlBlock(
        '<div style="border-left:3px solid #2e4300;background-color:#f4f6ee;padding:10px 14px;border-radius:6px;margin:12px 0"><p style="margin:0"><strong>Exigence / Point clé</strong><br>Précisez ici la règle normative ou l’engagement applicable.</p></div><p></p>',
        'Encadré Exigence inséré.',
      );
    } else {
      insertHtmlBlock(
        '<div style="border-left:3px solid #9a5b13;background-color:#fdf7ec;padding:10px 14px;border-radius:6px;margin:12px 0"><p style="margin:0"><strong>Point de vigilance</strong><br>Signalez ici un délai réglementaire, une exception ou une règle impérative.</p></div><p></p>',
        'Encadré Vigilance inséré.',
      );
    }
  }

  function insertChecklist() {
    insertHtmlBlock(
      '<ul><li>☐ Point de vérification 1 — conforme / preuve archivée</li><li>☐ Point de vérification 2 — validé par le responsable</li><li>☐ Point de vérification 3 — revu en comité</li></ul><p></p>',
      'Liste de contrôle insérée.',
    );
  }

  function submitTable(e: React.FormEvent) {
    e.preventDefault();
    const cols = Math.max(2, Math.min(6, tableCols));
    const rows = Math.max(2, Math.min(8, tableRows));
    const head = `<tr>${Array.from({ length: cols }, (_, i) => `<th>Colonne ${i + 1}</th>`).join('')}</tr>`;
    const body = Array.from({ length: rows - 1 }, () => `<tr>${Array.from({ length: cols }, () => '<td>…</td>').join('')}</tr>`).join('');
    setTableDialog(false);
    insertHtmlBlock(`<table><thead>${head}</thead><tbody>${body}</tbody></table><p></p>`, `Tableau ${rows}×${cols} inséré.`);
  }

  function submitLink(e: React.FormEvent) {
    e.preventDefault();
    const raw = linkUrl.trim();
    if (!raw) return;
    const href = /^(https?:|mailto:|#|\/)/i.test(raw) ? raw : `https://${raw}`;
    const label = linkLabel.trim() || href;
    setLinkDialog(false);
    setLinkUrl('');
    setLinkLabel('');
    restoreSelection();
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && !linkLabel.trim()) {
      cmd('createLink', href);
      onEdit();
    } else {
      insertHtmlBlock(`<a href="${esc(href)}">${esc(label)}</a> `, 'Lien inséré.');
    }
  }

  function applyTemplate(tpl: RichDocumentTemplate) {
    const editor = editorRef.current;
    if (!editor) return;
    editor.innerHTML = sanitizeDocumentHtml(tpl.html);
    setPendingTemplate(null);
    setTplDialog(false);
    setStatus(`Modèle « ${tpl.title} » appliqué (pensez à enregistrer).`);
    onEdit();
  }

  function insertToc() {
    const editor = editorRef.current;
    if (!editor) return;
    const first = editor.firstElementChild;
    if (first && /^sommaire$/i.test((first.textContent ?? '').trim()) && /^H[12]$/.test(first.tagName)) {
      const n1 = first.nextElementSibling;
      const n2 = n1?.nextElementSibling;
      if (n2 && n2.tagName === 'HR') n2.remove();
      n1?.remove();
      first.remove();
    }
    editor.querySelectorAll('a[name^="toc-"]').forEach((a) => a.remove());
    const headings = Array.from(editor.querySelectorAll('h1, h2, h3')).filter(
      (h) => (h.textContent ?? '').trim() && !/^sommaire$/i.test((h.textContent ?? '').trim()),
    ) as HTMLElement[];
    if (headings.length === 0) {
      setError('Ajoutez d’abord des titres (H1/H2/H3) pour générer un sommaire.');
      return;
    }
    headings.forEach((h, i) => {
      const id = `toc-${i + 1}`;
      h.id = id;
      const bm = document.createElement('a');
      bm.setAttribute('name', id);
      h.insertBefore(bm, h.firstChild);
    });
    const items = headings
      .map((h, i) => {
        const level = Number(h.tagName[1]);
        return `<p style="margin:3px 0">${'&nbsp;&nbsp;&nbsp;&nbsp;'.repeat(level - 1)}<a href="#toc-${i + 1}">${esc((h.textContent ?? '').trim())}</a></p>`;
      })
      .join('');
    const toc = `<h2 style="color:#11161c">Sommaire</h2><div style="border-left:3px solid #2e4300;padding-left:12px">${items}</div><hr>`;
    editor.insertAdjacentHTML('afterbegin', sanitizeDocumentHtml(toc));
    setError(null);
    setStatus('Sommaire cliquable inséré (ancres actives dans l’éditeur, le PDF et Word).');
    onEdit();
  }

  function scrollToHeading(id: string) {
    const target = editorRef.current?.querySelector(`#${CSS.escape(id)}`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  const meta = `${entityMeta} · ${docCode} · v${semver}${processName ? ` · Processus : ${processName}` : ''}`;
  const ficheHref = `/t/${slug}/documents?ouvrir=${documentId}`;
  const keep = (fn: () => void) => ({
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => { restoreSelection(); fn(); refreshState(); },
  });

  const filteredTemplates = tplCategory === 'tous'
    ? DOCUMENT_TEMPLATE_CATALOG
    : DOCUMENT_TEMPLATE_CATALOG.filter((t) => t.category === tplCategory);

  return (
    <main className="app-page doc-editor-page">
      {/* Barre supérieure du Studio */}
      <div className="doc-editor-bar">
        <a className="btn btn-ghost btn-sm" href={ficheHref}>← Documents</a>
        <span className="ds-id">{docCode}</span>
        <span className="doc-editor-title">{title}</span>
        <span className="spacer" />
        <label className="doc-editor-semver" title="Numéro de version créé à l’enregistrement">
          v<input value={semver} onChange={(e) => setSemver(e.target.value)} aria-label="Version" />
        </label>
        <div className="row-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFocusMode((v) => !v)} aria-pressed={focusMode}>
            {focusMode ? 'Afficher le plan' : 'Mode focus'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => printDocumentPdf(title, meta, currentHtml())}>PDF</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => exportDocx(title, meta, currentHtml())}>Word</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => exportMarkdown(title, meta, currentHtml())}>Markdown</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => saveVersion('draft')}>
            {pending ? 'Enregistrement…' : 'Enregistrer (brouillon)'}
          </button>
          {canApprove ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => saveVersion('publish')}>
              Enregistrer &amp; publier
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => saveVersion('submit')}>
              Enregistrer &amp; soumettre
            </button>
          )}
        </div>
      </div>

      {/* Bandeau de récupération auto-save */}
      {recoveredDraft ? (
        <div className="mut-band" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <p style={{ margin: 0 }}>
            <b>Brouillon local détecté.</b> Des modifications non enregistrées de votre dernière session sont disponibles.
          </p>
          <div className="row-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (editorRef.current) {
                  editorRef.current.innerHTML = sanitizeDocumentHtml(recoveredDraft);
                  setRecoveredDraft(null);
                  syncMeta();
                  setDirty(true);
                  setStatus('Brouillon local restauré.');
                }
              }}
            >
              Restaurer
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
                setRecoveredDraft(null);
              }}
            >
              Ignorer
            </button>
          </div>
        </div>
      ) : null}

      {/* Barre d'outils riche */}
      <div className="doc-toolbar" role="toolbar" aria-label="Mise en forme">
        <button type="button" className="tb-btn" title="Annuler (Ctrl+Z)" aria-label="Annuler" {...keep(() => cmd('undo'))}>↶</button>
        <button type="button" className="tb-btn" title="Rétablir (Ctrl+Y)" aria-label="Rétablir" {...keep(() => cmd('redo'))}>↷</button>
        <span className="tb-sep" />
        <select className="tb-select" title="Style de paragraphe" value={block} onChange={(e) => { cmd('formatBlock', e.target.value); refreshState(); }} onMouseDown={(e) => e.stopPropagation()}>
          {BLOCKS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </select>
        <select className="tb-select" title="Police" defaultValue="" onChange={(e) => { if (e.target.value) cmd('fontName', e.target.value); e.currentTarget.selectedIndex = 0; }}>
          {FONTS.map((f) => <option key={f.label} value={f.value}>{f.label}</option>)}
        </select>
        <select className="tb-select" title="Taille" defaultValue="" onChange={(e) => { if (e.target.value) cmd('fontSize', e.target.value); e.currentTarget.selectedIndex = 0; }}>
          {SIZES.map((s) => <option key={s.label} value={s.value}>{s.label}</option>)}
        </select>
        <span className="tb-sep" />
        <button type="button" className={`tb-btn${active.bold ? ' on' : ''}`} title="Gras (Ctrl+B)" aria-label="Gras" aria-pressed={active.bold} {...keep(() => cmd('bold'))}><b>G</b></button>
        <button type="button" className={`tb-btn${active.italic ? ' on' : ''}`} title="Italique (Ctrl+I)" aria-label="Italique" aria-pressed={active.italic} {...keep(() => cmd('italic'))}><i>I</i></button>
        <button type="button" className={`tb-btn${active.underline ? ' on' : ''}`} title="Souligné (Ctrl+U)" aria-label="Souligné" aria-pressed={active.underline} {...keep(() => cmd('underline'))}><u>S</u></button>
        <button type="button" className="tb-btn" title="Barré" aria-label="Barré" {...keep(() => cmd('strikeThrough'))}><s>B</s></button>
        <span className="tb-swatches" title="Couleur du texte">
          <span className="tb-swatch-label">A</span>
          {TEXT_COLORS.map((c) => <button type="button" key={c.value} className="tb-swatch" style={{ background: c.value }} title={`Couleur : ${c.label}`} aria-label={`Couleur : ${c.label}`} {...keep(() => cmd('foreColor', c.value))} />)}
        </span>
        <span className="tb-swatches" title="Surlignage">
          <span className="tb-swatch-label">◐</span>
          {HILITE_COLORS.map((c) => {
            const name = c.value === 'transparent' ? 'Sans surlignage' : `Surlignage ${c.label.toLowerCase()}`;
            return <button type="button" key={c.value} className="tb-swatch" style={{ background: c.value === 'transparent' ? 'repeating-linear-gradient(45deg,#ccc,#ccc 3px,#fff 3px,#fff 6px)' : c.value }} title={name} aria-label={name} {...keep(() => cmd('hiliteColor', c.value))} />;
          })}
        </span>
        <span className="tb-sep" />
        <button type="button" className="tb-btn" title="Liste à puces" aria-label="Liste à puces" {...keep(() => cmd('insertUnorderedList'))}>• —</button>
        <button type="button" className="tb-btn" title="Liste numérotée" aria-label="Liste numérotée" {...keep(() => cmd('insertOrderedList'))}>1.</button>
        <button type="button" className="tb-btn" title="Diminuer le retrait" aria-label="Diminuer le retrait" {...keep(() => cmd('outdent'))}>⇤</button>
        <button type="button" className="tb-btn" title="Augmenter le retrait" aria-label="Augmenter le retrait" {...keep(() => cmd('indent'))}>⇥</button>
        <span className="tb-sep" />
        <button type="button" className="tb-btn" title="Aligner à gauche" aria-label="Aligner à gauche" {...keep(() => cmd('justifyLeft'))}>⯇</button>
        <button type="button" className="tb-btn" title="Centrer" aria-label="Centrer" {...keep(() => cmd('justifyCenter'))}>≡</button>
        <button type="button" className="tb-btn" title="Aligner à droite" aria-label="Aligner à droite" {...keep(() => cmd('justifyRight'))}>⯈</button>
        <button type="button" className="tb-btn" title="Justifier" aria-label="Justifier" {...keep(() => cmd('justifyFull'))}>▤</button>
        <span className="tb-sep" />
        <button type="button" className="tb-btn tb-text" title="Insérer un tableau" onMouseDown={(e) => e.preventDefault()} onClick={() => setTableDialog(true)}>Tableau</button>
        <button type="button" className="tb-btn tb-text" title="Insérer un lien" onMouseDown={(e) => e.preventDefault()} onClick={() => setLinkDialog(true)}>Lien</button>
        <button type="button" className="tb-btn" title="Trait horizontal" aria-label="Trait horizontal" {...keep(() => cmd('insertHorizontalRule'))}>―</button>
        <button type="button" className="tb-btn" title="Effacer la mise en forme" aria-label="Effacer la mise en forme" {...keep(() => cmd('removeFormat'))}>⌫</button>
        <span className="spacer" />
        <button type="button" className="tb-btn tb-text" title="Insérer un sommaire cliquable" {...keep(insertToc)}>Sommaire</button>
        <button type="button" className="tb-btn tb-text" title="Choisir dans la bibliothèque de 12 modèles ISO" onMouseDown={(e) => e.preventDefault()} onClick={() => { setPendingTemplate(null); setTplDialog(true); }}>
          Bibliothèque (12)
        </button>
      </div>

      {/* Espace de travail Studio : Rail Plan & Blocs + Feuille A4 */}
      <div className={`doc-studio-grid${focusMode ? ' is-focus' : ''}`}>
        {!focusMode ? (
          <aside className="doc-rail" aria-label="Plan et blocs documentaires">
            <section className="card doc-rail-card">
              <p className="drawer-section-label">Plan du document ({outline.length})</p>
              {outline.length === 0 ? (
                <p className="ds-muted" style={{ fontSize: 12, margin: 0 }}>Ajoutez des titres H1/H2/H3 pour structurer le sommaire.</p>
              ) : (
                <nav className="doc-outline-list" aria-label="Sections du document">
                  {outline.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className={`doc-outline-item lvl-${item.level}`}
                      onClick={() => scrollToHeading(item.id)}
                    >
                      {item.text}
                    </button>
                  ))}
                </nav>
              )}
            </section>

            <section className="card doc-rail-card">
              <p className="drawer-section-label">Blocs intelligents ISO</p>
              <div className="doc-block-grid">
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={insertCartouche}>+ Cartouche ISO</button>
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => setTableDialog(true)}>+ Tableau</button>
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={insertRaci}>+ Matrice RACI</button>
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={insertRevisionLog}>+ Historique</button>
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => insertCallout('info')}>+ Encadré Exigence</button>
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => insertCallout('warn')}>+ Encadré Vigilance</button>
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={insertChecklist}>+ Checklist</button>
                <button type="button" className="doc-block-btn" onMouseDown={(e) => e.preventDefault()} onClick={insertToc}>+ Sommaire</button>
              </div>
            </section>

            <section className="card doc-rail-card">
              <p className="drawer-section-label">Métadonnées maîtrisées</p>
              <dl className="doc-rail-kv">
                <dt>Code</dt><dd className="ds-mono">{docCode}</dd>
                <dt>Type</dt><dd>{docTypeLabel}</dd>
                <dt>Propriétaire</dt><dd>{ownerName ?? 'Non attribué'}</dd>
                <dt>Processus</dt><dd>{processName ?? '—'}</dd>
                <dt>Revue</dt><dd className="ds-mono">{fmtDateFr(reviewDue)}</dd>
                <dt>Dernier état</dt><dd>{latestStatus === 'publie' ? 'Publié' : latestStatus === 'en_revue' ? 'En approbation' : latestStatus === 'brouillon' ? 'Brouillon' : 'Initial'}</dd>
              </dl>
            </section>
          </aside>
        ) : null}

        <div className="doc-page-sheet">
          <div className="doc-a4-frame">
            <div className="doc-sheet-cartouche">
              <div>
                <span className="doc-sheet-kicker">{tenantName} · DOCUMENT MAÎTRISÉ</span>
                <strong>{docCode} · {docTypeLabel}{processName ? ` · ${processName}` : ''}</strong>
              </div>
              <span className="doc-sheet-ver">Prochaine version : v{semver}</span>
            </div>
            <div
              ref={editorRef}
              className="doc-editable"
              contentEditable
              suppressContentEditableWarning
              aria-label="Contenu du document"
              onInput={onEdit}
              onKeyUp={refreshState}
              onMouseUp={refreshState}
            />
          </div>
        </div>
      </div>

      {/* Barre de statut enrichie */}
      <div className="doc-editor-statusbar">
        <span>{stats.words} mot{stats.words > 1 ? 's' : ''}</span>
        <span className="ds-muted">· {stats.chars} car.</span>
        <span className="ds-muted">· ~{stats.minutes} min de lecture</span>
        <span className="ds-muted">· Ctrl+S pour enregistrer</span>
        <span className="spacer" />
        {status ? <span className="doc-editor-ok" role="status">{status}</span> : null}
        {error ? <span className="form-error" role="alert" style={{ margin: 0 }}>{error}</span> : null}
        {dirty && !error ? <span className="risk-mut-hint" style={{ margin: 0 }}>Modifications non enregistrées (sauvegarde locale active)</span> : null}
        {!dirty && !status && !error && !draft ? <span className="risk-mut-hint" style={{ margin: 0 }}>Prêt à enregistrer la v{semver}.</span> : null}
        {!dirty && !error && draft ? <a className="link-btn" href={ficheHref}>Gérer les versions &amp; accusés de lecture →</a> : null}
      </div>

      {/* Modale Lien */}
      {linkDialog ? (
        <Dialog title="Insérer un lien hypertexte" onClose={() => setLinkDialog(false)}>
          <form onSubmit={submitLink}>
            <label className="field">
              Adresse (URL) *
              <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} required autoFocus placeholder="https://…" />
            </label>
            <label className="field">
              Libellé affiché (facultatif)
              <input value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="Utilise le texte sélectionné si vide" />
            </label>
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLinkDialog(false)}>Annuler</button>
              <button type="submit" className="btn btn-primary btn-sm">Insérer le lien</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {/* Modale Tableau */}
      {tableDialog ? (
        <Dialog title="Insérer un tableau" onClose={() => setTableDialog(false)}>
          <form onSubmit={submitTable}>
            <div className="risk-form-grid">
              <label className="field">
                Lignes (en-tête inclus)
                <input type="number" min={2} max={8} value={tableRows} onChange={(e) => setTableRows(Number(e.target.value))} />
              </label>
              <label className="field">
                Colonnes
                <input type="number" min={2} max={6} value={tableCols} onChange={(e) => setTableCols(Number(e.target.value))} />
              </label>
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTableDialog(false)}>Annuler</button>
              <button type="submit" className="btn btn-primary btn-sm">Insérer le tableau</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {/* Modale Bibliothèque de 12 modèles */}
      {tplDialog ? (
        <Dialog title="Bibliothèque de modèles ISO / SMSI / QMS" onClose={() => { setTplDialog(false); setPendingTemplate(null); }}>
          {pendingTemplate ? (
            <div style={{ display: 'grid', gap: 10 }}>
              <p className="hint" style={{ margin: 0 }}>
                Remplacer le contenu actuel par le modèle <b>{pendingTemplate.title}</b> ({pendingTemplate.normRef}) ?
                Les modifications non enregistrées dans l’éditeur seront remplacées.
              </p>
              <div className="dialog-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPendingTemplate(null)}>Retour</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => applyTemplate(pendingTemplate)}>Appliquer ce modèle</button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <div className="ds-tabs" style={{ marginBottom: 0 }}>
                <button type="button" className={`ds-tab${tplCategory === 'tous' ? ' is-active' : ''}`} onClick={() => setTplCategory('tous')}>Tous ({DOCUMENT_TEMPLATE_CATALOG.length})</button>
                {(Object.keys(TEMPLATE_CATEGORY_LABEL) as TemplateCategory[]).map((cat) => (
                  <button key={cat} type="button" className={`ds-tab${tplCategory === cat ? ' is-active' : ''}`} onClick={() => setTplCategory(cat)}>
                    {TEMPLATE_CATEGORY_LABEL[cat]}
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
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => (stats.words > 0 ? setPendingTemplate(t) : applyTemplate(t))}
                    >
                      Appliquer
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Dialog>
      ) : null}
    </main>
  );
}
