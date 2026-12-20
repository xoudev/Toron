'use server';

import {
  BUILTIN_QUESTIONNAIRE_TEMPLATES,
  canManageControls,
  canReadDocument,
  matchQuestionToSources,
  supplierRequestError,
  type MatchCandidate,
} from '@toron/core';
import {
  createKnowledgeQa,
  createQuestionnaire,
  createQuestionnaireTemplate,
  createSupplierRequest,
  deleteKnowledgeQa,
  deleteQuestionnaire,
  deleteQuestionnaireTemplate,
  getSupplierRef,
  listControls,
  listDocuments,
  listKnowledgeQa,
  listQuestionnaireItems,
  listQuestionnaireTemplates,
  updateQuestionnaireItem,
  withTenant,
  writeAuditEntry,
  type QuestionnaireItemRow,
} from '@toron/db';
import { revalidatePath } from 'next/cache';

import { appDb } from '@/lib/db';
import { env } from '@/lib/env';
import { todayParis } from '@/lib/format';
import { getTenantContext } from '@/lib/tenant-context-cache';

const STARTER_KB = [
  {
    category: 'Chiffrement',
    question: 'Les données clients sont-elles chiffrées au repos et en transit ?',
    answer: 'Oui. Toutes les communications réseau utilisent TLS 1.2/1.3 (HTTPS/HSTS) et les bases de données ainsi que les sauvegardes sont chiffrées au repos en AES-256.',
    tags: ['chiffrement', 'tls', 'aes256', 'donnees'],
  },
  {
    category: 'Authentification',
    question: 'Proposez-vous l’authentification unique (SSO) et le MFA ?',
    answer: 'Oui. L’authentification unique OIDC/SAML (Microsoft Entra ID, Okta, Keycloak, Google Workspace) ainsi que la double authentification TOTP (MFA) sont disponibles et forcées pour les comptes à privilèges.',
    tags: ['sso', 'mfa', 'oidc', '2fa', 'acces'],
  },
  {
    category: 'Sauvegarde & PRA',
    question: 'Quelle est votre politique de sauvegarde et de reprise d’activité (PRA/PCA) ?',
    answer: 'Des sauvegardes chiffrées quotidiennes sont réalisées sur un site géographiquement distinct avec des tests de restauration réguliers consignés dans le registre de continuité.',
    tags: ['backup', 'sauvegarde', 'pra', 'pca', 'rto', 'rpo'],
  },
  {
    category: 'Tests d’intrusion',
    question: 'Réalisez-vous des audits de sécurité et des pentests annuels ?',
    answer: 'Oui. Des tests d’intrusion indépendants et des scans de vulnérabilités continus sont effectués annuellement et suivis dans notre registre de vulnérabilités avec SLA de remédiation.',
    tags: ['pentest', 'vulnerabilite', 'scan', 'audit'],
  },
  {
    category: 'RGPD & Hébergement',
    question: 'Où sont hébergées les données et êtes-vous conforme au RGPD ?',
    answer: 'Les données sont hébergées exclusivement au sein de l’Union européenne. Un registre des traitements (art. 30), un processus AIPD/DPIA et un guichet DSAR (délai 30 jours) sont tenus à jour.',
    tags: ['rgpd', 'gdpr', 'hebergement', 'europe', 'dsar'],
  },
  {
    category: 'Gestion des incidents',
    question: 'Disposez-vous d’une procédure de gestion des incidents et de notification 24 h / 72 h ?',
    answer: 'Oui. Notre processus couvre la détection, la qualification, le confinement et la notification réglementaire (CNIL sous 72 h, ANSSI/CSIRT sous 24 h et 72 h au titre de NIS 2).',
    tags: ['incident', 'nis2', 'cnil', 'notification', 'soc'],
  },
  {
    category: 'Journalisation',
    question: 'Les actions administratives et d’accès sont-elles journalisées de façon immuable ?',
    answer: 'Oui. Chaque action critique est enregistrée dans un journal d’audit chaîné cryptographiquement (SHA-256) protégé contre toute altération ou suppression.',
    tags: ['logs', 'journal', 'audit', 'immuable', 'siem'],
  },
  {
    category: 'Sécurité des tiers',
    question: 'Comment évaluez-vous la sécurité de vos sous-traitants ?',
    answer: 'Chaque sous-traitant critique fait l’objet d’une revue de sécurité avant contractualisation et d’une réévaluation annuelle (clauses DPA/sécurité, attestations ISO/SOC 2).',
    tags: ['fournisseur', 'sous-traitant', 'dpa', 'tiers'],
  },
];

function parseQuestionsText(raw: string): { section: string | null; question: string }[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  const out: { section: string | null; question: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (i === 0 && /^(section|domaine|category|question|id)[;,\t]/i.test(line)) continue;
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : null;
    if (sep) {
      const parts = line.split(sep).map((p) => p.replace(/^"|"$/g, '').trim());
      if (parts.length >= 2 && parts[1]) {
        out.push({ section: parts[0] || null, question: parts[1] });
        continue;
      }
    }
    const clean = line.replace(/^\d+[.)]\s*/, '').replace(/^"|"$/g, '').trim();
    if (clean.length >= 4) out.push({ section: null, question: clean });
  }
  return out.slice(0, 300);
}

export async function createKnowledgeQaAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const category = String(formData.get('category') ?? 'Général').trim() || 'Général';
  const question = String(formData.get('question') ?? '').trim();
  const answer = String(formData.get('answer') ?? '').trim();
  const tagsRaw = String(formData.get('tags') ?? '');
  const tags = tagsRaw.split(/[,;\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (question.length < 5 || answer.length < 5) {
    return { ok: false, message: 'Question et réponse approuvée requises (5 caractères min.).' };
  }
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const id = await createKnowledgeQa(tx, {
      tenantId: ctx.tenantId,
      category,
      question,
      answer,
      tags,
      ownerUserId: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'knowledge_qa.created',
      objectType: 'knowledge_qa',
      objectId: id,
      after: { category, question: question.slice(0, 80) },
    });
  });
  revalidatePath(`/t/${slug}/questionnaires`);
  return { ok: true };
}

export async function seedStarterKnowledgeAction(slug: string): Promise<{ ok: true; added: number } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  let added = 0;
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const existing = await listKnowledgeQa(tx);
    const existingSet = new Set(existing.map((e) => e.question.toLowerCase()));
    for (const item of STARTER_KB) {
      if (existingSet.has(item.question.toLowerCase())) continue;
      await createKnowledgeQa(tx, {
        tenantId: ctx.tenantId,
        category: item.category,
        question: item.question,
        answer: item.answer,
        tags: item.tags,
        ownerUserId: ctx.userId,
      });
      added += 1;
    }
  });
  revalidatePath(`/t/${slug}/questionnaires`);
  return { ok: true, added };
}

export async function deleteKnowledgeQaAction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, (tx) => deleteKnowledgeQa(tx, id));
  revalidatePath(`/t/${slug}/questionnaires`);
  return { ok: true as const };
}

export async function createQuestionnaireAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; id: string; count: number } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const title = String(formData.get('title') ?? '').trim();
  const clientName = String(formData.get('clientName') ?? '').trim();
  const dueDate = String(formData.get('dueDate') ?? '').trim() || null;
  const rawQuestions = String(formData.get('questions') ?? '');
  if (title.length < 3 || clientName.length < 2) {
    return { ok: false, message: 'Titre et nom du client / prospect requis.' };
  }
  const items = parseQuestionsText(rawQuestions);
  if (items.length === 0) {
    return { ok: false, message: 'Importez ou saisissez au moins une question (1 par ligne, ou Section;Question).' };
  }

  const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const qid = await createQuestionnaire(tx, {
      tenantId: ctx.tenantId,
      title,
      clientName,
      dueDate,
      ownerId: ctx.userId,
      items,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'questionnaire.created',
      objectType: 'security_questionnaire',
      objectId: qid,
      after: { title, clientName, itemCount: items.length },
    });
    return qid;
  });

  revalidatePath(`/t/${slug}/questionnaires`);
  return { ok: true, id, count: items.length };
}

export async function loadQuestionnaireItemsAction(
  slug: string,
  questionnaireId: string,
): Promise<QuestionnaireItemRow[]> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') return [];
  return withTenant(appDb().db, ctx.tenantId, (tx) => listQuestionnaireItems(tx, questionnaireId));
}

export async function autoFillQuestionnaireAction(
  slug: string,
  questionnaireId: string,
): Promise<{ ok: true; matched: number; items: QuestionnaireItemRow[] } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }

  const result = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const [items, kb, controls, docs] = await Promise.all([
      listQuestionnaireItems(tx, questionnaireId),
      listKnowledgeQa(tx),
      listControls(tx),
      listDocuments(tx).then((all) => all.filter((d) => canReadDocument(ctx.role, ctx.userId, d))),
    ]);

    const sources: MatchCandidate[] = [
      ...kb.map((k) => ({
        id: k.id,
        sourceKind: 'kb' as const,
        sourceLabel: `Base de connaissances · ${k.category}`,
        text: `${k.question} ${k.tags.join(' ')}`,
        answer: k.answer,
      })),
      ...controls
        .filter((c) => c.status === 'actif')
        .map((c) => ({
          id: c.id,
          sourceKind: 'controle' as const,
          sourceLabel: 'Contrôle interne actif',
          text: c.title,
          answer: `Contrôle en place et suivi dans le SMSI : ${c.title}.`,
        })),
      ...docs
        .filter((d) => d.latestStatus === 'publie')
        .map((d) => ({
          id: d.id,
          sourceKind: 'document' as const,
          sourceLabel: `Politique publiée · ${d.type.toUpperCase()}`,
          text: d.title,
          answer: `Document maîtrisé et publié : « ${d.title} » (version ${d.latestSemver ?? '1.0'}). Disponible sur demande dans notre centre de confiance.`,
        })),
    ];

    let matched = 0;
    for (const item of items) {
      if (item.status === 'valide') continue;
      const suggestion = matchQuestionToSources(item.question, sources);
      if (suggestion) {
        await updateQuestionnaireItem(tx, {
          itemId: item.id,
          answer: suggestion.answer,
          sourceLabel: suggestion.sourceLabel,
          confidence: suggestion.confidence,
          status: 'suggere',
        });
        matched += 1;
      }
    }

    const refreshed = await listQuestionnaireItems(tx, questionnaireId);
    return { matched, items: refreshed };
  });

  revalidatePath(`/t/${slug}/questionnaires`);
  return { ok: true, ...result };
}

export async function saveQuestionnaireItemAction(
  slug: string,
  input: {
    itemId: string;
    question: string;
    answer: string;
    status: 'a_repondre' | 'suggere' | 'valide';
    saveToKb?: boolean;
    category?: string;
  },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    await updateQuestionnaireItem(tx, {
      itemId: input.itemId,
      answer: input.answer.trim() || null,
      status: input.status,
    });
    if (input.saveToKb && input.answer.trim().length >= 5) {
      await createKnowledgeQa(tx, {
        tenantId: ctx.tenantId,
        category: input.category?.trim() || 'Questionnaires',
        question: input.question,
        answer: input.answer.trim(),
        ownerUserId: ctx.userId,
      });
    }
  });
  revalidatePath(`/t/${slug}/questionnaires`);
  return { ok: true };
}

export async function deleteQuestionnaireAction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, (tx) => deleteQuestionnaire(tx, id));
  revalidatePath(`/t/${slug}/questionnaires`);
  return { ok: true as const };
}

export async function createQuestionnaireTemplateAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; id: string; count: number } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const title = String(formData.get('title') ?? '').trim();
  const category = String(formData.get('category') ?? 'Personnalisé').trim() || 'Personnalisé';
  const description = String(formData.get('description') ?? '').trim();
  const rawQuestions = String(formData.get('questions') ?? '');
  if (title.length < 2) return { ok: false, message: 'Intitulé du modèle requis (2 caractères min).' };
  const parsed = parseQuestionsText(rawQuestions);
  if (parsed.length === 0) return { ok: false, message: 'Ajoutez au moins une question (1 par ligne ou Section;Question).' };
  const questions = parsed.map((q, idx) => ({
    id: `q_${String(idx + 1).padStart(2, '0')}`,
    section: q.section || category,
    label: q.question,
  }));
  const id = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const tid = await createQuestionnaireTemplate(tx, {
      tenantId: ctx.tenantId,
      title,
      category,
      description,
      questions,
      createdBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'questionnaire_template.created',
      objectType: 'questionnaire_template',
      objectId: tid,
      after: { title, category, count: questions.length },
    });
    return tid;
  });
  revalidatePath(`/t/${slug}/questionnaires`);
  revalidatePath(`/t/${slug}/fournisseurs`);
  return { ok: true, id, count: questions.length };
}

export async function deleteQuestionnaireTemplateAction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) return { ok: false as const, message: 'Droits insuffisants.' };
  await withTenant(appDb().db, ctx.tenantId, (tx) => deleteQuestionnaireTemplate(tx, id));
  revalidatePath(`/t/${slug}/questionnaires`);
  revalidatePath(`/t/${slug}/fournisseurs`);
  return { ok: true as const };
}

export async function sendVendorQuestionnaireAction(
  slug: string,
  formData: FormData,
): Promise<{ ok: true; link: string; expiresOn: string } | { ok: false; message: string }> {
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise' || !canManageControls(ctx.role)) {
    return { ok: false, message: 'Droits insuffisants.' };
  }
  const supplierId = String(formData.get('supplierId') ?? '').trim();
  const templateChoice = String(formData.get('templateChoice') ?? 'builtin:securite_classique').trim();
  const contactName = String(formData.get('contactName') ?? '').trim();
  const contactEmail = String(formData.get('contactEmail') ?? '').trim().toLowerCase();
  const dueOn = String(formData.get('dueOn') ?? '').trim();
  const message = String(formData.get('message') ?? '').trim() || null;

  if (!supplierId || contactName.length < 2 || !contactEmail.includes('@') || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
    return { ok: false, message: 'Fournisseur, contact, e-mail et échéance valides sont requis.' };
  }
  const dueErr = supplierRequestError({ dueOn, today: todayParis() });
  if (dueErr) return { ok: false, message: dueErr };

  const created = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    if (!(await getSupplierRef(tx, supplierId))) return null;
    let templateTitle: string | null = null;
    let customQuestions: { id: string; section: string; label: string; help?: string }[] = [];

    if (templateChoice.startsWith('builtin:')) {
      const key = templateChoice.slice('builtin:'.length);
      const found = BUILTIN_QUESTIONNAIRE_TEMPLATES.find((t) => t.key === key);
      if (found) {
        templateTitle = found.title;
        customQuestions = found.questions.map((q) => ({ id: q.id, section: q.section, label: q.label, help: q.help }));
      }
    } else if (templateChoice.startsWith('custom:')) {
      const id = templateChoice.slice('custom:'.length);
      const list = await listQuestionnaireTemplates(tx);
      const found = list.find((t) => t.id === id);
      if (found) {
        templateTitle = found.title;
        customQuestions = found.questions;
      }
    }

    const r = await createSupplierRequest(tx, {
      tenantId: ctx.tenantId,
      supplierId,
      contactName,
      contactEmail,
      message,
      templateTitle,
      customQuestions,
      dueOn,
      requestedBy: ctx.userId,
    });
    await writeAuditEntry(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: 'supplier.request_create',
      objectType: 'supplier_request',
      objectId: r.id,
      after: { supplierId, templateTitle: templateTitle ?? 'Standard', dueOn },
    });
    return r;
  });

  if (!created) return { ok: false, message: 'Fournisseur introuvable.' };
  revalidatePath(`/t/${slug}/questionnaires`);
  revalidatePath(`/t/${slug}/fournisseurs`);
  const base = env().BETTER_AUTH_URL.replace(/\/$/, '');
  return { ok: true, link: `${base}/fournisseur/${created.token}`, expiresOn: created.expiresOn };
}
