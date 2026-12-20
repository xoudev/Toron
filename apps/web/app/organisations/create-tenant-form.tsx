'use client';

import { SCOPE_KINDS, SCOPE_KIND_LABEL } from '@toron/core';
import { startTransition, useActionState, useState } from 'react';

import { keepValues } from '@/lib/forms';

import { createTenantAction, type CreateTenantState } from './actions';

const initialState: CreateTenantState = { erreur: null };

export function CreateTenantForm({ open: initiallyOpen }: { open: boolean }) {
  const [state, formAction, pending] = useActionState(createTenantAction, initialState);
  const [open, setOpen] = useState(initiallyOpen);

  if (!open) {
    return (
      <button className="btn btn-ghost" type="button" onClick={() => setOpen(true)}>
        + Créer une organisation
      </button>
    );
  }

  return (
    <form onSubmit={keepValues((fd) => startTransition(() => formAction(fd)))} className="org-create">
      <h2>Créer une organisation</h2>
      <p className="org-help">
        Vous en devenez propriétaire. Un premier périmètre de management est créé avec elle :
        c’est lui qui portera vos référentiels, risques et preuves. Vous pourrez en ajouter
        d’autres dans les paramètres.
      </p>
      <label>
        Nom de l’organisation
        <input name="name" minLength={2} maxLength={120} required autoComplete="organization" placeholder="Ex. Meridiane Logistics" />
      </label>
      <label>
        Nom du premier périmètre
        <input name="scopeName" minLength={2} maxLength={120} required defaultValue="Périmètre principal" />
      </label>
      <label>
        Nature du périmètre
        <select name="scopeKind" defaultValue="" required aria-describedby="org-create-kind-help">
          <option value="" disabled>Choisissez…</option>
          {SCOPE_KINDS.map((k) => (
            <option key={k} value={k}>{SCOPE_KIND_LABEL[k]}</option>
          ))}
        </select>
      </label>
      <p className="org-help" id="org-create-kind-help">
        Détermine les modules proposés : SMSI : incidents, actifs, EBIOS RM ; QMS : processus,
        non-conformités, satisfaction client ; SMSI + QMS : tous. Modifiable ensuite dans
        Paramètres › Modules.
      </p>
      {state.erreur ? <p role="alert">{state.erreur}</p> : null}
      {pending ? (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            display: 'grid',
            gap: 6,
            fontSize: 12.5,
          }}
        >
          <span style={{ color: 'var(--text)', fontWeight: 600 }}>
            Création de votre espace en cours…
          </span>
          <span style={{ color: 'var(--text-2)' }}>
            Initialisation du tenant isolé (PostgreSQL RLS), du premier périmètre et du journal d’audit.
          </span>
          <span
            aria-hidden="true"
            style={{
              display: 'block',
              height: 3,
              borderRadius: 999,
              background: 'var(--border)',
              overflow: 'hidden',
            }}
          >
            <span
              style={{
                display: 'block',
                width: '65%',
                height: '100%',
                borderRadius: 999,
                background: 'var(--accent)',
              }}
            />
          </span>
        </div>
      ) : null}
      <div className="org-form-actions">
        {!initiallyOpen ? (
          <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)} disabled={pending}>
            Annuler
          </button>
        ) : null}
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? 'Initialisation…' : 'Créer l’organisation'}
        </button>
      </div>
    </form>
  );
}
