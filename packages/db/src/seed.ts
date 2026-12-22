import { FRAMEWORK_CATALOG, iso27001, recyf } from '@toron/frameworks';
import postgres from 'postgres';

// Chargement des référentiels fournis avec Toron (tenant_id NULL). Idempotent
// (upserts). À exécuter avec le rôle propriétaire : ces lignes sont hors de
// portée du rôle applicatif, par construction (RLS).

/** Insère (ou met à jour) le référentiel builtin ReCyF v2.5 et son arbre d'exigences. */
export async function seedRecyfFramework(connectionString: string): Promise<void> {
  const sql = postgres(connectionString, { max: 1, onnotice: () => {} });
  try {
    const data = recyf();
    const [fw] = await sql`
      INSERT INTO frameworks (tenant_id, code, version, name, source)
      VALUES (NULL, ${data.code}, ${data.version}, ${data.name}, 'builtin')
      ON CONFLICT ON CONSTRAINT frameworks_code_version_unique
      DO UPDATE SET name = EXCLUDED.name
      RETURNING id`;
    const frameworkId = (fw as { id: string }).id;

    let sortOrder = 0;
    for (const objective of data.objectives) {
      const guidance =
        `${objective.summary} Applicabilité : ${
          objective.appliesTo === 'ee' ? 'entités essentielles uniquement.' : 'entités importantes et essentielles.'
        }`;
      const [obj] = await sql`
        INSERT INTO requirements
          (tenant_id, framework_id, ref_id, parent_id, title_internal, guidance_internal, applicable_default, sort_order)
        VALUES
          (NULL, ${frameworkId}, ${objective.ref}, NULL, ${objective.title}, ${guidance}, true, ${sortOrder})
        ON CONFLICT ON CONSTRAINT requirements_framework_ref_unique
        DO UPDATE SET title_internal = EXCLUDED.title_internal,
                      guidance_internal = EXCLUDED.guidance_internal,
                      sort_order = EXCLUDED.sort_order
        RETURNING id`;
      const objectiveRowId = (obj as { id: string }).id;
      sortOrder += 1;

      for (const mean of objective.means) {
        const meanGuidance = [
          `Exigé des entités importantes : ${mean.ei ? 'oui' : 'non'} · des entités essentielles : ${mean.ee ? 'oui' : 'non'}.`,
          mean.condition ? `Condition : ${mean.condition}` : null,
        ]
          .filter(Boolean)
          .join(' ');
        await sql`
          INSERT INTO requirements
            (tenant_id, framework_id, ref_id, parent_id, title_internal, guidance_internal, applicable_default, sort_order)
          VALUES
            (NULL, ${frameworkId}, ${mean.ref}, ${objectiveRowId}, ${mean.title}, ${meanGuidance}, true, ${sortOrder})
          ON CONFLICT ON CONSTRAINT requirements_framework_ref_unique
          DO UPDATE SET title_internal = EXCLUDED.title_internal,
                        guidance_internal = EXCLUDED.guidance_internal,
                        parent_id = EXCLUDED.parent_id,
                        sort_order = EXCLUDED.sort_order`;
        sortOrder += 1;
      }
    }
  } finally {
    await sql.end();
  }
}

/**
 * Insère (ou met à jour) le référentiel builtin ISO/IEC 27001:2022 :
 * clauses 4-10 (système de management) et Annexe A (4 thèmes, 93 contrôles),
 * en arbre parent/enfant. Contenu = reformulations maison (P4/§12).
 */
export async function seedIso27001Framework(connectionString: string): Promise<void> {
  const sql = postgres(connectionString, { max: 1, onnotice: () => {} });
  try {
    const data = iso27001();
    const [fw] = await sql`
      INSERT INTO frameworks (tenant_id, code, version, name, source)
      VALUES (NULL, ${data.code}, ${data.version}, ${data.name}, 'builtin')
      ON CONFLICT ON CONSTRAINT frameworks_code_version_unique
      DO UPDATE SET name = EXCLUDED.name
      RETURNING id`;
    const frameworkId = (fw as { id: string }).id;

    // Un nœud d'exigence, éventuellement enfant d'un parent (upsert idempotent).
    const upsert = async (
      ref: string,
      parentId: string | null,
      title: string,
      guidance: string | null,
      sortOrder: number,
    ): Promise<string> => {
      const [row] = await sql`
        INSERT INTO requirements
          (tenant_id, framework_id, ref_id, parent_id, title_internal, guidance_internal, applicable_default, sort_order)
        VALUES (NULL, ${frameworkId}, ${ref}, ${parentId}, ${title}, ${guidance}, true, ${sortOrder})
        ON CONFLICT ON CONSTRAINT requirements_framework_ref_unique
        DO UPDATE SET title_internal = EXCLUDED.title_internal,
                      guidance_internal = EXCLUDED.guidance_internal,
                      parent_id = EXCLUDED.parent_id,
                      sort_order = EXCLUDED.sort_order
        RETURNING id`;
      return (row as { id: string }).id;
    };

    let sortOrder = 0;
    // Clauses 4-10 et leurs sous-clauses.
    for (const clause of data.clauses) {
      const parentId = await upsert(clause.ref, null, clause.title, clause.guidance, sortOrder);
      sortOrder += 1;
      for (const child of clause.children) {
        await upsert(child.ref, parentId, child.title, child.guidance, sortOrder);
        sortOrder += 1;
      }
    }
    // Annexe A : chaque thème est un nœud parent (sans guidance) portant ses contrôles.
    for (const theme of data.themes) {
      const parentId = await upsert(theme.ref, null, theme.title, null, sortOrder);
      sortOrder += 1;
      for (const control of theme.controls) {
        await upsert(control.ref, parentId, control.title, control.guidance, sortOrder);
        sortOrder += 1;
      }
    }
  } finally {
    await sql.end();
  }
}

/**
 * Catalogue de référentiels intégrés « légers » (ISO 9001, RGPD, ISO 27701,
 * ISO 22301, DORA, SecNumCloud) : entrées disponibles à l'activation, avec
 * leurs exigences de tête. Idempotent — sûr à rejouer.
 */
export async function seedFrameworkCatalog(connectionString: string): Promise<void> {
  const sql = postgres(connectionString, { max: 1, onnotice: () => {} });
  try {
    for (const fwData of FRAMEWORK_CATALOG) {
      const [fw] = await sql`
        INSERT INTO frameworks (tenant_id, code, version, name, source)
        VALUES (NULL, ${fwData.code}, ${fwData.version}, ${fwData.name}, 'builtin')
        ON CONFLICT ON CONSTRAINT frameworks_code_version_unique
        DO UPDATE SET name = EXCLUDED.name
        RETURNING id`;
      const frameworkId = (fw as { id: string }).id;
      let sortOrder = 0;
      const refToId = new Map<string, string>();
      for (const req of fwData.requirements) {
        const parentId = req.parentRef ? (refToId.get(req.parentRef) ?? null) : null;
        const [row] = await sql`
          INSERT INTO requirements
            (tenant_id, framework_id, ref_id, parent_id, title_internal, guidance_internal, applicable_default, sort_order)
          VALUES (NULL, ${frameworkId}, ${req.ref}, ${parentId}, ${req.title}, ${req.guidance ?? null}, true, ${sortOrder})
          ON CONFLICT ON CONSTRAINT requirements_framework_ref_unique
          DO UPDATE SET title_internal = EXCLUDED.title_internal,
                        guidance_internal = EXCLUDED.guidance_internal,
                        parent_id = EXCLUDED.parent_id,
                        sort_order = EXCLUDED.sort_order
          RETURNING id`;
        refToId.set(req.ref, (row as { id: string }).id);
        sortOrder += 1;
      }
    }
  } finally {
    await sql.end();
  }
}
