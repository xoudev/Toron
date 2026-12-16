'use client';

import type { KnowledgeQaRow, QuestionnaireItemRow, QuestionnaireSummary } from '@toron/db';
import { useState, useTransition } from 'react';

import {
  autoFillQuestionnaireAction,
  createKnowledgeQaAction,
  createQuestionnaireAction,
  deleteKnowledgeQaAction,
  deleteQuestionnaireAction,
  loadQuestionnaireItemsAction,
  saveQuestionnaireItemAction,
  seedStarterKnowledgeAction,
} from './questionnaire-actions';

function csvCell(v: string | null | undefined): string {
  const s = (v ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function QuestionnairesBoard({
  slug,
  canEdit,
  questionnaires,
  kb,
}: {
  slug: string;
  canEdit: boolean;
  questionnaires: QuestionnaireSummary[];
  kb: KnowledgeQaRow[];
}) {
  const [tab, setTab] = useState<'questionnaires' | 'kb'>('questionnaires');
  const [selected, setSelected] = useState<QuestionnaireSummary | null>(null);
  const [items, setItems] = useState<QuestionnaireItemRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [showNewQ, setShowNewQ] = useState(false);
  const [showNewKb, setShowNewKb] = useState(false);
  const [rawQuestions, setRawQuestions] = useState('');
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
        setFeedback(`${res.matched} réponse${res.matched > 1 ? 's' : ''} pré-remplie${res.matched > 1 ? 's' : ''} automatiquement depuis votre base, vos contrôles et vos politiques.`);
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
    const bom = '\ufeff';
    const blob = new Blob([bom + [header, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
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

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      {error ? <div className="mut-band ent-alert--danger" role="alert"><p>{error}</p></div> : null}
      {feedback ? <div className="mut-band ent-alert--ok" role="status"><p>{feedback}</p></div> : null}

      {/* Tabs + primary action */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className={tab === 'questionnaires' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
            onClick={() => setTab('questionnaires')}
          >
            Questionnaires clients ({questionnaires.length})
          </button>
          <button
            type="button"
            className={tab === 'kb' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
            onClick={() => setTab('kb')}
          >
            Base de connaissances Q&A ({kb.length})
          </button>
        </div>
        {canEdit ? (
          <div style={{ display: 'flex', gap: 8 }}>
            {tab === 'questionnaires' ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNewQ((v) => !v)}>
                {showNewQ ? 'Fermer' : '+ Importer un questionnaire'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={pending}
                  onClick={() => startTransition(async () => {
                    const res = await seedStarterKnowledgeAction(slug);
                    if (res.ok) setFeedback(`${res.added} réponses types ISO/RGPD ajoutées à la base.`);
                    else setError(res.message);
                  })}
                >
                  Charger 8 réponses types
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNewKb((v) => !v)}>
                  {showNewKb ? 'Fermer' : '+ Nouvelle réponse'}
                </button>
              </>
            )}
          </div>
        ) : null}
      </div>

      {/* TAB 1: QUESTIONNAIRES */}
      {tab === 'questionnaires' ? (
        <div style={{ display: 'grid', gap: 18 }}>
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
                    setFeedback(`Questionnaire créé avec ${res.count} questions. Sélectionnez-le pour lancer le pré-remplissage automatique.`);
                  }
                });
              }}
            >
              <h2 style={{ margin: 0, fontSize: 17 }}>Importer un questionnaire de sécurité client (RFP / SIG / Excel CSV)</h2>
              <div className="settings-grid">
                <label className="field">
                  Titre du questionnaire *
                  <input name="title" required placeholder="Ex. RFP Sécurité — Audit Banque 2026" />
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
                  Importer depuis un fichier CSV / TXT (facultatif)
                  <input type="file" accept=".csv,.txt,.tsv" onChange={handleCsvFileUpload} />
                </label>
              </div>
              <label className="field">
                Questions (1 par ligne, ou au format « Section;Question ») *
                <textarea
                  rows={6}
                  required
                  value={rawQuestions}
                  onChange={(e) => setRawQuestions(e.target.value)}
                  placeholder={`Chiffrement;Les données clients sont-elles chiffrées au repos et en transit ?\nAccès;Proposez-vous le SSO OIDC et le MFA ?\nContinuité;Quelle est votre fréquence de sauvegarde et de test PRA ?`}
                />
              </label>
              <div>
                <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                  {pending ? 'Import…' : 'Créer le questionnaire'}
                </button>
              </div>
            </form>
          ) : null}

          {/* List of questionnaires */}
          {questionnaires.length > 0 ? (
            <div className="ds-table-card">
              <div className="ds-scroll">
                <table className="ds-table" style={{ minWidth: 740 }}>
                  <thead>
                    <tr>
                      <th>Questionnaire & client</th>
                      <th style={{ width: 130 }}>Échéance</th>
                      <th style={{ width: 180 }}>Progression</th>
                      <th style={{ width: 220, textAlign: 'right' }}>Actions</th>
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
                          <td className="ds-mono">{q.dueDate ?? '—'}</td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span className="pill pill--info">{q.answeredCount}/{q.itemCount} ({pct}%)</span>
                              <span className="ds-muted" style={{ fontSize: 11.5 }}>{q.validatedCount} validée{q.validatedCount > 1 ? 's' : ''}</span>
                            </div>
                          </td>
                          <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            <div style={{ display: 'inline-flex', gap: 6 }}>
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => openQuestionnaire(q)}>
                                Ouvrir
                              </button>
                              {canEdit ? (
                                <button
                                  type="button"
                                  className="btn btn-danger-ghost btn-sm"
                                  disabled={pending}
                                  onClick={() => startTransition(async () => {
                                    await deleteQuestionnaireAction(slug, q.id);
                                    if (selected?.id === q.id) { setSelected(null); setItems([]); }
                                  })}
                                >
                                  Supprimer
                                </button>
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
            <div className="card" style={{ padding: 28, textAlign: 'center' }}>
              <p className="ds-muted" style={{ margin: 0 }}>
                Aucun questionnaire client importé. Cliquez sur « + Importer un questionnaire » pour démarrer.
              </p>
            </div>
          )}

          {/* Selected Questionnaire Workbench */}
          {selected ? (
            <section className="card settings-card">
              <div className="settings-card-head">
                <div>
                  <h2>{selected.title} — {selected.clientName}</h2>
                  <p className="hint">
                    Le moteur TF-IDF local associe chaque question aux réponses de votre Base Q&A, à vos contrôles actifs et à vos politiques publiées.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {canEdit ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={handleAutoFill}>
                      {pending ? 'Analyse…' : 'Pré-remplir automatiquement'}
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv}>
                    Exporter CSV complété
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gap: 12 }}>
                {items.map((it) => (
                  <article
                    key={it.id}
                    style={{
                      padding: 16,
                      borderRadius: 'var(--radius-m)',
                      border: '1px solid var(--border)',
                      background: 'var(--surface-2)',
                      display: 'grid',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                          <span className="ds-chip">Q{it.position}</span>
                          {it.section ? <span className="ds-chip">{it.section}</span> : null}
                          {it.sourceLabel ? (
                            <span className="pill pill--info" style={{ fontSize: 11 }}>
                              {it.confidence ?? 0}% · {it.sourceLabel}
                            </span>
                          ) : null}
                        </div>
                        <strong style={{ fontSize: 14 }}>{it.question}</strong>
                      </div>
                      <span className={`pill ${it.status === 'valide' ? 'pill--ok' : it.status === 'suggere' ? 'pill--warn' : 'pill--muted'}`}>
                        {it.status === 'valide' ? 'Validée' : it.status === 'suggere' ? 'Suggérée' : 'À répondre'}
                      </span>
                    </div>

                    <textarea
                      rows={3}
                      value={drafts[it.id] ?? ''}
                      disabled={!canEdit}
                      placeholder="Saisissez ou affinez la réponse client…"
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                    />

                    {canEdit ? (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={pending}
                          onClick={() => startTransition(async () => {
                            const ans = drafts[it.id] ?? '';
                            const res = await saveQuestionnaireItemAction(slug, {
                              itemId: it.id, question: it.question, answer: ans, status: 'valide',
                            });
                            if (res.ok) {
                              setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, answer: ans, status: 'valide' } : x)));
                            }
                          })}
                        >
                          Valider la réponse
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={pending || !(drafts[it.id] ?? '').trim()}
                          onClick={() => startTransition(async () => {
                            const ans = drafts[it.id] ?? '';
                            const res = await saveQuestionnaireItemAction(slug, {
                              itemId: it.id, question: it.question, answer: ans, status: 'valide', saveToKb: true, category: it.section ?? 'Questionnaires',
                            });
                            if (res.ok) {
                              setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, answer: ans, status: 'valide' } : x)));
                              setFeedback('Réponse validée et ajoutée à votre Base de connaissances Q&A.');
                            }
                          })}
                        >
                          Valider + enregistrer dans la Base Q&A
                        </button>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : (
        /* TAB 2: KNOWLEDGE BASE */
        <div style={{ display: 'grid', gap: 18 }}>
          {showNewKb && canEdit ? (
            <form
              className="card settings-card"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const fd = new FormData(form);
                setError(null);
                setFeedback(null);
                startTransition(async () => {
                  const res = await createKnowledgeQaAction(slug, fd);
                  if (!res.ok) setError(res.message);
                  else {
                    form.reset();
                    setShowNewKb(false);
                    setFeedback('Réponse ajoutée à la base de connaissances.');
                  }
                });
              }}
            >
              <h2 style={{ margin: 0, fontSize: 17 }}>Nouvelle entrée de la base Q&A sécurité</h2>
              <div className="settings-grid">
                <label className="field">
                  Catégorie
                  <input name="category" defaultValue="Sécurité" placeholder="Ex. Chiffrement, RGPD, Accès..." />
                </label>
                <label className="field">
                  Mots-clés (séparés par des virgules)
                  <input name="tags" placeholder="Ex. tls, aes256, backup, soc2" />
                </label>
              </div>
              <label className="field">
                Question type *
                <input name="question" required placeholder="Ex. Comment gérez-vous la révocation des accès lors du départ d’un salarié ?" />
              </label>
              <label className="field">
                Réponse approuvée *
                <textarea name="answer" rows={3} required placeholder="Réponse standard validée par le RSSI..." />
              </label>
              <div>
                <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                  {pending ? 'Enregistrement…' : 'Ajouter à la base'}
                </button>
              </div>
            </form>
          ) : null}

          {kb.length > 0 ? (
            <div style={{ display: 'grid', gap: 12 }}>
              {kb.map((item) => (
                <article key={item.id} className="card" style={{ padding: 18, display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="ds-chip">{item.category}</span>
                      {item.tags.map((t) => <span key={t} className="pill pill--muted" style={{ fontSize: 11 }}>{t}</span>)}
                    </div>
                    {canEdit ? (
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-sm"
                        disabled={pending}
                        onClick={() => startTransition(async () => { await deleteKnowledgeQaAction(slug, item.id); })}
                      >
                        Supprimer
                      </button>
                    ) : null}
                  </div>
                  <strong style={{ fontSize: 14.5 }}>{item.question}</strong>
                  <p className="ds-muted" style={{ margin: 0, lineHeight: 1.6 }}>{item.answer}</p>
                </article>
              ))}
            </div>
          ) : (
            <div className="card" style={{ padding: 28, textAlign: 'center', display: 'grid', gap: 10 }}>
              <p className="ds-muted" style={{ margin: 0 }}>
                Votre base de connaissances sécurité est encore vide. Chargez nos 8 réponses types ISO/RGPD pour démarrer immédiatement.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
