'use server';

import {
  UAR_DECISIONS,
  UAR_DECISION_LABEL,
  accessLabel,
  canEditModule,
  computeUarProgress,
  parseAccessReviewCsv,
  sha256Hex,
  suggestedValidUntil,
  totpRequired,
  type UarDecision,
} from '@toron/core';
import {
  addAccessReviewItems,
  createAccessReviewCampaign,
  createAction,
  createEvidence,
  decideAccessReviewItem,
  deleteAccessReviewCampaign,
  isTenantMember,
  linkAccessReviewItemAction,
  listAccessReviewCampaigns,
  listAccessReviewItems,
  listCustomRoles,
  listTenantMemberDetails,
  sealAccessReviewCampaign,
  withTenant,
  writeAuditEntry,
  type CustomRoleRow,
  type TenantMemberDetail,
} from '@toron/db';
import { revalidatePath } from 'next/cache';

import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { memberAccess } from '@/lib/member-access';
import { getTenantContext } from '@/lib/tenant-context-cache';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

function slugifyFilenamePart(raw: string): string {
  const clean = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'systeme';
}

function memberToUarItem(m: TenantMemberDetail, customRoles: readonly CustomRoleRow[]) {
  const access = memberAccess(m, customRoles);
  const since = m.memberSince.toISOString().slice(0, 10);
  return {
    accountName: m.name.trim().slice(0, 160) || m.email.slice(0, 160),
    accountEmail: m.email.trim().slice(0, 254) || null,
    privilegeLevel: accessLabel(access),
    isPrivileged: totpRequired(access),
    lastLoginAt: `${m.twoFactorEnabled ? '2FA active' : 'Sans 2FA'} (${since})`.slice(0, 60),
  };
}

function dedupeKey(accountName: string, accountEmail: string | null | undefined): string {
  const email = accountEmail?.trim().toLowerCase();
  if (email) return `email:${email}`;
  return `name:${accountName.trim().toLowerCase()}`;
}

export async function createUarCampaignAction(
  slug: string,
  formData: FormData,
): Promise<
  | { ok: true; campaignId: string; importedCount: number }
  | { ok: false; message: string }
> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants pour créer une campagne de revue.' };
  }

  const title = String(formData.get('title') ?? '').trim();
  const targetSystem = String(formData.get('targetSystem') ?? '').trim();
  const reviewerRaw = String(formData.get('reviewerUserId') ?? '').trim();
  const dueDateRaw = String(formData.get('dueDate') ?? '').trim();
  const importToronMembers =
    formData.get('importToronMembers') === 'on' ||
    formData.get('importToronMembers') === 'true';

  if (title.length < 2 || title.length > 180) {
    return { ok: false, message: 'Indiquez un intitulé de campagne (2 à 180 caractères).' };
  }
  if (targetSystem.length < 2 || targetSystem.length > 140) {
    return { ok: false, message: 'Indiquez le système ou périmètre cible (2 à 140 caractères).' };
  }
  if (dueDateRaw && !ISO_DATE_RE.test(dueDateRaw)) {
    return { ok: false, message: 'Format de date d’échéance invalide.' };
  }
  const dueDate = dueDateRaw || null;

  const result = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    let reviewerUserId: string | null = null;
    if (reviewerRaw) {
      const valid = await isTenantMember(tx, reviewerRaw);
      if (valid) reviewerUserId = reviewerRaw;
    }

    const campaignId = await createAccessReviewCampaign(tx, {
      tenantId: ctx.tenantId,
      title,
      targetSystem,
      reviewerUserId,
      dueDate,
      createdBy: ctx.userId,
    });

    let importedCount = 0;
    if (importToronMembers) {
      const details = await listTenantMemberDetails(tx);
      const customRoles = await listCustomRoles(tx);
      if (details.length > 0) {
        importedCount = await addAccessReviewItems(tx, {
          tenantId: ctx.tenantId,
          campaignId,
          items: details.map((m) => memberToUarItem(m, customRoles)),
        });
      }
    }

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'uar.campaign_created',
      objectType: 'access_review_campaign',
      objectId: campaignId,
      after: {
        title,
        targetSystem,
        reviewerUserId,
        dueDate,
        importedCount,
      },
    });

    return { campaignId, importedCount };
  });

  revalidatePath(`/t/${slug}/revues-acces`);
  return { ok: true, campaignId: result.campaignId, importedCount: result.importedCount };
}

export async function importToronMembersToUarAction(
  slug: string,
  campaignId: string,
): Promise<
  | { ok: true; added: number; skipped: number }
  | { ok: false; message: string }
> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const outcome = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const campaigns = await listAccessReviewCampaigns(tx);
    const campaign = campaigns.find((c) => c.id === campaignId);
    if (!campaign) return { ok: false as const, message: 'Campagne introuvable.' };
    if (campaign.status === 'cloturee') {
      return { ok: false as const, message: 'Campagne déjà clôturée et scellée.' };
    }

    const [existing, details, customRoles] = await Promise.all([
      listAccessReviewItems(tx, campaignId),
      listTenantMemberDetails(tx),
      listCustomRoles(tx),
    ]);

    const seen = new Set(existing.map((i) => dedupeKey(i.accountName, i.accountEmail)));
    const toInsert = details
      .map((m) => memberToUarItem(m, customRoles))
      .filter((it) => {
        const key = dedupeKey(it.accountName, it.accountEmail);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

    const added = await addAccessReviewItems(tx, {
      tenantId: ctx.tenantId,
      campaignId,
      items: toInsert,
    });

    if (added > 0) {
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'uar.members_imported',
        objectType: 'access_review_campaign',
        objectId: campaignId,
        after: { added, totalMembers: details.length },
      });
    }

    return { ok: true as const, added, skipped: details.length - added };
  });

  if (!outcome.ok) return outcome;
  revalidatePath(`/t/${slug}/revues-acces`);
  return outcome;
}

export async function importCsvToUarAction(
  slug: string,
  campaignId: string,
  rawCsv: string,
): Promise<
  | { ok: true; added: number; skipped: number }
  | { ok: false; message: string }
> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const parsed = parseAccessReviewCsv(rawCsv);
  if (parsed.length === 0) {
    return {
      ok: false,
      message:
        'Aucun compte valide détecté. Format attendu : nom;email;role;privilegie;derniere_connexion',
    };
  }

  const outcome = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const campaigns = await listAccessReviewCampaigns(tx);
    const campaign = campaigns.find((c) => c.id === campaignId);
    if (!campaign) return { ok: false as const, message: 'Campagne introuvable.' };
    if (campaign.status === 'cloturee') {
      return { ok: false as const, message: 'Campagne déjà clôturée et scellée.' };
    }

    const existing = await listAccessReviewItems(tx, campaignId);
    const seen = new Set(existing.map((i) => dedupeKey(i.accountName, i.accountEmail)));
    const toInsert = parsed.filter((it) => {
      const key = dedupeKey(it.accountName, it.accountEmail);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const added = await addAccessReviewItems(tx, {
      tenantId: ctx.tenantId,
      campaignId,
      items: toInsert,
    });

    if (added > 0) {
      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'uar.csv_imported',
        objectType: 'access_review_campaign',
        objectId: campaignId,
        after: { added, parsedCount: parsed.length },
      });
    }

    return { ok: true as const, added, skipped: parsed.length - added };
  });

  if (!outcome.ok) return outcome;
  revalidatePath(`/t/${slug}/revues-acces`);
  return outcome;
}

export async function addManualUarAccountAction(
  slug: string,
  campaignId: string,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const accountName = String(formData.get('accountName') ?? '').trim();
  const accountEmailRaw = String(formData.get('accountEmail') ?? '').trim();
  const privilegeLevel =
    String(formData.get('privilegeLevel') ?? '').trim().slice(0, 120) || 'Utilisateur';
  const isPrivileged =
    formData.get('isPrivileged') === 'on' || formData.get('isPrivileged') === 'true';
  const lastLoginAtRaw = String(formData.get('lastLoginAt') ?? '').trim();

  if (accountName.length < 1 || accountName.length > 160) {
    return { ok: false, message: 'Indiquez le nom du compte (1 à 160 caractères).' };
  }
  if (accountEmailRaw && (!accountEmailRaw.includes('@') || accountEmailRaw.length > 254)) {
    return { ok: false, message: 'Adresse e-mail invalide.' };
  }

  const outcome = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const campaigns = await listAccessReviewCampaigns(tx);
    const campaign = campaigns.find((c) => c.id === campaignId);
    if (!campaign) return { ok: false as const, message: 'Campagne introuvable.' };
    if (campaign.status === 'cloturee') {
      return { ok: false as const, message: 'Campagne déjà clôturée et scellée.' };
    }

    await addAccessReviewItems(tx, {
      tenantId: ctx.tenantId,
      campaignId,
      items: [
        {
          accountName,
          accountEmail: accountEmailRaw || null,
          privilegeLevel,
          isPrivileged,
          lastLoginAt: lastLoginAtRaw ? lastLoginAtRaw.slice(0, 60) : null,
        },
      ],
    });

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'uar.item_added',
      objectType: 'access_review_campaign',
      objectId: campaignId,
      after: { accountName, accountEmail: accountEmailRaw || null, privilegeLevel, isPrivileged },
    });

    return { ok: true as const };
  });

  if (!outcome.ok) return outcome;
  revalidatePath(`/t/${slug}/revues-acces`);
  return { ok: true };
}

export async function decideUarItemAction(
  slug: string,
  itemId: string,
  decision: UarDecision,
  justification?: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  if (!(UAR_DECISIONS as readonly string[]).includes(decision)) {
    return { ok: false, message: 'Décision de revue non reconnue.' };
  }

  const cleanJustification = justification ? justification.trim().slice(0, 600) : null;

  const outcome = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const [items, campaigns] = await Promise.all([
      listAccessReviewItems(tx),
      listAccessReviewCampaigns(tx),
    ]);
    const item = items.find((i) => i.id === itemId);
    if (!item) return { ok: false as const, message: 'Compte introuvable.' };

    const campaign = campaigns.find((c) => c.id === item.campaignId);
    if (!campaign || campaign.status === 'cloturee') {
      return { ok: false as const, message: 'Impossible de modifier une campagne scellée.' };
    }

    const updated = await decideAccessReviewItem(tx, {
      itemId,
      decision,
      justification: cleanJustification,
      decidedBy: ctx.userId,
    });
    if (!updated) return { ok: false as const, message: 'Compte introuvable.' };

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'uar.item_decided',
      objectType: 'access_review_item',
      objectId: itemId,
      after: {
        campaignId: item.campaignId,
        accountName: item.accountName,
        decision,
        justification: cleanJustification,
      },
    });

    return { ok: true as const };
  });

  if (!outcome.ok) return outcome;
  revalidatePath(`/t/${slug}/revues-acces`);
  return { ok: true };
}

export async function createActionFromUarItemAction(
  slug: string,
  itemId: string,
): Promise<{ ok: true; actionId: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const outcome = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const [items, campaigns] = await Promise.all([
      listAccessReviewItems(tx),
      listAccessReviewCampaigns(tx),
    ]);
    const item = items.find((i) => i.id === itemId);
    if (!item) return { ok: false as const, message: 'Compte introuvable.' };
    if (item.decision !== 'revoquer' && item.decision !== 'reduire') {
      return {
        ok: false as const,
        message: 'Créez une action corrective uniquement pour un accès à réduire ou à révoquer.',
      };
    }
    if (item.linkedActionId) {
      return { ok: false as const, message: 'Une action corrective est déjà rattachée à ce compte.' };
    }

    const campaign = campaigns.find((c) => c.id === item.campaignId);
    if (!campaign) return { ok: false as const, message: 'Campagne associée introuvable.' };

    const verb = item.decision === 'revoquer' ? 'Révoquer accès' : 'Réduire privilèges';
    const title = `${verb} : ${item.accountName} (${campaign.targetSystem})`.slice(0, 200);
    const descriptionParts = [
      `Action P1 issue de la revue d’accès « ${campaign.title} » (ISO 27001 A.5.18 / SOC 2 CC6.2).`,
      `Système cible : ${campaign.targetSystem}`,
      `Compte : ${item.accountName}${item.accountEmail ? ` (${item.accountEmail})` : ''}`,
      `Habilitation actuelle : ${item.privilegeLevel}${item.isPrivileged ? ' [Compte à privilèges]' : ''}`,
      `Décision : ${UAR_DECISION_LABEL[item.decision]}`,
      item.justification ? `Justification : ${item.justification}` : null,
    ].filter(Boolean);

    const dueDate = addDaysYmd(todayParis(), 7);
    const actionId = await createAction(tx, {
      tenantId: ctx.tenantId,
      title,
      description: descriptionParts.join('\n'),
      originType: 'control',
      originId: item.id,
      ownerUserId: campaign.reviewerUserId ?? ctx.userId,
      dueDate,
      priority: 'p1',
    });

    await linkAccessReviewItemAction(tx, item.id, actionId);

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'uar.action_created',
      objectType: 'access_review_item',
      objectId: item.id,
      after: {
        campaignId: campaign.id,
        actionId,
        priority: 'p1',
        decision: item.decision,
        dueDate,
      },
    });

    return { ok: true as const, actionId };
  });

  if (!outcome.ok) return outcome;
  revalidatePath(`/t/${slug}/revues-acces`);
  revalidatePath(`/t/${slug}/plan-action`);
  return outcome;
}

export async function sealUarCampaignAction(
  slug: string,
  campaignId: string,
): Promise<
  | { ok: true; evidenceId: string; sha256: string }
  | { ok: false; message: string }
> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants pour clôturer et sceller la campagne.' };
  }

  const outcome = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const campaigns = await listAccessReviewCampaigns(tx);
    const campaign = campaigns.find((c) => c.id === campaignId);
    if (!campaign) return { ok: false as const, message: 'Campagne introuvable.' };
    if (campaign.status === 'cloturee') {
      return { ok: false as const, message: 'Cette campagne est déjà clôturée et scellée.' };
    }

    const items = await listAccessReviewItems(tx, campaignId);
    if (items.length === 0) {
      return {
        ok: false as const,
        message: 'Ajoutez au moins un compte à la campagne avant de la clôturer et sceller.',
      };
    }

    const progress = computeUarProgress(items);
    const today = todayParis();
    const sealedAt = new Date().toISOString();

    const report = {
      schema: 'toron.uar.sealed-report.v1',
      standards: [
        'ISO/IEC 27001:2022 A.5.18',
        'ISO/IEC 27001:2022 A.8.2',
        'SOC 2 CC6.2',
        'NIS 2',
      ],
      tenant: {
        id: ctx.tenantId,
        name: ctx.tenantName,
        slug,
      },
      campaign: {
        id: campaign.id,
        title: campaign.title,
        targetSystem: campaign.targetSystem,
        reviewerName: campaign.reviewerName,
        dueDate: campaign.dueDate,
        createdAt: campaign.createdAt.toISOString(),
        sealedAt,
        sealedBy: {
          userId: ctx.userId,
          name: ctx.userName,
        },
      },
      summary: {
        totalAccounts: progress.total,
        decidedAccounts: progress.decided,
        pendingAccounts: progress.total - progress.decided,
        completionPct: progress.pct,
        maintainedCount: items.filter((i) => i.decision === 'maintenu').length,
        reduceCount: items.filter((i) => i.decision === 'reduire').length,
        revokeCount: items.filter((i) => i.decision === 'revoquer').length,
        privilegedAccountsTotal: items.filter((i) => i.isPrivileged).length,
        privilegedPending: progress.privilegedPending,
        linkedActionsCount: items.filter((i) => Boolean(i.linkedActionId)).length,
      },
      accounts: items.map((i) => ({
        id: i.id,
        accountName: i.accountName,
        accountEmail: i.accountEmail,
        privilegeLevel: i.privilegeLevel,
        isPrivileged: i.isPrivileged,
        lastLoginAt: i.lastLoginAt,
        decision: i.decision,
        decisionLabel: UAR_DECISION_LABEL[i.decision],
        justification: i.justification,
        decidedByName: i.decidedByName,
        decidedAt: i.decidedAt ? i.decidedAt.toISOString() : null,
        linkedActionId: i.linkedActionId,
      })),
    };

    const reportJson = JSON.stringify(report, null, 2);
    const buf = Buffer.from(reportJson, 'utf8');
    const digest = sha256Hex(buf);
    const validUntil = suggestedValidUntil(today, 'trimestrielle');
    const fileName = `revue-acces-${slugifyFilenamePart(campaign.targetSystem)}-${today}.json`;

    const evidenceId = await createEvidence(tx, {
      tenantId: ctx.tenantId,
      title: `Revue d’accès scellée : ${campaign.title} (${today})`.slice(0, 220),
      type: 'rapport',
      fileName,
      content: buf,
      sha256: digest,
      collectedAt: today,
      validUntil,
      recurrence: 'trimestrielle',
      collectorUserId: ctx.userId,
    });

    await sealAccessReviewCampaign(tx, campaignId, evidenceId);

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'uar.campaign_sealed',
      objectType: 'access_review_campaign',
      objectId: campaignId,
      after: {
        evidenceId,
        sha256: digest,
        fileName,
        totalItems: progress.total,
        decidedItems: progress.decided,
        revokeOrReduceCount: progress.revokedOrReduced,
      },
    });

    return { ok: true as const, evidenceId, sha256: digest };
  });

  if (!outcome.ok) return outcome;
  revalidatePath(`/t/${slug}/revues-acces`);
  revalidatePath(`/t/${slug}/preuves`);
  return outcome;
}

export async function deleteUarCampaignAction(
  slug: string,
  campaignId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canEditModule(ctx.access, 'revues_acces')) {
    return { ok: false, message: 'Droits insuffisants pour supprimer une campagne.' };
  }

  const deleted = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const ok = await deleteAccessReviewCampaign(tx, campaignId);
    if (!ok) return false;
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'uar.campaign_deleted',
      objectType: 'access_review_campaign',
      objectId: campaignId,
    });
    return true;
  });

  if (!deleted) return { ok: false, message: 'Campagne introuvable.' };
  revalidatePath(`/t/${slug}/revues-acces`);
  return { ok: true };
}
