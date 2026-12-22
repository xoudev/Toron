import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { actions } from './actions.ts';
import { evidences } from './evidences.ts';
import { processingActivities } from './processing.ts';
import { suppliers } from './suppliers.ts';
import { tenants, users } from './tenancy.ts';

export const aiConfigs = pgTable('ai_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().unique().references(() => tenants.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(true),
  provider: text('provider').notNull().default('ollama'),
  endpointUrl: text('endpoint_url').notNull().default('http://127.0.0.1:11434'),
  model: text('model').notNull().default('qwen2.5:3b'),
  embeddingModel: text('embedding_model').notNull().default(''),
  temperature: numeric('temperature', { precision: 3, scale: 2 }).notNull().default('0.20'),
  maxContextChunks: smallint('max_context_chunks').notNull().default(6),
  systemInstructions: text('system_instructions').notNull().default(''),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastTestOk: boolean('last_test_ok'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiConversations = pgTable('ai_conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull().default('Nouvelle conversation'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiMessages = pgTable('ai_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  conversationId: uuid('conversation_id').notNull().references(() => aiConversations.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  content: text('content').notNull(),
  citations: jsonb('citations').notNull().default([]),
  engineUsed: text('engine_used'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const accessReviewCampaigns = pgTable('access_review_campaigns', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  targetSystem: text('target_system').notNull(),
  reviewerUserId: uuid('reviewer_user_id').references(() => users.id, { onDelete: 'set null' }),
  dueDate: date('due_date'),
  status: text('status').notNull().default('ouverte'),
  sealedEvidenceId: uuid('sealed_evidence_id').references(() => evidences.id, { onDelete: 'set null' }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const accessReviewItems = pgTable('access_review_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  campaignId: uuid('campaign_id').notNull().references(() => accessReviewCampaigns.id, { onDelete: 'cascade' }),
  accountName: text('account_name').notNull(),
  accountEmail: text('account_email'),
  privilegeLevel: text('privilege_level').notNull().default('Utilisateur'),
  isPrivileged: boolean('is_privileged').notNull().default(false),
  lastLoginAt: text('last_login_at'),
  decision: text('decision').notNull().default('en_attente'),
  justification: text('justification'),
  decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  linkedActionId: uuid('linked_action_id').references(() => actions.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiSystems = pgTable('ai_systems', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  provider: text('provider').notNull().default('Interne'),
  purpose: text('purpose').notNull().default(''),
  domain: text('domain').notNull().default('autre'),
  deploymentRole: text('deployment_role').notNull().default('deployer'),
  riskLevel: text('risk_level').notNull().default('limite'),
  usesPersonalData: boolean('uses_personal_data').notNull().default(false),
  humanOversight: text('human_oversight'),
  transparencyNotice: boolean('transparency_notice').notNull().default(false),
  friaDone: boolean('fria_done').notNull().default(false),
  technicalDocReady: boolean('technical_doc_ready').notNull().default(false),
  status: text('status').notNull().default('en_evaluation'),
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  supplierId: uuid('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
  processingId: uuid('processing_id').references(() => processingActivities.id, { onDelete: 'set null' }),
  nextReviewAt: date('next_review_at'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const automationRules = pgTable('automation_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  triggerKind: text('trigger_kind').notNull(),
  actionKind: text('action_kind').notNull(),
  webhookFormat: text('webhook_format').notNull().default('generic'),
  webhookUrl: text('webhook_url'),
  workflowDefinition: jsonb('workflow_definition').notNull().default({}),
  enabled: boolean('enabled').notNull().default(true),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  runCount: integer('run_count').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const automationRuns = pgTable('automation_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ruleId: uuid('rule_id').notNull().references(() => automationRules.id, { onDelete: 'cascade' }),
  matchedCount: integer('matched_count').notNull().default(0),
  actionsTaken: integer('actions_taken').notNull().default(0),
  status: text('status').notNull().default('ok'),
  summary: text('summary').notNull().default(''),
  executedAt: timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
});

export const automationDeliveries = pgTable('automation_deliveries', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ruleId: uuid('rule_id').notNull().references(() => automationRules.id, { onDelete: 'cascade' }),
  stepKey: text('step_key').notNull(),
  itemId: uuid('item_id').notNull(),
  actionId: uuid('action_id').references(() => actions.id, { onDelete: 'set null' }),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.ruleId, t.stepKey, t.itemId] })]);

export const assetSyncSources = pgTable('asset_sync_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  target: text('target').notNull(),
  secretEnc: text('secret_enc'),
  configJson: jsonb('config_json').notNull().default({}),
  enabled: boolean('enabled').notNull().default(true),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastStatus: text('last_status'),
  lastSummary: text('last_summary'),
  assetsSynced: integer('assets_synced').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ticketIntegrations = pgTable('ticket_integrations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  accountEmail: text('account_email'),
  secretEnc: text('secret_enc'),
  projectKey: text('project_key').notNull(),
  issueType: text('issue_type').notNull().default('Task'),
  defaultLabels: text('default_labels').notNull().default('toron,grc'),
  enabled: boolean('enabled').notNull().default(true),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastTestOk: boolean('last_test_ok'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
