'use client';

import {
  computeDocumentSpec,
  type DocumentClassification,
  type DocumentStyleConfig,
} from '@toron/core';
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

import { sanitizeDocumentHtml } from '@/lib/sanitize-html';

function fmtReviewDate(d: string | null): string {
  if (!d) return 'Non planifiée';
  const [y, m, day] = d.slice(0, 10).split('-');
  if (!y || !m || !day) return d;
  return `${day}/${m}/${y}`;
}

export interface StudioPaperProps {
  style: DocumentStyleConfig;
  classification: DocumentClassification;
  title: string;
  docCode: string;
  docTypeLabel: string;
  semver: string;
  tenantName: string;
  tenantLogo: string | null;
  tenantFooterText: string | null;
  tenantLegalMention: string | null;
  ownerName: string | null;
  reviewDue: string | null;
  bodySha256: string | null;
  mode: 'edit' | 'preview';
  previewHtml?: string;
  paperRef?: RefObject<HTMLDivElement | null>;
  onEstimatedPagesChange?: (pages: number) => void;
  children?: ReactNode;
}

/** Aperçu en lecture seule. Mémoïsé : la désinfection ne repasse que si le contenu change. */
const PreviewBody = memo(function PreviewBody({ html }: { html: string }) {
  return (
    <div
      className="doc-tiptap-prose doc-preview-prose"
      dangerouslySetInnerHTML={{ __html: html ? sanitizeDocumentHtml(html) : '' }}
    />
  );
});

export function StudioPaper({
  style,
  classification,
  title,
  docCode,
  docTypeLabel,
  semver,
  tenantName,
  tenantLogo,
  tenantFooterText,
  tenantLegalMention,
  ownerName,
  reviewDue,
  bodySha256,
  mode,
  previewHtml,
  paperRef,
  onEstimatedPagesChange,
  children,
}: StudioPaperProps) {
  const internalRef = useRef<HTMLDivElement>(null);
  const sheetRef = paperRef ?? internalRef;
  const [estimatedPages, setEstimatedPages] = useState(1);

  const spec = useMemo(() => computeDocumentSpec(style, classification), [style, classification]);

  // Calcule le rythme reel de pagination A4 a partir de la hauteur mesuree de la feuille.
  useEffect(() => {
    const el = sheetRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const pageH = Math.max(400, spec.page.heightPx96);
    const update = () => {
      const h = el.scrollHeight;
      const count = Math.max(1, Math.ceil((h - 8) / pageH));
      setEstimatedPages(count);
      onEstimatedPagesChange?.(count);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sheetRef, spec.page.heightPx96, onEstimatedPagesChange]);

  const cssVars = useMemo(
    () =>
      ({
        '--doc-accent': spec.colors.accent,
        '--doc-accent-tint': spec.colors.softAccentTint,
        '--doc-accent-border': spec.colors.accentBorder,
        '--doc-ink': spec.colors.ink,
        '--doc-secondary': spec.colors.secondary,
        '--doc-muted': spec.colors.muted,
        '--doc-border': spec.colors.border,
        '--doc-border-strong': spec.colors.borderStrong,
        '--doc-subtle-bg': spec.colors.subtleBg,
        '--doc-code-bg': spec.colors.codeBg,
        '--doc-font': spec.fonts.cssFamily,
        '--doc-title-pt': `${spec.typography.docTitlePt}pt`,
        '--doc-h1-pt': `${spec.typography.h1Pt}pt`,
        '--doc-h2-pt': `${spec.typography.h2Pt}pt`,
        '--doc-h3-pt': `${spec.typography.h3Pt}pt`,
        '--doc-h4-pt': `${spec.typography.h4Pt}pt`,
        '--doc-body-pt': `${spec.typography.bodyPt}pt`,
        '--doc-table-pt': `${spec.typography.tablePt}pt`,
        '--doc-meta-pt': `${spec.typography.metaPt}pt`,
        '--doc-footer-pt': `${spec.typography.footerPt}pt`,
        '--doc-lh': String(spec.typography.lineHeight),
        '--doc-pad-t': `${spec.page.marginTopMm}mm`,
        '--doc-pad-r': `${spec.page.marginRightMm}mm`,
        '--doc-pad-b': `${spec.page.marginBottomMm}mm`,
        '--doc-pad-l': `${spec.page.marginLeftMm}mm`,
        '--doc-page-w': `${spec.page.widthMm}mm`,
        '--doc-page-h': `${spec.page.heightMm}mm`,
        '--doc-class-bg': spec.classification.bg,
        '--doc-class-fg': spec.classification.fg,
        '--doc-class-border': spec.classification.border,
      }) as CSSProperties,
    [spec],
  );

  const effectiveFooter =
    style.footerText.trim() || tenantFooterText || `${tenantName} · ${docCode} · Document maîtrisé`;
  const shortSha = bodySha256 ? bodySha256.slice(0, 8) : null;

  const logoElement =
    style.showLogo && Boolean(tenantLogo) ? (
      <img
        src={tenantLogo!}
        alt={tenantName}
        className="doc-paper-logo"
        style={{ height: `${style.logoHeightPx}px` }}
      />
    ) : null;

  const classPill = style.showClassificationBanner ? (
    <span
      className="doc-paper-class-pill"
      style={{
        backgroundColor: spec.classification.bg,
        color: spec.classification.fg,
        borderColor: spec.classification.border,
      }}
    >
      {spec.classification.label.toUpperCase()}
    </span>
  ) : null;

  const pageMarkers = useMemo(() => {
    if (estimatedPages <= 1) return [];
    const list: number[] = [];
    for (let p = 1; p < estimatedPages; p += 1) {
      list.push(p);
    }
    return list;
  }, [estimatedPages]);

  return (
    <div className="doc-canvas-desk">
      <div
        className="doc-a4-stage"
        style={{ '--doc-page-w': `${spec.page.widthMm}mm` } as CSSProperties}
      >
        <div
          ref={sheetRef}
          className={`doc-a4-sheet doc-preset--${style.layout} doc-orient--${style.orientation} doc-logo-pos--${style.logoPosition}${mode === 'preview' ? ' is-preview' : ''}`}
          style={cssVars}
        >
          {style.watermarkText.trim() ? (
            <div className="doc-paper-watermark" aria-hidden="true">
              {style.watermarkText.trim()}
            </div>
          ) : null}

          {/* Bandeau superieur Officiel (4pt solid brand-accent en bord de feuille) */}
          {style.layout === 'officiel' && style.showCartouche ? (
            <div className="doc-officiel-topbar" aria-hidden="true" />
          ) : null}

          <div className="doc-a4-inner">
          {/* En-tete / Cartouche Page 1 selon les 4 presets exacts */}
          {style.showCartouche ? (
            <>
              {style.layout === 'classique' ? (
                <header className="doc-masthead doc-masthead--classique">
                  <div className="doc-masthead-top doc-masthead-top--stacked">
                    <div className={`doc-masthead-kicker-row is-pos-${style.logoPosition}`}>
                      {logoElement ? <div className="doc-masthead-logo-wrap">{logoElement}</div> : null}
                      <div className="doc-masthead-kicker is-upper">
                        {tenantName.toUpperCase()} · {docTypeLabel.toUpperCase()}
                        {style.headerNote.trim() ? ` · ${style.headerNote.trim()}` : ''}
                      </div>
                      {classPill ? <div className="doc-masthead-badge-wrap">{classPill}</div> : null}
                    </div>
                    <div className="doc-masthead-title">{title}</div>
                  </div>
                  <div className="doc-iso-meta-grid">
                    <div className="doc-iso-meta-cell">
                      <span className="doc-iso-meta-lbl">RÉFÉRENCE</span>
                      <span className="doc-iso-meta-val is-mono">{docCode}</span>
                    </div>
                    <div className="doc-iso-meta-cell">
                      <span className="doc-iso-meta-lbl">VERSION</span>
                      <span className="doc-iso-meta-val is-mono">v{semver}</span>
                    </div>
                    <div className="doc-iso-meta-cell">
                      <span className="doc-iso-meta-lbl">PROPRIÉTAIRE</span>
                      <span className="doc-iso-meta-val">{ownerName ?? 'Non attribué'}</span>
                    </div>
                    <div className="doc-iso-meta-cell">
                      <span className="doc-iso-meta-lbl">PROCHAINE REVUE</span>
                      <span className="doc-iso-meta-val">{fmtReviewDate(reviewDue)}</span>
                    </div>
                  </div>
                </header>
              ) : null}

              {style.layout === 'moderne' ? (
                <header className="doc-masthead doc-masthead--moderne">
                  <div className="doc-moderne-bar" aria-hidden="true" />
                  <div className="doc-moderne-body">
                    <div className={`doc-masthead-kicker-row is-pos-${style.logoPosition}`}>
                      {logoElement ? <div className="doc-masthead-logo-wrap">{logoElement}</div> : null}
                      <div className="doc-masthead-kicker is-upper">
                        {tenantName.toUpperCase()} · {docTypeLabel.toUpperCase()}
                        {style.headerNote.trim() ? ` · ${style.headerNote.trim()}` : ''}
                      </div>
                      {classPill ? <div className="doc-masthead-badge-wrap">{classPill}</div> : null}
                    </div>
                    <div className="doc-masthead-title">{title}</div>
                    <div className="doc-moderne-pills">
                      <span className="doc-meta-pill is-mono">{docCode}</span>
                      <span className="doc-meta-pill is-mono">v{semver}</span>
                      <span className="doc-meta-pill">Propriétaire : {ownerName ?? 'Non attribué'}</span>
                      <span className="doc-meta-pill">Revue : {fmtReviewDate(reviewDue)}</span>
                    </div>
                  </div>
                </header>
              ) : null}

              {style.layout === 'officiel' ? (
                <header className="doc-masthead doc-masthead--officiel">
                  <div className="doc-masthead-top doc-masthead-top--stacked">
                    <div className={`doc-masthead-kicker-row is-pos-${style.logoPosition}`}>
                      {logoElement ? <div className="doc-masthead-logo-wrap">{logoElement}</div> : null}
                      <div className="doc-masthead-kicker is-formal">
                        {tenantName.toUpperCase()} · {docTypeLabel.toUpperCase()}
                      </div>
                      {classPill ? <div className="doc-masthead-badge-wrap">{classPill}</div> : null}
                    </div>
                    <div className="doc-masthead-title">{title}</div>
                    {style.headerNote.trim() ? (
                      <div className="doc-masthead-subnote">{style.headerNote.trim()}</div>
                    ) : null}
                  </div>
                  <div className="doc-officiel-meta-grid">
                    <div>
                      <span className="doc-iso-meta-lbl">RÉFÉRENCE</span>
                      <span className="doc-iso-meta-val is-mono">{docCode}</span>
                    </div>
                    <div>
                      <span className="doc-iso-meta-lbl">VERSION</span>
                      <span className="doc-iso-meta-val is-mono">v{semver}</span>
                    </div>
                    <div>
                      <span className="doc-iso-meta-lbl">PROPRIÉTAIRE</span>
                      <span className="doc-iso-meta-val">{ownerName ?? 'Non attribué'}</span>
                    </div>
                    <div>
                      <span className="doc-iso-meta-lbl">PROCHAINE REVUE</span>
                      <span className="doc-iso-meta-val">{fmtReviewDate(reviewDue)}</span>
                    </div>
                  </div>
                </header>
              ) : null}

              {style.layout === 'minimal' ? (
                <header className="doc-masthead doc-masthead--minimal">
                  <div className="doc-minimal-topline">
                    <span className="doc-minimal-meta-inline">
                      {tenantName} · {docCode} · v{semver}
                      {ownerName ? ` · ${ownerName}` : ''}
                    </span>
                    <div className="doc-minimal-right">
                      {logoElement ? <span className="doc-minimal-logo">{logoElement}</span> : null}
                      {classPill}
                    </div>
                  </div>
                  <div className="doc-masthead-title">{title}</div>
                  {style.headerNote.trim() ? (
                    <div className="doc-masthead-subnote">{style.headerNote.trim()}</div>
                  ) : null}
                </header>
              ) : null}
            </>
          ) : null}

          {/* Corps du document (TipTap editable ou Apercu A4 pur) */}
          <div className="doc-paper-body">
            {mode === 'preview' ? (
              <PreviewBody html={previewHtml ?? ''} />
            ) : (
              children
            )}
          </div>

          {/* Pied de page courant synchronise avec PDF & DOCX */}
          <footer className="doc-paper-footer">
            <span className="doc-paper-footer-left">
              {effectiveFooter}
              {tenantLegalMention ? <span className="doc-paper-footer-legal"> · {tenantLegalMention}</span> : null}
            </span>
            <span className="doc-paper-footer-right">
              {shortSha ? <span className="doc-paper-sha">SHA {shortSha}</span> : null}
              {style.showPageNumbers ? (
                <span>
                  {shortSha ? ' · ' : ''}Page 1 / {estimatedPages}
                </span>
              ) : null}
            </span>
          </footer>
        </div>
        </div>

        {/* Marqueurs discrets de pagination A4 dans la gouttiere droite, hors de la feuille */}
        {pageMarkers.map((pageNum) => (
          <div
            key={pageNum}
            className="doc-page-rhythm-marker"
            style={{ top: `${Math.round(pageNum * spec.page.heightPx96)}px` }}
            aria-hidden="true"
          >
            <span className="doc-page-rhythm-notch" />
            <span className="doc-page-rhythm-label">Page {pageNum + 1}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
