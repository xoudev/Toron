'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { ToronLocale } from '@/lib/i18n';

export function LocaleToggle({ current }: { current: ToronLocale }) {
  const router = useRouter();
  const [locale, setLocale] = useState<ToronLocale>(current);

  function select(next: ToronLocale) {
    if (next === locale) return;
    document.cookie = `toron-locale=${next}; path=/; max-age=31536000; SameSite=Lax`;
    setLocale(next);
    router.refresh();
  }

  return (
    <div
      role="group"
      aria-label="Langue de l’interface / Interface language"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 2,
        padding: 2,
        borderRadius: 'var(--radius-s)',
        border: '1px solid var(--border)',
        background: 'var(--surface-2)',
        width: 'fit-content',
        marginBottom: 4,
      }}
    >
      {(['fr', 'en'] as const).map((code) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            aria-pressed={active}
            onClick={() => select(code)}
            style={{
              padding: '3px 9px',
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.04em',
              borderRadius: 'calc(var(--radius-s) - 2px)',
              border: 'none',
              cursor: 'pointer',
              background: active ? 'var(--accent)' : 'transparent',
              color: active ? '#0e1116' : 'var(--text-2)',
            }}
          >
            {code.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}
