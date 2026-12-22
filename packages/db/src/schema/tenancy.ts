import {
  bigint,
  boolean,
  date,
  inet,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { membershipRole, scopeKind, tenantPlan } from './enums.ts';

// ── Section 4.1 — Organisation & accès ────────────────────────────────
// Le DDL opérant (RLS comprise) vit dans packages/db/migrations/*.sql ;
// ce schéma Drizzle est le miroir typé pour les requêtes applicatives.

export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    // Contexte tenant explicite dans l'URL : /t/[slug]/… (RM §5.1)
    slug: text('slug').notNull(),
    plan: tenantPlan('plan').notNull().default('decouverte'),
    region: text('region').notNull().default('eu-fr'),
    employeeCount: integer('employee_count'),
    sector: text('sector'),
    disabledModules: text('disabled_modules').array().notNull().default([]),
    logoDataUrl: text('logo_data_url'),
    brandColor: text('brand_color'),
    docFooterText: text('doc_footer_text'),
    website: text('website'),
    legalMention: text('legal_mention'),
    docStyleConfig: jsonb('doc_style_config').notNull().default({}),
    defaultLocale: text('default_locale').notNull().default('fr'),
    weeklyDigestEnabled: boolean('weekly_digest_enabled').notNull().default(true),
    lastDigestAt: timestamp('last_digest_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tenants_slug_unique').on(t.slug)],
);

// Identité globale (un utilisateur peut appartenir à plusieurs tenants).
// Les credentials vivent dans accounts (argon2id) et les secrets TOTP
// dans two_factors — gérés par Better Auth via le rôle toron_auth.
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    name: text('name').notNull().default(''),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
    isBootstrap: boolean('is_bootstrap').notNull().default(false),
    bootstrapRevokedAt: timestamp('bootstrap_revoked_at', { withTimezone: true }),
    locale: text('locale').notNull().default('fr'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email)],
);

export const legalEntities = pgTable('legal_entities', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  name: text('name').notNull(),
  siren: text('siren'),
  nis2Sector: text('nis2_sector'),
  employeeCount: integer('employee_count'),
  turnoverMeur: numeric('turnover_meur', { precision: 12, scale: 1 }),
  balanceSheetMeur: numeric('balance_sheet_meur', { precision: 12, scale: 1 }),
  nis2Override: text('nis2_override'),
  nis2OverrideReason: text('nis2_override_reason'),
  nis2Registration: text('nis2_registration').notNull().default('a_faire'),
  nis2RegisteredOn: date('nis2_registered_on'),
  nis2Reference: text('nis2_reference'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sites = pgTable('sites', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  entityId: uuid('entity_id')
    .notNull()
    .references(() => legalEntities.id),
  name: text('name').notNull(),
  address: text('address'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: membershipRole('role').notNull().default('lecteur'),
    /** Rôle personnalisé ; `role` vaut alors « lecteur » (contrainte 0054). */
    customRoleId: uuid('custom_role_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('memberships_tenant_user_unique').on(t.tenantId, t.userId)],
);

export const scopes = pgTable('scopes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  name: text('name').notNull(),
  kind: scopeKind('kind').notNull(),
  entityIds: uuid('entity_ids').array().notNull().default([]),
  siteIds: uuid('site_ids').array().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Invitations de membres (module 5.1) : seule l'empreinte du jeton est
// conservée ; le lien complet n'est montré qu'une fois à l'inviteur.
export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    email: text('email').notNull(),
    role: membershipRole('role').notNull().default('lecteur'),
    customRoleId: uuid('custom_role_id'),
    tokenHash: text('token_hash').notNull(),
    invitedBy: uuid('invited_by').references(() => users.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: uuid('accepted_by').references(() => users.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('invitations_token_hash_unique').on(t.tokenHash)],
);

// Journal d'audit immuable (S6) — INSERT only.
// La protection (droits + trigger) est posée par la migration M0-4.
export const auditLog = pgTable('audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  actorUserId: uuid('actor_user_id'),
  action: text('action').notNull(),
  objectType: text('object_type').notNull(),
  objectId: uuid('object_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  // Chaînage (migration 0037) : calculés par la base à l'insertion, jamais fournis.
  seq: bigint('seq', { mode: 'number' }),
  prevHash: text('prev_hash'),
  hash: text('hash'),
});
