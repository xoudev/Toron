'use client';

import { useEffect, useState } from 'react';

const ROOT_SEGMENT_MAP: Record<string, string> = {
  'pilotage': '',
  'governance': '',
  'conformité': '/referentiels',
  'conformité & preuves': '/referentiels',
  'compliance': '/referentiels',
  'compliance & evidence': '/referentiels',
  'risques': '/risques',
  'risques & cyber': '/risques',
  'risk management': '/risques',
  'tiers & confiance': '/fournisseurs',
  'système de management': '/documents',
  'management system': '/documents',
  'qualité': '/processus',
  'qualité & système': '/processus',
  'quality': '/processus',
  'quality & system': '/processus',
  'système': '/parametres',
  'system': '/parametres',
  'référentiels': '/referentiels',
  'documents': '/documents',
  'audits': '/audits',
  'revues d\'accès': '/revues-acces',
  'revues d’accès': '/revues-acces',
  'access reviews': '/revues-acces',
  'systèmes ia': '/systemes-ia',
  'ai systems': '/systemes-ia',
  'ai systems (eu ai act)': '/systemes-ia',
  'automatisations': '/automatisations',
  'automations': '/automatisations',
  'fournisseurs': '/fournisseurs',
};

export function TopbarCrumb({
  crumbRoot,
  crumbCurrent,
  crumbRootHref,
}: {
  crumbRoot: string;
  crumbCurrent: string;
  crumbRootHref?: string;
}) {
  const [resolvedHref, setResolvedHref] = useState<string | undefined>(crumbRootHref);

  useEffect(() => {
    if (crumbRootHref) {
      setResolvedHref(crumbRootHref);
      return;
    }
    const pathname = window.location.pathname || '';
    const match = /^\/t\/([^/]+)/.exec(pathname);
    if (!match) {
      setResolvedHref('/');
      return;
    }
    const base = `/t/${match[1]}`;
    const key = crumbRoot.trim().toLowerCase();
    const mapped = ROOT_SEGMENT_MAP[key];
    if (mapped !== undefined) {
      setResolvedHref(`${base}${mapped}`);
    } else {
      const parts = pathname.split('/').filter(Boolean);
      setResolvedHref(parts.length > 3 ? `/${parts.slice(0, 3).join('/')}` : base);
    }
  }, [crumbRoot, crumbRootHref]);

  return (
    <nav className="topbar-crumb" aria-label="Fil d’Ariane">
      {resolvedHref ? (
        <a className="topbar-crumb-root" href={resolvedHref}>
          {crumbRoot}
        </a>
      ) : (
        <span className="topbar-crumb-root">{crumbRoot}</span>
      )}
      <span className="topbar-crumb-sep" aria-hidden="true">/</span>
      <b>{crumbCurrent}</b>
    </nav>
  );
}
