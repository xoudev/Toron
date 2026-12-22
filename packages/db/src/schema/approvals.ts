import type { ApprovalDecisionKind, ApprovalStatus, ApprovalStep, ResolvedStep } from '@toron/core';
import { boolean, jsonb, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { documentType } from './enums.ts';
import { tenants, users } from './tenancy.ts';

// ── Sections 5.6 et 7.1 — Circuits de validation ───────────────────────
// Clés étrangères composées, garde-fous et RLS : migration 0056.

export const approvalCircuits = pgTable('approval_circuits', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  processId: uuid('process_id'),
  documentType: documentType('document_type'),
  steps: jsonb('steps').notNull().$type<ApprovalStep[]>(),
  authorMayApprove: boolean('author_may_approve').notNull().default(false),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const approvalRequests = pgTable('approval_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  versionId: uuid('version_id'),
  processId: uuid('process_id'),
  steps: jsonb('steps').notNull().$type<ResolvedStep[]>(),
  status: text('status').notNull().default('en_cours').$type<ApprovalStatus>(),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});

export const approvalDecisions = pgTable('approval_decisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  requestId: uuid('request_id').notNull().references(() => approvalRequests.id, { onDelete: 'cascade' }),
  stepIndex: smallint('step_index').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  decision: text('decision').notNull().$type<ApprovalDecisionKind>(),
  comment: text('comment'),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
});
