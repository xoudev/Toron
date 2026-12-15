import {
  boolean,
  customType,
  date,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { documentType, documentVersionStatus } from './enums.ts';
import { processes } from './processes.ts';
import { requirements } from './referentiels.ts';
import { scopes, tenants, users } from './tenancy.ts';

// ── Section 4.5 — Gestion documentaire (MVP light) ─────────────────────
// Le DDL/RLS et le trigger d'immuabilité des versions publiées vivent dans
// les migrations *.sql.

const bytea = customType<{ data: Buffer; notNull: false; default: false }>({
  dataType() {
    return 'bytea';
  },
});

export const documents = pgTable('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  type: documentType('type').notNull().default('autre'),
  title: text('title').notNull(),
  scopeId: uuid('scope_id').references(() => scopes.id),
  processId: uuid('process_id').references(() => processes.id, { onDelete: 'set null' }),
  ownerUserId: uuid('owner_user_id').references(() => users.id),
  reviewDue: date('review_due'),
  acknowledgementRequired: boolean('acknowledgement_required').notNull().default(false),
  classification: text('classification').notNull().default('interne'),
  allowedUserIds: uuid('allowed_user_ids').array().notNull().default([]),
  styleConfig: jsonb('style_config').notNull().default({}),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    semver: text('semver').notNull(),
    fileRef: text('file_ref'),
    fileName: text('file_name'),
    content: bytea('content'),
    body: text('body'),
    changeNote: text('change_note'),
    styleConfig: jsonb('style_config').notNull().default({}),
    bodySha256: text('body_sha256'),
    status: documentVersionStatus('status').notNull().default('brouillon'),
    createdBy: uuid('created_by').references(() => users.id),
    submittedBy: uuid('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalComment: text('approval_comment'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('document_versions_doc_semver_unique').on(t.documentId, t.semver)],
);

export const documentRequirements = pgTable(
  'document_requirements',
  {
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    requirementId: uuid('requirement_id')
      .notNull()
      .references(() => requirements.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.requirementId] })],
);

// Accusés de lecture d'une version publiée (insertion seule : une preuve).
export const documentAcknowledgements = pgTable(
  'document_acknowledgements',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    versionId: uuid('version_id')
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.versionId, t.userId] })],
);
