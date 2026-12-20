import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { actions } from './actions.ts';
import { assets } from './assets.ts';
import { audits } from './audits.ts';
import { documents } from './documents.ts';
import { membershipRole } from './enums.ts';
import { evidences } from './evidences.ts';
import { processingActivities } from './processing.ts';
import { controls } from './referentiels.ts';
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

export const trustCenterConfigs = pgTable('trust_center_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().unique().references(() => tenants.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  headline: text('headline').notNull().default('Centre de confiance & sécurité'),
  intro: text('intro').notNull().default(''),
  securityEmail: text('security_email'),
  ndaText: text('nda_text').notNull().default(''),
  certifications: jsonb('certifications').notNull().default([]),
  subprocessorsVisible: boolean('subprocessors_visible').notNull().default(true),
  controlsVisible: boolean('controls_visible').notNull().default(true),
  faq: jsonb('faq').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const trustAccessRequests = pgTable('trust_access_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  requesterName: text('requester_name').notNull(),
  requesterEmail: text('requester_email').notNull(),
  company: text('company').notNull(),
  reason: text('reason'),
  ndaAcceptedAt: timestamp('nda_accepted_at', { withTimezone: true }).notNull().defaultNow(),
  ndaSha256: text('nda_sha256').notNull(),
  status: text('status').notNull().default('en_attente'),
  accessTokenHash: text('access_token_hash'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const knowledgeQa = pgTable('knowledge_qa', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  category: text('category').notNull().default('Général'),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  tags: text('tags').array().notNull().default([]),
  linkedControlId: uuid('linked_control_id').references(() => controls.id, { onDelete: 'set null' }),
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  verifiedAt: date('verified_at'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const securityQuestionnaires = pgTable('security_questionnaires', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  clientName: text('client_name').notNull(),
  dueDate: date('due_date'),
  status: text('status').notNull().default('en_cours'),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const questionnaireItems = pgTable('questionnaire_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  questionnaireId: uuid('questionnaire_id').notNull().references(() => securityQuestionnaires.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  section: text('section'),
  question: text('question').notNull(),
  answer: text('answer'),
  sourceLabel: text('source_label'),
  confidence: smallint('confidence'),
  status: text('status').notNull().default('a_repondre'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const complianceConnectors = pgTable('compliance_connectors', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  target: text('target').notNull(),
  secretEnc: text('secret_enc'),
  schedule: text('schedule').notNull().default('weekly'),
  linkedControlId: uuid('linked_control_id').references(() => controls.id, { onDelete: 'set null' }),
  autoEvidence: boolean('auto_evidence').notNull().default(true),
  active: boolean('active').notNull().default(true),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  lastStatus: text('last_status'),
  lastSummary: text('last_summary'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const connectorRuns = pgTable('connector_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  connectorId: uuid('connector_id').notNull().references(() => complianceConnectors.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  summary: text('summary').notNull(),
  checks: jsonb('checks').notNull().default([]),
  driftCount: integer('drift_count').notNull().default(0),
  evidenceId: uuid('evidence_id').references(() => evidences.id, { onDelete: 'set null' }),
  executedAt: timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pbcRequests = pgTable('pbc_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  auditId: uuid('audit_id').references(() => audits.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  dueDate: date('due_date'),
  status: text('status').notNull().default('demandee'),
  evidenceId: uuid('evidence_id').references(() => evidences.id, { onDelete: 'set null' }),
  documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
  responseNote: text('response_note'),
  auditorComment: text('auditor_comment'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const scimTokens = pgTable('scim_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenHash: text('token_hash').notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const customRoles = pgTable('custom_roles', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  permissions: jsonb('permissions').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const objectComments = pgTable('object_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  objectType: text('object_type').notNull(),
  objectId: uuid('object_id').notNull(),
  authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  mentionedUserIds: uuid('mentioned_user_ids').array().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const complianceSnapshots = pgTable('compliance_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  capturedOn: date('captured_on').notNull(),
  compliancePct: smallint('compliance_pct').notNull().default(0),
  controlsActive: integer('controls_active').notNull().default(0),
  risksCritical: integer('risks_critical').notNull().default(0),
  risksHigh: integer('risks_high').notNull().default(0),
  vulnsOpen: integer('vulns_open').notNull().default(0),
  actionsOverdue: integer('actions_overdue').notNull().default(0),
  evidencesFreshPct: smallint('evidences_fresh_pct').notNull().default(0),
  entityBreakdown: jsonb('entity_breakdown').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const questionnaireTemplates = pgTable('questionnaire_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  category: text('category').notNull().default('Sécurité'),
  description: text('description').notNull().default(''),
  questions: jsonb('questions').notNull().default([]),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
