import { getRequirementTree, listFrameworks, type TenantTx } from '@toron/db';

export interface RequirementOption {
  id: string;
  ref: string;
  title: string;
  frameworkCode: string;
  frameworkName: string;
}

/**
 * Exigences feuilles des référentiels activés ou internes du tenant,
 * utilisées pour les liaisons directes depuis les preuves et les documents.
 */
export async function listActiveRequirements(tx: TenantTx): Promise<RequirementOption[]> {
  const frameworks = await listFrameworks(tx);
  const active = frameworks.filter((f) => !f.hidden && (f.activatedScopeCount > 0 || !f.isBuiltin));
  const list: RequirementOption[] = [];

  for (const fw of active) {
    const tree = await getRequirementTree(tx, fw.id);
    const parentIds = new Set(
      tree.map((n) => n.parentId).filter((pid): pid is string => pid !== null),
    );
    const code = fw.code.toUpperCase();
    for (const node of tree) {
      if (!parentIds.has(node.id)) {
        list.push({
          id: node.id,
          ref: node.ref,
          title: node.title,
          frameworkCode: code,
          frameworkName: fw.name,
        });
      }
    }
  }

  return list;
}
