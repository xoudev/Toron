'use client';

import {
  BUILTIN_QUESTIONNAIRE_TEMPLATES,
  QUESTIONNAIRE_TEMPLATE_CATEGORIES,
  SUPPLIER_QUESTIONS,
  SUPPLIER_REQUEST_STATE_LABEL,
  addDaysIso,
  supplierRequestState,
  type BuiltinQuestionnaireTemplate,
} from '@toron/core';
import type {
  AllSupplierRequestRow,
  KnowledgeQaRow,
  QuestionnaireItemRow,
  QuestionnaireSummary,
  QuestionnaireTemplateRow,
} from '@toron/db';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { RowMenu } from '@/components/row-menu';
import { copyToClipboard } from '@/lib/clipboard';

import {
  autoFillQuestionnaireAction,
  createKnowledgeQaAction,
  createQuestionnaireAction,
  createQuestionnaireTemplateAction,
  deleteKnowledgeQaAction,
  deleteQuestionnaireAction,
  deleteQuestionnaireTemplateAction,
  loadQuestionnaireItemsAction,
  saveQuestionnaireItemAction,
  seedStarterKnowledgeAction,
  sendVendorQuestionnaireAction,
} from './questionnaire-actions';

function csvCell(v: string | null | undefined): string {
  const s = (v ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function fmtDate(d: string | null): string {
  if (!d) return '-';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

export function QuestionnairesBoard({
  slug,
  today,
  canEdit,
  suppliers,
  vendorRequests,
  customTemplates,
  questionnaires,
  kb,
}: {
  slug: string;
  today: string;
  canEdit: boolean;
  suppliers: { id: string; name: string; tier: string }[];
  vendorRequests: AllSupplierRequestRow[];
  customTemplates: QuestionnaireTemplateRow[];
  questionnaires: QuestionnaireSummary[];
  kb: KnowledgeQaRow[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<'fournisseurs' | 'clients' | 'modeles'>('fournisseurs');
  const [selected, setSelected] = useState<QuestionnaireSummary | null>(null);
  const [items, setItems] = useState<QuestionnaireItemRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [showSendVendor, setShowSendVendor] = useState(false);
  const [vendorTemplateChoice, setVendorTemplateChoice] = useState('builtin:securite_classique');
  const [vendorLink, setVendorLink] = useState<{ link: string; expiresOn: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showNewQ, setShowNewQ] = useState(false);
  const [showNewTpl, setShowNewTpl] = useState(false);
  const [showNewKb, setShowNewKb] = useState(false);
  const [previewBuiltin, setPreviewBuiltin] = useState<BuiltinQuestionnaireTemplate | null>(null);
  const [previewCustom, setPreviewCustom] = useState<QuestionnaireTemplateRow | null>(null);
  const [rawQuestions, setRawQuestions] = useState('');
  const [tplQuestions, setTplQuestions] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openQuestionnaire(q: QuestionnaireSummary) {
    setSelected(q);
    setFeedback(null);
    setError(null);
    startTransition(async () => {
      const loaded = await loadQuestionnaireItemsAction(slug, q.id);
      setItems(loaded);
      const nextDrafts: Record<string, string> = {};
      for (const it of loaded) nextDrafts[it.id] = it.answer ?? '';
      setDrafts(nextDrafts);
    });
  }

  function handleAutoFill() {
    if (!selected) return;
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await autoFillQuestionnaireAction(slug, selected.id);
      if (!res.ok) setError(res.message);
      else {
        setItems(res.items);
        const nextDrafts: Record<string, string> = {};
        for (const it of res.items) nextDrafts[it.id] = it.answer ?? '';
        setDrafts(nextDrafts);
        setFeedback(`${res.matched} réponse${res.matched > 1 ? 's' : ''} pré-remplie${res.matched > 1 ? 's' : ''} automatiquement.`);
      }
    });
  }

  function exportCsv() {
    if (!selected) return;
    const header = ['N°', 'Section', 'Question', 'Réponse', 'Statut', 'Source'].map(csvCell).join(';');
    const lines = items.map((it) =>
      [String(it.position), it.section ?? '', it.question, drafts[it.id] ?? it.answer ?? '', it.status, it.sourceLabel ?? '']
        .map(csvCell)
        .join(';'),
    );
    const blob = new Blob(['\ufeff' + [header, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `questionnaire-${selected.clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleCsvFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setRawQuestions(reader.result);
    };
    reader.readAsText(file, 'utf-8');
  }

  function useTemplateForVendor(choice: string) {
    setVendorTemplateChoice(choice);
    setTab('fournisseurs');
    setShowSendVendor(true);
    setVendorLink(null);
    setPreviewBuiltin(null);
    setPreviewCustom(null);
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band ent-alert--ok" role="status"><p>{feedback}</p></div> : null}

      {/* Barre d'onglets cohérente (36px) */}
      <div className="ds-toolbar" style={{ marginBottom: 0 }}>
        <div className="view-toggle" role="tablist" aria-label="Type de questionnaires">
          <button type="button" role="tab" aria-pressed={tab === 'fournisseurs'} onClick={() => setTab('fournisseurs')}>
            Fournisseurs (sortants) · {vendorRequests.length}
          </button>
          <button type="button" role="tab" aria-pressed={tab === 'clients'} onClick={() => setTab('clients')}>
            Clients reçus (RFP) · {questionnaires.length}
          </button>
          <button type="button" role="tab" aria-pressed={tab === 'modeles'} onClick={() => setTab('modeles')}>
            Modèles ({BUILTIN_QUESTIONNAIRE_TEMPLATES.length + customTemplates.length}) &amp; Base Q&amp;A ({kb.length})
          </button>
        </div>
        <span className="spacer" />
        {canEdit && tab === 'fournisseurs' ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setShowSendVendor((v) => !v); setVendorLink(null); }}>
            {showSendVendor ? 'Fermer' : '+ Envoyer à un fournisseur'}
          </button>
        ) : null}
        {canEdit && tab === 'clients' ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNewQ((v) => !v)}>
            {showNewQ ? 'Fermer' : '+ Importer un RFP client'}
          </button>
        ) : null}
        {canEdit && tab === 'modeles' ? (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowNewKb((v) => !v)}>
              {showNewKb ? 'Fermer Q&A' : '+ Réponse Q&A'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNewTpl((v) => !v)}>
              {showNewTpl ? 'Fermer modèle' : '+ Créer un modèle'}
            </button>
          </>
        ) : null}
      </div>

      {/* ── ONGLET 1 : QUESTIONNAIRES FOURNISSEURS (SORTANTS VIA LIEN PUBLIC) ── */}
      {tab === 'fournisseurs' ? (
        <div style={{ display: 'grid', gap: 16 }}>
          {showSendVendor && canEdit ? (
            <section className="card settings-card">
              <div className="settings-card-head">
                <div>
                  <h2>Envoyer un questionnaire à un fournisseur</h2>
                  <p className="hint">
                    Choisissez un modèle prêt à l’emploi ou personnalisé : un lien public sécurisé est généré pour que le fournisseur réponde sans créer de compte.
                  </p>
                </div>
              </div>
              {suppliers.length === 0 ? (
                <p className="ds-muted" style={{ margin: 0 }}>
                  Aucun fournisseur recensé pour le moment. <a href={`/t/${slug}/fournisseurs`}>Créez d’abord un fournisseur</a>.
                </p>
              ) : (
                <form
                  style={{ display: 'grid', gap: 12 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const fd = new FormData(form);
                    setError(null);
                    setFeedback(null);
                    setVendorLink(null);
                    setCopiedLink(false);
                    startTransition(async () => {
                      const res = await sendVendorQuestionnaireAction(slug, fd);
                      if (!res.ok) setError(res.message);
                      else {
                        setVendorLink({ link: res.link, expiresOn: res.expiresOn });
                        setFeedback('Lien public fournisseur généré. Copiez-le et transmettez-le à votre interlocuteur.');
                        router.refresh();
                      }
                    });
                  }}
                >
                  <div className="settings-grid">
                    <label className="field">
                      Fournisseur *
                      <select name="supplierId" required defaultValue={suppliers[0]?.id ?? ''}>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>{s.name} ({s.tier.toUpperCase()})</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      Modèle de questionnaire *
                      <select
                        name="templateChoice"
                        value={vendorTemplateChoice}
                        onChange={(e) => setVendorTemplateChoice(e.target.value)}
                      >
                        <option value="standard">Grille standard Toron ({SUPPLIER_QUESTIONS.length} critères essentiels)</option>
                        <optgroup label="Modèles prêts à l’emploi">
                          {BUILTIN_QUESTIONNAIRE_TEMPLATES.map((t) => (
                            <option key={t.key} value={`builtin:${t.key}`}>{t.title} ({t.questions.length} q.)</option>
                          ))}
                        </optgroup>
                        {customTemplates.length > 0 ? (
                          <optgroup label="Modèles de votre entreprise">
                            {customTemplates.map((t) => (
                              <option key={t.id} value={`custom:${t.id}`}>{t.title} ({t.questions.length} q.)</option>
                            ))}
                          </optgroup>
                        ) : null}
                      </select>
                    </label>
                    <label className="field">
                      Nom du contact fournisseur *
                      <input name="contactName" required placeholder="Ex. Claire Martin" />
                    </label>
                    <label className="field">
                      E-mail du contact *
                      <input name="contactEmail" type="email" required placeholder="securite@fournisseur.fr" />
                    </label>
                    <label className="field">
                      Échéance de réponse *
                      <input name="dueOn" type="date" required defaultValue={addDaysIso(today, 21)} />
                    </label>
                    <label className="field">
                      Message d’accompagnement (facultatif)
                      <input name="message" placeholder="Ex. Revue annuelle ISO 27001 / NIS 2" />
                    </label>
                  </div>
                  <div className="settings-actions">
                    <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                      {pending ? 'Génération…' : 'Générer le lien public'}
                    </button>
                  </div>
                </form>
              )}

              {vendorLink ? (
                <div className="invite-link" role="status">
                  <p><b>Lien public prêt</b> (valide jusqu’au {fmtDate(vendorLink.expiresOn)}). Transmettez-le au fournisseur par e-mail.</p>
                  <div className="invite-link-row">
                    <input value={vendorLink.link} readOnly onFocus={(e) => e.currentTarget.select()} aria-label="Lien public fournisseur" />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={async () => setCopiedLink(await copyToClipboard(vendorLink.link))}
                    >
                      {copiedLink ? 'Copié' : 'Copier'}
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {vendorRequests.length > 0 ? (
            <div className="ds-table-card">
              <div className="ds-scroll">
                <table className="ds-table" style={{ minWidth: 820 }}>
                  <thead>
                    <tr>
                      <th>Fournisseur &amp; modèle</th>
                      <th>Contact</th>
                      <th style={{ width: 120 }}>Échéance</th>
                      <th style={{ width: 110 }}>Réponses</th>
                      <th style={{ width: 150 }}>Statut</th>
                      <th style={{ width: 130, textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vendorRequests.map((r) => {
                      const state = supplierRequestState(r.status, r.expiresOn, today);
                      const totalQ = r.customQuestions.length > 0 ? r.customQuestions.length : SUPPLIER_QUESTIONS.length;
                      const answeredQ = Object.keys(r.answers ?? {}).length;
                      return (
                        <tr key={r.id} style={{ cursor: 'default' }}>
                          <td>
                            <div className="ds-primary">
                              {r.supplierName}
                              <small>{r.templateTitle ?? 'Grille standard Toron'} · {r.supplierTier.toUpperCase()}</small>
                            </div>
                          </td>
                          <td>
                            <div className="ds-primary">
                              {r.contactName}
                              <small>{r.contactEmail}</small>
                            </div>
                          </td>
                          <td className="ds-mono">{fmtDate(r.dueOn)}</td>
                          <td className="ds-mono">{answeredQ}/{totalQ}</td>
                          <td>
                            <span className={`badge ${state === 'validee' ? 'badge--ok' : state === 'soumise' ? 'badge--info' : state === 'expiree' ? 'badge--danger' : ''}`}>
                              {SUPPLIER_REQUEST_STATE_LABEL[state]}
                            </span>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <a className="btn btn-ghost btn-sm" href={`/t/${slug}/fournisseurs?ouvrir=${r.supplierId}`}>
                              Voir fiche
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="card ent-empty">
              <h3>Aucun questionnaire envoyé aux fournisseurs</h3>
              <p>
                Choisissez un de nos 6 modèles prêts à l’emploi (Sécurité, ISO 27001, RGPD, Droits des travailleurs, Cloud, NIS 2) pour générer un lien public d’évaluation.
              </p>
              {canEdit ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowSendVendor(true)}>
                  + Envoyer un premier questionnaire
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* ── ONGLET 2 : QUESTIONNAIRES REÇUS DE CLIENTS (RFP / SIG ENTRANTS) ── */}
      {tab === 'clients' ? (
        <div style={{ display: 'grid', gap: 16 }}>
          {showNewQ && canEdit ? (
            <form
              className="card settings-card"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const fd = new FormData(form);
                fd.set('questions', rawQuestions);
                setError(null);
                setFeedback(null);
                startTransition(async () => {
                  const res = await createQuestionnaireAction(slug, fd);
                  if (!res.ok) setError(res.message);
                  else {
                    setShowNewQ(false);
                    setRawQuestions('');
                    form.reset();
                    setFeedback(`Questionnaire importé (${res.count} questions). Ouvrez-le pour lancer le pré-remplissage.`);
                    router.refresh();
                  }
                });
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: 15 }}>Importer un questionnaire envoyé par un client (RFP / SIG / Excel CSV)</h2>
                <p className="hint" style={{ margin: '2px 0 0' }}>
                  Collez les questions reçues d’un client ou importez son fichier CSV pour les pré-remplir automatiquement avec votre SMSI.
                </p>
              </div>
              <div className="settings-grid">
                <label className="field">
                  Titre du questionnaire *
                  <input name="title" required placeholder="Ex. RFP Sécurité Banque 2026" />
                </label>
                <label className="field">
                  Client / Prospect *
                  <input name="clientName" required placeholder="Ex. Crédit Européen SA" />
                </label>
                <label className="field">
                  Échéance de remise
                  <input name="dueDate" type="date" />
                </label>
                <label className="field">
                  Fichier CSV / TXT (facultatif)
                  <input type="file" accept=".csv,.txt,.tsv" onChange={handleCsvFileUpload} />
                </label>
              </div>
              <label className="field">
                Questions reçues (1 par ligne, ou Section;Question) *
                <textarea
                  rows={5}
                  required
                  value={rawQuestions}
                  onChange={(e) => setRawQuestions(e.target.value)}
                  placeholder={`Chiffrement;Les données clients sont-elles chiffrées au repos et en transit ?\nAccès;Proposez-vous le SSO OIDC et le MFA ?`}
                />
              </label>
              <div className="settings-actions">
                <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                  {pending ? 'Import…' : 'Importer le questionnaire'}
                </button>
              </div>
            </form>
          ) : null}

          {questionnaires.length > 0 ? (
            <div className="ds-table-card">
              <div className="ds-scroll">
                <table className="ds-table" style={{ minWidth: 740 }}>
                  <thead>
                    <tr>
                      <th>Questionnaire reçu &amp; client</th>
                      <th style={{ width: 120 }}>Échéance</th>
                      <th style={{ width: 190 }}>Progression</th>
                      <th style={{ width: 140, textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {questionnaires.map((q) => {
                      const pct = q.itemCount > 0 ? Math.round((q.answeredCount / q.itemCount) * 100) : 0;
                      const isOpen = selected?.id === q.id;
                      return (
                        <tr
                          key={q.id}
                          style={{ background: isOpen ? 'var(--surface-2)' : undefined }}
                          onClick={() => openQuestionnaire(q)}
                        >
                          <td>
                            <div className="ds-primary">
                              {q.title}
                              <small>{q.clientName}</small>
                            </div>
                          </td>
                          <td className="ds-mono">{fmtDate(q.dueDate)}</td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span className="pill pill--info">{q.answeredCount}/{q.itemCount} ({pct}%)</span>
                              <span className="ds-muted" style={{ fontSize: 11.5 }}>{q.validatedCount} validée{q.validatedCount > 1 ? 's' : ''}</span>
                            </div>
                          </td>
                          <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            <div className="tbl-actions">
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => openQuestionnaire(q)}>
                                Ouvrir
                              </button>
                              {canEdit ? (
                                <RowMenu
                                  items={[
                                    {
                                      label: 'Supprimer',
                                      danger: true,
                                      disabled: pending,
                                      onClick: () => startTransition(async () => {
                                        await deleteQuestionnaireAction(slug, q.id);
                                        if (selected?.id === q.id) { setSelected(null); setItems([]); }
                                        router.refresh();
                                      }),
                                    },
                                  ]}
                                />
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="card ent-empty">
              <h3>Aucun questionnaire client importé</h3>
              <p>
                Importez les grilles de sécurité envoyées par vos clients ou prospects pour les pré-remplir depuis votre base Q&amp;A, vos contrôles et vos politiques.
              </p>
            </div>
          )}

          {selected ? (
            <section className="card settings-card">
              <div className="settings-card-head">
                <div>
                  <h2>{selected.title} ({selected.clientName})</h2>
                  <p className="hint">Appariement automatique sur votre base Q&amp;A, vos contrôles actifs et vos politiques publiées.</p>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {canEdit ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={handleAutoFill}>
                      {pending ? 'Analyse…' : 'Pré-remplir automatiquement'}
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv}>
                    Exporter CSV
                  </button>
                </div>
              </div>
              <div style={{ display: 'grid', gap: 12 }}>
                {items.map((it) => (
                  <article
                    key={it.id}
                    style={{
                      padding: 14,
                      borderRadius: 'var(--radius-m)',
                      border: '1px solid var(--border)',
                      background: 'var(--surface-2)',
                      display: 'grid',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 13 }}>
                        <span className="ds-mono" style={{ marginRight: 8 }}>Q{it.position}</span>
                        {it.section ? <span className="ds-chip" style={{ marginRight: 8 }}>{it.section}</span> : null}
                        {it.question}
                      </strong>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {it.confidence ? <span className="pill pill--info">Confiance {it.confidence}%</span> : null}
                        <span className={`pill ${it.status === 'valide' ? 'pill--ok' : it.status === 'suggere' ? 'pill--warn' : 'pill--muted'}`}>
                          {it.status === 'valide' ? 'Validée' : it.status === 'suggere' ? 'Suggérée' : 'À répondre'}
                        </span>
                      </div>
                    </div>
                    {it.sourceLabel ? <div className="ds-muted" style={{ fontSize: 11.5 }}>Source : {it.sourceLabel}</div> : null}
                    <textarea
                      rows={3}
                      value={drafts[it.id] ?? ''}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                      disabled={!canEdit}
                      placeholder="Saisissez votre réponse ou lancez le pré-remplissage..."
                    />
                    {canEdit ? (
                      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={pending}
                          onClick={() => startTransition(async () => {
                            await saveQuestionnaireItemAction(slug, {
                              itemId: it.id, question: it.question, answer: drafts[it.id] ?? '', status: 'valide', saveToKb: true, category: it.section ?? 'Questionnaires',
                            });
                            setFeedback(`Q${it.position} validée et mémorisée dans la base Q&A.`);
                            openQuestionnaire(selected);
                          })}
                        >
                          Valider + enregistrer dans la base
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={pending}
                          onClick={() => startTransition(async () => {
                            await saveQuestionnaireItemAction(slug, {
                              itemId: it.id, question: it.question, answer: drafts[it.id] ?? '', status: 'valide',
                            });
                            setFeedback(`Q${it.position} validée.`);
                            openQuestionnaire(selected);
                          })}
                        >
                          Valider
                        </button>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* ── ONGLET 3 : MODÈLES PRÊTS À L'EMPLOI, CRÉATION & BASE Q&A ── */}
      {tab === 'modeles' ? (
        <div style={{ display: 'grid', gap: 18 }}>
          {showNewTpl && canEdit ? (
            <form
              className="card settings-card"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const fd = new FormData(form);
                fd.set('questions', tplQuestions);
                setError(null);
                setFeedback(null);
                startTransition(async () => {
                  const res = await createQuestionnaireTemplateAction(slug, fd);
                  if (!res.ok) setError(res.message);
                  else {
                    form.reset();
                    setTplQuestions('');
                    setShowNewTpl(false);
                    setFeedback(`Modèle personnalisé créé (${res.count} questions). Il est immédiatement utilisable pour vos fournisseurs.`);
                    router.refresh();
                  }
                });
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: 15 }}>Créer un modèle de questionnaire réutilisable</h2>
                <p className="hint" style={{ margin: '2px 0 0' }}>
                  Écrivez une question par ligne (ou <code>Section;Question</code>). Ce modèle apparaîtra dans vos envois fournisseurs.
                </p>
              </div>
              <div className="settings-grid">
                <label className="field">
                  Intitulé du modèle *
                  <input name="title" required placeholder="Ex. Audit Sécurité Sous-traitant Industriel" />
                </label>
                <label className="field">
                  Catégorie
                  <select name="category" defaultValue="Personnalisé">
                    {QUESTIONNAIRE_TEMPLATE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                <label className="field" style={{ gridColumn: '1 / -1' }}>
                  Description courte
                  <input name="description" placeholder="Usage et périmètre du questionnaire" />
                </label>
              </div>
              <label className="field">
                Questions (1 par ligne ou Section;Question) *
                <textarea
                  rows={6}
                  required
                  value={tplQuestions}
                  onChange={(e) => setTplQuestions(e.target.value)}
                  placeholder={`Accès;L’authentification multifacteur est-elle imposée ?\nConformité;Disposez-vous d’une assurance cyber en cours de validité ?\nSocial;Vos équipes respectent-elles la charte éthique fournisseur ?`}
                />
              </label>
              <div className="settings-actions">
                <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                  {pending ? 'Création…' : 'Enregistrer le modèle'}
                </button>
              </div>
            </form>
          ) : null}

          {/* Modèles prêts à l'emploi */}
          <section className="card settings-card">
            <div className="settings-card-head">
              <div>
                <h2>Modèles prêts à l’emploi ({BUILTIN_QUESTIONNAIRE_TEMPLATES.length})</h2>
                <p className="hint">Sécurité classique, ISO 27001, RGPD/DPA, droits des travailleurs &amp; ESG, résilience Cloud et NIS 2.</p>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 12 }}>
              {BUILTIN_QUESTIONNAIRE_TEMPLATES.map((tpl) => (
                <article
                  key={tpl.key}
                  style={{
                    padding: 15,
                    borderRadius: 'var(--radius-m)',
                    border: '1px solid var(--border)',
                    background: 'var(--surface-2)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span className="badge badge--accent">{tpl.category}</span>
                    <span className="ds-mono">{tpl.questions.length} questions</span>
                  </div>
                  <strong style={{ fontSize: 13.5 }}>{tpl.title}</strong>
                  <p className="ds-muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45, flex: 1 }}>{tpl.description}</p>
                  <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewBuiltin(tpl)}>
                      Aperçu
                    </button>
                    {canEdit ? (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => useTemplateForVendor(`builtin:${tpl.key}`)}>
                        Envoyer à un fournisseur
                      </button>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Modèles créés par l'organisation */}
          {customTemplates.length > 0 ? (
            <section className="card settings-card">
              <div className="settings-card-head">
                <div>
                  <h2>Modèles de votre organisation ({customTemplates.length})</h2>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 12 }}>
                {customTemplates.map((tpl) => (
                  <article
                    key={tpl.id}
                    style={{
                      padding: 15,
                      borderRadius: 'var(--radius-m)',
                      border: '1px solid var(--border)',
                      background: 'var(--surface-2)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="badge">{tpl.category}</span>
                      <span className="ds-mono">{tpl.questions.length} questions</span>
                    </div>
                    <strong style={{ fontSize: 13.5 }}>{tpl.title}</strong>
                    {tpl.description ? <p className="ds-muted" style={{ margin: 0, fontSize: 12, flex: 1 }}>{tpl.description}</p> : null}
                    <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewCustom(tpl)}>
                        Aperçu
                      </button>
                      {canEdit ? (
                        <>
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => useTemplateForVendor(`custom:${tpl.id}`)}>
                            Envoyer
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-ghost btn-sm"
                            disabled={pending}
                            onClick={() => startTransition(async () => {
                              await deleteQuestionnaireTemplateAction(slug, tpl.id);
                              router.refresh();
                            })}
                          >
                            Supprimer
                          </button>
                        </>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ) : null}

          {/* Base de connaissances Q&A pour les réponses clients */}
          <section className="card settings-card">
            <div className="settings-card-head">
              <div>
                <h2>Base de réponses approuvées Q&amp;A ({kb.length})</h2>
                <p className="hint">Utilisée pour pré-remplir automatiquement les questionnaires reçus de vos clients.</p>
              </div>
              {canEdit ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={pending}
                    onClick={() => startTransition(async () => {
                      const res = await seedStarterKnowledgeAction(slug);
                      if (res.ok) {
                        setFeedback(`${res.added} réponses types ISO/RGPD ajoutées.`);
                        router.refresh();
                      } else setError(res.message);
                    })}
                  >
                    Charger 8 réponses types
                  </button>
                </div>
              ) : null}
            </div>

            {showNewKb && canEdit ? (
              <form
                style={{ display: 'grid', gap: 12, padding: 14, borderRadius: 'var(--radius-m)', border: '1px solid var(--border)', background: 'var(--surface-2)' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const fd = new FormData(form);
                  setError(null);
                  startTransition(async () => {
                    const res = await createKnowledgeQaAction(slug, fd);
                    if (!res.ok) setError(res.message);
                    else {
                      form.reset();
                      setShowNewKb(false);
                      setFeedback('Réponse ajoutée à la base.');
                      router.refresh();
                    }
                  });
                }}
              >
                <div className="settings-grid">
                  <label className="field">Catégorie<input name="category" defaultValue="Sécurité" /></label>
                  <label className="field">Mots-clés<input name="tags" placeholder="chiffrement, tls, mfa" /></label>
                </div>
                <label className="field">Question type *<input name="question" required placeholder="Ex. Comment les sauvegardes sont-elles protégées ?" /></label>
                <label className="field">Réponse approuvée *<textarea name="answer" required rows={3} /></label>
                <div className="settings-actions">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>Enregistrer</button>
                </div>
              </form>
            ) : null}

            {kb.length > 0 ? (
              <div style={{ display: 'grid', gap: 10 }}>
                {kb.map((item) => (
                  <article key={item.id} style={{ padding: 14, borderRadius: 'var(--radius-m)', border: '1px solid var(--border)', background: 'var(--surface-2)', display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <span className="badge">{item.category}</span>
                      {canEdit ? (
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-sm"
                          disabled={pending}
                          onClick={() => startTransition(async () => {
                            await deleteKnowledgeQaAction(slug, item.id);
                            router.refresh();
                          })}
                        >
                          Supprimer
                        </button>
                      ) : null}
                    </div>
                    <strong style={{ fontSize: 13 }}>{item.question}</strong>
                    <p className="ds-muted" style={{ margin: 0, fontSize: 12.5 }}>{item.answer}</p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="ds-muted" style={{ margin: 0 }}>Aucune réponse Q&amp;A enregistrée. Chargez les 8 réponses types pour démarrer.</p>
            )}
          </section>
        </div>
      ) : null}

      {/* Modale d'aperçu d'un modèle */}
      {previewBuiltin ? (
        <Dialog title={previewBuiltin.title} onClose={() => setPreviewBuiltin(null)}>
          <p className="ds-muted" style={{ margin: '0 0 12px', fontSize: 12.5 }}>{previewBuiltin.description}</p>
          <ol style={{ display: 'grid', gap: 8, paddingLeft: 18, maxHeight: '52vh', overflowY: 'auto', margin: '0 0 16px' }}>
            {previewBuiltin.questions.map((q) => (
              <li key={q.id} style={{ fontSize: 12.5, lineHeight: 1.45 }}>
                <span className="ds-chip" style={{ marginRight: 6 }}>{q.section}</span>
                {q.label}
              </li>
            ))}
          </ol>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewBuiltin(null)}>Fermer</button>
            {canEdit ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => useTemplateForVendor(`builtin:${previewBuiltin.key}`)}>
                Envoyer à un fournisseur
              </button>
            ) : null}
          </div>
        </Dialog>
      ) : null}

      {previewCustom ? (
        <Dialog title={previewCustom.title} onClose={() => setPreviewCustom(null)}>
          {previewCustom.description ? <p className="ds-muted" style={{ margin: '0 0 12px', fontSize: 12.5 }}>{previewCustom.description}</p> : null}
          <ol style={{ display: 'grid', gap: 8, paddingLeft: 18, maxHeight: '52vh', overflowY: 'auto', margin: '0 0 16px' }}>
            {previewCustom.questions.map((q) => (
              <li key={q.id} style={{ fontSize: 12.5, lineHeight: 1.45 }}>
                <span className="ds-chip" style={{ marginRight: 6 }}>{q.section}</span>
                {q.label}
              </li>
            ))}
          </ol>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewCustom(null)}>Fermer</button>
            {canEdit ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => useTemplateForVendor(`custom:${previewCustom.id}`)}>
                Envoyer à un fournisseur
              </button>
            ) : null}
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
