'use client';

import { Dialog } from '@toron/ui';
import { useEffect, useState } from 'react';

import { copyToClipboard } from '@/lib/clipboard';

export interface GuideStep {
  title: string;
  body: string;
  snippet?: string;
}

/**
 * Guide interactif compact (« ? Guide ») pour les écrans techniques.
 * Garde l'écran principal épuré tout en offrant un pas-à-pas détaillé à la demande.
 */
export function PageGuide({
  id,
  title,
  summary,
  steps,
  label = 'Guide',
}: {
  id: string;
  title: string;
  summary: string;
  steps: readonly GuideStep[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<Set<number>>(new Set());
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const storageKey = `toron_guide_${id}`;

  useEffect(() => {
    if (!open) return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) setDone(new Set(arr.filter((x) => typeof x === 'number')));
      }
    } catch {
      // ignore storage errors
    }
  }, [open, storageKey]);

  function toggleStep(idx: number) {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify([...next]));
      } catch {
        // ignore
      }
      return next;
    });
  }

  async function copySnippet(idx: number, text: string) {
    if (await copyToClipboard(text)) {
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx(null), 1800);
    }
  }

  return (
    <>
      <button type="button" className="page-guide-btn" onClick={() => setOpen(true)} title={`Ouvrir le guide : ${title}`}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M9.5 9.2a2.5 2.5 0 0 1 4.9.8c0 1.7-2.4 2.1-2.4 3.4" />
          <circle cx="12" cy="16.8" r="0.6" fill="currentColor" stroke="none" />
        </svg>
        {label}
      </button>

      {open ? (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <p className="ds-muted" style={{ margin: '0 0 14px', fontSize: 12.5, lineHeight: 1.5 }}>{summary}</p>
          <ol className="page-guide-steps">
            {steps.map((step, i) => {
              const checked = done.has(i);
              const cleanTitle = step.title.replace(/^\d+\.\s*/, '');
              return (
                <li key={step.title} style={{ opacity: checked ? 0.72 : 1 }}>
                  <div className="page-guide-step-body">
                    <div className="page-guide-step-head">
                      <strong>{cleanTitle}</strong>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--text-3)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                        <input type="checkbox" checked={checked} onChange={() => toggleStep(i)} />
                        Fait
                      </label>
                    </div>
                    <p>{step.body}</p>
                    {step.snippet ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          marginTop: 2,
                          padding: '6px 10px',
                          borderRadius: 7,
                          border: '1px solid var(--border)',
                          background: 'var(--surface)',
                          minWidth: 0,
                        }}
                      >
                        <code className="ds-mono" style={{ flex: 1, minWidth: 0, fontSize: 11, overflowX: 'auto' }}>{step.snippet}</code>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ height: 26, minHeight: 26, padding: '0 8px', fontSize: 11, flexShrink: 0 }}
                          onClick={() => copySnippet(i, step.snippet!)}
                        >
                          {copiedIdx === i ? 'Copié' : 'Copier'}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="dialog-actions" style={{ marginTop: 14 }}>
            <span className="ds-mono" style={{ marginRight: 'auto', fontSize: 11 }}>
              {done.size}/{steps.length} étape{steps.length > 1 ? 's' : ''} validée{done.size > 1 ? 's' : ''}
            </span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(false)}>Fermer</button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
