import type { Access } from '@toron/core';
import type { CustomRoleRow, TenantMemberDetail } from '@toron/db';

/** Droits d'un membre à partir des listes déjà chargées par la page. */
export function memberAccess(member: Pick<TenantMemberDetail, 'role' | 'customRoleId'>, customRoles: readonly CustomRoleRow[]): Access {
  const custom = member.customRoleId ? customRoles.find((r) => r.id === member.customRoleId) : undefined;
  return { role: member.role, custom: custom ? { id: custom.id, name: custom.name, permissions: custom.permissions } : null };
}
