'use client';

import { useEffect } from 'react';

import { FR_TO_EN_UI, type ToronLocale } from '@/lib/i18n';

/**
 * Lightweight client-side i18n bridge active when `locale === 'en'`.
 * Translates common UI headings, breadcrumbs, tabs, table headers, pills,
 * buttons, and placeholders so switching to English gives a consistent EN interface.
 */
export function LocaleTranslator({ locale }: { locale: ToronLocale }) {
  useEffect(() => {
    document.documentElement.lang = locale;
    if (locale !== 'en') return;

    const lowerMap = new Map<string, string>();
    for (const [k, v] of Object.entries(FR_TO_EN_UI)) {
      lowerMap.set(k.toLowerCase(), v);
    }

    const lookup = (text: string): string | undefined =>
      FR_TO_EN_UI[text] ?? lowerMap.get(text.toLowerCase());

    const translateTextNode = (node: Text) => {
      const raw = node.nodeValue;
      if (!raw) return;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 140) return;

      const direct = lookup(trimmed);
      if (direct) {
        node.nodeValue = raw.replace(trimmed, direct);
        return;
      }
      // Handle "Matrice 4×4 · cotation nette (G × V)" pattern
      const matrixMatch = /^Matrice\s+(\d+×\d+)\s*·\s*cotation nette\s*\(G\s*×\s*V\)$/i.exec(trimmed);
      if (matrixMatch?.[1]) {
        node.nodeValue = raw.replace(trimmed, `Matrix ${matrixMatch[1]} · residual rating (G × L)`);
        return;
      }
      // Handle "Label (N)" patterns cleanly
      const countMatch = /^(.+?)\s*\((\d+)\)$/.exec(trimmed);
      if (countMatch?.[1]) {
        const mapped = lookup(countMatch[1].trim());
        if (mapped) {
          node.nodeValue = raw.replace(trimmed, `${mapped} (${countMatch[2]})`);
          return;
        }
      }
      // Handle "Label · N" patterns cleanly
      const dotMatch = /^(.+?)\s*·\s*(\d+)$/.exec(trimmed);
      if (dotMatch?.[1]) {
        const mapped = lookup(dotMatch[1].trim());
        if (mapped) {
          node.nodeValue = raw.replace(trimmed, `${mapped} · ${dotMatch[2]}`);
        }
      }
    };

    const walk = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) {
        const parentTag = (root.parentElement?.tagName ?? '').toUpperCase();
        if (parentTag !== 'SCRIPT' && parentTag !== 'STYLE' && parentTag !== 'CODE' && parentTag !== 'PRE' && !root.parentElement?.closest('.ProseMirror')) {
          translateTextNode(root as Text);
        }
        return;
      }
      if (root.nodeType !== Node.ELEMENT_NODE) return;
      const el = root as HTMLElement;
      if (el.classList.contains('ProseMirror') || el.tagName === 'CODE' || el.tagName === 'PRE') return;

      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const ph = el.placeholder?.trim();
        if (ph && FR_TO_EN_UI[ph]) el.placeholder = FR_TO_EN_UI[ph]!;
      }

      for (const child of el.childNodes) walk(child);
    };

    walk(document.body);
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const n of m.addedNodes) walk(n);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [locale]);

  return null;
}
