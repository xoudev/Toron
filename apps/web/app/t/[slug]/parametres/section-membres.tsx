'use client';

import {
  INVITATION_STATE_LABEL, MEMBERSHIP_ROLES, MEMBERSHIP_ROLE_LABEL, MEMBERSHIP_ROLE_PURPOSE, PERMISSION_MODULES,
  assignableRoles, invitationState, modulePermission, totpRequiredForRole, type MembershipRole, type ModulePermission,
} from '@toron/core';
import type { CustomRoleRow, InvitationRow, TenantMemberDetail } from '@toron/db';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { copyToClipboard } from '@/lib/clipboard';
import { initials } from '@/lib/format';
import { keepValues } from '@/lib/forms';

import {
  changeMemberRoleAction,
  deleteCustomRoleAction,
  inviteMemberAction,
  removeMemberAction,
  revokeInvitationAction,
  saveCustomRoleAction,
  setMemberExpirationAction,
} from './actions';
import type { Viewer } from './parametres-client';

const PERM_LABEL: Record<ModulePermission, string> = { gestion: 'Gestion', constat: 'Constats', lecture: 'Lecture', aucun: 'Aucun' };
const PERM_CYCLE: ModulePermission[] = ['aucun', 'lecture', 'constat', 'gestion'];

function fmtDate(d: Date): string {
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function SectionMembres({ slug, viewer, members, invitations, customRoles }: {
  slug: string;
  viewer: Viewer;
  members: TenantMemberDetail[];
  invitations: InvitationRow[];
  customRoles: CustomRoleRow[];
}) {
  const [highlightedRole, setHighlightedRole] = useState<string | null>(null);

  return (
    <>
      <MembersCard
        slug={slug}
        viewer={viewer}
        members={members}
        highlightedRole={highlightedRole}
        onHighlightRole={setHighlightedRole}
      />
      {viewer.canManageMembers ? <InviteCard slug={slug} viewer={viewer} invitations={invitations} /> : null}
      <PermissionMatrix
        slug={slug}
        viewer={viewer}
        customRoles={customRoles}
        highlightedRole={highlightedRole}
        onHighlightRole={setHighlightedRole}
      />
    </>
  );
}

function MembersCard({
  slug,
  viewer,
  members,
  highlightedRole,
  onHighlightRole,
}: {
  slug: string;
  viewer: Viewer;
  members: TenantMemberDetail[];
  highlightedRole: string | null;
  onHighlightRole: (roleKey: string | null) => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TenantMemberDetail | null>(null);
  const [changing, setChanging] = useState<{ member: TenantMemberDetail; role: MembershipRole } | null>(null);
  const [pending, start] = useTransition();
  const allowed = assignableRoles(viewer.role);

  function changeRole(m: TenantMemberDetail, role: MembershipRole) {
    setError(null);
    start(async () => {
      const res = await changeMemberRoleAction(slug, { userId: m.userId, role });
      if (res.ok) {
        setChanging(null);
        onHighlightRole(role);
        router.refresh();
      } else setError(res.error.message);
    });
  }
  function remove(m: TenantMemberDetail) {
    setError(null);
    start(async () => {
      const res = await removeMemberAction(slug, { userId: m.userId });
      if (res.ok) { setRemoving(null); router.refresh(); } else setError(res.error.message);
    });
  }
  function updateExpiry(m: TenantMemberDetail, expiresOn: string) {
    setError(null);
    start(async () => {
      const res = await setMemberExpirationAction(slug, { userId: m.userId, expiresOn });
      if (res.ok) router.refresh();
      else setError(res.error.message);
    });
  }
  function canEdit(m: TenantMemberDetail): boolean {
    if (!viewer.canManageMembers || m.userId === viewer.userId) return false;
    if (m.role === 'owner' && viewer.role !== 'owner') return false;
    return true;
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Membres ({members.length})</h2>
          <p className="hint">
            Propriétaire, Direction et RSSI exigent la 2FA. Sélectionnez un rôle pour inspecter ses droits dans la matrice ci-dessous.
          </p>
        </div>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="ds-table-card"><div className="ds-scroll">
        <table className="ds-table" style={{ minWidth: 0 }}>
          <thead>
            <tr>
              <th>Membre</th>
              <th style={{ width: 175 }}>Rôle</th>
              <th style={{ width: 135 }}>2FA</th>
              <th style={{ width: 150 }}>Expiration</th>
              <th style={{ width: 95 }}>Depuis</th>
              {viewer.canManageMembers ? <th style={{ width: 90 }} /> : null}
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const totpNeeded = totpRequiredForRole(m.role);
              const expDateStr = m.expiresAt ? new Date(m.expiresAt).toISOString().slice(0, 10) : '';
              const isExpired = Boolean(m.expiresAt && new Date(m.expiresAt).getTime() <= Date.now());
              const isFocused = highlightedRole === m.role;
              return (
                <tr key={m.userId} style={{ cursor: 'default' }}>
                  <td>
                    <div className="ds-owner">
                      <span className="ds-avatar">{initials(m.name)}</span>
                      <span className="ds-primary">{m.name || m.email}{m.userId === viewer.userId ? ' (vous)' : ''}<small>{m.email}</small></span>
                    </div>
                  </td>
                  <td>
                    {canEdit(m) ? (
                      <select
                        className="role-select"
                        value={m.role}
                        aria-label={`Rôle de ${m.name}`}
                        disabled={pending}
                        onFocus={() => onHighlightRole(m.role)}
                        onChange={(e) => {
                          const role = e.target.value as MembershipRole;
                          onHighlightRole(role);
                          if (role !== m.role) { setError(null); setChanging({ member: m, role }); }
                        }}
                      >
                        {MEMBERSHIP_ROLES.map((r) => <option key={r} value={r} disabled={!allowed.includes(r)}>{MEMBERSHIP_ROLE_LABEL[r]}</option>)}
                      </select>
                    ) : (
                      <button
                        type="button"
                        className={`ds-chip${isFocused ? ' accent' : ''}`}
                        onClick={() => onHighlightRole(isFocused ? null : m.role)}
                        title="Voir les droits dans la matrice"
                      >
                        {MEMBERSHIP_ROLE_LABEL[m.role]}
                      </button>
                    )}
                  </td>
                  <td>
                    {m.twoFactorEnabled ? <span className="pill pill--ok">Activée</span>
                      : totpNeeded ? <span className="pill pill--warn" title="2FA obligatoire pour ce rôle">Requise</span>
                      : <span className="pill pill--muted">Désactivée</span>}
                  </td>
                  <td>
                    {canEdit(m) && m.role !== 'owner' ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="date"
                          aria-label={`Expiration d’accès de ${m.name}`}
                          defaultValue={expDateStr}
                          disabled={pending}
                          style={{ height: 30, minHeight: 30, padding: '0 8px', fontSize: 12, width: 132 }}
                          onChange={(e) => updateExpiry(m, e.target.value)}
                        />
                        {isExpired ? <span className="pill pill--danger">Expiré</span> : null}
                      </div>
                    ) : (
                      <span className="ds-muted">{m.expiresAt ? fmtDate(m.expiresAt) : 'Permanent'}</span>
                    )}
                  </td>
                  <td className="ds-mono">{fmtDate(m.memberSince)}</td>
                  {viewer.canManageMembers ? (
                    <td style={{ textAlign: 'right' }}>
                      {canEdit(m) ? <button className="btn btn-danger-ghost btn-sm" onClick={() => { setError(null); setRemoving(m); }}>Retirer</button> : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div></div>

      {changing ? (
        <Dialog title={`Attribuer le rôle ${MEMBERSHIP_ROLE_LABEL[changing.role]} ?`} onClose={() => setChanging(null)}>
          <p className="hint">
            <b>{changing.member.name || changing.member.email}</b> : {MEMBERSHIP_ROLE_PURPOSE[changing.role]}
          </p>
          {changing.role === 'owner' ? (
            <p className="hint"><b>Propriétaire :</b> droits complets sur l’organisation et les membres.</p>
          ) : null}
          {totpRequiredForRole(changing.role) && !changing.member.twoFactorEnabled ? (
            <p className="hint"><b>2FA requise :</b> l’accès sera bloqué tant que la 2FA n’est pas activée.</p>
          ) : null}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => setChanging(null)}>Annuler</button>
            <button className="btn btn-primary btn-sm" onClick={() => changeRole(changing.member, changing.role)} disabled={pending}>{pending ? 'Mise à jour…' : 'Confirmer'}</button>
          </div>
        </Dialog>
      ) : null}

      {removing ? (
        <Dialog title="Retirer ce membre ?" onClose={() => setRemoving(null)}>
          <p className="hint">
            <b>{removing.name || removing.email}</b> perdra l’accès immédiatement. Ses objets assignés restent conservés.
          </p>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => setRemoving(null)}>Annuler</button>
            <button className="btn btn-danger btn-sm" onClick={() => remove(removing)} disabled={pending}>{pending ? 'Retrait…' : 'Retirer'}</button>
          </div>
        </Dialog>
      ) : null}
    </article>
  );
}

function InviteCard({ slug, viewer, invitations }: { slug: string; viewer: Viewer; invitations: InvitationRow[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ link: string; email: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const now = new Date();
  const roles = assignableRoles(viewer.role).filter((r) => r !== 'owner');
  const visible = invitations.filter((i) => invitationState(i, now) !== 'revoquee').slice(0, 20);

  function submit(fd: FormData, form: HTMLFormElement) {
    setError(null); setCreated(null); setCopied(false);
    start(async () => {
      const res = await inviteMemberAction(slug, { email: String(fd.get('email') ?? ''), role: String(fd.get('role') ?? '') });
      if (res.ok) { form.reset(); setCreated(res.data); router.refresh(); } else setError(res.error.message);
    });
  }
  function revoke(id: string) {
    setError(null);
    start(async () => {
      const res = await revokeInvitationAction(slug, { id });
      if (res.ok) router.refresh(); else setError(res.error.message);
    });
  }
  async function copy() {
    if (!created) return;
    setCopied(await copyToClipboard(created.link));
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Inviter un membre</h2>
          <p className="hint">Lien personnel valable 7 jours, associé à l’adresse e-mail saisie.</p>
        </div>
      </div>
      <form onSubmit={keepValues(submit)}>
        <div className="settings-grid">
          <label className="field">E-mail professionnel<input name="email" type="email" required maxLength={254} placeholder="prenom.nom@entreprise.fr" /></label>
          <label className="field">Rôle
            <select name="role" defaultValue="contributeur" required>
              {roles.map((r) => <option key={r} value={r}>{MEMBERSHIP_ROLE_LABEL[r]}</option>)}
            </select>
          </label>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="settings-actions">
          <button className="btn btn-primary btn-sm" type="submit" disabled={pending}>{pending ? 'Création…' : 'Générer le lien'}</button>
        </div>
      </form>
      {created ? (
        <div className="invite-link" role="status">
          <p><b>Lien prêt pour {created.email}</b> (expire le {fmtDate(new Date(created.expiresAt))}).</p>
          <div className="invite-link-row">
            <input value={created.link} readOnly onFocus={(e) => e.currentTarget.select()} aria-label="Lien d’invitation" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>{copied ? 'Copié' : 'Copier'}</button>
          </div>
        </div>
      ) : null}

      {visible.length > 0 ? (
        <div className="ds-table-card"><div className="ds-scroll">
          <table className="ds-table" style={{ minWidth: 640 }}>
            <thead><tr><th>Invité</th><th style={{ width: 170 }}>Rôle</th><th style={{ width: 120 }}>État</th><th style={{ width: 110 }}>Expire</th><th style={{ width: 112 }} /></tr></thead>
            <tbody>
              {visible.map((i) => {
                const state = invitationState(i, now);
                return (
                  <tr key={i.id} style={{ cursor: 'default' }}>
                    <td><span className="ds-primary">{i.email}<small>par {i.invitedByName ?? '-'}</small></span></td>
                    <td><span className="ds-chip">{MEMBERSHIP_ROLE_LABEL[i.role]}</span></td>
                    <td><span className={`pill ${state === 'en_attente' ? 'pill--warn' : state === 'acceptee' ? 'pill--ok' : 'pill--muted'}`}>{INVITATION_STATE_LABEL[state]}</span></td>
                    <td className="ds-mono">{fmtDate(i.expiresAt)}</td>
                    <td style={{ textAlign: 'right' }}>{state === 'en_attente' ? <button className="btn btn-danger-ghost btn-sm" onClick={() => revoke(i.id)} disabled={pending}>Révoquer</button> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div></div>
      ) : null}
    </article>
  );
}

function buildPresetPermissions(base: MembershipRole | 'vide'): Record<string, ModulePermission> {
  const out: Record<string, ModulePermission> = {};
  for (const m of PERMISSION_MODULES) {
    out[m.key] = base === 'vide' ? 'aucun' : modulePermission(base, m.key);
  }
  return out;
}

function PermissionMatrix({
  slug,
  viewer,
  customRoles,
  highlightedRole,
  onHighlightRole,
}: {
  slug: string;
  viewer: Viewer;
  customRoles: CustomRoleRow[];
  highlightedRole: string | null;
  onHighlightRole: (roleKey: string | null) => void;
}) {
  const router = useRouter();
  const [roles, setRoles] = useState<CustomRoleRow[]>(customRoles);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newBase, setNewBase] = useState<MembershipRole | 'vide'>('contributeur');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function cyclePermission(role: CustomRoleRow, moduleKey: string) {
    if (!viewer.canManageMembers) return;
    const current = (role.permissions[moduleKey] ?? 'aucun') as ModulePermission;
    const next = PERM_CYCLE[(PERM_CYCLE.indexOf(current) + 1) % PERM_CYCLE.length]!;
    const nextPerms = { ...role.permissions, [moduleKey]: next };
    setRoles((prev) => prev.map((r) => (r.id === role.id ? { ...r, permissions: nextPerms } : r)));
    setError(null);
    setFeedback(null);
    start(async () => {
      const res = await saveCustomRoleAction(slug, {
        id: role.id,
        name: role.name,
        description: role.description,
        permissions: nextPerms,
      });
      if (res.ok) {
        setFeedback(`Droits mis à jour pour « ${role.name} ».`);
        router.refresh();
      } else {
        setError(res.error.message);
        setRoles(customRoles);
      }
    });
  }

  function createRole(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (name.length < 2) return;
    setError(null);
    setFeedback(null);
    const permissions = buildPresetPermissions(newBase);
    start(async () => {
      const res = await saveCustomRoleAction(slug, {
        name,
        description: newDesc.trim() || null,
        permissions,
      });
      if (res.ok) {
        const created: CustomRoleRow = {
          id: res.data.id,
          name,
          description: newDesc.trim() || null,
          permissions,
          createdAt: new Date(),
        };
        setRoles((prev) => [...prev, created]);
        onHighlightRole(`custom:${res.data.id}`);
        setNewName('');
        setNewDesc('');
        setCreating(false);
        setFeedback(`Rôle « ${name} » créé. Cliquez ses cellules pour ajuster chaque module.`);
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  function cloneSystemRole(base: MembershipRole) {
    setNewName(`${MEMBERSHIP_ROLE_LABEL[base]} personnalisé`);
    setNewDesc(`Dérivé du rôle ${MEMBERSHIP_ROLE_LABEL[base]}`);
    setNewBase(base);
    setCreating(true);
  }

  function removeCustomRole(role: CustomRoleRow) {
    setError(null);
    setFeedback(null);
    start(async () => {
      const res = await deleteCustomRoleAction(slug, role.id);
      if (res.ok) {
        setRoles((prev) => prev.filter((r) => r.id !== role.id));
        if (highlightedRole === `custom:${role.id}`) onHighlightRole(null);
        setFeedback(`Rôle « ${role.name} » supprimé.`);
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Rôles modulaires &amp; matrice interactive</h2>
          <p className="hint">
            Cliquez un rôle pour filtrer ses droits, ou créez un rôle d’entreprise et cliquez chaque cellule pour ajuster son accès.
          </p>
        </div>
        {viewer.canManageMembers ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
            + Nouveau rôle
          </button>
        ) : null}
      </div>

      {/* Filtre interactif par rôle */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <button
          type="button"
          className={`ds-chip${highlightedRole === null ? ' accent' : ''}`}
          onClick={() => onHighlightRole(null)}
        >
          Tous ({MEMBERSHIP_ROLES.length + roles.length})
        </button>
        {MEMBERSHIP_ROLES.map((r) => (
          <button
            key={r}
            type="button"
            className={`ds-chip${highlightedRole === r ? ' accent' : ''}`}
            onClick={() => onHighlightRole(highlightedRole === r ? null : r)}
          >
            {MEMBERSHIP_ROLE_LABEL[r]}
          </button>
        ))}
        {roles.map((cr) => {
          const key = `custom:${cr.id}`;
          return (
            <button
              key={cr.id}
              type="button"
              className={`ds-chip${highlightedRole === key ? ' accent' : ''}`}
              onClick={() => onHighlightRole(highlightedRole === key ? null : key)}
            >
              {cr.name}
            </button>
          );
        })}
      </div>

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {feedback ? <p className="status" role="status" style={{ margin: 0 }}>{feedback}</p> : null}

      <div className="perm-matrix-wrap">
        <table className="perm-matrix">
          <thead>
            <tr>
              <th>Module</th>
              {MEMBERSHIP_ROLES.map((r) => (
                <th
                  key={r}
                  className={highlightedRole === r ? 'perm-col-active' : undefined}
                  title={MEMBERSHIP_ROLE_PURPOSE[r]}
                >
                  <div className="perm-role-head">
                    <button
                      type="button"
                      onClick={() => onHighlightRole(highlightedRole === r ? null : r)}
                      style={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}
                    >
                      {MEMBERSHIP_ROLE_LABEL[r]}
                    </button>
                    {viewer.canManageMembers ? (
                      <button
                        type="button"
                        className="link-btn"
                        style={{ fontSize: 9, textTransform: 'none', letterSpacing: 0 }}
                        onClick={() => cloneSystemRole(r)}
                      >
                        Dupliquer
                      </button>
                    ) : null}
                  </div>
                </th>
              ))}
              {roles.map((cr) => {
                const key = `custom:${cr.id}`;
                return (
                  <th
                    key={cr.id}
                    className={highlightedRole === key ? 'perm-col-active' : undefined}
                    title={cr.description ?? 'Rôle personnalisé (cliquer une cellule pour modifier)'}
                  >
                    <div className="perm-role-head">
                      <span className="perm-role-head-bar">
                        <span className="perm-role-name" title={cr.name}>{cr.name}</span>
                        {viewer.canManageMembers ? (
                          <button
                            type="button"
                            className="perm-role-del"
                            aria-label={`Supprimer le rôle ${cr.name}`}
                            disabled={pending}
                            onClick={() => removeCustomRole(cr)}
                          >
                            ×
                          </button>
                        ) : null}
                      </span>
                      <span className="perm-role-badge">Personnalisé</span>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {PERMISSION_MODULES.map((m) => (
              <tr key={m.key}>
                <td>{m.label}</td>
                {MEMBERSHIP_ROLES.map((r) => {
                  const p = modulePermission(r, m.key);
                  return (
                    <td key={r} className={highlightedRole === r ? 'perm-col-active' : undefined}>
                      <span className={`perm-cell perm--${p}`}>{PERM_LABEL[p]}</span>
                    </td>
                  );
                })}
                {roles.map((cr) => {
                  const key = `custom:${cr.id}`;
                  const p = (cr.permissions[m.key] ?? 'aucun') as ModulePermission;
                  return (
                    <td key={cr.id} className={highlightedRole === key ? 'perm-col-active' : undefined}>
                      {viewer.canManageMembers ? (
                        <button
                          type="button"
                          className={`perm-cell perm-cell-btn perm--${p}`}
                          disabled={pending}
                          onClick={() => cyclePermission(cr, m.key)}
                          title={`${cr.name} · ${m.label} : cliquer pour basculer`}
                        >
                          {PERM_LABEL[p]}
                        </button>
                      ) : (
                        <span className={`perm-cell perm--${p}`}>{PERM_LABEL[p]}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="perm-legend">
        <span><span className="perm-cell perm--gestion">Gestion</span> édition complète</span>
        <span><span className="perm-cell perm--constat">Constats</span> audit indépendant</span>
        <span><span className="perm-cell perm--lecture">Lecture</span> consultation seule</span>
        <span><span className="perm-cell perm--aucun">Aucun</span> accès masqué</span>
      </div>

      {creating ? (
        <Dialog title="Créer un rôle personnalisé" onClose={() => setCreating(false)}>
          <form onSubmit={createRole} style={{ display: 'grid', gap: 12 }}>
            <label className="field">
              Nom du rôle *
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
                minLength={2}
                maxLength={80}
                placeholder="Ex. DPO, Référent SOC, Chef de projet SI"
                autoFocus
              />
            </label>
            <label className="field">
              Description courte (facultatif)
              <input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                maxLength={200}
                placeholder="Ex. Pilote le registre RGPD, les AIPD et les demandes DSAR"
              />
            </label>
            <label className="field">
              Modèle de départ
              <select value={newBase} onChange={(e) => setNewBase(e.target.value as MembershipRole | 'vide')}>
                <option value="vide">Partir de zéro (tout à Aucun)</option>
                {MEMBERSHIP_ROLES.map((r) => (
                  <option key={r} value={r}>Copier les droits de : {MEMBERSHIP_ROLE_LABEL[r]}</option>
                ))}
              </select>
            </label>
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreating(false)}>Annuler</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending || newName.trim().length < 2}>
                {pending ? 'Création…' : 'Créer le rôle'}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </article>
  );
}
