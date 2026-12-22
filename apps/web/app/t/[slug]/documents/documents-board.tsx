'use client';

import {
  DOCUMENT_CLASSIFICATIONS,
  DOCUMENT_CLASSIFICATION_HINT,
  DOCUMENT_CLASSIFICATION_LABEL,
  DOCUMENT_TEMPLATE_CATALOG,
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABEL,
  TEMPLATE_CATEGORY_LABEL,
  acknowledgementProgress,
  type DocumentClassification,
  type DocumentType,
  type RichDocumentTemplate,
  type TemplateCategory,
} from '@toron/core';
import type { DocumentSummary, DocumentVersionRow, ScopeSummary, TenantMember } from '@toron/db';
import { Dialog, Drawer } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent } from 'react';

import { ApprovalPanel } from '@/components/approval-panel';
import { CommentsThread } from '@/components/comments-thread';
import { RequirementPicker } from '@/components/requirement-picker';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { initials, refCode } from '@/lib/format';
import { keepValues } from '@/lib/forms';
import type { RequirementOption } from '@/lib/requirements';
import { sanitizeDocumentHtml } from '@/lib/sanitize-html';
import { useOpenItem } from '@/lib/use-open-item';

import {
  acknowledgeDocumentAction,
  addVersionAction,
  archiveDocumentAction,
  createDocumentAction,
  deleteDocumentAction,
  getAcknowledgementsAction,
  getDocumentRequirementsAction,
  getVersionBodyAction,
  getVersionsAction,
  publishVersionAction,
  returnVersionToDraftAction,
  setAcknowledgementRequiredAction,
  setDocumentProcessAction,
  submitVersionForReviewAction,
  toggleDocumentRequirementAction,
  updateDocumentAction,
  type AcknowledgementView,
} from './document-actions';

type ProcessOption = { id: string; name: string };

const CLASS_TONE: Record<DocumentClassification, string> = {
  public: 'doc-class--public',
  interne: 'doc-class--interne',
  confidentiel: 'doc-class--confidentiel',
  restreint: 'doc-class--restreint',
};

function fmtDate(d: string | null): string {
  if (!d) return '-';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

function onEnter(e: KeyboardEvent<HTMLTableRowElement>, open: () => void) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    open();
  }
}

export function DocumentsBoard({
  slug,
  canManage,
  canApprove,
  currentUserId,
  documents,
  scopes,
  members,
  processes,
  requirements,
}: {
  slug: string;
  canManage: boolean;
  canApprove: boolean;
  currentUserId: string;
  documents: DocumentSummary[];
  scopes: ScopeSummary[];
  members: TenantMember[];
  processes: ProcessOption[];
  requirements: RequirementOption[];
  tenantName?: string;
  tenantLogo?: string | null;
  tenantBrandColor?: string | null;
}) {
  const [query, setQuery] = useState('');
  const [processFilter, setProcessFilter] = useState('');
  const [classFilter, setClassFilter] = useState<'tous' | DocumentClassification>('tous');
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [openId, setOpenId] = useOpenItem(documents.map((x) => x.id));

  const archivedCount = useMemo(() => documents.filter((d) => Boolean(d.archivedAt)).length, [documents]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return documents.filter((d) => {
      if (!showArchived && d.archivedAt) return false;
      if (classFilter !== 'tous' && d.classification !== classFilter) return false;
      if (processFilter === '__none' && d.processId) return false;
      if (processFilter && processFilter !== '__none' && d.processId !== processFilter) return false;
      if (q && !(d.title.toLowerCase().includes(q) || refCode('DOC', d.id).toLowerCase().includes(q))) return false;
      return true;
    });
  }, [documents, query, processFilter, classFilter, showArchived]);
  const open = openId ? documents.find((d) => d.id === openId) ?? null : null;

  function buildRowMenuItems(d: DocumentSummary): RowMenuItem[] {
    const items: RowMenuItem[] = [];
    if (canManage) {
      items.push({ label: 'Ouvrir le Studio', href: `/t/${slug}/documents/editer/${d.id}` });
    }
    if (d.latestVersionId) {
      items.push({ label: 'Exporter en PDF (.pdf)', href: `/t/${slug}/documents/${d.latestVersionId}/export?format=pdf` });
      items.push({ label: 'Exporter en Word (.docx)', href: `/t/${slug}/documents/${d.latestVersionId}/export?format=docx` });
      items.push({ label: 'Exporter en Markdown (.md)', href: `/t/${slug}/documents/${d.latestVersionId}/export?format=md` });
    }
    items.push({ label: 'Versions & gouvernance', onClick: () => setOpenId(d.id) });
    return items;
  }

  return (
    <>
      <div className="ds-toolbar">
        <div className="ds-search">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 20.5 20.5" /></svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher : DOC-012, titre" />
        </div>
        <select value={classFilter} onChange={(e) => setClassFilter(e.target.value as 'tous' | DocumentClassification)} aria-label="Filtrer par classification" style={{ maxWidth: 195 }}>
          <option value="tous">Toutes classifications</option>
          {DOCUMENT_CLASSIFICATIONS.map((c) => (
            <option key={c} value={c}>{DOCUMENT_CLASSIFICATION_LABEL[c]}</option>
          ))}
        </select>
        {processes.length > 0 ? (
          <select value={processFilter} onChange={(e) => setProcessFilter(e.target.value)} aria-label="Filtrer par processus" style={{ maxWidth: 205 }}>
            <option value="">Tous les processus</option>
            {processes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="__none">Sans processus</option>
          </select>
        ) : null}
        {archivedCount > 0 ? (
          <label className="ent-inline-check" style={{ minHeight: 32, alignSelf: 'center', fontSize: 12 }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            <span>Archivés ({archivedCount})</span>
          </label>
        ) : null}
        <span className="spacer" />
        <button className="btn btn-ghost btn-sm" onClick={() => setTemplatesOpen(true)}>Modèles ISO</button>
        {canManage ? <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>+ Nouveau document</button> : null}
      </div>

      {shown.length === 0 ? (
        <div className="empty-state"><h2>Aucun document</h2><p>Créez un document ou ajustez les filtres de classification / processus.</p></div>
      ) : (
        <div className="ds-table-card">
          <div className="ds-scroll">
            <table className="ds-table doc-register-table">
              <thead>
                <tr>
                  <th style={{ width: 78 }}>ID</th>
                  <th>Document</th>
                  <th style={{ width: 108 }}>Accès</th>
                  <th style={{ width: 60 }}>Ver.</th>
                  <th style={{ width: 108 }}>Statut</th>
                  <th style={{ width: 132 }}>Propriétaire</th>
                  <th style={{ width: 106 }}>Revue</th>
                  <th style={{ width: 112, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => {
                  const subParts: string[] = [DOCUMENT_TYPE_LABEL[d.type]];
                  if (d.processName) subParts.push(d.processName);
                  if (d.requirementCount > 0) {
                    subParts.push(`${d.requirementCount} exigence${d.requirementCount > 1 ? 's' : ''}`);
                  }
                  if (d.acknowledgementRequired && d.publishedVersionId) {
                    const prog = acknowledgementProgress(d.ackCount, d.memberCount);
                    subParts.push(`Lecture ${prog.acknowledged}/${prog.total}`);
                  }
                  return (
                    <tr
                      key={d.id}
                      tabIndex={0}
                      style={d.archivedAt ? { opacity: 0.62 } : undefined}
                      onClick={() => setOpenId(d.id)}
                      onKeyDown={(e) => onEnter(e, () => setOpenId(d.id))}
                    >
                      <td className="ds-id">{refCode('DOC', d.id)}</td>
                      <td>
                        <div className="ds-primary">
                          <span>{d.title}</span>
                          {d.archivedAt ? <span className="ds-chip" style={{ marginLeft: 8 }}>Archivé</span> : null}
                          <small>{subParts.join(' · ')}</small>
                        </div>
                      </td>
                      <td>
                        <span className={`doc-class ${CLASS_TONE[d.classification]}`} title={DOCUMENT_CLASSIFICATION_HINT[d.classification]}>
                          {DOCUMENT_CLASSIFICATION_LABEL[d.classification]}
                        </span>
                      </td>
                      <td className="ds-mono">{d.latestSemver ? `v${d.latestSemver}` : '-'}</td>
                      <td>
                        {d.latestStatus ? (
                          <span className={`doc-status doc-status--${d.latestStatus}`}>
                            {d.latestStatus === 'publie' ? 'Publié' : d.latestStatus === 'en_revue' ? 'En approbation' : 'Brouillon'}
                          </span>
                        ) : (
                          <span className="ds-mono">-</span>
                        )}
                      </td>
                      <td>
                        <div className="ds-owner">
                          <span className="ds-avatar" title={d.ownerName ?? undefined}>{initials(d.ownerName)}</span>
                          <span className="doc-owner-name">{d.ownerName ?? '-'}</span>
                        </div>
                      </td>
                      <td
                        className="ds-mono"
                        style={{
                          color: d.reviewOverdue ? 'var(--danger)' : undefined,
                          fontWeight: d.reviewOverdue ? 600 : undefined,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {fmtDate(d.reviewDue)}
                        {d.reviewOverdue ? ' · échue' : ''}
                      </td>
                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div className="tbl-actions">
                          {canManage ? (
                            <a className="btn btn-ghost btn-sm" href={`/t/${slug}/documents/editer/${d.id}`}>
                              Studio
                            </a>
                          ) : d.latestVersionId ? (
                            <a className="btn btn-ghost btn-sm" href={`/t/${slug}/documents/${d.latestVersionId}/export?format=pdf`}>
                              PDF
                            </a>
                          ) : null}
                          <RowMenu items={buildRowMenuItems(d)} ariaLabel={`Actions pour ${d.title}`} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {templatesOpen ? (
        <TemplatesDialog
          slug={slug}
          canManage={canManage}
          currentUserId={currentUserId}
          scopes={scopes}
          onClose={() => setTemplatesOpen(false)}
        />
      ) : null}
      {creating ? (
        <CreateDialog
          slug={slug}
          currentUserId={currentUserId}
          scopes={scopes}
          members={members}
          processes={processes}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {open ? (
        <VersionsDrawer
          key={open.id}
          slug={slug}
          doc={open}
          canManage={canManage}
          canApprove={canApprove}
          members={members}
          processes={processes}
          requirements={requirements}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

function TemplatesDialog({
  slug,
  canManage,
  currentUserId,
  scopes,
  onClose,
}: {
  slug: string;
  canManage: boolean;
  currentUserId: string;
  scopes: ScopeSummary[];
  onClose: () => void;
}) {
  const [cat, setCat] = useState<'tous' | TemplateCategory>('tous');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = cat === 'tous' ? DOCUMENT_TEMPLATE_CATALOG : DOCUMENT_TEMPLATE_CATALOG.filter((t) => t.category === cat);

  function createFromTemplate(tpl: RichDocumentTemplate) {
    setError(null);
    start(async () => {
      const res = await createDocumentAction(slug, {
        type: tpl.docType,
        title: tpl.defaultTitle,
        scopeId: scopes[0]?.id ?? null,
        processId: null,
        ownerUserId: currentUserId,
        reviewDue: null,
        classification: 'interne',
      });
      if (res.ok) {
        onClose();
        window.location.assign(`/t/${slug}/documents/editer/${res.data.documentId}?modele=${encodeURIComponent(tpl.key)}`);
      } else {
        setError(res.error.message);
      }
    });
  }

  return (
    <Dialog title="Bibliothèque de modèles ISO / SMSI / QMS" onClose={onClose}>
      <p className="risk-mut-hint" style={{ marginTop: 0 }}>
        12 modèles auditables (ISO 27001, ISO 9001, NIS 2, RGPD). Créez un document pré-rempli dans le Studio avec la charte de votre organisation.
      </p>
      <div className="ds-tabs" style={{ marginBottom: 8 }}>
        <button type="button" className={`ds-tab${cat === 'tous' ? ' is-active' : ''}`} onClick={() => setCat('tous')}>
          Tous ({DOCUMENT_TEMPLATE_CATALOG.length})
        </button>
        {(Object.keys(TEMPLATE_CATEGORY_LABEL) as TemplateCategory[]).map((c) => (
          <button key={c} type="button" className={`ds-tab${cat === c ? ' is-active' : ''}`} onClick={() => setCat(c)}>
            {TEMPLATE_CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="tpl-list">
        {shown.map((t) => (
          <div className="tpl-card" key={t.key}>
            <div>
              <div className="tpl-card-head">
                <strong>{t.title}</strong>
                <span className="ds-chip">{t.normRef}</span>
              </div>
              <p className="ds-muted" style={{ fontSize: 12, margin: '3px 0 0' }}>{t.description}</p>
            </div>
            {canManage ? (
              <div className="row-actions">
                <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => createFromTemplate(t)}>
                  Créer dans le Studio
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div className="dialog-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Fermer</button></div>
    </Dialog>
  );
}

function CreateDialog({
  slug,
  currentUserId,
  scopes,
  members,
  processes,
  onClose,
}: {
  slug: string;
  currentUserId: string;
  scopes: ScopeSummary[];
  members: TenantMember[];
  processes: ProcessOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [titleValue, setTitleValue] = useState('');
  const [docType, setDocType] = useState<DocumentType>('politique');
  const [templateKey, setTemplateKey] = useState<string>('');
  const [tplCat, setTplCat] = useState<'tous' | TemplateCategory>('tous');
  const [classification, setClassification] = useState<DocumentClassification>('interne');
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const toEditor = useRef(true);

  const visibleTemplates =
    tplCat === 'tous' ? DOCUMENT_TEMPLATE_CATALOG : DOCUMENT_TEMPLATE_CATALOG.filter((t) => t.category === tplCat);

  function selectTemplate(tpl: RichDocumentTemplate | null) {
    if (!tpl) {
      setTemplateKey('');
      return;
    }
    setTemplateKey(tpl.key);
    setDocType(tpl.docType);
    if (!titleValue.trim()) {
      setTitleValue(tpl.defaultTitle);
    }
  }

  function toggleUser(id: string) {
    setAllowedUserIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function submit(fd: FormData) {
    setError(null);
    const openEditor = toEditor.current;
    start(async () => {
      const res = await createDocumentAction(slug, {
        type: docType,
        title: titleValue.trim(),
        scopeId: String(fd.get('scopeId') ?? '') || null,
        processId: String(fd.get('processId') ?? '') || null,
        ownerUserId: String(fd.get('ownerUserId') ?? '') || null,
        reviewDue: String(fd.get('reviewDue') ?? '') || null,
        classification,
        allowedUserIds: classification === 'confidentiel' || classification === 'restreint' ? allowedUserIds : [],
      });
      if (res.ok) {
        onClose();
        if (openEditor) {
          const qs = templateKey ? `?modele=${encodeURIComponent(templateKey)}` : '';
          window.location.assign(`/t/${slug}/documents/editer/${res.data.documentId}${qs}`);
        } else router.refresh();
      } else setError(res.error.message);
    });
  }

  return (
    <Dialog title="Nouveau document maîtrisé" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <div className="doc-create-tpl-block">
          <div className="doc-create-tpl-head">
            <span className="drawer-section-label" style={{ margin: 0 }}>Modèle de départ (facultatif)</span>
            <div className="doc-create-tpl-cats">
              <button type="button" className={tplCat === 'tous' ? 'is-active' : undefined} onClick={() => setTplCat('tous')}>Tous</button>
              {(Object.keys(TEMPLATE_CATEGORY_LABEL) as TemplateCategory[]).map((c) => (
                <button key={c} type="button" className={tplCat === c ? 'is-active' : undefined} onClick={() => setTplCat(c)}>
                  {c === 'smsi' ? 'SMSI' : c === 'qms' ? 'Qualité' : c === 'continuite' ? 'Continuité' : 'Gouvernance'}
                </button>
              ))}
            </div>
          </div>
          <div className="doc-tpl-picker-grid">
            <button
              type="button"
              className={`doc-tpl-pick${templateKey === '' ? ' is-selected' : ''}`}
              onClick={() => selectTemplate(null)}
            >
              <strong>Structure standard</strong>
              <span>Selon le type choisi</span>
            </button>
            {visibleTemplates.map((t) => (
              <button
                key={t.key}
                type="button"
                className={`doc-tpl-pick${templateKey === t.key ? ' is-selected' : ''}`}
                onClick={() => selectTemplate(t)}
              >
                <strong>{t.title}</strong>
                <span>{t.normRef}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          Intitulé
          <input
            name="title"
            value={titleValue}
            onChange={(e) => setTitleValue(e.target.value)}
            minLength={2}
            required
            placeholder="Politique Qualité, PSSI, Procédure CAPA…"
          />
        </label>

        <div className="risk-form-grid">
          <label className="field">
            Type
            <select name="type" value={docType} onChange={(e) => setDocType(e.target.value as DocumentType)}>
              {DOCUMENT_TYPES.map((t) => <option key={t} value={t}>{DOCUMENT_TYPE_LABEL[t]}</option>)}
            </select>
          </label>
          <label className="field">
            Classification &amp; confidentialité
            <select value={classification} onChange={(e) => setClassification(e.target.value as DocumentClassification)}>
              {DOCUMENT_CLASSIFICATIONS.map((c) => <option key={c} value={c}>{DOCUMENT_CLASSIFICATION_LABEL[c]}</option>)}
            </select>
          </label>
          <label className="field">
            Périmètre
            <select name="scopeId" defaultValue={scopes[0]?.id ?? ''}>
              <option value="">-</option>
              {scopes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          {processes.length > 0 ? (
            <label className="field">
              Processus
              <select name="processId" defaultValue="">
                <option value="">Aucun</option>
                {processes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          ) : null}
          <label className="field">
            Propriétaire
            <select name="ownerUserId" defaultValue={currentUserId}>
              <option value="">Non attribué</option>
              {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </select>
          </label>
          <label className="field">
            Date de revue
            <input type="date" name="reviewDue" />
          </label>
        </div>

        <p className="risk-mut-hint" style={{ marginTop: 0 }}>{DOCUMENT_CLASSIFICATION_HINT[classification]}</p>

        {(classification === 'confidentiel' || classification === 'restreint') && members.length > 0 ? (
          <div style={{ marginBottom: 12 }}>
            <span className="drawer-section-label">Accès nominatif additionnel (facultatif)</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {members.map((m) => (
                <label key={m.userId} className="ds-chip" style={{ cursor: 'pointer', gap: 6 }}>
                  <input type="checkbox" checked={allowedUserIds.includes(m.userId)} onChange={() => toggleUser(m.userId)} />
                  <span>{m.name}</span>
                </label>
              ))}
            </div>
          </div>
        ) : null}

        {error ? <p className="form-error" role="alert">{error}</p> : null}

        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => { toEditor.current = false; }}>
            Créer la fiche
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending} onClick={() => { toEditor.current = true; }}>
            {pending ? 'Création…' : 'Créer & ouvrir le Studio'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function VersionsDrawer({
  slug,
  doc,
  canManage,
  canApprove,
  members,
  processes,
  requirements,
  onClose,
}: {
  slug: string;
  doc: DocumentSummary;
  canManage: boolean;
  canApprove: boolean;
  members: TenantMember[];
  processes: ProcessOption[];
  requirements: RequirementOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [versions, setVersions] = useState<(DocumentVersionRow & { needsCircuit: boolean })[] | null>(null);
  const [nextSemver, setNextSemver] = useState('1.0');
  const [viewing, setViewing] = useState<{ id: string; semver: string; body: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const semverRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);

  const reload = () =>
    getVersionsAction(slug, { documentId: doc.id }).then((res) => {
      if (res.ok) {
        setVersions(res.data.versions);
        setNextSemver(res.data.nextSemver);
      }
    });
  useEffect(() => {
    let alive = true;
    getVersionsAction(slug, { documentId: doc.id }).then((res) => {
      if (alive && res.ok) {
        setVersions(res.data.versions);
        setNextSemver(res.data.nextSemver);
      }
    });
    return () => {
      alive = false;
    };
  }, [slug, doc.id]);

  function upload() {
    setError(null);
    const file = fileRef.current?.files?.[0];
    const semver = semverRef.current?.value ?? nextSemver;
    if (!file) {
      setError('Choisissez un fichier.');
      return;
    }
    const fd = new FormData();
    fd.set('documentId', doc.id);
    fd.set('semver', semver);
    fd.set('changeNote', noteRef.current?.value ?? '');
    fd.set('file', file);
    start(async () => {
      const res = await addVersionAction(slug, fd);
      if (res.ok) {
        if (fileRef.current) fileRef.current.value = '';
        if (noteRef.current) noteRef.current.value = '';
        await reload();
        router.refresh();
      } else setError(res.error.message);
    });
  }
  function publish(versionId: string) {
    setError(null);
    start(async () => {
      const res = await publishVersionAction(slug, { versionId });
      if (res.ok) {
        await reload();
        router.refresh();
      } else setError(res.error.message);
    });
  }
  function submitReview(versionId: string) {
    setError(null);
    start(async () => {
      const res = await submitVersionForReviewAction(slug, { versionId });
      if (res.ok) {
        await reload();
        router.refresh();
      } else setError(res.error.message);
    });
  }
  function returnDraft(versionId: string) {
    setError(null);
    start(async () => {
      const res = await returnVersionToDraftAction(slug, { versionId });
      if (res.ok) {
        await reload();
        router.refresh();
      } else setError(res.error.message);
    });
  }
  function viewBody(v: DocumentVersionRow) {
    setError(null);
    getVersionBodyAction(slug, { versionId: v.id }).then((res) => {
      if (res.ok && res.data.body !== null) setViewing({ id: v.id, semver: v.semver, body: res.data.body });
      else if (!res.ok) setError(res.error.message);
    });
  }
  function reassignProcess(processId: string | null) {
    setError(null);
    start(async () => {
      const res = await setDocumentProcessAction(slug, { documentId: doc.id, processId });
      if (res.ok) router.refresh();
      else setError(res.error?.message ?? 'Refusé.');
    });
  }
  function toggleArchive() {
    setError(null);
    start(async () => {
      const res = await archiveDocumentAction(slug, { documentId: doc.id, archived: !doc.archivedAt });
      if (res.ok) {
        router.refresh();
        if (!doc.archivedAt) onClose();
      } else setError(res.error.message);
    });
  }
  function removeForever() {
    setError(null);
    start(async () => {
      const res = await deleteDocumentAction(slug, { documentId: doc.id });
      if (res.ok) {
        setConfirmDelete(false);
        onClose();
        router.refresh();
      } else setError(res.error.message);
    });
  }

  const header = (
    <>
      <span className="ds-id" id="doc-drawer-title">{refCode('DOC', doc.id)}</span>
      <span className="ds-chip">{DOCUMENT_TYPE_LABEL[doc.type]}</span>
      <span className={`doc-class ${CLASS_TONE[doc.classification]}`}>{DOCUMENT_CLASSIFICATION_LABEL[doc.classification]}</span>
      {doc.reviewOverdue ? <span className="ds-accept-badge pending">Revue échue</span> : null}
    </>
  );

  return (
    <Drawer header={header} labelId="doc-drawer-title" onClose={onClose}>
      {editing ? (
        <DocumentForm key={doc.id} slug={slug} doc={doc} members={members} onDone={() => setEditing(false)} />
      ) : (
        <div className="drawer-section">
          <div className="ds-primary" style={{ fontSize: 15 }}>{doc.title}</div>
          <p className="ds-muted" style={{ marginTop: 4 }}>
            Propriétaire : {doc.ownerName ?? 'non attribué'} · Prochaine revue : {fmtDate(doc.reviewDue)}
            {doc.reviewOverdue ? ' · échue' : ''}
          </p>
          <p className="risk-mut-hint" style={{ margin: '4px 0 0' }}>{DOCUMENT_CLASSIFICATION_HINT[doc.classification]}</p>
          {processes.length > 0 || doc.processId ? (
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="ds-muted" style={{ fontSize: 12 }}>Processus :</span>
              {canManage ? (
                <select value={doc.processId ?? ''} disabled={pending} onChange={(e) => reassignProcess(e.target.value || null)} aria-label="Processus" style={{ fontSize: 12, maxWidth: 220 }}>
                  <option value="">Aucun</option>
                  {processes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              ) : (
                <span style={{ fontSize: 12.5 }}>{doc.processName ?? '-'}</span>
              )}
            </div>
          ) : null}
          {canManage ? (
            <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <a className="btn btn-primary btn-sm" href={`/t/${slug}/documents/editer/${doc.id}`}>Ouvrir le Studio</a>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Fiche &amp; droits</button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={toggleArchive}>
                {doc.archivedAt ? 'Restaurer' : 'Archiver'}
              </button>
              <button type="button" className="btn btn-danger-ghost btn-sm" disabled={pending} onClick={() => setConfirmDelete(true)}>
                Supprimer
              </button>
            </div>
          ) : null}
        </div>
      )}

      <ApprovalPanel slug={slug} target={{ documentId: doc.id }} revision={`${doc.processId}|${versions?.map((v) => `${v.id}${v.status}`).join() ?? ''}`} onChange={reload} />

      <AcknowledgementSection slug={slug} doc={doc} canManage={canManage} />

      <DocumentRequirementsSection slug={slug} docId={doc.id} requirements={requirements} canManage={canManage} />

      <div className="drawer-section">
        <p className="drawer-section-label">Historique des versions ({versions?.length ?? 0})</p>
        {versions === null ? (
          <p className="risk-mut-hint">Chargement…</p>
        ) : versions.length === 0 ? (
          <p className="risk-mut-hint">Aucune version : ouvrez le Studio ou téléversez un fichier.</p>
        ) : (
          <div className="version-list">
            {versions.map((v) => (
              <div className="version-row" key={v.id} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="version-sem">v{v.semver}</span>
                  <span className={`doc-status doc-status--${v.status}`}>
                    {v.status === 'publie' ? 'Publié' : v.status === 'en_revue' ? 'En approbation' : 'Brouillon'}
                  </span>
                  <span className="grow version-author">
                    {v.createdByName ?? '-'} · {new Date(v.createdAt).toLocaleDateString('fr-FR')}
                    {v.approvedByName ? ` · Approuvé par ${v.approvedByName}` : v.submittedByName && v.status === 'en_revue' ? ` · Soumis par ${v.submittedByName}` : ''}
                  </span>
                  {v.bodySha256 ? <span className="ds-mono" title={`SHA-256 : ${v.bodySha256}`}>{v.bodySha256.slice(0, 8)}</span> : null}
                </div>
                {v.changeNote ? <div className="ds-muted" style={{ fontSize: 11.5 }}>{v.changeNote}</div> : null}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {v.hasContent ? <a className="link-btn" href={`/t/${slug}/documents/${v.id}`}>Fichier original</a> : null}
                  {v.hasBody ? (
                    <>
                      <button type="button" className="link-btn" onClick={() => viewBody(v)}>Aperçu</button>
                      <a className="link-btn" href={`/t/${slug}/documents/${v.id}/export?format=pdf`}>PDF</a>
                      <a className="link-btn" href={`/t/${slug}/documents/${v.id}/export?format=docx`}>Word (.docx)</a>
                      <a className="link-btn" href={`/t/${slug}/documents/${v.id}/export?format=md`}>Markdown</a>
                    </>
                  ) : null}
                  <span className="spacer" />
                  {canManage && v.status === 'brouillon' ? (
                    <>
                      <button className={`btn ${v.needsCircuit ? 'btn-primary' : 'btn-ghost'} btn-sm`} disabled={pending} onClick={() => submitReview(v.id)}>Soumettre</button>
                      {canApprove && !v.needsCircuit ? <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => publish(v.id)}>Publier</button> : null}
                    </>
                  ) : null}
                  {canManage && v.status === 'en_revue' && !v.needsCircuit ? (
                    <>
                      <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => returnDraft(v.id)}>Renvoyer</button>
                      {canApprove ? <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => publish(v.id)}>Approuver &amp; publier</button> : null}
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {viewing ? (
        <div className="drawer-section">
          <p className="drawer-section-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            Aperçu v{viewing.semver}
            <button className="link-btn" style={{ marginLeft: 'auto' }} onClick={() => setViewing(null)}>Fermer</button>
          </p>
          <div className="doc-body-view" dangerouslySetInnerHTML={{ __html: sanitizeDocumentHtml(viewing.body) }} />
        </div>
      ) : null}

      {canManage ? (
        <div className="drawer-section">
          <p className="drawer-section-label">Téléverser un fichier externe</p>
          <div className="upload-drop">
            <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.odt,.txt,.md,.ppt,.pptx,.xls,.xlsx" style={{ display: 'block', marginBottom: 10, maxWidth: '100%' }} />
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="field" style={{ maxWidth: 96, marginBottom: 0 }}>Version<input ref={semverRef} defaultValue={nextSemver} key={nextSemver} /></label>
              <label className="field" style={{ flex: 1, minWidth: 150, marginBottom: 0 }}>Note de révision<input ref={noteRef} placeholder="Ex. Mise à jour annuelle" /></label>
              <button className="btn btn-primary btn-sm" disabled={pending} onClick={upload}>{pending ? 'Téléversement…' : 'Téléverser'}</button>
            </div>
          </div>
        </div>
      ) : null}
      <CommentsThread slug={slug} objectType="document" objectId={doc.id} objectTitle={doc.title} />
      {error ? <p className="form-error" role="alert">{error}</p> : null}

      {confirmDelete ? (
        <Dialog title="Supprimer définitivement ce document ?" onClose={() => setConfirmDelete(false)}>
          <p className="hint">
            <b>{doc.title}</b> et toutes ses versions seront supprimés définitivement. Si vous souhaitez pouvoir revenir en arrière, utilisez plutôt <b>Archiver</b>.
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>Annuler</button>
            <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={removeForever}>
              {pending ? 'Suppression…' : 'Supprimer définitivement'}
            </button>
          </div>
        </Dialog>
      ) : null}
    </Drawer>
  );
}

function DocumentForm({ slug, doc, members, onDone }: { slug: string; doc: DocumentSummary; members: TenantMember[]; onDone: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [classification, setClassification] = useState<DocumentClassification>(doc.classification);
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>(doc.allowedUserIds ?? []);
  const [pending, start] = useTransition();
  const formerOwner = doc.ownerUserId && !members.some((m) => m.userId === doc.ownerUserId) ? doc.ownerUserId : null;

  function toggleUser(id: string) {
    setAllowedUserIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await updateDocumentAction(slug, {
        documentId: doc.id,
        title: String(fd.get('title') ?? ''),
        ownerUserId: String(fd.get('ownerUserId') ?? '') || null,
        reviewDue: String(fd.get('reviewDue') ?? '') || null,
        classification,
        allowedUserIds: classification === 'confidentiel' || classification === 'restreint' ? allowedUserIds : [],
      });
      if (res.ok) {
        router.refresh();
        onDone();
      } else setError(res.error.message);
    });
  }

  return (
    <form onSubmit={keepValues(submit)} className="drawer-section">
      <p className="drawer-section-label">Fiche &amp; contrôle d’accès</p>
      <label className="field">Intitulé<input name="title" required minLength={2} maxLength={200} defaultValue={doc.title} /></label>
      <div className="risk-form-grid">
        <label className="field">Classification
          <select value={classification} onChange={(e) => setClassification(e.target.value as DocumentClassification)}>
            {DOCUMENT_CLASSIFICATIONS.map((c) => <option key={c} value={c}>{DOCUMENT_CLASSIFICATION_LABEL[c]}</option>)}
          </select>
        </label>
        <label className="field">Propriétaire
          <select name="ownerUserId" defaultValue={doc.ownerUserId ?? ''}>
            <option value="">Non attribué</option>
            {formerOwner ? <option value={formerOwner}>{doc.ownerName ?? 'Propriétaire actuel'} (ancien membre)</option> : null}
            {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
          </select>
        </label>
        <label className="field">Date de revue<input type="date" name="reviewDue" defaultValue={doc.reviewDue?.slice(0, 10) ?? ''} /></label>
      </div>
      <p className="risk-mut-hint" style={{ marginTop: 0 }}>{DOCUMENT_CLASSIFICATION_HINT[classification]}</p>
      {(classification === 'confidentiel' || classification === 'restreint') && members.length > 0 ? (
        <div style={{ marginBottom: 10 }}>
          <span className="drawer-section-label">Membres explicitement autorisés</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {members.map((m) => (
              <label key={m.userId} className="ds-chip" style={{ cursor: 'pointer', gap: 6 }}>
                <input type="checkbox" checked={allowedUserIds.includes(m.userId)} onChange={() => toggleUser(m.userId)} />
                <span>{m.name}</span>
              </label>
            ))}
          </div>
        </div>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>Annuler</button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Enregistrement…' : 'Enregistrer'}</button>
      </div>
    </form>
  );
}

function AcknowledgementSection({ slug, doc, canManage }: { slug: string; doc: DocumentSummary; canManage: boolean }) {
  const router = useRouter();
  const [view, setView] = useState<AcknowledgementView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const reload = () =>
    getAcknowledgementsAction(slug, { documentId: doc.id }).then((res) => {
      if (res.ok) setView(res.data);
    });
  useEffect(() => {
    let alive = true;
    getAcknowledgementsAction(slug, { documentId: doc.id }).then((res) => {
      if (alive && res.ok) setView(res.data);
    });
    return () => {
      alive = false;
    };
  }, [slug, doc.id]);

  if (!view) return null;
  if (!view.required && !canManage) return null;

  function toggle(required: boolean) {
    setError(null);
    start(async () => {
      const res = await setAcknowledgementRequiredAction(slug, { documentId: doc.id, required });
      if (res.ok) {
        await reload();
        router.refresh();
      } else setError(res.error.message);
    });
  }
  function acknowledge() {
    setError(null);
    start(async () => {
      const res = await acknowledgeDocumentAction(slug, { documentId: doc.id });
      if (res.ok) {
        await reload();
        router.refresh();
      } else setError(res.error.message);
    });
  }

  const progress = acknowledgementProgress(view.acknowledged, view.total);
  const missing = view.members ? view.members.filter((m) => !m.acknowledgedAt) : [];

  return (
    <div className="drawer-section">
      <div className="ack-head">
        <p className="drawer-section-label" style={{ margin: 0 }}>Lecture obligatoire</p>
        {canManage ? (
          <label className="ack-toggle">
            <input type="checkbox" checked={view.required} disabled={pending} onChange={(e) => toggle(e.target.checked)} />
            <span>{view.required ? 'Activée' : 'Désactivée'}</span>
          </label>
        ) : null}
      </div>
      {view.required ? (
        view.semver ? (
          <>
            <div className="ack-progress">
              <div className="ack-bar" aria-hidden="true">
                <span style={{ width: `${progress.total > 0 ? Math.round((progress.acknowledged / progress.total) * 100) : 0}%` }} />
              </div>
              <span className="ds-muted">
                {progress.complete
                  ? `Tous les membres (${progress.total}) ont accepté la v${view.semver}`
                  : `${progress.acknowledged} membre${progress.acknowledged > 1 ? 's' : ''} sur ${progress.total} ${progress.acknowledged > 1 ? 'ont' : 'a'} accepté la v${view.semver}`}
              </span>
            </div>
            {view.acknowledgedByMe ? (
              <p className="ack-done">Vous avez accepté la v{view.semver} le {new Date(view.acknowledgedByMe).toLocaleDateString('fr-FR')}.</p>
            ) : (
              <button className="btn btn-primary btn-sm" disabled={pending} onClick={acknowledge}>
                {pending ? 'Enregistrement…' : `J’ai lu et j’accepte la version ${view.semver}`}
              </button>
            )}
            {canManage && missing.length > 0 ? (
              <p className="ds-muted ack-missing">En attente : {missing.map((m) => m.name).join(', ')}</p>
            ) : null}
          </>
        ) : (
          <p className="ds-muted">Publiez une version pour lancer la campagne de lecture : chaque membre la retrouvera dans « Mon travail ».</p>
        )
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
  );
}

function DocumentRequirementsSection({
  slug,
  docId,
  requirements,
  canManage,
}: {
  slug: string;
  docId: string;
  requirements: RequirementOption[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [linkedIds, setLinkedIds] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const reload = () =>
    getDocumentRequirementsAction(slug, { documentId: docId }).then((res) => {
      if (res.ok) setLinkedIds(res.data.requirementIds);
    });

  useEffect(() => {
    let alive = true;
    getDocumentRequirementsAction(slug, { documentId: docId }).then((res) => {
      if (alive && res.ok) setLinkedIds(res.data.requirementIds);
    });
    return () => {
      alive = false;
    };
  }, [slug, docId]);

  const linkedSet = useMemo(() => new Set(linkedIds ?? []), [linkedIds]);

  function toggle(requirementId: string, next: boolean) {
    setError(null);
    start(async () => {
      const res = await toggleDocumentRequirementAction(slug, { documentId: docId, requirementId, linked: next });
      if (res.ok) {
        await reload();
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  return (
    <div className="drawer-section">
      <p className="drawer-section-label">
        Exigences couvertes{linkedSet.size > 0 ? ` (${linkedSet.size})` : ''}
      </p>
      {linkedIds === null ? (
        <p className="risk-mut-hint">Chargement…</p>
      ) : (
        <RequirementPicker
          requirements={requirements}
          linkedIds={linkedSet}
          disabled={!canManage || pending}
          onToggle={toggle}
          emptyHint="Activez un référentiel sur un périmètre pour rattacher ce document aux exigences de votre Déclaration d’applicabilité."
        />
      )}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
  );
}
