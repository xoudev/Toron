'use server';

import { appError, canConfigureOrganisation } from '@toron/core';
import {
  getAiConfig,
  recordAiConfigTest,
  upsertAiConfig,
  withTenant,
  writeAuditEntry,
  type AiProviderKind,
} from '@toron/db';
import { revalidatePath } from 'next/cache';

import { logFailure } from '@/lib/action-guard';
import { appDb } from '@/lib/db';
import { probeLocalAiServer, validateLocalAiEndpoint } from '@/lib/local-ai';
import { getTenantContext } from '@/lib/tenant-context-cache';


const VALID_PROVIDERS: readonly AiProviderKind[] = ['ollama', 'openai_compat', 'extractive'];

export async function saveAiConfigAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, message: 'Droits insuffisants pour configurer l’assistant IA local.' };
  }

  const enabled = formData.get('enabled') === 'on';
  const rawProvider = String(formData.get('provider') ?? 'ollama').trim();
  const provider: AiProviderKind = VALID_PROVIDERS.includes(rawProvider as AiProviderKind)
    ? (rawProvider as AiProviderKind)
    : 'ollama';

  const rawEndpoint = String(formData.get('endpointUrl') ?? 'http://127.0.0.1:11434').trim();
  const model = String(formData.get('model') ?? 'qwen2.5:3b').trim();
  const embeddingModel = String(formData.get('embeddingModel') ?? '').trim().slice(0, 120);
  const rawTemp = Number(formData.get('temperature') ?? 0.2);
  const temperature = Number.isFinite(rawTemp) ? Math.min(1, Math.max(0, rawTemp)) : 0.2;
  const rawChunks = Number(formData.get('maxContextChunks') ?? 6);
  const maxContextChunks = Number.isFinite(rawChunks) ? Math.min(12, Math.max(2, Math.round(rawChunks))) : 6;
  const systemInstructions = String(formData.get('systemInstructions') ?? '').trim().slice(0, 2000);

  let endpointUrl = 'http://127.0.0.1:11434';
  const check = validateLocalAiEndpoint(rawEndpoint || endpointUrl);
  if (check.ok) endpointUrl = check.url;
  // Le mode extractif n'appelle aucun serveur : son adresse ne bloque pas l'enregistrement.
  else if (provider !== 'extractive') return { ok: false, message: check.reason };

  if (provider !== 'extractive' && (model.length < 1 || model.length > 120)) {
    return { ok: false, message: 'Nom du modèle local requis (1 à 120 caractères, ex. qwen2.5:3b).' };
  }

  try {
    await withTenant(appDb().db, ctx.tenantId, async (tx) => {
      await upsertAiConfig(tx, ctx.tenantId, {
        enabled,
        provider,
        endpointUrl,
        model: model || 'qwen2.5:3b',
        embeddingModel,
        temperature,
        maxContextChunks,
        systemInstructions,
      });

      await writeAuditEntry(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId,
        action: 'ai.config_update',
        objectType: 'ai_config',
        objectId: ctx.tenantId,
        after: {
          enabled,
          provider,
          endpointUrl,
          model: model || 'qwen2.5:3b',
          temperature,
          maxContextChunks,
          hasSystemInstructions: systemInstructions.length > 0,
        },
      });
    });

    revalidatePath(`/t/${slug}/parametres`);
    return {
      ok: true,
      message: enabled
        ? 'Configuration IA locale et RAG enregistrée.'
        : 'Configuration enregistrée (assistant Tori désactivé).',
    };
  } catch (err) {
    const error = logFailure(err, appError('ERREUR_INTERNE', 'La configuration IA n’a pas été enregistrée. Réessayez ; si l’erreur persiste, transmettez la référence à votre administrateur.'));
    return { ok: false, message: `${error.message} (réf. ${error.correlationId})` };
  }
}

export async function testAiConnectionAction(
  slug: string,
  endpointOverride?: string,
): Promise<
  | { ok: true; reachable: true; models: string[]; message: string }
  | { ok: false; reachable: false; models: string[]; message: string }
> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canConfigureOrganisation(ctx.access)) {
    return { ok: false, reachable: false, models: [], message: 'Droits insuffisants.' };
  }

  const saved = await withTenant(appDb().db, ctx.tenantId, (tx) => getAiConfig(tx));
  const targetUrl = (endpointOverride?.trim() || saved.endpointUrl || 'http://127.0.0.1:11434').trim();

  const probe = await probeLocalAiServer(targetUrl);

  await withTenant(appDb().db, ctx.tenantId, (tx) =>
    recordAiConfigTest(tx, ctx.tenantId, probe.reachable),
  );
  revalidatePath(`/t/${slug}/parametres`);

  if (!probe.reachable) {
    return {
      ok: false,
      reachable: false,
      models: [],
      message: `Serveur IA local injoignable sur ${targetUrl} (${probe.error ?? 'vérifiez Ollama'}). Tori basculera automatiquement en RAG extractif local.`,
    };
  }

  const count = probe.models.length;
  return {
    ok: true,
    reachable: true,
    models: probe.models,
    message:
      count > 0
        ? `Connexion Ollama réussie (${count} modèle${count > 1 ? 's' : ''} local${count > 1 ? 'aux' : ''} détecté${count > 1 ? 's' : ''}).`
        : 'Connexion réussie, mais aucun modèle n’est encore téléchargé (exécutez ollama pull qwen2.5:3b).',
  };
}
