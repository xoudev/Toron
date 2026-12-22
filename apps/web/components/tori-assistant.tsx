'use client';

import type { RagCitation } from '@toron/core';
import { usePathname } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { copyToClipboard } from '@/lib/clipboard';

import { ToriMascot, type ToriMood } from './tori-mascot';

interface AssistantConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

interface AssistantMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: RagCitation[];
  engineUsed: string | null;
  createdAt: string;
}

interface AssistantStateResponse {
  config: {
    enabled: boolean;
    provider: 'ollama' | 'openai_compat' | 'extractive';
    model: string;
  };
  probe: {
    reachable: boolean;
    models: string[];
    error?: string;
  };
  conversations: AssistantConversation[];
  activeConversationId: string | null;
  messages: AssistantMessage[];
}

interface QuickPrompt {
  label: string;
  prompt: string;
}

function buildRouteQuickPrompts(pathname: string, tenantName: string, locale: 'fr' | 'en'): QuickPrompt[] {
  const en = locale === 'en';
  if (pathname.includes('/risques') || pathname.includes('/ebios')) {
    return en
      ? [
          { label: 'Critical risks', prompt: 'Which risks are currently critical or high, and what actions are linked?' },
          { label: 'EBIOS RM guide', prompt: 'How do the 5 ANSSI EBIOS RM workshops work in Toron?' },
          { label: 'Posture summary', prompt: `Give me a concise security and compliance posture summary for ${tenantName}.` },
        ]
      : [
          { label: 'Risques critiques', prompt: 'Quels sont nos risques critiques ou élevés actuels et leurs actions associées ?' },
          { label: 'Ateliers EBIOS RM', prompt: 'Comment fonctionnent les 5 ateliers ANSSI EBIOS RM dans Toron ?' },
          { label: 'Synthèse posture', prompt: `Fais-moi un résumé clair de la posture sécurité et conformité de ${tenantName}.` },
        ];
  }
  if (pathname.includes('/documents')) {
    return en
      ? [
          { label: 'PSSI overview', prompt: 'Summarize our PSSI and main security policies accessible to me.' },
          { label: 'Document branding', prompt: 'How do I apply our uniform branding and logo to all documents?' },
          { label: 'Access classification', prompt: 'How does document classification restrict read access in Toron?' },
        ]
      : [
          { label: 'Résumé PSSI', prompt: 'Résume notre PSSI et nos principales politiques sécurité accessibles.' },
          { label: 'Charte uniforme', prompt: 'Comment appliquer notre logo et notre charte uniforme à tous les documents ?' },
          { label: 'Classification RBAC', prompt: 'Comment la classification documentaire contrôle-t-elle l’accès en lecture ?' },
        ];
  }
  if (pathname.includes('/systemes-ia')) {
    return en
      ? [
          { label: 'EU AI Act obligations', prompt: 'Summarize our registered AI systems and their EU AI Act obligations.' },
          { label: 'High-risk checklist', prompt: 'What obligations apply to high-risk AI systems under Annex III?' },
          { label: 'Posture summary', prompt: `Give me a live compliance summary for ${tenantName}.` },
        ]
      : [
          { label: 'Obligations EU AI Act', prompt: 'Résume nos systèmes IA déclarés et les obligations EU AI Act applicables.' },
          { label: 'Haut risque Annexe III', prompt: 'Quelles obligations s’appliquent aux systèmes IA à haut risque ?' },
          { label: 'Synthèse posture', prompt: `Fais-moi un point sur la posture actuelle de ${tenantName}.` },
        ];
  }
  if (pathname.includes('/revues-acces')) {
    return en
      ? [
          { label: 'Open UAR campaigns', prompt: 'What access review campaigns are open and are there privileged accounts pending?' },
          { label: 'ISO A.5.18 seal', prompt: 'How do I seal a completed access review campaign into the evidence vault?' },
          { label: 'Overdue actions', prompt: 'List our overdue remediation actions and priorities.' },
        ]
      : [
          { label: 'Campagnes UAR ouvertes', prompt: 'Quelles campagnes de revue d’accès sont ouvertes et reste-t-il des comptes privilégiés à trancher ?' },
          { label: 'Scellement SHA-256', prompt: 'Comment clôturer et sceller une campagne de revue d’accès dans le coffre de preuves ?' },
          { label: 'Actions en retard', prompt: 'Liste nos actions correctives en retard et leurs priorités.' },
        ];
  }
  if (pathname.includes('/parametres')) {
    return en
      ? [
          { label: 'SSO OIDC setup', prompt: 'How do I configure SSO OIDC (Entra ID, Keycloak, Okta) and SCIM 2.0?' },
          { label: 'Custom roles', prompt: 'How do custom modular roles and 2FA requirements work?' },
          { label: 'Local Ollama AI', prompt: 'How does Tori stay 100% local with Ollama and RBAC document filtering?' },
        ]
      : [
          { label: 'Configurer SSO OIDC', prompt: 'Comment configurer le SSO OIDC (Entra ID, Keycloak, Okta) et SCIM 2.0 ?' },
          { label: 'Rôles modulaires', prompt: 'Comment créer des rôles personnalisés et gérer la matrice de permissions ?' },
          { label: 'IA locale Ollama', prompt: 'Comment fonctionne Tori avec Ollama en local et le respect des classifications ?' },
        ];
  }
  if (pathname.includes('/vulnerabilites') || pathname.includes('/incidents')) {
    return en
      ? [
          { label: 'Critical vulns', prompt: 'Which open critical or high vulnerabilities need immediate remediation?' },
          { label: 'NIS 2 deadlines', prompt: 'Summarize our open incidents and NIS 2 reporting deadlines (24h / 72h / 30d).' },
          { label: 'Overdue actions', prompt: 'Which actions are currently overdue?' },
        ]
      : [
          { label: 'Failles critiques', prompt: 'Quelles vulnérabilités critiques ou élevées sont ouvertes actuellement ?' },
          { label: 'Incidents & NIS 2', prompt: 'Quels incidents sont ouverts et comment fonctionnent les délais NIS 2 (24 h / 72 h / J+30) ?' },
          { label: 'Actions en retard', prompt: 'Quelles sont nos actions prioritaires ou en retard ?' },
        ];
  }
  if (pathname.includes('/fournisseurs') || pathname.includes('/questionnaires')) {
    return en
      ? [
          { label: 'Critical suppliers', prompt: 'Which Tier-1 suppliers need assessment or contract follow-up?' },
          { label: 'Vendor portal link', prompt: 'How do I send a public questionnaire link to a supplier without an account?' },
          { label: 'RFP auto-fill', prompt: 'How does automatic RFP questionnaire pre-fill work with our Knowledge Q&A?' },
        ]
      : [
          { label: 'Fournisseurs T1', prompt: 'Quels fournisseurs critiques T1 nécessitent une évaluation ou un suivi contrat ?' },
          { label: 'Lien fournisseur', prompt: 'Comment envoyer un questionnaire fournisseur par lien public sans compte ?' },
          { label: 'Pré-remplissage RFP', prompt: 'Comment fonctionne le pré-remplissage automatique des questionnaires clients ?' },
        ];
  }
  return en
    ? [
        { label: 'Posture summary', prompt: `Give me a concise live security & compliance posture summary for ${tenantName}.` },
        { label: 'Overdue actions', prompt: 'What are our overdue actions and top risks to address first?' },
        { label: 'PSSI policy', prompt: 'What does our PSSI or security documentation say?' },
        { label: 'EU AI Act', prompt: 'What AI systems are declared and what EU AI Act obligations apply?' },
        { label: 'SSO OIDC setup', prompt: 'How do I configure SSO OIDC and SCIM 2.0 in Toron?' },
      ]
    : [
        { label: 'Résumé de posture', prompt: `Fais-moi un résumé clair de la posture sécurité et conformité de ${tenantName}.` },
        { label: 'Actions en retard', prompt: 'Quelles sont nos actions en retard et nos risques prioritaires à traiter ?' },
        { label: 'Politique PSSI', prompt: 'Que contient notre PSSI ou notre documentation sécurité accessible ?' },
        { label: 'Obligations EU AI Act', prompt: 'Quels systèmes IA sont déclarés et quelles obligations EU AI Act s’appliquent ?' },
        { label: 'Configurer SSO OIDC', prompt: 'Comment configurer le SSO OIDC et SCIM 2.0 dans Toron ?' },
      ];
}

/**
 * Rendu Markdown léger 100 % sûr (React pur, zéro dangerouslySetInnerHTML).
 * Gère titres courts, listes à puces/numérotées, **gras**, *italique*, `code` et badges [REF-001].
 */
function renderInlineTokens(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[A-Z]{2,4}-[A-Z0-9-]{2,10}\]|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={`${keyPrefix}-b-${idx}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(<code key={`${keyPrefix}-c-${idx}`} className="tori-inline-code">{token.slice(1, -1)}</code>);
    } else if (token.startsWith('[') && token.endsWith(']')) {
      nodes.push(<span key={`${keyPrefix}-r-${idx}`} className="tori-ref-tag">{token.slice(1, -1)}</span>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={`${keyPrefix}-i-${idx}`}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(token);
    }
    lastIndex = match.index + token.length;
    idx += 1;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function formatShortHistoryDate(iso: string, en: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (diffDays === 0) return en ? 'Today' : 'Auj.';
  if (diffDays === 1) return en ? 'Yest.' : 'Hier';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return en ? `${mm}/${dd}` : `${dd}/${mm}`;
}

function SafeMarkdownLite({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: { ordered: boolean; text: string }[] = [];
  let blockIdx = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    const ordered = listItems[0]!.ordered;
    const Tag = ordered ? 'ol' : 'ul';
    const items = listItems;
    listItems = [];
    blocks.push(
      <Tag key={`lst-${blockIdx++}`} className={`tori-md-list ${ordered ? 'tori-md-list--ol' : 'tori-md-list--ul'}`}>
        {items.map((it, i) => (
          <li key={`li-${blockIdx}-${i}`}>{renderInlineTokens(it.text, `li-${blockIdx}-${i}`)}</li>
        ))}
      </Tag>,
    );
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    if (/^[-*_]{3,}$/.test(line)) {
      flushList();
      blocks.push(<hr key={`hr-${blockIdx++}`} className="tori-md-hr" />);
      continue;
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      if (listItems.length > 0 && listItems[0]!.ordered) flushList();
      listItems.push({ ordered: false, text: bulletMatch[1]! });
      continue;
    }

    const orderedMatch = /^\d+[.)]\s+(.+)$/.exec(line);
    if (orderedMatch) {
      if (listItems.length > 0 && !listItems[0]!.ordered) flushList();
      listItems.push({ ordered: true, text: orderedMatch[1]! });
      continue;
    }

    flushList();

    const headingMatch = /^#{1,4}\s+(.+)$/.exec(line);
    if (headingMatch) {
      blocks.push(
        <p key={`h-${blockIdx++}`} className="tori-md-heading">
          {renderInlineTokens(headingMatch[1]!, `h-${blockIdx}`)}
        </p>,
      );
      continue;
    }

    blocks.push(
      <p key={`p-${blockIdx++}`} className="tori-md-p">
        {renderInlineTokens(line, `p-${blockIdx}`)}
      </p>,
    );
  }

  flushList();
  return <div className="tori-md">{blocks}</div>;
}

export function ToriAssistant({
  slug,
  tenantName,
  locale,
}: {
  slug: string;
  tenantName: string;
  locale: 'fr' | 'en';
}) {
  const pathname = usePathname() || `/t/${slug}`;
  const en = locale === 'en';

  const [open, setOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [config, setConfig] = useState<AssistantStateResponse['config'] | null>(null);
  const [probe, setProbe] = useState<AssistantStateResponse['probe'] | null>(null);
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [happyPulse, setHappyPulse] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const apiBase = `/api/t/${encodeURIComponent(slug)}/assistant`;

  const fetchState = useCallback(
    async (convId?: string | null) => {
      try {
        const url = convId ? `${apiBase}?conversationId=${encodeURIComponent(convId)}` : apiBase;
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as AssistantStateResponse;
        setConfig(data.config);
        setProbe(data.probe);
        setConversations(data.conversations ?? []);
        setActiveConvId(data.activeConversationId ?? null);
        setMessages(data.messages ?? []);
        setLoaded(true);
      } catch {
        // Garde l'interface stable même en cas de coupure réseau passagère
      }
    },
    [apiBase],
  );

  // Vérification légère initiale (statut activé + moteur)
  useEffect(() => {
    void fetchState();
  }, [fetchState]);

  // Raccourci Alt+I pour ouvrir/fermer Tori, Échap pour fermer
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Focus et rafraîchissement à l'ouverture
  useEffect(() => {
    if (!open) return;
    if (!loaded) void fetchState();
    const timer = window.setTimeout(() => inputRef.current?.focus(), 90);
    return () => window.clearTimeout(timer);
  }, [open, loaded, fetchState]);

  // Défilement automatique vers le bas sur nouveau message
  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending, open]);

  const quickPrompts = useMemo(
    () => buildRouteQuickPrompts(pathname, tenantName, locale),
    [pathname, tenantName, locale],
  );

  const engineStatus = useMemo(() => {
    if (!config) {
      return { label: en ? 'Local Sovereign RAG' : 'RAG Souverain local', liveLlm: false };
    }
    if (config.provider === 'extractive') {
      return { label: en ? 'Local Sovereign RAG' : 'RAG Souverain local', liveLlm: false };
    }
    if (probe?.reachable) {
      const prefix = config.provider === 'openai_compat' ? 'OpenAI local' : 'Ollama';
      return { label: `${prefix} · ${config.model}`, liveLlm: true };
    }
    return { label: en ? 'Local Sovereign RAG' : 'RAG Souverain local', liveLlm: false };
  }, [config, probe, en]);

  const mascotMood: ToriMood = sending ? 'thinking' : happyPulse ? 'happy' : 'idle';

  // Masque le lanceur si l'administrateur a désactivé Tori pour le tenant
  if (config && !config.enabled) {
    return null;
  }

  async function sendPrompt(textOverride?: string) {
    const prompt = (textOverride ?? draft).trim();
    if (!prompt || sending) return;

    setError(null);
    setShowHistory(false);
    if (!textOverride) setDraft('');
    setSending(true);

    const optimisticUserMsg: AssistantMessage = {
      id: `tmp-${Date.now()}`,
      conversationId: activeConvId ?? 'pending',
      role: 'user',
      content: prompt,
      citations: [],
      engineUsed: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await fetch(apiBase, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          conversationId: activeConvId,
          currentRoute: pathname,
          locale,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        conversationId?: string;
        message?: AssistantMessage;
      };
      if (!res.ok || !data.message) {
        setError(data.error ?? (en ? 'Unable to reach Tori.' : 'Impossible d’obtenir une réponse de Tori.'));
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
        if (!textOverride) setDraft(prompt);
        return;
      }

      const convId = data.conversationId ?? activeConvId;
      setActiveConvId(convId ?? null);
      setMessages((prev) => [...prev, data.message!]);
      setHappyPulse(true);
      window.setTimeout(() => setHappyPulse(false), 2200);

      // Met à jour la liste d'historique sans perturber le flux courant
      if (convId) {
        setConversations((prev) => {
          const exists = prev.find((c) => c.id === convId);
          const nowIso = new Date().toISOString();
          if (exists) {
            return [
              { ...exists, updatedAt: nowIso },
              ...prev.filter((c) => c.id !== convId),
            ];
          }
          return [
            { id: convId, title: prompt.slice(0, 80), createdAt: nowIso, updatedAt: nowIso },
            ...prev,
          ];
        });
      }
    } catch {
      setError(en ? 'Network error while contacting Tori.' : 'Erreur réseau lors de l’appel à Tori.');
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      if (!textOverride) setDraft(prompt);
    } finally {
      setSending(false);
      window.setTimeout(() => inputRef.current?.focus(), 50);
    }
  }

  function startNewChat() {
    setActiveConvId(null);
    setMessages([]);
    setShowHistory(false);
    setError(null);
    window.setTimeout(() => inputRef.current?.focus(), 40);
  }

  async function selectConversation(id: string) {
    setShowHistory(false);
    setError(null);
    await fetchState(id);
  }

  async function handleDeleteConversation(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      const res = await fetch(`${apiBase}?conversationId=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) return;
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvId === id) {
        setActiveConvId(null);
        setMessages([]);
      }
    } catch {
      // ignore
    }
  }

  async function handleCopy(id: string, content: string) {
    const ok = await copyToClipboard(content);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    }
  }

  function onComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendPrompt();
    }
  }

  return (
    <>
      {/* Bouton flottant lanceur en bas à droite */}
      <button
        type="button"
        className={`tori-launcher ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="tori-copilot-drawer"
        aria-label={en ? 'Open Tori local AI copilot (Alt+I)' : 'Ouvrir Tori, assistant IA local (Alt+I)'}
        title={en ? 'Tori · Local AI Copilot (Alt+I)' : 'Tori · Assistant IA local (Alt+I)'}
      >
        <span className="tori-launcher-avatar">
          <ToriMascot size={32} mood={sending ? 'thinking' : 'idle'} />
        </span>
        <span className="tori-launcher-label">
          <strong>Tori</strong>
          <small>{en ? 'Local AI' : 'IA locale'}</small>
        </span>
        <kbd className="tori-launcher-kbd">Alt+I</kbd>
      </button>

      {/* Volet latéral Copilot */}
      {open ? (
        <div
          className="tori-scrim"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <aside
            id="tori-copilot-drawer"
            className="tori-drawer"
            role="dialog"
            aria-modal="false"
            aria-label={en ? 'Tori Local AI Copilot' : 'Assistant IA local Tori'}
          >
            {/* En-tête */}
            <header className="tori-header">
              <div className="tori-header-id">
                <span className="tori-header-avatar">
                  <ToriMascot size={34} mood={mascotMood} />
                </span>
                <div className="tori-header-meta">
                  <div className="tori-header-title-row">
                    <h2>Tori</h2>
                    <span className={`tori-engine-pill ${engineStatus.liveLlm ? 'is-live' : ''}`}>
                      <span className="tori-engine-dot" aria-hidden="true" />
                      {engineStatus.label}
                    </span>
                  </div>
                  <p className="tori-header-sub">
                    {en ? `Sovereign GRC copilot · ${tenantName}` : `Copilote GRC souverain · ${tenantName}`}
                  </p>
                </div>
              </div>

              <div className="tori-header-actions">
                <button
                  type="button"
                  className="tori-icon-btn"
                  onClick={startNewChat}
                  title={en ? 'New conversation' : 'Nouvelle conversation'}
                  aria-label={en ? 'New conversation' : 'Nouvelle conversation'}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`tori-icon-btn ${showHistory ? 'is-active' : ''}`}
                  onClick={() => setShowHistory((v) => !v)}
                  title={en ? 'Conversation history' : 'Historique des conversations'}
                  aria-label={en ? 'Conversation history' : 'Historique des conversations'}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7.5v5l3.2 1.8" />
                  </svg>
                </button>
                <a
                  className="tori-icon-btn"
                  href={`/t/${slug}/parametres?section=ia`}
                  title={en ? 'Local AI & RAG settings' : 'Paramètres IA locale & RAG'}
                  aria-label={en ? 'Local AI & RAG settings' : 'Paramètres IA locale & RAG'}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
                  </svg>
                </a>
                <button
                  type="button"
                  className="tori-icon-btn"
                  onClick={() => setOpen(false)}
                  title={en ? 'Close (Esc)' : 'Fermer (Échap)'}
                  aria-label={en ? 'Close' : 'Fermer'}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
            </header>

            {/* Tiroir d'historique interne */}
            {showHistory ? (
              <div className="tori-history">
                <div className="tori-history-head">
                  <span className="tori-history-head-label">
                    {en ? 'Recent conversations' : 'Conversations récentes'}
                    <span className="tori-history-count">{conversations.length}</span>
                  </span>
                  <button type="button" className="tori-link-btn" onClick={startNewChat}>
                    {en ? '+ New' : '+ Nouvelle'}
                  </button>
                </div>
                {conversations.length === 0 ? (
                  <p className="tori-history-empty">
                    {en ? 'No saved conversations yet.' : 'Aucune conversation enregistrée pour le moment.'}
                  </p>
                ) : (
                  <ul className="tori-history-list">
                    {conversations.map((c) => (
                      <li key={c.id} className={c.id === activeConvId ? 'is-active' : ''}>
                        <button
                          type="button"
                          className="tori-history-item"
                          onClick={() => void selectConversation(c.id)}
                          title={c.title}
                        >
                          <svg
                            className="tori-history-ico"
                            viewBox="0 0 24 24"
                            width="13"
                            height="13"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.9"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />
                          </svg>
                          <span className="tori-history-title">{c.title}</span>
                          <small className="tori-history-date">{formatShortHistoryDate(c.updatedAt, en)}</small>
                        </button>
                        <button
                          type="button"
                          className="tori-history-del"
                          onClick={(e) => void handleDeleteConversation(c.id, e)}
                          title={en ? 'Delete conversation' : 'Supprimer cette conversation'}
                          aria-label={en ? 'Delete conversation' : 'Supprimer'}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            width="13"
                            height="13"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.9"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M3 6h18" />
                            <path d="M8 6V4h8v2" />
                            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                          </svg>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {/* Zone de messages */}
            <div ref={scrollRef} className="tori-messages">
              {messages.length === 0 ? (
                <div className="tori-welcome">
                  <div className="tori-welcome-mascot">
                    <ToriMascot size={62} mood="happy" />
                  </div>
                  <h3>{en ? 'Hello, I am Tori' : 'Bonjour, je suis Tori'}</h3>
                  <p>
                    {en
                      ? `I answer questions on ${tenantName} live GRC posture, your authorized documents, and Toron workflows, 100% locally with zero cloud transfer.`
                      : `J’interroge la posture temps réel de ${tenantName}, vos documents autorisés et la documentation Toron, 100 % en local sans aucune fuite vers le cloud.`}
                  </p>
                  <div className="tori-chips" aria-label={en ? 'Suggested questions' : 'Suggestions rapides'}>
                    {quickPrompts.map((qp) => (
                      <button
                        key={qp.label}
                        type="button"
                        className="tori-chip"
                        disabled={sending}
                        onClick={() => void sendPrompt(qp.prompt)}
                      >
                        {qp.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((m) => (
                    <article
                      key={m.id}
                      className={`tori-msg ${m.role === 'user' ? 'tori-msg--user' : 'tori-msg--assistant'}`}
                    >
                      {m.role === 'assistant' ? (
                        <div className="tori-msg-avatar" aria-hidden="true">
                          <ToriMascot size={24} mood="idle" animated={false} />
                        </div>
                      ) : null}
                      <div className="tori-msg-body">
                        {m.role === 'assistant' ? (
                          <SafeMarkdownLite content={m.content} />
                        ) : (
                          <p className="tori-user-text">{m.content}</p>
                        )}

                        {m.role === 'assistant' && m.citations.length > 0 ? (
                          <div className="tori-citations" aria-label={en ? 'Cited sources' : 'Sources citées'}>
                            {m.citations.map((cit) => (
                              <a
                                key={`${cit.refCode}-${cit.href}`}
                                href={cit.href}
                                className="tori-citation-pill"
                                title={cit.excerpt}
                              >
                                <span className="tori-citation-code">{cit.refCode}</span>
                                <span className="tori-citation-title">{cit.title}</span>
                              </a>
                            ))}
                          </div>
                        ) : null}

                        {m.role === 'assistant' ? (
                          <div className="tori-msg-foot">
                            {m.engineUsed ? <span className="tori-msg-engine">{m.engineUsed}</span> : null}
                            <button
                              type="button"
                              className="tori-copy-btn"
                              onClick={() => void handleCopy(m.id, m.content)}
                            >
                              {copiedId === m.id ? (en ? 'Copied' : 'Copié') : (en ? 'Copy' : 'Copier')}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </article>
                  ))}

                  {sending ? (
                    <article className="tori-msg tori-msg--assistant tori-msg--thinking" aria-live="polite">
                      <div className="tori-msg-avatar" aria-hidden="true">
                        <ToriMascot size={26} mood="thinking" />
                      </div>
                      <div className="tori-msg-body">
                        <div className="tori-thinking-row">
                          <span>{en ? 'Tori is analyzing your authorized workspace' : 'Tori analyse votre espace autorisé'}</span>
                          <span className="tori-dots" aria-hidden="true">
                            <i />
                            <i />
                            <i />
                          </span>
                        </div>
                      </div>
                    </article>
                  ) : null}
                </>
              )}

              {error ? (
                <div className="tori-error" role="alert">
                  {error}
                </div>
              ) : null}
            </div>

            {/* Suggestions contextuelles compactes pendant une conversation */}
            {messages.length > 0 && !sending ? (
              <div className="tori-quickbar">
                {quickPrompts.slice(0, 3).map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    className="tori-chip tori-chip--sm"
                    onClick={() => void sendPrompt(qp.prompt)}
                  >
                    {qp.label}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Barre de saisie */}
            <form
              className="tori-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void sendPrompt();
              }}
            >
              <textarea
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onComposerKeyDown}
                rows={2}
                maxLength={2000}
                disabled={sending}
                placeholder={
                  en
                    ? 'Ask Tori about your risks, policies, EU AI Act, SSO... (Enter to send)'
                    : 'Interrogez Tori sur vos risques, politiques, EU AI Act, SSO... (Entrée pour envoyer)'
                }
              />
              <div className="tori-composer-bar">
                <span className="tori-privacy-note">
                  {en ? '100% local, limited to what you can see' : '100 % local, limité à ce que vous pouvez voir'}
                </span>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm tori-send-btn"
                  disabled={sending || draft.trim().length === 0}
                >
                  {sending ? (en ? 'Thinking...' : 'Analyse...') : (en ? 'Send' : 'Envoyer')}
                </button>
              </div>
            </form>
          </aside>
        </div>
      ) : null}
    </>
  );
}
