/* eslint-disable no-console */
import { randomBytes, randomUUID } from 'node:crypto';
import process from 'node:process';

import { hash } from '@node-rs/argon2';
import { normalizeEmail } from '@toron/core';
import postgres from 'postgres';

import { applyMigrations } from './migrate.ts';
import { seedFrameworkCatalog, seedIso27001Framework, seedRecyfFramework } from './seed.ts';

// ── CLI d'administration auto-hébergée Toron ────────────────────────────
// Usage (dans le conteneur worker ou sur l'hôte) :
//   node packages/db/src/admin-cli.ts init
//   node packages/db/src/admin-cli.ts create-bootstrap [--email <addr>] [--name <nom>] [--force]
//   node packages/db/src/admin-cli.ts revoke-bootstrap [--force]
//   node packages/db/src/admin-cli.ts status
//
// Invariant : aucun compte par défaut dans les migrations ni dans le seed de
// production. Seul un compte admin temporaire à mot de passe aléatoire unique
// est créé ici, voué à être révoqué dès qu'un vrai Propriétaire existe.

// Paramètres OWASP identiques à apps/web/lib/auth-options.ts (Argon2id).
const ARGON2_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function requireUrl(names: string[]): string {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  console.error(`Variable manquante : définissez ${names.join(' ou ')}.`);
  process.exit(1);
}

function generateOneTimePassword(): string {
  // 18 octets -> 24 caractères URL-safe (~144 bits d'entropie), toujours >= 12 car.
  return randomBytes(18).toString('base64url');
}

async function cmdInit(): Promise<void> {
  const adminUrl = requireUrl(['DATABASE_URL_ADMIN', 'DATABASE_URL']);
  console.log('[toron-admin] Application des migrations SQL...');
  const applied = await applyMigrations(adminUrl);
  if (applied.length === 0) {
    console.log('[toron-admin] Schéma déjà à jour.');
  } else {
    console.log(`[toron-admin] ${applied.length} migration(s) appliquée(s) : ${applied.join(', ')}`);
  }

  console.log('[toron-admin] Chargement des référentiels intégrés (ISO 27001, NIS 2 / ReCyF, RGPD, ISO 9001)...');
  await seedRecyfFramework(adminUrl);
  await seedIso27001Framework(adminUrl);
  await seedFrameworkCatalog(adminUrl);
  console.log('[toron-admin] Base prête (aucun compte ni organisation de démonstration créé).');
}

async function cmdCreateBootstrap(args: string[]): Promise<void> {
  const dbUrl = requireUrl(['DATABASE_URL_AUTH', 'DATABASE_URL_ADMIN', 'DATABASE_URL']);
  const rawEmail = parseFlag(args, '--email') ?? process.env.TORON_BOOTSTRAP_EMAIL ?? 'bootstrap@toron.local';
  const email = normalizeEmail(rawEmail);
  const name = (parseFlag(args, '--name') ?? 'Admin temporaire (installation)').trim();
  const force = hasFlag(args, '--force');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error(`Adresse e-mail invalide : ${email}`);
    process.exit(1);
  }

  const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
  try {
    const existingBootstrap = await sql<{ id: string; email: string }[]>`
      SELECT id, email FROM users WHERE is_bootstrap = true ORDER BY created_at ASC
    `;
    if (existingBootstrap.length > 0) {
      console.log(`[toron-admin] Un compte administrateur temporaire existe déjà (${existingBootstrap[0]!.email}).`);
      console.log('              Connectez-vous avec, ou supprimez-le d’abord via : revoke-bootstrap --force');
      return;
    }

    const realOwners = await sql<{ n: number }[]>`
      SELECT count(DISTINCT m.user_id)::integer AS n
        FROM memberships m
        JOIN users u ON u.id = m.user_id
       WHERE m.role = 'owner'
         AND u.is_bootstrap = false
         AND u.bootstrap_revoked_at IS NULL
    `;
    const ownerCount = Number(realOwners[0]?.n ?? 0);
    if (ownerCount > 0 && !force) {
      console.error(
        `[toron-admin] Refusé : ${ownerCount} compte(s) Propriétaire définitif(s) existe(nt) déjà. ` +
          'Invitez de nouveaux membres depuis Paramètres > Membres (ou passez --force en cas de récupération).',
      );
      process.exit(2);
    }

    const emailConflict = await sql<{ id: string }[]>`
      SELECT id FROM users WHERE lower(email) = ${email} LIMIT 1
    `;
    if (emailConflict.length > 0) {
      console.error(`[toron-admin] L’adresse ${email} est déjà utilisée par un compte existant.`);
      process.exit(1);
    }

    const password = generateOneTimePassword();
    const digest = await hash(password, ARGON2_OPTIONS);
    const userId = randomUUID();
    const accountId = randomUUID();

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO users (id, email, name, email_verified, is_bootstrap, locale)
        VALUES (${userId}, ${email}, ${name}, true, true, 'fr')
      `;
      await tx`
        INSERT INTO accounts (id, user_id, account_id, provider_id, password)
        VALUES (${accountId}, ${userId}, ${userId}, 'credential', ${digest})
      `;
    });

    const baseUrl = (process.env.PUBLIC_BASE_URL ?? process.env.BETTER_AUTH_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
    console.log('');
    console.log('====================================================================');
    console.log('  COMPTE ADMINISTRATEUR TEMPORAIRE TORON (A SUPPRIMER APRES SETUP)  ');
    console.log('====================================================================');
    console.log(`  URL de connexion : ${baseUrl}/connexion`);
    console.log(`  Adresse e-mail   : ${email}`);
    console.log(`  Mot de passe     : ${password}`);
    console.log('--------------------------------------------------------------------');
    console.log('  Etapes recommandees :');
    console.log('   1. Connectez-vous avec ces identifiants temporaires.');
    console.log('   2. Creez votre organisation et activez le 2FA si demande.');
    console.log('   3. Dans Parametres > Membres, invitez votre vrai Proprietaire.');
    console.log('   4. Connectez-vous avec ce vrai compte Proprietaire.');
    console.log('   5. Supprimez ce compte temporaire via le bandeau de l interface');
    console.log('      ou via : ./install.sh --revoke-bootstrap');
    console.log('====================================================================');
    console.log('');
  } finally {
    await sql.end();
  }
}

async function cmdRevokeBootstrap(args: string[]): Promise<void> {
  const dbUrl = requireUrl(['DATABASE_URL_AUTH', 'DATABASE_URL_ADMIN', 'DATABASE_URL']);
  const force = hasFlag(args, '--force');
  const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
  try {
    const rows = await sql<{ outcome: string; revoked_count: number; real_owner_count: number }[]>`
      SELECT outcome, revoked_count, real_owner_count
        FROM revoke_bootstrap_admins(${force})
    `;
    const r = rows[0];
    if (!r || r.outcome === 'aucun') {
      console.log('[toron-admin] Aucun compte administrateur temporaire actif.');
      return;
    }
    if (r.outcome === 'proprietaire_requis') {
      console.error(
        '[toron-admin] Refusé : aucun compte Propriétaire définitif n’est encore configuré. ' +
          'Invitez et activez d’abord votre vrai compte Propriétaire, ou passez --force si vous souhaitez vraiment tout révoquer.',
      );
      process.exit(2);
    }
    console.log(
      `[toron-admin] OK : ${r.revoked_count} compte(s) administrateur temporaire(s) révoqué(s) et neutralisé(s) ` +
        `(${r.real_owner_count} Propriétaire(s) définitif(s) actif(s)).`,
    );
  } finally {
    await sql.end();
  }
}

async function cmdStatus(): Promise<void> {
  const dbUrl = requireUrl(['DATABASE_URL_AUTH', 'DATABASE_URL_ADMIN', 'DATABASE_URL']);
  const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
  try {
    const [bootstrap, owners, orgs, users] = await Promise.all([
      sql<{ email: string; created_at: Date }[]>`
        SELECT email, created_at FROM users WHERE is_bootstrap = true ORDER BY created_at ASC
      `,
      sql<{ n: number }[]>`
        SELECT count(DISTINCT m.user_id)::integer AS n
          FROM memberships m
          JOIN users u ON u.id = m.user_id
         WHERE m.role = 'owner' AND u.is_bootstrap = false AND u.bootstrap_revoked_at IS NULL
      `,
      sql<{ n: number }[]>`SELECT count(*)::integer AS n FROM tenants`,
      sql<{ n: number }[]>`SELECT count(*)::integer AS n FROM users WHERE bootstrap_revoked_at IS NULL`,
    ]);

    console.log(`[toron-admin] Organisations            : ${orgs[0]?.n ?? 0}`);
    console.log(`[toron-admin] Utilisateurs actifs      : ${users[0]?.n ?? 0}`);
    console.log(`[toron-admin] Proprietaires definitifs : ${owners[0]?.n ?? 0}`);
    if (bootstrap.length === 0) {
      console.log('[toron-admin] Admin temporaire         : AUCUN (instance propre)');
    } else {
      console.log(`[toron-admin] Admin temporaire         : ACTIF (${bootstrap.map((b) => b.email).join(', ')})`);
      if (Number(owners[0]?.n ?? 0) > 0) {
        console.log('[toron-admin] ALERTE : un Proprietaire definitif existe. Lancez ./install.sh --revoke-bootstrap');
      }
    }
  } finally {
    await sql.end();
  }
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'init':
    case 'migrate':
      await cmdInit();
      break;
    case 'create-bootstrap':
      await cmdCreateBootstrap(rest);
      break;
    case 'revoke-bootstrap':
      await cmdRevokeBootstrap(rest);
      break;
    case 'status':
      await cmdStatus();
      break;
    default:
      console.error('Usage: node packages/db/src/admin-cli.ts <init|create-bootstrap|revoke-bootstrap|status>');
      process.exit(1);
  }
}

await main();
