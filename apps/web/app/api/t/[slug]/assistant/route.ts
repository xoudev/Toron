import {
  addAiMessage,
  createAiConversation,
  deleteAiConversation,
  getAiConfig,
  listAiConversations,
  listAiMessages,
  touchAiConversation,
  withTenant,
  writeAuditEntry,
} from '@toron/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { appDb } from '@/lib/db';
import { readJsonBody } from '@/lib/json-body';
import { probeLocalAiServer } from '@/lib/local-ai';
import { checkRateLimit } from '@/lib/rate-limit';
import { getTenantContext } from '@/lib/tenant-context-cache';
import { collectTenantRagContext, generateToriAnswer } from '@/lib/toron-rag';

export const dynamic = 'force-dynamic';

const PostPromptSchema = z.object({
  prompt: z.string().trim().min(1, 'Question requise.').max(2000, 'Question trop longue (2000 caractères max).'),
  conversationId: z.string().uuid().optional().nullable(),
  currentRoute: z.string().max(300).optional(),
  locale: z.enum(['fr', 'en']).optional(),
});

const UuidSchema = z.string().uuid();

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

/** Par compte : une réponse occupe le modèle local, partagé par toute l'instance. */
const PROMPTS_PER_MINUTE = 20;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict === 'non_connecte') {
    return NextResponse.json({ error: 'Authentification requise.' }, { status: 401, headers: NO_STORE_HEADERS });
  }
  if (ctx.verdict !== 'autorise') {
    return NextResponse.json({ error: 'Accès refusé.' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const reqUrl = new URL(req.url);
  const requestedConvRaw = reqUrl.searchParams.get('conversationId');
  const requestedConvId = requestedConvRaw && UuidSchema.safeParse(requestedConvRaw).success ? requestedConvRaw : null;

  const state = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const config = await getAiConfig(tx);
    const conversations = await listAiConversations(tx, ctx.userId);
    const activeConversationId =
      requestedConvId && conversations.some((c) => c.id === requestedConvId)
        ? requestedConvId
        : (conversations[0]?.id ?? null);
    const messages = activeConversationId ? await listAiMessages(tx, activeConversationId) : [];
    return { config, conversations, activeConversationId, messages };
  });

  const probe =
    state.config.enabled && state.config.provider !== 'extractive'
      ? await probeLocalAiServer(state.config.endpointUrl)
      : { reachable: false, models: [] as string[] };

  return NextResponse.json(
    {
      config: {
        enabled: state.config.enabled,
        provider: state.config.provider,
        model: state.config.model,
      },
      probe,
      conversations: state.conversations,
      activeConversationId: state.activeConversationId,
      messages: state.messages,
    },
    { headers: NO_STORE_HEADERS },
  );
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict === 'non_connecte') {
    return NextResponse.json({ error: 'Authentification requise.' }, { status: 401, headers: NO_STORE_HEADERS });
  }
  if (ctx.verdict !== 'autorise') {
    return NextResponse.json({ error: 'Accès refusé.' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const quota = checkRateLimit(`assistant:${ctx.userId}`, PROMPTS_PER_MINUTE);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: `Trop de questions en peu de temps. Réessayez dans ${quota.retryAfterSeconds} s.` },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(quota.retryAfterSeconds) } },
    );
  }

  const body = await readJsonBody(req, 64 * 1024);
  if (!body.ok) {
    return NextResponse.json({ error: 'Corps JSON invalide.' }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const parsed = PostPromptSchema.safeParse(body.value);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? 'Paramètres invalides.';
    return NextResponse.json({ error: firstIssue }, { status: 400, headers: NO_STORE_HEADERS });
  }

  // Phase 1 : lecture rapide dans la transaction RLS (libère la connexion avant l'appel LLM)
  const prepared = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const config = await getAiConfig(tx);
    if (!config.enabled) {
      return { disabled: true as const };
    }
    const existingConvs = await listAiConversations(tx, ctx.userId);
    const validConvId =
      parsed.data.conversationId && existingConvs.some((c) => c.id === parsed.data.conversationId)
        ? parsed.data.conversationId
        : null;
    const history = validConvId ? await listAiMessages(tx, validConvId) : [];
    const rag = await collectTenantRagContext(tx, {
      slug,
      tenantName: ctx.tenantName,
      access: ctx.access,
      userId: ctx.userId,
    });
    return {
      disabled: false as const,
      config,
      validConvId,
      history,
      rag,
    };
  });

  if (prepared.disabled) {
    return NextResponse.json(
      { error: 'L’assistant IA Tori est désactivé dans les paramètres de votre organisation.' },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  // Phase 2 : RAG + inférence locale (Ollama / OpenAI-compat / fallback extractif) hors transaction DB
  const recentHistory = prepared.history
    .slice(-6)
    .map((m) => ({ role: m.role, content: m.content }));

  const answer = await generateToriAnswer({
    config: prepared.config,
    query: parsed.data.prompt,
    corpus: prepared.rag.corpus,
    snapshot: prepared.rag.snapshot,
    history: recentHistory,
    currentRoute: parsed.data.currentRoute,
    locale: parsed.data.locale ?? 'fr',
  });

  // Phase 3 : persistance conversation + messages + journal d'audit (métadonnées uniquement)
  const persisted = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    let conversationId = prepared.validConvId;
    if (conversationId) {
      const ok = await touchAiConversation(tx, conversationId, ctx.userId);
      if (!ok) {
        conversationId = await createAiConversation(tx, ctx.tenantId, ctx.userId, parsed.data.prompt);
      }
    } else {
      conversationId = await createAiConversation(tx, ctx.tenantId, ctx.userId, parsed.data.prompt);
    }

    await addAiMessage(tx, {
      tenantId: ctx.tenantId,
      conversationId,
      role: 'user',
      content: parsed.data.prompt,
    });

    const assistantMessageId = await addAiMessage(tx, {
      tenantId: ctx.tenantId,
      conversationId,
      role: 'assistant',
      content: answer.reply,
      citations: answer.citations,
      engineUsed: answer.engineUsed,
    });

    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'ai.query',
      objectType: 'ai_conversation',
      objectId: conversationId,
      after: {
        promptLength: parsed.data.prompt.length,
        engineUsed: answer.engineUsed,
        citationCount: answer.citations.length,
        latencyMs: answer.latencyMs,
      },
    });

    return { conversationId, assistantMessageId };
  });

  return NextResponse.json(
    {
      conversationId: persisted.conversationId,
      message: {
        id: persisted.assistantMessageId,
        conversationId: persisted.conversationId,
        role: 'assistant' as const,
        content: answer.reply,
        citations: answer.citations,
        engineUsed: answer.engineUsed,
        createdAt: new Date().toISOString(),
      },
      engineUsed: answer.engineUsed,
      latencyMs: answer.latencyMs,
    },
    { headers: NO_STORE_HEADERS },
  );
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict === 'non_connecte') {
    return NextResponse.json({ error: 'Authentification requise.' }, { status: 401, headers: NO_STORE_HEADERS });
  }
  if (ctx.verdict !== 'autorise') {
    return NextResponse.json({ error: 'Accès refusé.' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const rawId = new URL(req.url).searchParams.get('conversationId') ?? '';
  if (!UuidSchema.safeParse(rawId).success) {
    return NextResponse.json({ error: 'Identifiant de conversation invalide.' }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const deleted = await withTenant(appDb().db, ctx.tenantId, (tx) =>
    deleteAiConversation(tx, rawId, ctx.userId),
  );

  return NextResponse.json({ ok: true, deleted }, { headers: NO_STORE_HEADERS });
}
