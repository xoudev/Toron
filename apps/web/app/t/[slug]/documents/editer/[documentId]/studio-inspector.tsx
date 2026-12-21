'use client';

import {
  DOCUMENT_ACCENT_PRESETS,
  DOCUMENT_CLASSIFICATION_HINT,
  DOCUMENT_FONT_SPECS,
  DOCUMENT_LAYOUT_PRESETS,
  DOCUMENT_MARGIN_LABELS,
  type DocumentClassification,
  type DocumentFontPreset,
  type DocumentLayoutPreset,
  type DocumentLogoPosition,
  type DocumentMarginPreset,
  type DocumentOrientation,
  type DocumentStyleConfig,
  type DocumentVersionStatus,
} from '@toron/core';
import { useState } from 'react';

export interface StudioVersionItem {
  id: string;
  semver: string;
  status: DocumentVersionStatus;
  hasBody: boolean;
  changeNote: string | null;
  bodySha256: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  createdAt: string;
}

type InspectorTab = 'design' | 'versions' | 'gouvernance';

const BODY_SIZES = [9.5, 10, 10.5, 11, 11.5, 12] as const;

function fmtShortDate(d: string | null): string {
  if (!d) return 'Non planifiée';
  const [y, m, day] = d.slice(0, 10).split('-');
  if (!y || !m || !day) return d;
  return `${day}/${m}/${y}`;
}

export interface StudioInspectorProps {
  slug: string;
  docCode: string;
  docTypeLabel: string;
  classification: DocumentClassification;
  classificationLabel: string;
  processName: string | null;
  ownerName: string | null;
  reviewDue: string | null;
  tenantBrandColor: string | null;
  orgDefaultStyle: DocumentStyleConfig;
  style: DocumentStyleConfig;
  versions: StudioVersionItem[];
  activeVersionId: string | null;
  words: number;
  chars: number;
  estimatedPages: number;
  pending: boolean;
  readOnly: boolean;
  onStyleChange: <K extends keyof DocumentStyleConfig>(key: K, value: DocumentStyleConfig[K]) => void;
  onApplyOrgStyle: () => void;
  onSaveStyle: () => void;
  onPreviewVersion: (v: StudioVersionItem) => void;
  onDiffVersion: (v: StudioVersionItem) => void;
  onRestoreVersion: (v: StudioVersionItem) => void;
  onOpenTemplates: () => void;
  onInsertIsoBlock: (kind: 'raci' | 'revisions' | 'checklist' | 'toc') => void;
}

export function StudioInspector({
  slug,
  docCode,
  docTypeLabel,
  classification,
  classificationLabel,
  processName,
  ownerName,
  reviewDue,
  tenantBrandColor,
  orgDefaultStyle,
  style,
  versions,
  activeVersionId,
  words,
  chars,
  estimatedPages,
  pending,
  readOnly,
  onStyleChange,
  onApplyOrgStyle,
  onSaveStyle,
  onPreviewVersion,
  onDiffVersion,
  onRestoreVersion,
  onOpenTemplates,
  onInsertIsoBlock,
}: StudioInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('design');
  const [hexDraft, setHexDraft] = useState(style.accentColor);

  const readMinutes = Math.max(1, Math.round(words / 220));
  const swatches = tenantBrandColor && !DOCUMENT_ACCENT_PRESETS.some((p) => p.hex.toLowerCase() === tenantBrandColor.toLowerCase())
    ? [{ label: 'Charte', hex: tenantBrandColor }, ...DOCUMENT_ACCENT_PRESETS]
    : DOCUMENT_ACCENT_PRESETS;

  const presets: { id: DocumentLayoutPreset; title: string; subtitle: string }[] = [
    { id: 'classique', title: 'Classique ISO', subtitle: 'Cartouche grille' },
    { id: 'moderne', title: 'Moderne', subtitle: 'Filet latéral' },
    { id: 'officiel', title: 'Officiel', subtitle: 'Bandeau haut' },
    { id: 'minimal', title: 'Épuré', subtitle: 'Suisse minimal' },
  ];

  function commitHex(raw: string) {
    const clean = raw.trim();
    setHexDraft(clean);
    if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
      onStyleChange('accentColor', clean);
    }
  }

  return (
    <aside className="doc-inspector" aria-label="Inspecteur documentaire">
      <div className="doc-inspector-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'design'}
          className={tab === 'design' ? 'is-active' : undefined}
          onClick={() => setTab('design')}
        >
          Design
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'versions'}
          className={tab === 'versions' ? 'is-active' : undefined}
          onClick={() => setTab('versions')}
        >
          Versions{versions.length > 0 ? ` (${versions.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'gouvernance'}
          className={tab === 'gouvernance' ? 'is-active' : undefined}
          onClick={() => setTab('gouvernance')}
        >
          Gouvernance
        </button>
      </div>

      <div className="doc-inspector-scroll">
        {tab === 'design' ? (
          <div className="doc-insp-stack">
            <section className="doc-insp-section">
              <div className="doc-insp-heading">Mise en page A4</div>
              <div className="doc-preset-grid">
                {presets.map((p) => {
                  const selected = style.layout === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`doc-preset-card${selected ? ' is-selected' : ''}`}
                      onClick={() => onStyleChange('layout', p.id)}
                      title={DOCUMENT_LAYOUT_PRESETS[p.id].description}
                    >
                      <span className={`doc-preset-thumb doc-preset-thumb--${p.id}`} style={{ ['--thumb-accent' as string]: style.accentColor }} aria-hidden="true">
                        <span className="t-head" />
                        <span className="t-meta" />
                        <span className="t-line w-80" />
                        <span className="t-line w-60" />
                        <span className="t-tbl" />
                      </span>
                      <span className="doc-preset-name">{p.title}</span>
                      <span className="doc-preset-sub">{p.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="doc-insp-section">
              <div className="doc-insp-heading">Typographie</div>
              <label className="doc-insp-field">
                <span>Police</span>
                <select
                  value={style.fontFamily}
                  onChange={(e) => onStyleChange('fontFamily', e.target.value as DocumentFontPreset)}
                >
                  {(Object.keys(DOCUMENT_FONT_SPECS) as DocumentFontPreset[]).map((k) => (
                    <option key={k} value={k}>
                      {DOCUMENT_FONT_SPECS[k].label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="doc-insp-row-2">
                <label className="doc-insp-field">
                  <span>Corps (pt)</span>
                  <select
                    value={String(style.fontSizePt)}
                    onChange={(e) => onStyleChange('fontSizePt', Number(e.target.value))}
                  >
                    {BODY_SIZES.map((pt) => (
                      <option key={pt} value={pt}>
                        {pt} pt
                      </option>
                    ))}
                  </select>
                </label>
                <label className="doc-insp-field">
                  <span>Interligne</span>
                  <select
                    value={String(style.lineHeight)}
                    onChange={(e) => onStyleChange('lineHeight', Number(e.target.value))}
                  >
                    <option value="1.35">Compact (1.35)</option>
                    <option value="1.5">Standard (1.5)</option>
                    <option value="1.6">Confort (1.6)</option>
                    <option value="1.75">Aéré (1.75)</option>
                  </select>
                </label>
              </div>
            </section>

            <section className="doc-insp-section">
              <div className="doc-insp-heading">Format &amp; marges</div>
              <div className="doc-insp-field">
                <span>Marges</span>
                <div className="doc-seg-group">
                  {(['etroites', 'normales', 'larges'] as DocumentMarginPreset[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={style.margins === m ? 'is-active' : undefined}
                      title={DOCUMENT_MARGIN_LABELS[m]}
                      onClick={() => onStyleChange('margins', m)}
                    >
                      {m === 'etroites' ? 'Étroites' : m === 'normales' ? 'Normales' : 'Larges'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="doc-insp-field">
                <span>Orientation</span>
                <div className="doc-seg-group">
                  {(['portrait', 'paysage'] as DocumentOrientation[]).map((o) => (
                    <button
                      key={o}
                      type="button"
                      className={style.orientation === o ? 'is-active' : undefined}
                      onClick={() => onStyleChange('orientation', o)}
                    >
                      {o === 'portrait' ? 'Portrait A4' : 'Paysage A4'}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <section className="doc-insp-section">
              <div className="doc-insp-heading">Couleur d’accent</div>
              <div className="doc-accent-row">
                {swatches.map((s) => {
                  const active = style.accentColor.toLowerCase() === s.hex.toLowerCase();
                  return (
                    <button
                      key={s.hex}
                      type="button"
                      className={`doc-accent-dot${active ? ' is-active' : ''}`}
                      style={{ backgroundColor: s.hex }}
                      title={`${s.label} (${s.hex})`}
                      onClick={() => {
                        onStyleChange('accentColor', s.hex);
                        setHexDraft(s.hex);
                      }}
                    />
                  );
                })}
                <label className="doc-accent-picker" title="Couleur personnalisée">
                  <input
                    type="color"
                    value={style.accentColor}
                    onChange={(e) => {
                      onStyleChange('accentColor', e.target.value);
                      setHexDraft(e.target.value);
                    }}
                  />
                </label>
              </div>
              <input
                type="text"
                className="doc-hex-input"
                value={hexDraft}
                onChange={(e) => commitHex(e.target.value)}
                onBlur={() => setHexDraft(style.accentColor)}
                placeholder="#1E293B"
                aria-label="Code couleur hexadécimal"
              />
            </section>

            <section className="doc-insp-section">
              <div className="doc-insp-heading">Logo &amp; identité</div>
              <label className="doc-insp-switch">
                <input
                  type="checkbox"
                  checked={style.showLogo}
                  onChange={(e) => onStyleChange('showLogo', e.target.checked)}
                />
                <span>Afficher le logo entreprise</span>
              </label>

              {style.showLogo ? (
                <>
                  <div className="doc-insp-field">
                    <span>Position du logo</span>
                    <div className="doc-seg-group">
                      {(['gauche', 'centre', 'droite'] as DocumentLogoPosition[]).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          className={style.logoPosition === pos ? 'is-active' : undefined}
                          onClick={() => onStyleChange('logoPosition', pos)}
                        >
                          {pos === 'gauche' ? 'Gauche' : pos === 'centre' ? 'Centre' : 'Droite'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="doc-insp-field">
                    <span>Hauteur du logo ({style.logoHeightPx} px)</span>
                    <input
                      type="range"
                      min={24}
                      max={72}
                      step={2}
                      value={style.logoHeightPx}
                      onChange={(e) => onStyleChange('logoHeightPx', Number(e.target.value))}
                    />
                  </label>
                </>
              ) : null}

              <label className="doc-insp-field">
                <span>Filigrane diagonal</span>
                <input
                  type="text"
                  maxLength={60}
                  value={style.watermarkText}
                  onChange={(e) => onStyleChange('watermarkText', e.target.value)}
                  placeholder="Ex. BROUILLON, CONFIDENTIEL"
                />
              </label>

              <label className="doc-insp-field">
                <span>Pied de page personnalisé</span>
                <input
                  type="text"
                  maxLength={180}
                  value={style.footerText}
                  onChange={(e) => onStyleChange('footerText', e.target.value)}
                  placeholder="Par défaut : charte organisation"
                />
              </label>

              <div className="doc-insp-switches">
                <label className="doc-insp-switch">
                  <input
                    type="checkbox"
                    checked={style.showCartouche}
                    onChange={(e) => onStyleChange('showCartouche', e.target.checked)}
                  />
                  <span>Cartouche ISO</span>
                </label>
                <label className="doc-insp-switch">
                  <input
                    type="checkbox"
                    checked={style.showClassificationBanner}
                    onChange={(e) => onStyleChange('showClassificationBanner', e.target.checked)}
                  />
                  <span>Badge classification</span>
                </label>
                <label className="doc-insp-switch">
                  <input
                    type="checkbox"
                    checked={style.showPageNumbers}
                    onChange={(e) => onStyleChange('showPageNumbers', e.target.checked)}
                  />
                  <span>Numéros de page</span>
                </label>
              </div>
            </section>

            <div className="doc-insp-actions">
              <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={onSaveStyle}>
                Enregistrer le style
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={pending}
                onClick={() => {
                  onApplyOrgStyle();
                  setHexDraft(orgDefaultStyle.accentColor);
                }}
              >
                Appliquer la charte entreprise
              </button>
            </div>
          </div>
        ) : null}

        {tab === 'versions' ? (
          <div className="doc-insp-stack">
            <div className="doc-insp-heading">Piste de versions SHA-256</div>
            {versions.length === 0 ? (
              <p className="doc-insp-empty">
                Aucune version enregistrée. Cliquez sur « Enregistrer » pour sceller la v1.0.
              </p>
            ) : (
              <div className="doc-timeline">
                {versions.map((v, idx) => {
                  const isActive = v.id === activeVersionId || (!activeVersionId && idx === 0);
                  return (
                    <div key={v.id} className={`doc-timeline-item${isActive ? ' is-active' : ''}`}>
                      <span className={`doc-timeline-dot is-${v.status}`} aria-hidden="true" />
                      <div className="doc-timeline-card">
                        <div className="doc-timeline-head">
                          <span className="doc-timeline-ver">v{v.semver}</span>
                          <span className={`doc-status doc-status--${v.status}`}>
                            {v.status === 'publie' ? 'Publiée' : v.status === 'en_revue' ? 'En approbation' : 'Brouillon'}
                          </span>
                          {v.bodySha256 ? (
                            <span className="doc-timeline-sha" title={`SHA-256 : ${v.bodySha256}`}>
                              {v.bodySha256.slice(0, 8)}
                            </span>
                          ) : null}
                        </div>
                        <div className="doc-timeline-meta">
                          {v.createdByName ?? 'Auteur'} · {new Date(v.createdAt).toLocaleDateString('fr-FR')}
                          {v.approvedByName ? ` · Approuvé par ${v.approvedByName}` : ''}
                        </div>
                        {v.changeNote ? <div className="doc-timeline-note">{v.changeNote}</div> : null}
                        {v.hasBody ? (
                          <div className="doc-timeline-actions">
                            <button type="button" className="link-btn" onClick={() => onPreviewVersion(v)}>
                              Aperçu
                            </button>
                            <button type="button" className="link-btn" onClick={() => onDiffVersion(v)}>
                              Comparer
                            </button>
                            {!readOnly ? (
                              <button type="button" className="link-btn" onClick={() => onRestoreVersion(v)}>
                                Restaurer
                              </button>
                            ) : null}
                            <a className="link-btn" href={`/t/${slug}/documents/${v.id}/export?format=pdf`}>
                              PDF
                            </a>
                            <a className="link-btn" href={`/t/${slug}/documents/${v.id}/export?format=docx`}>
                              Word
                            </a>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {tab === 'gouvernance' ? (
          <div className="doc-insp-stack">
            <section className="doc-insp-section">
              <div className="doc-insp-heading">Classification &amp; accès</div>
              <div className="doc-gov-class-row">
                <span className={`doc-class doc-class--${classification}`}>{classificationLabel}</span>
              </div>
              <p className="doc-insp-hint">{DOCUMENT_CLASSIFICATION_HINT[classification]}</p>
            </section>

            <section className="doc-insp-section">
              <div className="doc-insp-heading">Fiche documentaire</div>
              <dl className="doc-insp-kv">
                <dt>Référence</dt>
                <dd className="is-mono">{docCode}</dd>
                <dt>Type</dt>
                <dd>{docTypeLabel}</dd>
                <dt>Processus</dt>
                <dd>{processName ?? 'Non rattaché'}</dd>
                <dt>Propriétaire</dt>
                <dd>{ownerName ?? 'Non attribué'}</dd>
                <dt>Prochaine revue</dt>
                <dd>{fmtShortDate(reviewDue)}</dd>
              </dl>
            </section>

            <section className="doc-insp-section">
              <div className="doc-insp-heading">Métriques live</div>
              <div className="doc-metrics-grid">
                <div className="doc-metric-box">
                  <strong>{words}</strong>
                  <span>Mots</span>
                </div>
                <div className="doc-metric-box">
                  <strong>{chars}</strong>
                  <span>Caractères</span>
                </div>
                <div className="doc-metric-box">
                  <strong>{estimatedPages}</strong>
                  <span>Page{estimatedPages > 1 ? 's' : ''} A4</span>
                </div>
                <div className="doc-metric-box">
                  <strong>{readMinutes} min</strong>
                  <span>Lecture</span>
                </div>
              </div>
            </section>

            {!readOnly ? (
              <section className="doc-insp-section">
                <div className="doc-insp-heading">Modèles &amp; blocs ISO</div>
                <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%' }} onClick={onOpenTemplates}>
                  Modèles ISO…
                </button>
                <div className="doc-quick-blocks">
                  <button type="button" className="doc-quick-block-btn" onClick={() => onInsertIsoBlock('raci')}>
                    Matrice RACI
                  </button>
                  <button type="button" className="doc-quick-block-btn" onClick={() => onInsertIsoBlock('revisions')}>
                    Table révisions
                  </button>
                  <button type="button" className="doc-quick-block-btn" onClick={() => onInsertIsoBlock('checklist')}>
                    Checklist audit
                  </button>
                  <button type="button" className="doc-quick-block-btn" onClick={() => onInsertIsoBlock('toc')}>
                    Sommaire auto
                  </button>
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
