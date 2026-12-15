import {
  boolean,
  date,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { actions } from './actions.ts';
import { assets } from './assets.ts';
import { membershipRole } from './enums.ts';
import { processingActivities } from './processing.ts';
import { risks } from './risks.ts';
import { tenants, users } from './tenancy.ts';

export const vulnerabilities = pgTable('vulnerabilities', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  title: text('title').notNull(),
  source: text('source').notNull().default('pentest'),
  campaignName: text('campaign_name'),
  cveId: text('cve_id'),
  cvssScore: numeric('cvss_score', { precision: 3, scale: 1 }),
  severity: text('severity').notNull().default('moyenne'),
  status: text('status').notNull().default('ouverte'),
  detectedAt: date('detected_at').notNull(),
  dueDate: date('due_date'),
  remediatedAt: date('remediated_at'),
  affectedAssetId: uuid('affected_asset_id').references(() => assets.id, { onDelete: 'set null' }),
  linkedRiskId: uuid('linked_risk_id').references(() => risks.id, { onDelete: 'set null' }),
  linkedActionId: uuid('linked_action_id').references(() => actions.id, { onDelete: 'set null' }),
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  description: text('description'),
  remediationNotes: text('remediation_notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const dpiaAssessments = pgTable('dpia_assessments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  processingId: uuid('processing_id').references(() => processingActivities.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  status: text('status').notNull().default('brouillon'),
  necessitySummary: text('necessity_summary'),
  risksSummary: text('risks_summary'),
  mitigationMeasures: text('mitigation_measures'),
  residualRisk: text('residual_risk').notNull().default('modere'),
  dpoOpinion: text('dpo_opinion'),
  reviewerUserId: uuid('reviewer_user_id').references(() => users.id, { onDelete: 'set null' }),
  validatedAt: date('validated_at'),
  nextReviewAt: date('next_review_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const dsarRequests = pgTable('dsar_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  reference: text('reference').notNull(),
  requesterLabel: text('requester_label').notNull(),
  rightType: text('right_type').notNull(),
  receivedAt: date('received_at').notNull(),
  dueAt: date('due_at').notNull(),
  extendedDueAt: date('extended_due_at'),
  status: text('status').notNull().default('recue'),
  identityVerified: boolean('identity_verified').notNull().default(false),
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  responseSummary: text('response_summary'),
  closedAt: date('closed_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const apiKeys = pgTable('api_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: text('name').notNull(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull(),
  scopes: text('scopes').array().notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const webhooks = pgTable('webhooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: text('name').notNull(),
  url: text('url').notNull(),
  secret: text('secret').notNull(),
  events: text('events').array().notNull(),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  webhookId: uuid('webhook_id').notNull().references(() => webhooks.id, { onDelete: 'cascade' }),
  event: text('event').notNull(),
  statusCode: integer('status_code'),
  ok: boolean('ok').notNull().default(false),
  errorMessage: text('error_message'),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }).notNull().defaultNow(),
});

export const tenantSsoConfigs = pgTable('tenant_sso_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().unique().references(() => tenants.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  providerPreset: text('provider_preset').notNull().default('oidc'),
  providerName: text('provider_name').notNull(),
  issuerUrl: text('issuer_url').notNull(),
  clientId: text('client_id').notNull(),
  clientSecretEnc: text('client_secret_enc').notNull(),
  scopes: text('scopes').notNull().default('openid email profile'),
  emailDomains: text('email_domains').array().notNull().default([]),
  jitProvisioning: boolean('jit_provisioning').notNull().default(false),
  defaultRole: membershipRole('default_role').notNull().default('lecteur'),
  enforceSso: boolean('enforce_sso').notNull().default(false),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastTestOk: boolean('last_test_ok'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
