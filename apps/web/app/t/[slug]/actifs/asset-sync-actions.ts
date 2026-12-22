'use server';

import {
  ASSET_SYNC_KINDS,
  ASSET_SYNC_META,
  appError,
  type AssetSyncKind,
  type DiscoveredAsset,
} from '@toron/core';
import {
  createAssetSyncSource,
  deleteAssetSyncSource,
  getAssetSyncSourceRaw,
  recordAssetSyncResult,
  upsertSyncedAssets,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
  normalizeDiscoveryDomain,
  parseIaCContent,
  runAssetDiscovery,
  validateDiscoveryUrl,
  type IaCImportFormat,
} from '@toron/integrations';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { authorizeModule, isActionError, logFailure } from '@/lib/action-guard';
import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { integrationRuntime, outboundPolicy } from '@/lib/integrations';

const KindSchema = z.enum(ASSET_SYNC_KINDS);

const CreateSourceSchema = z.object({
  kind: KindSchema,
  name: z.string().trim().min(2, 'Nom requis (2 caractères minimum)').max(120),
  target: z.string().trim().min(1, 'Cible requise').max(400),
  secret: z.string().max(4000).optional().default(''),
  authHeader: z.string().trim().max(80).optional().default(''),
  baseUrl: z.string().trim().max(300).optional().default(''),
  itemsPath: z.string().trim().max(120).optional().default(''),
  idField: z.string().trim().max(80).optional().default(''),
  nameField: z.string().trim().max(80).optional().default(''),
  categoryField: z.string().trim().max(80).optional().default(''),
  descriptionField: z.string().trim().max(80).optional().default(''),
});

const IaCFormatSchema = z.enum(['docker_compose', 'kubernetes', 'terraform', 'cmdb_json']);

const IAC_DEFAULT_LABEL: Record<IaCImportFormat, string> = {
  docker_compose: 'Docker Compose',
  kubernetes: 'Kubernetes',
  terraform: 'Terraform',
  cmdb_json: 'CMDB JSON',
};

function readField(input: FormData | Record<string, unknown>, key: string): string {
  if (input instanceof FormData) {
    const val = input.get(key);
    return typeof val === 'string' ? val : '';
  }
  const val = input[key];
  return typeof val === 'string' ? val : '';
}

export async function createAssetSyncSourceAction(
  slug: string,
  formData: FormData | Record<string, unknown>,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const auth = await authorizeModule(slug, 'actifs');
  if (isActionError(auth)) return { ok: false, error: auth.message };

  const parsed = CreateSourceSchema.safeParse({
    kind: readField(formData, 'kind'),
    name: readField(formData, 'name'),
    target: readField(formData, 'target'),
    secret: readField(formData, 'secret'),
    authHeader: readField(formData, 'authHeader'),
    baseUrl: readField(formData, 'baseUrl'),
    itemsPath: readField(formData, 'itemsPath'),
    idField: readField(formData, 'idField'),
    nameField: readField(formData, 'nameField'),
    categoryField: readField(formData, 'categoryField'),
    descriptionField: readField(formData, 'descriptionField'),
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Paramètres de connecteur invalides.',
    };
  }

  const data = parsed.data;
  const meta = ASSET_SYNC_META[data.kind];
  if (meta.requiresSecret && !data.secret.trim()) {
    return {
      ok: false,
      error: `${meta.secretLabel ?? 'Un jeton API'} est requis pour ce connecteur.`,
    };
  }

  // Validation prealable anti-SSRF / format selon le type.
  if (data.kind === 'cmdb_rest') {
    const check = validateDiscoveryUrl(data.target, outboundPolicy());
    if (!check.ok) return { ok: false, error: check.reason };
  } else if (data.kind === 'gitlab_projects') {
    if (/^https?:\/\//i.test(data.target)) {
      const check = validateDiscoveryUrl(data.target, outboundPolicy());
      if (!check.ok) return { ok: false, error: check.reason };
    } else if (data.baseUrl) {
      const check = validateDiscoveryUrl(data.baseUrl, outboundPolicy());
      if (!check.ok) return { ok: false, error: check.reason };
    }
  } else if (data.kind === 'ct_subdomains') {
    const norm = normalizeDiscoveryDomain(data.target);
    if (!norm.ok) return { ok: false, error: norm.reason };
  }

  const configJson: Record<string, unknown> = {};
  if (data.authHeader) configJson.authHeader = data.authHeader;
  if (data.baseUrl) configJson.baseUrl = data.baseUrl;
  const mapping: Record<string, string> = {};
  if (data.itemsPath) mapping.itemsPath = data.itemsPath;
  if (data.idField) mapping.idField = data.idField;
  if (data.nameField) mapping.nameField = data.nameField;
  if (data.categoryField) mapping.categoryField = data.categoryField;
  if (data.descriptionField) mapping.descriptionField = data.descriptionField;
  if (Object.keys(mapping).length > 0) configJson.mapping = mapping;

  const secretPlain = data.secret.trim();
  const secretEnc = secretPlain ? encryptIntegrationSecret(secretPlain, env().BETTER_AUTH_SECRET) : null;

  try {
    const id = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const createdId = await createAssetSyncSource(tx, {
        tenantId: auth.tenantId,
        kind: data.kind,
        name: data.name,
        target: data.kind === 'ct_subdomains' ? data.target.trim().toLowerCase() : data.target,
        secretEnc,
        configJson,
        enabled: true,
        createdBy: auth.userId,
      });

      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'asset_sync.source_created',
        objectType: 'asset_sync_source',
        objectId: createdId,
        after: {
          kind: data.kind,
          name: data.name,
          target: data.target,
          hasSecret: Boolean(secretEnc),
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });

      return createdId;
    });

    revalidatePath(`/t/${slug}/actifs`);
    return { ok: true, id };
  } catch (err) {
    const logged = logFailure(
      err,
      appError('ECHEC_CREATION_SYNC', 'Impossible d’enregistrer la source de synchronisation.'),
    );
    return { ok: false, error: logged.message };
  }
}

export async function syncAssetSourceNowAction(
  slug: string,
  sourceId: string,
): Promise<
  | {
      ok: true;
      created: number;
      updated: number;
      skipped: number;
      totalFound: number;
      summary: string;
      warnings: string[];
    }
  | { ok: false; error: string }
> {
  const auth = await authorizeModule(slug, 'actifs');
  if (isActionError(auth)) return { ok: false, error: auth.message };

  const idCheck = z.uuid().safeParse(sourceId);
  if (!idCheck.success) return { ok: false, error: 'Identifiant de source invalide.' };

  try {
    const source = await withTenant(appDb().db, auth.tenantId, (tx) =>
      getAssetSyncSourceRaw(tx, idCheck.data),
    );
    if (!source) {
      return { ok: false, error: 'Source de synchronisation introuvable.' };
    }

    let decryptedSecret: string | null = null;
    if (source.secretEnc) {
      try {
        decryptedSecret = decryptIntegrationSecret(source.secretEnc, env().BETTER_AUTH_SECRET);
      } catch {
        return { ok: false, error: 'Impossible de déchiffrer le secret enregistré pour cette source.' };
      }
    }

    const configJson =
      source.configJson && typeof source.configJson === 'object' && !Array.isArray(source.configJson)
        ? (source.configJson as Record<string, unknown>)
        : {};

    // Execution reseau hors transaction SQL pour ne jamais bloquer Postgres.
    const outcome = await runAssetDiscovery(integrationRuntime(), {
      kind: source.kind as AssetSyncKind,
      target: source.target,
      secret: decryptedSecret,
      configJson,
    });

    if (!outcome.ok) {
      await withTenant(appDb().db, auth.tenantId, async (tx) => {
        await recordAssetSyncResult(tx, source.id, {
          status: 'error',
          summary: outcome.message.slice(0, 500),
          assetsSynced: 0,
        });
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'asset_sync.executed',
          objectType: 'asset_sync_source',
          objectId: source.id,
          after: { kind: source.kind, name: source.name, status: 'error', reason: outcome.message },
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      });
      revalidatePath(`/t/${slug}/actifs`);
      return { ok: false, error: outcome.message };
    }

    const upsertRes = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const stats = await upsertSyncedAssets(tx, auth.tenantId, source.name, outcome.assets);
      const summaryLine = `${outcome.summary} (+${stats.created} créés, ${stats.updated} mis à jour, ${stats.skipped} inchangés)`.slice(
        0,
        500,
      );
      await recordAssetSyncResult(tx, source.id, {
        status: 'ok',
        summary: summaryLine,
        assetsSynced: outcome.assets.length,
      });
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'asset_sync.executed',
        objectType: 'asset_sync_source',
        objectId: source.id,
        after: {
          kind: source.kind,
          name: source.name,
          status: 'ok',
          totalFound: outcome.assets.length,
          ...stats,
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return { stats, summaryLine };
    });

    revalidatePath(`/t/${slug}/actifs`);
    return {
      ok: true,
      created: upsertRes.stats.created,
      updated: upsertRes.stats.updated,
      skipped: upsertRes.stats.skipped,
      totalFound: outcome.assets.length,
      summary: upsertRes.summaryLine,
      warnings: outcome.warnings,
    };
  } catch (err) {
    const logged = logFailure(
      err,
      appError('ECHEC_SYNC_ACTIFS', 'La synchronisation des actifs a échoué : réessayez.'),
    );
    return { ok: false, error: logged.message };
  }
}

export async function deleteAssetSyncSourceAction(
  slug: string,
  sourceId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await authorizeModule(slug, 'actifs');
  if (isActionError(auth)) return { ok: false, error: auth.message };

  const idCheck = z.uuid().safeParse(sourceId);
  if (!idCheck.success) return { ok: false, error: 'Identifiant de source invalide.' };

  try {
    const deleted = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const ok = await deleteAssetSyncSource(tx, idCheck.data);
      if (ok) {
        await writeAuditEntry(tx, {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          action: 'asset_sync.source_deleted',
          objectType: 'asset_sync_source',
          objectId: idCheck.data,
          ip: auth.ip,
          userAgent: auth.userAgent,
        });
      }
      return ok;
    });
    if (!deleted) return { ok: false, error: 'Source introuvable ou déjà supprimée.' };
    revalidatePath(`/t/${slug}/actifs`);
    return { ok: true };
  } catch (err) {
    const logged = logFailure(
      err,
      appError('ECHEC_SUPPRESSION_SYNC', 'Impossible de supprimer cette source.'),
    );
    return { ok: false, error: logged.message };
  }
}

export async function instantIaCImportAction(
  slug: string,
  format: IaCImportFormat,
  rawContent: string,
  sourceLabel?: string,
): Promise<
  | {
      ok: true;
      created: number;
      updated: number;
      skipped: number;
      preview: DiscoveredAsset[];
    }
  | { ok: false; error: string }
> {
  const auth = await authorizeModule(slug, 'actifs');
  if (isActionError(auth)) return { ok: false, error: auth.message };

  const fmtCheck = IaCFormatSchema.safeParse(format);
  if (!fmtCheck.success) return { ok: false, error: 'Format IaC non reconnu.' };

  if (typeof rawContent !== 'string' || rawContent.trim().length === 0) {
    return { ok: false, error: 'Collez un manifeste YAML ou JSON avant d’importer.' };
  }
  if (rawContent.length > 1_000_000) {
    return { ok: false, error: 'Contenu trop volumineux (limite 1 Mo).' };
  }

  const discovered = parseIaCContent(fmtCheck.data, rawContent);
  if (discovered.length === 0) {
    return {
      ok: false,
      error: 'Aucun actif détecté dans ce fichier. Vérifiez le format sélectionné ou chargez un exemple.',
    };
  }

  const label = (sourceLabel?.trim() || IAC_DEFAULT_LABEL[fmtCheck.data]).slice(0, 120);

  try {
    const stats = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const res = await upsertSyncedAssets(tx, auth.tenantId, label, discovered);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'asset_sync.iac_import',
        objectType: 'asset',
        after: {
          format: fmtCheck.data,
          sourceLabel: label,
          totalParsed: discovered.length,
          ...res,
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return res;
    });

    revalidatePath(`/t/${slug}/actifs`);
    return {
      ok: true,
      created: stats.created,
      updated: stats.updated,
      skipped: stats.skipped,
      preview: discovered,
    };
  } catch (err) {
    const logged = logFailure(
      err,
      appError('ECHEC_IMPORT_IAC', 'L’import IaC a échoué : réessayez.'),
    );
    return { ok: false, error: logged.message };
  }
}

export async function instantDomainDiscoveryAction(
  slug: string,
  domain: string,
): Promise<
  | {
      ok: true;
      domain: string;
      created: number;
      updated: number;
      skipped: number;
      totalFound: number;
      summary: string;
      warnings: string[];
      assets: DiscoveredAsset[];
    }
  | { ok: false; error: string }
> {
  const auth = await authorizeModule(slug, 'actifs');
  if (isActionError(auth)) return { ok: false, error: auth.message };

  const norm = normalizeDiscoveryDomain(domain);
  if (!norm.ok) return { ok: false, error: norm.reason };

  try {
    const outcome = await runAssetDiscovery(integrationRuntime(), {
      kind: 'ct_subdomains',
      target: norm.domain,
    });
    if (!outcome.ok) return { ok: false, error: outcome.message };

    const sourceLabel = `CT · ${norm.domain}`;
    const stats = await withTenant(appDb().db, auth.tenantId, async (tx) => {
      const res = await upsertSyncedAssets(tx, auth.tenantId, sourceLabel, outcome.assets);
      await writeAuditEntry(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'asset_sync.domain_discovery',
        objectType: 'asset',
        after: {
          domain: norm.domain,
          totalFound: outcome.assets.length,
          ...res,
        },
        ip: auth.ip,
        userAgent: auth.userAgent,
      });
      return res;
    });

    revalidatePath(`/t/${slug}/actifs`);
    return {
      ok: true,
      domain: norm.domain,
      created: stats.created,
      updated: stats.updated,
      skipped: stats.skipped,
      totalFound: outcome.assets.length,
      summary: outcome.summary,
      warnings: outcome.warnings,
      assets: outcome.assets,
    };
  } catch (err) {
    const logged = logFailure(
      err,
      appError('ECHEC_DECOUVERTE_DOMAINE', 'La découverte de domaine a échoué : réessayez.'),
    );
    return { ok: false, error: logged.message };
  }
}
