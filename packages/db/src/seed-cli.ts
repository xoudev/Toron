import { NULLSEC, PEOPLE } from './demo/entreprise.ts';
import { seedNullsecTenant } from './demo/nullsec.ts';
import { seedFrameworkCatalog, seedIso27001Framework, seedRecyfFramework } from './seed.ts';

// Usage : DATABASE_URL_MIGRATIONS=postgres://… pnpm --filter @toron/db seed
// Rôle DDL/superutilisateur local uniquement (les builtins et la création
// de tenant sont volontairement hors de portée du rôle applicatif).
const url = process.env['DATABASE_URL_MIGRATIONS'];
if (!url) {
  console.error(
    'DATABASE_URL_MIGRATIONS manquante — définissez la chaîne de connexion du rôle migrations, puis relancez.',
  );
  process.exit(1);
}

await seedRecyfFramework(url);
await seedIso27001Framework(url);
await seedFrameworkCatalog(url);
await seedNullsecTenant(url);
console.warn(
  `Seed terminé : référentiels builtin ReCyF v2.5 (20 objectifs, 152 moyens) et ISO/IEC 27001:2022 (clauses 4-10 + 93 contrôles Annexe A), organisation de démonstration « ${NULLSEC.name} » (/t/${NULLSEC.slug}).`,
);
console.warn(
  `Comptes de démonstration (local uniquement), mot de passe commun « ${NULLSEC.password} » :\n${Object.values(PEOPLE).map((p) => `  ${p.email} — ${p.job}`).join('\n')}`,
);
