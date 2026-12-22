'use client';

import type { ObjectCommentRow, TenantMember } from '@toron/db';
import { useEffect, useState, useTransition } from 'react';

import { addCommentAction, deleteCommentAction, listCommentsAction } from '@/app/t/[slug]/comments-actions';
import { initials } from '@/lib/format';

/**
 * Reusable threaded comments block with @mention quick-picker and
 * automatic in-app notifications for mentioned teammates.
 */
export function CommentsThread({
  slug,
  objectType,
  objectId,
  objectTitle,
}: {
  slug: string;
  objectType: 'risk' | 'document' | 'nonconformity' | 'audit' | 'vulnerability';
  objectId: string;
  objectTitle: string;
}) {
  const [comments, setComments] = useState<ObjectCommentRow[]>([]);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [viewerId, setViewerId] = useState<string>('');
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    listCommentsAction(slug, objectType, objectId).then((res) => {
      if (!alive) return;
      if (res.ok) {
        setComments(res.comments);
        setMembers(res.members);
        setViewerId(res.viewerId);
      }
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [slug, objectType, objectId]);

  function insertMention(name: string) {
    const first = name.trim().split(/\s+/)[0] ?? name;
    setBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@${first} `);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (body.trim().length < 2) return;
    setError(null);
    startTransition(async () => {
      const res = await addCommentAction(slug, { objectType, objectId, objectTitle, body });
      if (!res.ok) setError(res.message);
      else {
        setComments(res.comments);
        setBody('');
      }
    });
  }

  return (
    <div className="drawer-section" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
      <p className="drawer-section-label">Discussion &amp; @mentions ({comments.length})</p>

      {loading ? (
        <p className="risk-mut-hint">Chargement des échanges…</p>
      ) : comments.length === 0 ? (
        <p className="risk-mut-hint">Aucun commentaire pour le moment. Mentionnez un collègue avec @Prénom pour le notifier.</p>
      ) : (
        <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
          {comments.map((c) => (
            <div
              key={c.id}
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-m)',
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                display: 'grid',
                gap: 4,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span className="ds-avatar" style={{ width: 22, height: 22, fontSize: 11 }}>
                    {initials(c.authorName)}
                  </span>
                  <strong style={{ fontSize: 12.5 }}>{c.authorName ?? 'Membre'}</strong>
                  <span className="ds-muted ds-mono" style={{ fontSize: 11.5 }}>
                    {new Date(c.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                {c.authorId === viewerId ? (
                  <button
                    type="button"
                    className="link-btn"
                    style={{ fontSize: 11.5 }}
                    disabled={pending}
                    onClick={() => startTransition(async () => {
                      const res = await deleteCommentAction(slug, c.id);
                      if (res.ok) setComments((prev) => prev.filter((x) => x.id !== c.id));
                    })}
                  >
                    Supprimer
                  </button>
                ) : null}
              </div>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{c.body}</p>
            </div>
          ))}
        </div>
      )}

      {members.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
          {members.slice(0, 8).map((m) => (
            <button
              key={m.userId}
              type="button"
              className="ds-chip"
              style={{ cursor: 'pointer', fontSize: 11.5 }}
              onClick={() => insertMention(m.name)}
            >
              @{m.name.split(/\s+/)[0]}
            </button>
          ))}
        </div>
      ) : null}

      <form onSubmit={submit} style={{ display: 'grid', gap: 8 }}>
        <textarea
          rows={2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Ajouter un commentaire interne… (tapez @Prénom pour notifier un collègue)"
        />
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending || body.trim().length < 2}>
            {pending ? 'Envoi…' : 'Publier le commentaire'}
          </button>
        </div>
      </form>
    </div>
  );
}
