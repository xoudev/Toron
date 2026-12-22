'use client';

import {
  INVITATION_EMAIL_STATE_LABEL, INVITATION_STATE_LABEL, MEMBERSHIP_ROLES, MEMBERSHIP_ROLE_LABEL, MEMBERSHIP_ROLE_PURPOSE, PERMISSION_MODULES,
  accessLabel, assignableRoles, canDefineRoles, canManageMembers, grantableLevels, invitationEmailState, invitationState, modulePermission, parseCustomPermissions, totpRequired,
  type Access, type CustomPermissions, type MembershipRole, type ModulePermission, type PermissionModule,
} from '@toron/core';
import type { CustomRoleRow, InvitationRow, TenantMemberDetail } from '@toron/db';
import { Dialog } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { copyToClipboard } from '@/lib/clipboard';
import { initials } from '@/lib/format';
import { keepValues } from '@/lib/forms';
import type { InvitationDelivery } from '@/lib/invitation-email';
import { memberAccess } from '@/lib/member-access';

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

const PERM_LABEL: Record<ModulePermission, string> = { gestion: 'Gestion', constat: 'Constats', lecture: 'Lecture' };

/** Clé d'un rôle dans les listes et la matrice : rôle système ou « custom:<id> ». */
const customKey = (id: string) => `custom:${id}`;
const memberRoleKey = (m: TenantMemberDetail) => (m.customRoleId ? customKey(m.customRoleId) : m.role);
function accessOfKey(key: string, customRoles: readonly CustomRoleRow[]): Access {
  const custom = customRoles.find((r) => customKey(r.id) === key);
  return custom ? { role: 'lecteur', custom } : { role: key as MembershipRole, custom: null };
}
function rolePurpose(access: Access, customRoles: readonly CustomRoleRow[]): string {
  if (!access.custom) return MEMBERSHIP_ROLE_PURPOSE[access.role];
  const role = customRoles.find((r) => r.id === access.custom!.id);
  const managed = PERMISSION_MODULES.filter((m) => access.custom!.permissions[m.key] === 'gestion').map((m) => m.label);
  return `${role?.description ? `${role.description}. ` : ''}${managed.length > 0 ? `Gère : ${managed.join(', ')}. Le reste en lecture.` : 'Lecture seule sur tous les modules.'}`;
}

function RoleOptions({ systemRoles, allowed, customRoles }: {
  systemRoles: readonly MembershipRole[]; allowed: readonly MembershipRole[]; customRoles: readonly CustomRoleRow[];
}) {
  return (
    <>
      <optgroup label="Rôles Toron">
        {systemRoles.map((r) => <option key={r} value={r} disabled={!allowed.includes(r)}>{MEMBERSHIP_ROLE_LABEL[r]}</option>)}
      </optgroup>
      {customRoles.length > 0 ? (
        <optgroup label="Rôles de votre organisation">
          {customRoles.map((r) => <option key={r.id} value={customKey(r.id)}>{r.name}</option>)}
        </optgroup>
      ) : null}
    </>
  );
}

function fmtDate(d: Date): string {
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** « Ada, Bao ou Chloé » : trois noms au plus, pour rester lisible. */
function joinNames(names: readonly string[]): string {
  const shown = names.slice(0, 3);
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} ou ${shown.at(-1)}`;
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
        customRoles={customRoles}
        highlightedRole={highlightedRole}
        onHighlightRole={setHighlightedRole}
      />
      {viewer.canManageMembers ? <InviteCard slug={slug} viewer={viewer} invitations={invitations} customRoles={customRoles} /> : null}
      <PermissionMatrix
        slug={slug}
        viewer={viewer}
        members={members}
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
  customRoles,
  highlightedRole,
  onHighlightRole,
}: {
  slug: string;
  viewer: Viewer;
  members: TenantMemberDetail[];
  customRoles: CustomRoleRow[];
  highlightedRole: string | null;
  onHighlightRole: (roleKey: string | null) => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TenantMemberDetail | null>(null);
  const [changing, setChanging] = useState<{ member: TenantMemberDetail; roleKey: string } | null>(null);
  const changingAccess = changing ? accessOfKey(changing.roleKey, customRoles) : null;
  const [pending, start] = useTransition();
  const allowed = assignableRoles(viewer.role);

  function changeRole(m: TenantMemberDetail, roleKey: string) {
    setError(null);
    start(async () => {
      const res = await changeMemberRoleAction(slug, { userId: m.userId, role: roleKey });
      if (res.ok) {
        setChanging(null);
        onHighlightRole(roleKey);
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
            Propriétaire, Direction, RSSI et tout rôle qui configure l’organisation exigent la 2FA. Sélectionnez un rôle pour inspecter ses droits dans la matrice ci-dessous.
          </p>
        </div>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="ds-table-card"><div className="ds-scroll">
        <table className="ds-table" style={{ minWidth: 0 }}>
          <thead>
            <tr>
              <th>Membre</th>
              <th style={{ width: 168 }}>Rôle</th>
              <th style={{ width: 118 }}>2FA</th>
              <th style={{ width: 150 }}>Expiration</th>
              {viewer.canManageMembers ? <th style={{ width: 90 }} /> : null}
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const access = memberAccess(m, customRoles);
              const roleKey = memberRoleKey(m);
              const totpNeeded = totpRequired(access);
              const expDateStr = m.expiresAt ? new Date(m.expiresAt).toISOString().slice(0, 10) : '';
              const isExpired = Boolean(m.expiresAt && new Date(m.expiresAt).getTime() <= Date.now());
              const isFocused = highlightedRole === roleKey;
              return (
                <tr key={m.userId} style={{ cursor: 'default' }}>
                  <td className="cell-clip">
                    <div className="ds-owner">
                      <span className="ds-avatar">{initials(m.name)}</span>
                      <span className="ds-primary" title={m.email}>{m.name || m.email}{m.userId === viewer.userId ? ' (vous)' : ''}<small>{m.email}</small><small>Depuis le {fmtDate(m.memberSince)}</small></span>
                    </div>
                  </td>
                  <td>
                    {canEdit(m) ? (
                      <select
                        className="role-select"
                        value={roleKey}
                        aria-label={`Rôle de ${m.name}`}
                        disabled={pending}
                        onFocus={() => onHighlightRole(roleKey)}
                        onChange={(e) => {
                          const next = e.target.value;
                          onHighlightRole(next);
                          if (next !== roleKey) { setError(null); setChanging({ member: m, roleKey: next }); }
                        }}
                      >
                        <RoleOptions systemRoles={MEMBERSHIP_ROLES} allowed={allowed} customRoles={customRoles} />
                      </select>
                    ) : (
                      <button
                        type="button"
                        className={`ds-chip${isFocused ? ' accent' : ''}`}
                        onClick={() => onHighlightRole(isFocused ? null : roleKey)}
                        title="Voir les droits dans la matrice"
                      >
                        {accessLabel(access)}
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

      {changing && changingAccess ? (
        <Dialog title={`Attribuer le rôle ${accessLabel(changingAccess)} ?`} onClose={() => setChanging(null)}>
          <p className="hint">
            <b>{changing.member.name || changing.member.email}</b> : {rolePurpose(changingAccess, customRoles)}
          </p>
          {changingAccess.role === 'owner' ? (
            <p className="hint"><b>Propriétaire :</b> droits complets sur l’organisation et les membres.</p>
          ) : null}
          {totpRequired(changingAccess) && !changing.member.twoFactorEnabled ? (
            <p className="hint"><b>2FA requise :</b> l’accès sera bloqué tant que la 2FA n’est pas activée.</p>
          ) : null}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => setChanging(null)}>Annuler</button>
            <button className="btn btn-primary btn-sm" onClick={() => changeRole(changing.member, changing.roleKey)} disabled={pending}>{pending ? 'Mise à jour…' : 'Confirmer'}</button>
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

const DELIVERY_TEXT: Record<InvitationDelivery, string> = {
  mis_en_file: 'L’e-mail d’invitation part dans la minute. Vous pouvez aussi transmettre ce lien vous-même.',
  desactive: 'L’envoi d’e-mails n’est pas configuré sur cette installation : transmettez ce lien vous-même.',
  quota_destinataire: 'Cette adresse a déjà reçu plusieurs invitations aujourd’hui, aucun autre e-mail ne part : transmettez ce lien vous-même.',
  quota_organisation: 'Votre organisation a atteint 100 e-mails d’invitation en 24 heures : transmettez ce lien vous-même.',
  quota_global: 'L’envoi d’e-mails est saturé pour l’instant : transmettez ce lien vous-même.',
};

function InviteCard({ slug, viewer, invitations, customRoles }: {
  slug: string; viewer: Viewer; invitations: InvitationRow[]; customRoles: CustomRoleRow[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ link: string; email: string; expiresAt: string; delivery: InvitationDelivery } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const now = new Date();
  const roles = assignableRoles(viewer.role).filter((r) => r !== 'owner');
  const visible = invitations.filter((i) => invitationState(i, now) !== 'revoquee').slice(0, 20);

  function invite(email: string, role: string, onDone?: () => void) {
    setError(null); setCreated(null); setCopied(false);
    start(async () => {
      const res = await inviteMemberAction(slug, { email, role });
      if (res.ok) { onDone?.(); setCreated(res.data); router.refresh(); } else setError(res.error.message);
    });
  }
  function submit(fd: FormData, form: HTMLFormElement) {
    invite(String(fd.get('email') ?? ''), String(fd.get('role') ?? ''), () => form.reset());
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
          <p className="hint">La personne reçoit par e-mail un lien personnel, valable 7 jours et lié à son adresse.</p>
        </div>
      </div>
      <form onSubmit={keepValues(submit)}>
        <div className="settings-grid">
          <label className="field">E-mail professionnel<input name="email" type="email" required maxLength={254} placeholder="prenom.nom@entreprise.fr" /></label>
          <label className="field">Rôle
            <select name="role" defaultValue="contributeur" required>
              <RoleOptions systemRoles={roles} allowed={roles} customRoles={customRoles} />
            </select>
          </label>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="settings-actions">
          <button className="btn btn-primary btn-sm" type="submit" disabled={pending}>{pending ? 'Envoi…' : 'Inviter'}</button>
        </div>
      </form>
      {created ? (
        <div className="invite-link" role="status">
          <p><b>Invitation créée pour {created.email}</b> (expire le {fmtDate(new Date(created.expiresAt))}). {DELIVERY_TEXT[created.delivery]}</p>
          <div className="invite-link-row">
            <input value={created.link} readOnly onFocus={(e) => e.currentTarget.select()} aria-label="Lien d’invitation" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>{copied ? 'Copié' : 'Copier'}</button>
          </div>
        </div>
      ) : null}

      {visible.length > 0 ? (
        <div className="ds-table-card"><div className="ds-scroll">
          <table className="ds-table" style={{ minWidth: 640 }}>
            <thead><tr><th>Invité</th><th style={{ width: 140 }}>Rôle</th><th style={{ width: 170 }}>État</th><th style={{ width: 206 }} /></tr></thead>
            <tbody>
              {visible.map((i) => {
                const state = invitationState(i, now);
                const mail = invitationEmailState(i.emailStatus, i.emailQueuedAt, now);
                return (
                  <tr key={i.id} style={{ cursor: 'default' }}>
                    <td className="cell-clip"><span className="ds-primary" title={i.email}>{i.email}<small>par {i.invitedByName ?? '-'}</small></span></td>
                    <td><span className="ds-chip">{i.customRoleName ?? MEMBERSHIP_ROLE_LABEL[i.role]}</span></td>
                    <td><span className={`pill ${state === 'en_attente' ? 'pill--warn' : state === 'acceptee' ? 'pill--ok' : 'pill--muted'}`}>{INVITATION_STATE_LABEL[state]}</span>{state === 'en_attente' ? <small className={`invite-mail${mail === 'echec' || mail === 'en_retard' ? ' invite-mail--warn' : ''}`}>{INVITATION_EMAIL_STATE_LABEL[mail]}</small> : null}{state === 'acceptee' ? null : <small className="invite-mail">{state === 'en_attente' ? 'Expire' : 'Expirée'} le {fmtDate(i.expiresAt)}</small>}</td>
                    <td style={{ textAlign: 'right' }}>
                      {state === 'acceptee' ? null : (
                        <div className="row-actions">
                          <button className="btn btn-ghost btn-sm" onClick={() => invite(i.email, i.customRoleId ? customKey(i.customRoleId) : i.role)} disabled={pending}>Renvoyer</button>
                          {state === 'en_attente' ? <button className="btn btn-danger-ghost btn-sm" onClick={() => revoke(i.id)} disabled={pending}>Révoquer</button> : null}
                        </div>
                      )}
                    </td>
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

/** Droits de départ : ceux du rôle copié, hors gestion des membres et journal, non délégables. */
function presetPermissions(base: MembershipRole | 'vide'): CustomPermissions {
  return parseCustomPermissions(base === 'vide' ? {} : Object.fromEntries(PERMISSION_MODULES.map((m) => [m.key, modulePermission(base, m.key)])));
}

function PermissionMatrix({
  slug,
  viewer,
  members,
  customRoles,
  highlightedRole,
  onHighlightRole,
}: {
  slug: string;
  viewer: Viewer;
  members: TenantMemberDetail[];
  customRoles: CustomRoleRow[];
  highlightedRole: string | null;
  onHighlightRole: (roleKey: string | null) => void;
}) {
  const router = useRouter();
  /** Droits modifiés mais pas encore enregistrés, par rôle. */
  const [drafts, setDrafts] = useState<Record<string, CustomPermissions>>({});
  const [deleting, setDeleting] = useState<CustomRoleRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newBase, setNewBase] = useState<MembershipRole | 'vide'>('contributeur');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Qui solliciter quand on n'a pas le droit : des noms, pas une règle abstraite.
  const roleDefiners = members.filter((m) => canDefineRoles(memberAccess(m, customRoles))).map((m) => m.name);
  const memberManagers = members.filter((m) => !m.customRoleId && canManageMembers(m.role)).map((m) => m.name);

  const roles = customRoles.map((r) => ({ ...r, permissions: drafts[r.id] ?? r.permissions }));
  const pendingChanges = customRoles.flatMap((r) => {
    const draft = drafts[r.id];
    const count = draft ? PERMISSION_MODULES.filter((m) => draft[m.key] !== r.permissions[m.key]).length : 0;
    return draft && count > 0 ? [{ role: r, draft, count }] : [];
  });

  function cyclePermission(role: CustomRoleRow, moduleKey: PermissionModule) {
    const levels = grantableLevels(moduleKey);
    const next = levels[(levels.indexOf(role.permissions[moduleKey]) + 1) % levels.length]!;
    setError(null);
    setFeedback(null);
    setDrafts((prev) => ({ ...prev, [role.id]: { ...role.permissions, [moduleKey]: next } }));
  }

  function discardDraft(id: string) {
    setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
  }

  function saveDraft(role: CustomRoleRow, permissions: CustomPermissions) {
    setError(null);
    setFeedback(null);
    start(async () => {
      const res = await saveCustomRoleAction(slug, { id: role.id, name: role.name, description: role.description, permissions });
      if (!res.ok) { setError(res.error.message); return; }
      discardDraft(role.id);
      setFeedback(`Droits de « ${role.name} » enregistrés : ils s’appliquent dès maintenant.`);
      router.refresh();
    });
  }

  function createRole(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (name.length < 2) return;
    setError(null);
    setFeedback(null);
    const permissions = presetPermissions(newBase);
    start(async () => {
      const res = await saveCustomRoleAction(slug, {
        name,
        description: newDesc.trim() || null,
        permissions,
      });
      if (res.ok) {
        onHighlightRole(customKey(res.data.id));
        setNewName('');
        setNewDesc('');
        setCreating(false);
        setFeedback(viewer.canManageMembers
          ? `Rôle « ${name} » créé. Ajustez ses droits dans la matrice, puis attribuez-le dans la liste des membres.`
          : `Rôle « ${name} » créé. Ajustez ses droits dans la matrice : un propriétaire ou la direction pourra ensuite l’attribuer.`);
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
        setDeleting(null);
        discardDraft(role.id);
        if (highlightedRole === customKey(role.id)) onHighlightRole(null);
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
            Cliquez un rôle pour voir ses droits. Un rôle de votre organisation s’ajuste cellule par cellule, puis
            s’attribue comme les autres. La gestion des membres ne se délègue pas.
          </p>
          {!viewer.canDefineRoles ? (
            <p className="hint">
              Pour créer ou modifier un rôle, demandez à {roleDefiners.length > 0 ? joinNames(roleDefiners) : 'un propriétaire, à la direction ou au RSSI'}.
            </p>
          ) : !viewer.canManageMembers ? (
            <p className="hint">
              Vous créez et ajustez les rôles. Pour les attribuer à un membre, demandez à {memberManagers.length > 0 ? joinNames(memberManagers) : 'un propriétaire ou à la direction'}.
            </p>
          ) : null}
        </div>
        {viewer.canDefineRoles ? (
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
          const key = customKey(cr.id);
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
                    {viewer.canDefineRoles ? (
                      <button
                        type="button"
                        className="link-btn"
                        style={{ fontSize: 11, textTransform: 'none', letterSpacing: 0 }}
                        onClick={() => cloneSystemRole(r)}
                      >
                        Dupliquer
                      </button>
                    ) : null}
                  </div>
                </th>
              ))}
              {roles.map((cr) => {
                const key = customKey(cr.id);
                return (
                  <th
                    key={cr.id}
                    className={highlightedRole === key ? 'perm-col-active' : undefined}
                    title={cr.description ?? 'Rôle de votre organisation'}
                  >
                    <div className="perm-role-head">
                      <span className="perm-role-head-bar">
                        <span className="perm-role-name" title={cr.name}>{cr.name}</span>
                        {viewer.canDefineRoles ? (
                          <button
                            type="button"
                            className="perm-role-del"
                            aria-label={`Supprimer le rôle ${cr.name}`}
                            disabled={pending}
                            onClick={() => { setError(null); setDeleting(cr); }}
                          >
                            ×
                          </button>
                        ) : null}
                      </span>
                      <span className="perm-role-badge">{cr.memberCount} membre{cr.memberCount > 1 ? 's' : ''}</span>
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
                  const key = customKey(cr.id);
                  const p = cr.permissions[m.key];
                  const saved = customRoles.find((r) => r.id === cr.id)?.permissions[m.key];
                  return (
                    <td key={cr.id} className={highlightedRole === key ? 'perm-col-active' : undefined}>
                      {viewer.canDefineRoles && grantableLevels(m.key).length > 1 ? (
                        <button
                          type="button"
                          className={`perm-cell perm-cell-btn perm--${p}${p !== saved ? ' perm-cell--draft' : ''}`}
                          disabled={pending}
                          onClick={() => cyclePermission(cr, m.key)}
                          aria-label={`${cr.name}, ${m.label} : ${PERM_LABEL[p]}. Changer`}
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

      {pendingChanges.map(({ role, draft, count }) => (
        <div key={role.id} className="perm-draft-bar" role="status">
          <span>
            <b>{role.name}</b> : {count} droit{count > 1 ? 's' : ''} modifié{count > 1 ? 's' : ''}, pas encore enregistré{count > 1 ? 's' : ''}.
            {role.memberCount > 0 ? ` ${role.memberCount} membre${role.memberCount > 1 ? 's sont concernés' : ' est concerné'}.` : ''}
            {!totpRequired({ role: 'lecteur', custom: role }) && totpRequired({ role: 'lecteur', custom: { ...role, permissions: draft } })
              ? ' La double authentification leur sera demandée.' : ''}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => discardDraft(role.id)}>Annuler</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => saveDraft(role, draft)}>{pending ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      ))}

      <div className="perm-legend">
        <span><span className="perm-cell perm--gestion">Gestion</span> édition complète</span>
        <span><span className="perm-cell perm--constat">Constats</span> audit indépendant</span>
        <span><span className="perm-cell perm--lecture">Lecture</span> consultation seule</span>
      </div>

      {deleting ? (
        <Dialog title={`Supprimer le rôle ${deleting.name} ?`} onClose={() => setDeleting(null)}>
          <p className="hint">
            {deleting.memberCount > 0
              ? `Ce rôle est attribué à ${deleting.memberCount} membre${deleting.memberCount > 1 ? 's' : ''} : donnez-leur un autre rôle dans la liste des membres avant de le supprimer.`
              : 'Les invitations en attente avec ce rôle donneront le rôle Lecteur.'}
          </p>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeleting(null)}>{deleting.memberCount > 0 ? 'Fermer' : 'Annuler'}</button>
            {deleting.memberCount > 0 ? null : (
              <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => removeCustomRole(deleting)}>{pending ? 'Suppression…' : 'Supprimer'}</button>
            )}
          </div>
        </Dialog>
      ) : null}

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
                <option value="vide">Partir de zéro (tout en lecture)</option>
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
