/**
 * Règles d'autorisation transverses (S5, §8.1).
 * Pures et testées — l'UI ne fait que refléter, le serveur décide.
 */

export const MEMBERSHIP_ROLES = [
  'owner',
  'direction',
  'rssi',
  'resp_qualite',
  'pilote',
  'auditeur',
  'contributeur',
  'lecteur',
] as const;

export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

/** Libellés produit des rôles — une seule source pour toute l'interface. */
export const MEMBERSHIP_ROLE_LABEL: Record<MembershipRole, string> = {
  owner: 'Propriétaire',
  direction: 'Direction',
  rssi: 'RSSI',
  resp_qualite: 'Responsable qualité',
  pilote: 'Pilote de processus',
  auditeur: 'Auditeur',
  contributeur: 'Contributeur',
  lecteur: 'Lecteur',
};

/**
 * Ce que chaque rôle peut faire, en une phrase, pour guider l'attribution.
 * Reflète la matrice ci-dessous (droits réels), pas une intention : un
 * libellé qui sous-estime un rôle fait accorder plus qu'on ne le croit.
 */
export const MEMBERSHIP_ROLE_PURPOSE: Record<MembershipRole, string> = {
  owner: 'Tous les droits, y compris nommer un autre propriétaire ; suivi comme dirigeant (formation NIS 2) tant qu’aucun membre n’a le rôle Direction.',
  direction: 'Tous les droits sauf nommer, modifier ou retirer un propriétaire : membres, configuration et tous les modules ; suivi comme dirigeant (formation NIS 2).',
  rssi: 'Tous les droits sauf la gestion des membres : modules SMSI comme QMS, organisation, périmètres, revue de direction, décision sur les dérogations. Crée et ajuste les rôles de l’organisation, sans pouvoir les attribuer.',
  resp_qualite: 'Mêmes droits que RSSI sur les modules, sans double authentification obligatoire ni création de rôles ; libellé destiné au responsable du QMS.',
  pilote: 'Mêmes droits que Contributeur ; libellé destiné aux pilotes de processus ISO 9001.',
  auditeur: 'Constate et documente, sans modifier ce qu’il audite.',
  contributeur: 'Crée et modifie les objets de conformité (contrôles, risques, actions, documents, preuves, incidents, audits, non-conformités…), en supprime certains (contrôles, obligations, traitements…) et peut accepter un risque ; ne gère ni l’organisation, ni la revue de direction, ni les membres.',
  lecteur: 'Consulte sans jamais modifier.',
};

/** Rôles à privilèges élevés : TOTP obligatoire dès le MVP (ADR-4, §8.1). */
const TOTP_REQUIRED_ROLES: ReadonlySet<MembershipRole> = new Set([
  'owner',
  'direction',
  'rssi',
]);

export function totpRequiredForRole(role: MembershipRole): boolean {
  return TOTP_REQUIRED_ROLES.has(role);
}

/** Même exigence pour un rôle personnalisé qui configure l'organisation. */
export function totpRequired(access: Access): boolean {
  return access.custom ? canEditModule(access, 'organisation') : totpRequiredForRole(access.role);
}

/**
 * Rôles autorisés à gérer les contrôles et le cross-mapping (module 5.2) :
 * créer/mapper/démapper/supprimer un contrôle, créer un référentiel custom.
 * Lecteur et auditeur sont en lecture seule (S5, séparation auditeur/audité) :
 * l'auditeur constate, il ne modifie pas l'objet audité. Le serveur décide,
 * l'UI ne fait que refléter.
 */
const CONTROL_MANAGER_ROLES: ReadonlySet<MembershipRole> = new Set([
  'owner',
  'direction',
  'rssi',
  'resp_qualite',
  'pilote',
  'contributeur',
]);

export function canManageControls(role: MembershipRole): boolean {
  return CONTROL_MANAGER_ROLES.has(role);
}

/**
 * Gestion des membres (inviter, changer un rôle, retirer) : réservée au
 * propriétaire et à la direction. Le RSSI et le responsable qualité
 * configurent le système de management, pas les accès.
 */
const MEMBER_MANAGER_ROLES: ReadonlySet<MembershipRole> = new Set(['owner', 'direction']);

export function canManageMembers(role: MembershipRole): boolean {
  return MEMBER_MANAGER_ROLES.has(role);
}

/**
 * Définition des rôles personnalisés (créer, ajuster, supprimer). Ouverte au
 * RSSI : un rôle personnalisé ne peut porter que des droits qu'il a déjà, et
 * l'attribuer reste réservé à `canManageMembers`. Le responsable qualité en
 * est exclu, la double authentification ne lui étant pas imposée.
 */
const ROLE_DEFINER_ROLES: ReadonlySet<MembershipRole> = new Set(['owner', 'direction', 'rssi']);

export function canDefineRoles(access: Access): boolean {
  return access.custom === null && ROLE_DEFINER_ROLES.has(access.role);
}

/**
 * Rôles qu'un acteur peut attribuer : seul un propriétaire nomme un autre
 * propriétaire ; la direction gère tous les autres rôles.
 */
export function assignableRoles(actorRole: MembershipRole): MembershipRole[] {
  if (actorRole === 'owner') return [...MEMBERSHIP_ROLES];
  if (actorRole === 'direction') return MEMBERSHIP_ROLES.filter((r) => r !== 'owner');
  return [];
}

export type MemberChangeVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Changement de rôle d'un membre. Une organisation garde toujours au moins
 * un propriétaire, un acteur ne modifie pas son propre rôle (pas
 * d'auto-verrouillage), et la direction ne touche pas aux propriétaires.
 */
export function memberRoleChangeVerdict(input: {
  actorRole: MembershipRole;
  actorUserId: string;
  targetUserId: string;
  targetRole: MembershipRole;
  newRole: MembershipRole;
  ownerCount: number;
}): MemberChangeVerdict {
  if (!canManageMembers(input.actorRole)) {
    return { ok: false, reason: 'Seuls le propriétaire et la direction attribuent les rôles.' };
  }
  if (input.actorUserId === input.targetUserId) {
    return { ok: false, reason: 'Vous ne pouvez pas modifier votre propre rôle : demandez à un autre responsable.' };
  }
  if (input.targetRole === 'owner' && input.actorRole !== 'owner') {
    return { ok: false, reason: 'Le rôle d’un propriétaire ne peut être modifié que par un autre propriétaire.' };
  }
  if (!assignableRoles(input.actorRole).includes(input.newRole)) {
    return { ok: false, reason: 'Ce rôle dépasse vos droits d’attribution.' };
  }
  if (input.targetRole === 'owner' && input.newRole !== 'owner' && input.ownerCount <= 1) {
    return { ok: false, reason: 'Nommez d’abord un autre propriétaire : l’organisation ne peut pas rester sans propriétaire.' };
  }
  return { ok: true };
}

/** Retrait d'un membre : mêmes garde-fous que le changement de rôle. */
export function memberRemovalVerdict(input: {
  actorRole: MembershipRole;
  actorUserId: string;
  targetUserId: string;
  targetRole: MembershipRole;
  ownerCount: number;
}): MemberChangeVerdict {
  if (!canManageMembers(input.actorRole)) {
    return { ok: false, reason: 'Seuls le propriétaire et la direction retirent des membres.' };
  }
  if (input.actorUserId === input.targetUserId) {
    return { ok: false, reason: 'Vous ne pouvez pas vous retirer vous-même : un autre responsable doit le faire.' };
  }
  if (input.targetRole === 'owner' && input.actorRole !== 'owner') {
    return { ok: false, reason: 'Seul un propriétaire peut retirer un autre propriétaire.' };
  }
  if (input.targetRole === 'owner' && input.ownerCount <= 1) {
    return { ok: false, reason: 'Nommez d’abord un autre propriétaire : l’organisation ne peut pas rester sans propriétaire.' };
  }
  return { ok: true };
}

/**
 * Droits par module (écran 14). C'est la règle appliquée par le serveur à
 * chaque action ; l'interface ne fait que la refléter.
 */
export type ModulePermission = 'gestion' | 'constat' | 'lecture';

export const PERMISSION_MODULES = [
  { key: 'referentiels', label: 'Référentiels, contrôles & évaluations' },
  { key: 'risques', label: 'Risques & EBIOS RM' },
  { key: 'plan_action', label: 'Plan d’action' },
  { key: 'documents', label: 'Documents & preuves' },
  { key: 'incidents', label: 'Incidents' },
  { key: 'actifs', label: 'Actifs & CMDB' },
  { key: 'vulnerabilites', label: 'Vulnérabilités' },
  { key: 'fournisseurs', label: 'Fournisseurs & questionnaires' },
  { key: 'revues_acces', label: 'Revues d’accès (UAR)' },
  { key: 'systemes_ia', label: 'Systèmes IA (EU AI Act)' },
  { key: 'automatisations', label: 'Connecteurs & Automatisations' },
  { key: 'obligations', label: 'Obligations légales' },
  { key: 'traitements', label: 'Traitements & RGPD' },
  { key: 'continuite', label: 'Continuité d’activité' },
  { key: 'sensibilisation', label: 'Sensibilisation & formations' },
  { key: 'audits', label: 'Audits internes' },
  { key: 'revue_direction', label: 'Revue de direction' },
  { key: 'qualite', label: 'Processus, non-conformités & satisfaction' },
  { key: 'organisation', label: 'Organisation, périmètres & Trust Center' },
  { key: 'membres', label: 'Membres, rôles & SSO' },
  { key: 'journal', label: 'Journal d’audit' },
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number]['key'];

/** Jamais délégués à un rôle personnalisé : la gestion des accès (qui permettrait de s'octroyer le reste) et le journal, en lecture pour tous. */
const FIXED_MODULES: ReadonlySet<PermissionModule> = new Set(['membres', 'journal']);

/** Niveaux qu'un rôle personnalisé peut recevoir sur un module, du plus faible au plus fort. */
export function grantableLevels(module: PermissionModule): readonly ModulePermission[] {
  if (FIXED_MODULES.has(module)) return ['lecture'];
  return module === 'audits' ? ['lecture', 'constat', 'gestion'] : ['lecture', 'gestion'];
}

export type CustomPermissions = Record<PermissionModule, ModulePermission>;

/**
 * Droits d'un rôle personnalisé, tels qu'ils s'appliquent. Tout ce qui est
 * absent, inconnu ou non délégable vaut lecture : un droit n'existe que s'il
 * a été accordé explicitement.
 */
export function parseCustomPermissions(raw: unknown): CustomPermissions {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(PERMISSION_MODULES.map(({ key }) => {
    const wanted = Object.hasOwn(source, key) ? source[key] : undefined;
    return [key, grantableLevels(key).find((l) => l === wanted) ?? 'lecture'];
  })) as CustomPermissions;
}

/** Rôle personnalisé attribué à un membre. */
export interface CustomRoleAccess {
  id: string;
  name: string;
  permissions: CustomPermissions;
}

/**
 * Droits effectifs d'un membre. Avec un rôle personnalisé, `role` vaut
 * toujours « lecteur » (contrainte en base) : une vérification qui ne
 * regarderait que le rôle refuse, elle n'accorde jamais trop.
 */
export interface Access {
  role: MembershipRole;
  custom: CustomRoleAccess | null;
}

/** Un rôle système seul, ou les droits effectifs d'un membre. */
export type AccessSubject = MembershipRole | Access;

export function accessLabel(access: Access): string {
  return access.custom?.name ?? MEMBERSHIP_ROLE_LABEL[access.role];
}

function systemPermission(role: MembershipRole, module: PermissionModule): ModulePermission {
  switch (module) {
    case 'membres':
      return canManageMembers(role) ? 'gestion' : 'lecture';
    case 'organisation':
    case 'revue_direction':
      return ['owner', 'direction', 'rssi', 'resp_qualite'].includes(role) ? 'gestion' : 'lecture';
    case 'journal':
      return 'lecture';
    case 'audits':
      // Séparation des tâches : l'auditeur rédige ses constats mais ne
      // modifie jamais les contrôles, risques ou documents qu'il audite.
      if (role === 'auditeur') return 'constat';
      return canManageControls(role) ? 'gestion' : 'lecture';
    default:
      return canManageControls(role) ? 'gestion' : 'lecture';
  }
}

export function modulePermission(subject: AccessSubject, module: PermissionModule): ModulePermission {
  if (typeof subject === 'string') return systemPermission(subject, module);
  return subject.custom ? subject.custom.permissions[module] : systemPermission(subject.role, module);
}

/** Écriture complète sur un module : création, modification, suppression. */
export function canEditModule(subject: AccessSubject, module: PermissionModule): boolean {
  return modulePermission(subject, module) === 'gestion';
}

/**
 * Rédaction de constats d'audit : les gestionnaires du module et l'auditeur,
 * qui constate sans pouvoir modifier l'objet audité.
 */
export function canRecordAuditFindings(subject: AccessSubject): boolean {
  return modulePermission(subject, 'audits') !== 'lecture';
}

/**
 * Verdict d'accès au contexte tenant pour une session donnée.
 * `totp_requis` signifie : membre légitime, mais l'accès reste bloqué
 * tant que la double authentification n'est pas activée.
 */
export type TenantAccessVerdict = 'autorise' | 'totp_requis' | 'refuse';

export function tenantAccessVerdict(input: {
  access: Access | null;
  twoFactorEnabled: boolean;
}): TenantAccessVerdict {
  if (input.access === null) return 'refuse';
  if (totpRequired(input.access) && !input.twoFactorEnabled) {
    return 'totp_requis';
  }
  return 'autorise';
}
