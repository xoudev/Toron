'use client';

import {
  DOCUMENT_FONT_LABELS,
  DOCUMENT_LAYOUT_LABELS,
  DOCUMENT_MARGIN_LABELS,
  type DocumentFontPreset,
  type DocumentLayoutPreset,
  type DocumentLogoPosition,
  type DocumentMarginPreset,
  type DocumentStyleConfig,
} from '@toron/core';
import type { LegalEntityRow, OrganisationProfile, SiteRow } from '@toron/db';
import { Dialog, Drawer } from '@toron/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { keepValues } from '@/lib/forms';

import {
  applyOrgDocStyleToAllAction,
  deleteEntityAction,
  deleteSiteAction,
  saveEntityAction,
  saveSiteAction,
  setWeeklyDigestAction,
  updateOrganisationAction,
  updateOrganisationBrandingAction,
} from './actions';
import type { Viewer } from './parametres-client';

export function SectionOrganisation({ slug, viewer, profile, entities, sites }: {
  slug: string; viewer: Viewer; profile: OrganisationProfile; entities: LegalEntityRow[]; sites: SiteRow[];
}) {
  return (
    <>
      <ProfileCard slug={slug} viewer={viewer} profile={profile} />
      <DigestCard slug={slug} viewer={viewer} enabled={profile.weeklyDigestEnabled} />
      <BrandingCard slug={slug} viewer={viewer} profile={profile} />
      <EntitiesCard slug={slug} viewer={viewer} entities={entities} />
      <SitesCard slug={slug} viewer={viewer} entities={entities} sites={sites} />
    </>
  );
}

function BrandingCard({ slug, viewer, profile }: { slug: string; viewer: Viewer; profile: OrganisationProfile }) {
  const router = useRouter();
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(profile.logoDataUrl ?? null);
  const [brandColor, setBrandColor] = useState<string>(profile.brandColor ?? '#1e293b');
  const [docFooterText, setDocFooterText] = useState<string>(profile.docFooterText ?? '');
  const [website, setWebsite] = useState<string>(profile.website ?? '');
  const [legalMention, setLegalMention] = useState<string>(profile.legalMention ?? '');
  const [docStyle, setDocStyle] = useState<DocumentStyleConfig>(profile.docStyleConfig);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function onLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Format accepté : PNG, JPEG ou WebP uniquement.');
      return;
    }
    if (file.size > 300 * 1024) {
      setError('Logo trop volumineux (300 Ko maximum).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setLogoDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    const validColor = /^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : null;
    start(async () => {
      const res = await updateOrganisationBrandingAction(slug, {
        logoDataUrl,
        brandColor: validColor,
        docFooterText: docFooterText.trim() || null,
        website: website.trim() || null,
        legalMention: legalMention.trim() || null,
        docStyleConfig: { ...docStyle, accentColor: validColor ?? docStyle.accentColor, footerText: docFooterText.trim() },
      });
      if (res.ok) {
        setSaved('Identité visuelle et charte documentaire enregistrées.');
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  function syncAllDocuments() {
    setError(null);
    setSaved(null);
    const validColor = /^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : null;
    start(async () => {
      const saveRes = await updateOrganisationBrandingAction(slug, {
        logoDataUrl,
        brandColor: validColor,
        docFooterText: docFooterText.trim() || null,
        website: website.trim() || null,
        legalMention: legalMention.trim() || null,
        docStyleConfig: { ...docStyle, accentColor: validColor ?? docStyle.accentColor, footerText: docFooterText.trim() },
      });
      if (!saveRes.ok) {
        setError(saveRes.error.message);
        return;
      }
      const res = await applyOrgDocStyleToAllAction(slug);
      if (res.ok) {
        setSaved(`Charte appliquée uniformément à ${res.data.updatedCount} document${res.data.updatedCount > 1 ? 's' : ''}.`);
        router.refresh();
      } else {
        setError(res.error.message);
      }
    });
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Identité visuelle &amp; marque (Documents &amp; exports)</h2>
          <p className="hint">
            Votre logo d’entreprise et votre couleur remplacent la marque Toron dans le Studio documentaire,
            les cartouches ISO, les exports Word (.docx) et les exports PDF.
          </p>
        </div>
        <span className={`pill ${logoDataUrl ? 'pill--ok' : 'pill--muted'}`}>
          {logoDataUrl ? 'Logo actif' : 'Aucun logo'}
        </span>
      </div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
          <div
            style={{
              width: 180,
              height: 76,
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: '#ffffff',
              display: 'grid',
              placeItems: 'center',
              padding: 10,
              overflow: 'hidden',
            }}
          >
            {logoDataUrl ? (
              <img src={logoDataUrl} alt={`Logo ${profile.name}`} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            ) : (
              <span style={{ fontSize: 11.5, color: '#64748b', textAlign: 'center' }}>Aperçu du logo entreprise (sur fond A4)</span>
            )}
          </div>
          {viewer.canConfigure ? (
            <div style={{ display: 'grid', gap: 8 }}>
              <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
                <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                  {logoDataUrl ? 'Remplacer le logo' : 'Importer le logo (PNG / JPG / WebP)'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={onLogoFile} style={{ display: 'none' }} />
                </label>
                {logoDataUrl ? (
                  <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => setLogoDataUrl(null)}>
                    Retirer
                  </button>
                ) : null}
              </div>
              <span className="ds-muted">Recommandé : PNG transparent horizontal, hauteur ≥ 120 px, 300 Ko max.</span>
            </div>
          ) : null}
        </div>

        <div className="settings-grid">
          <label className="field">
            Couleur principale de l’entreprise
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : '#1e293b'}
                onChange={(e) => setBrandColor(e.target.value)}
                disabled={!viewer.canConfigure}
                style={{ width: 44, height: 36, padding: 2, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface-2)' }}
              />
              <input
                value={brandColor}
                onChange={(e) => setBrandColor(e.target.value)}
                placeholder="#1e293b"
                maxLength={7}
                disabled={!viewer.canConfigure}
                style={{ fontFamily: 'var(--font-mono)', flex: 1 }}
              />
            </div>
          </label>
          <label className="field">
            Site web (facultatif)
            <input value={website} onChange={(e) => setWebsite(e.target.value)} maxLength={240} placeholder="https://www.mon-entreprise.fr" disabled={!viewer.canConfigure} />
          </label>
          <label className="field">
            Pied de page par défaut des documents
            <input value={docFooterText} onChange={(e) => setDocFooterText(e.target.value)} maxLength={240} placeholder="Ex. Propriété exclusive de Meridiane Logistics : reproduction interdite" disabled={!viewer.canConfigure} />
          </label>
          <label className="field">
            Mention légale / en-tête corporate (facultatif)
            <input value={legalMention} onChange={(e) => setLegalMention(e.target.value)} maxLength={320} placeholder="Ex. SAS au capital de 500 000 € · RCS Lyon" disabled={!viewer.canConfigure} />
          </label>
        </div>

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'grid', gap: 12 }}>
          <div>
            <strong style={{ fontSize: 13 }}>Charte documentaire uniforme (Studio, PDF et Word)</strong>
            <p className="hint" style={{ margin: '2px 0 0' }}>
              Tous les documents créés héritent de cette mise en page, police, taille et emplacement de logo pour garantir des livrables homogènes.
            </p>
          </div>
          <div className="settings-grid">
            <label className="field">
              Mise en page par défaut
              <select
                value={docStyle.layout}
                onChange={(e) => setDocStyle((s) => ({ ...s, layout: e.target.value as DocumentLayoutPreset }))}
                disabled={!viewer.canConfigure}
              >
                {(Object.keys(DOCUMENT_LAYOUT_LABELS) as DocumentLayoutPreset[]).map((k) => (
                  <option key={k} value={k}>{DOCUMENT_LAYOUT_LABELS[k]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Police par défaut
              <select
                value={docStyle.fontFamily}
                onChange={(e) => setDocStyle((s) => ({ ...s, fontFamily: e.target.value as DocumentFontPreset }))}
                disabled={!viewer.canConfigure}
              >
                {(Object.keys(DOCUMENT_FONT_LABELS) as DocumentFontPreset[]).map((k) => (
                  <option key={k} value={k}>{DOCUMENT_FONT_LABELS[k]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Taille de corps (pt)
              <select
                value={String(docStyle.fontSizePt)}
                onChange={(e) => setDocStyle((s) => ({ ...s, fontSizePt: Number(e.target.value) }))}
                disabled={!viewer.canConfigure}
              >
                {[9.5, 10, 10.5, 11, 11.5, 12].map((pt) => (
                  <option key={pt} value={pt}>{pt} pt</option>
                ))}
              </select>
            </label>
            <label className="field">
              Marges A4
              <select
                value={docStyle.margins}
                onChange={(e) => setDocStyle((s) => ({ ...s, margins: e.target.value as DocumentMarginPreset }))}
                disabled={!viewer.canConfigure}
              >
                {(Object.keys(DOCUMENT_MARGIN_LABELS) as DocumentMarginPreset[]).map((k) => (
                  <option key={k} value={k}>{DOCUMENT_MARGIN_LABELS[k]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Position du logo dans le cartouche
              <select
                value={docStyle.logoPosition}
                onChange={(e) => setDocStyle((s) => ({ ...s, logoPosition: e.target.value as DocumentLogoPosition }))}
                disabled={!viewer.canConfigure}
              >
                <option value="gauche">À gauche</option>
                <option value="centre">Centré</option>
                <option value="droite">À droite</option>
              </select>
            </label>
            <label className="field">
              En-tête d’organisation (facultatif)
              <input
                value={docStyle.headerNote}
                onChange={(e) => setDocStyle((s) => ({ ...s, headerNote: e.target.value }))}
                maxLength={140}
                placeholder="Ex. Direction Sécurité & Qualité"
                disabled={!viewer.canConfigure}
              />
            </label>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <label className="ent-inline-check" style={{ minHeight: 28 }}>
              <input
                type="checkbox"
                checked={docStyle.showCartouche}
                onChange={(e) => setDocStyle((s) => ({ ...s, showCartouche: e.target.checked }))}
                disabled={!viewer.canConfigure}
              />
              <span>Cartouche ISO en tête</span>
            </label>
            <label className="ent-inline-check" style={{ minHeight: 28 }}>
              <input
                type="checkbox"
                checked={docStyle.showClassificationBanner}
                onChange={(e) => setDocStyle((s) => ({ ...s, showClassificationBanner: e.target.checked }))}
                disabled={!viewer.canConfigure}
              />
              <span>Badge de classification</span>
            </label>
            <label className="ent-inline-check" style={{ minHeight: 28 }}>
              <input
                type="checkbox"
                checked={docStyle.showPageNumbers}
                onChange={(e) => setDocStyle((s) => ({ ...s, showPageNumbers: e.target.checked }))}
                disabled={!viewer.canConfigure}
              />
              <span>Numérotation de pages</span>
            </label>
          </div>
        </div>

        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {viewer.canConfigure ? (
          <div className="settings-actions">
            {saved ? <span className="status" role="status">{saved}</span> : null}
            <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={syncAllDocuments}>
              Appliquer à tous les documents existants
            </button>
            <button className="btn btn-primary btn-sm" type="submit" disabled={pending}>
              {pending ? 'Enregistrement…' : 'Enregistrer la charte'}
            </button>
          </div>
        ) : null}
      </form>
    </article>
  );
}

function ProfileCard({ slug, viewer, profile }: { slug: string; viewer: Viewer; profile: OrganisationProfile }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  function submit(fd: FormData) {
    setError(null); setSaved(false);
    start(async () => {
      const res = await updateOrganisationAction(slug, {
        name: String(fd.get('name') ?? ''), sector: String(fd.get('sector') ?? ''), employeeCount: String(fd.get('employeeCount') ?? ''),
      });
      if (res.ok) { setSaved(true); router.refresh(); } else setError(res.error.message);
    });
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Profil de l’organisation</h2>
          <p className="hint">
            Le nom apparaît dans la navigation et sur chaque livrable scellé ; l’effectif s’affiche
            dans l’en-tête de l’organisation. La qualification NIS 2 se fait par entité juridique,
            dans <a href={`/t/${slug}/obligations`}>Obligations</a>.
          </p>
        </div>
        <span className="ds-mono">/t/{profile.slug}</span>
      </div>
      <form onSubmit={keepValues(submit)}>
        <div className="settings-grid">
          <label className="field">Nom de l’organisation
            <input name="name" defaultValue={profile.name} minLength={2} maxLength={160} required disabled={!viewer.canConfigure} />
          </label>
          <label className="field">Secteur d’activité
            <input name="sector" defaultValue={profile.sector ?? ''} maxLength={120} placeholder="Ex. Logistique et transport" disabled={!viewer.canConfigure} />
          </label>
          <label className="field">Effectif (salariés)
            <input name="employeeCount" type="number" min={0} max={100000000} step={1} defaultValue={profile.employeeCount ?? ''} placeholder="Ex. 148" disabled={!viewer.canConfigure} />
          </label>
          <label className="field">Région d’hébergement
            <input value="Union européenne · France" readOnly aria-readonly="true" />
          </label>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {viewer.canConfigure ? (
          <div className="settings-actions">
            {saved ? <span className="status" role="status">Profil enregistré.</span> : null}
            <button className="btn btn-primary btn-sm" type="submit" disabled={pending}>{pending ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        ) : (
          <p className="hint">Lecture seule : la configuration est réservée au propriétaire, à la direction, au RSSI et au responsable qualité.</p>
        )}
      </form>
    </article>
  );
}

function DigestCard({ slug, viewer, enabled }: { slug: string; viewer: Viewer; enabled: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function toggle(next: boolean) {
    setError(null); setOn(next);
    start(async () => {
      const res = await setWeeklyDigestAction(slug, { enabled: next });
      if (res.ok) router.refresh(); else { setOn(!next); setError(res.error.message); }
    });
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Rappels par e-mail</h2>
          <p className="hint">L’e-mail ne contient que des nombres et un lien vers « Mon travail » : aucun titre de risque ni d’incident.</p>
        </div>
      </div>
      <label className={`module-row${on ? ' is-on' : ''}`}>
        <input type="checkbox" role="switch" checked={on} disabled={!viewer.canConfigure || pending} onChange={(e) => toggle(e.target.checked)} />
        <span>
          <b>Récapitulatif du lundi</b>
          <small>Chaque membre reçoit le nombre de ses éléments en retard ou dus sous 7 jours. Rien ne part s’il n’a rien à traiter.</small>
        </span>
      </label>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </article>
  );
}

function EntitiesCard({ slug, viewer, entities }: { slug: string; viewer: Viewer; entities: LegalEntityRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<LegalEntityRow | null | 'new'>(null);
  const [deleting, setDeleting] = useState<LegalEntityRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function remove(entity: LegalEntityRow) {
    setError(null);
    start(async () => {
      const res = await deleteEntityAction(slug, { id: entity.id });
      if (res.ok) { setDeleting(null); router.refresh(); } else setError(res.error.message);
    });
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Entités juridiques</h2>
          <p className="hint">Les sociétés couvertes par vos systèmes de management ; les sites et périmètres s’y rattachent.</p>
        </div>
        {viewer.canConfigure ? <button className="btn btn-ghost btn-sm" onClick={() => setEditing('new')}>+ Ajouter une entité</button> : null}
      </div>
      {entities.length === 0 ? (
        <p className="ds-empty">Aucune entité enregistrée : ajoutez la société principale : elle porte vos sites et sa qualification NIS 2.</p>
      ) : (
        <div className="ds-table-card"><div className="ds-scroll">
          <table className="ds-table" style={{ minWidth: 520 }}>
            <thead><tr><th>Entité</th><th style={{ width: 130 }}>SIREN</th><th style={{ width: 80 }}>Sites</th>{viewer.canConfigure ? <th style={{ width: 204 }} /> : null}</tr></thead>
            <tbody>
              {entities.map((e) => (
                <tr key={e.id} style={{ cursor: 'default' }}>
                  <td><span className="ds-primary">{e.name}</span></td>
                  <td className="ds-mono">{e.siren ?? '-'}</td>
                  <td className="ds-mono">{e.siteCount}</td>
                  {viewer.canConfigure ? (
                    <td style={{ textAlign: 'right' }}>
                      <div className="row-actions">
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(e)}>Modifier</button>
                        <button className="btn btn-danger-ghost btn-sm" onClick={() => { setError(null); setDeleting(e); }}>Supprimer</button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
      {editing ? <EntityDrawer slug={slug} entity={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? (
        <Dialog title="Supprimer cette entité ?" onClose={() => setDeleting(null)}>
          <p className="hint">
            <b>{deleting.name}</b> sera retirée de l’organisation.
            {deleting.siteCount > 0 ? ` Elle porte encore ${deleting.siteCount} site${deleting.siteCount > 1 ? 's' : ''} : la suppression sera refusée tant qu’ils y sont rattachés.` : ''}
          </p>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => setDeleting(null)}>Annuler</button>
            <button className="btn btn-danger btn-sm" onClick={() => remove(deleting)} disabled={pending}>{pending ? 'Suppression…' : 'Supprimer'}</button>
          </div>
        </Dialog>
      ) : null}
    </article>
  );
}

function EntityDrawer({ slug, entity, onClose }: { slug: string; entity: LegalEntityRow | null; onClose: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await saveEntityAction(slug, { id: entity?.id, name: String(fd.get('name') ?? ''), siren: String(fd.get('siren') ?? '') });
      if (res.ok) { onClose(); router.refresh(); } else setError(res.error.message);
    });
  }
  return (
    <Drawer header={<><span className="ds-id" id="entity-title">{entity ? 'Entité' : 'Nouvelle entité'}</span><span className="ds-chip">Organisation</span></>} labelId="entity-title" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <label className="field">Raison sociale<input name="name" defaultValue={entity?.name ?? ''} minLength={2} maxLength={160} required autoFocus /></label>
        <label className="field">SIREN (facultatif)<input name="siren" defaultValue={entity?.siren ?? ''} inputMode="numeric" pattern="[0-9 ]*" placeholder="9 chiffres" /></label>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Enregistrement…' : entity ? 'Enregistrer' : 'Créer'}</button>
        </div>
      </form>
    </Drawer>
  );
}

function SitesCard({ slug, viewer, entities, sites }: { slug: string; viewer: Viewer; entities: LegalEntityRow[]; sites: SiteRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<SiteRow | null | 'new'>(null);
  const [deleting, setDeleting] = useState<SiteRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function remove(site: SiteRow) {
    setError(null);
    start(async () => {
      const res = await deleteSiteAction(slug, { id: site.id });
      if (res.ok) { setDeleting(null); router.refresh(); } else setError(res.error.message);
    });
  }

  return (
    <article className="card settings-card">
      <div className="settings-card-head">
        <div>
          <h2>Sites</h2>
          <p className="hint">Lieux physiques (siège, entrepôts, agences) : ils délimitent vos périmètres et vos audits.</p>
        </div>
        {viewer.canConfigure ? (
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing('new')} disabled={entities.length === 0} title={entities.length === 0 ? 'Créez d’abord une entité juridique' : undefined}>+ Ajouter un site</button>
        ) : null}
      </div>
      {sites.length === 0 ? (
        <p className="ds-empty">{entities.length === 0 ? 'Ajoutez d’abord une entité juridique, puis ses sites.' : 'Aucun site enregistré : ajoutez le siège et les sites opérationnels.'}</p>
      ) : (
        <div className="ds-table-card"><div className="ds-scroll">
          <table className="ds-table" style={{ minWidth: 560 }}>
            <thead><tr><th>Site</th><th>Entité</th><th>Adresse</th>{viewer.canConfigure ? <th style={{ width: 204 }} /> : null}</tr></thead>
            <tbody>
              {sites.map((s) => (
                <tr key={s.id} style={{ cursor: 'default' }}>
                  <td><span className="ds-primary">{s.name}</span></td>
                  <td className="ds-muted">{s.entityName}</td>
                  <td className="ds-muted">{s.address ?? '-'}</td>
                  {viewer.canConfigure ? (
                    <td style={{ textAlign: 'right' }}>
                      <div className="row-actions">
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(s)}>Modifier</button>
                        <button className="btn btn-danger-ghost btn-sm" onClick={() => { setError(null); setDeleting(s); }}>Supprimer</button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
      {editing ? <SiteDrawer slug={slug} site={editing === 'new' ? null : editing} entities={entities} onClose={() => setEditing(null)} /> : null}
      {deleting ? (
        <Dialog title="Supprimer ce site ?" onClose={() => setDeleting(null)}>
          <p className="hint"><b>{deleting.name}</b> sera retiré de l’organisation et détaché des périmètres qui le mentionnent.</p>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => setDeleting(null)}>Annuler</button>
            <button className="btn btn-danger btn-sm" onClick={() => remove(deleting)} disabled={pending}>{pending ? 'Suppression…' : 'Supprimer'}</button>
          </div>
        </Dialog>
      ) : null}
    </article>
  );
}

function SiteDrawer({ slug, site, entities, onClose }: { slug: string; site: SiteRow | null; entities: LegalEntityRow[]; onClose: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await saveSiteAction(slug, { id: site?.id, entityId: String(fd.get('entityId') ?? ''), name: String(fd.get('name') ?? ''), address: String(fd.get('address') ?? '') });
      if (res.ok) { onClose(); router.refresh(); } else setError(res.error.message);
    });
  }
  return (
    <Drawer header={<><span className="ds-id" id="site-title">{site ? 'Site' : 'Nouveau site'}</span><span className="ds-chip">Organisation</span></>} labelId="site-title" onClose={onClose}>
      <form onSubmit={keepValues(submit)}>
        <label className="field">Nom du site<input name="name" defaultValue={site?.name ?? ''} minLength={2} maxLength={160} required autoFocus placeholder="Ex. Entrepôt de Saint-Priest" /></label>
        <label className="field">Entité juridique
          <select name="entityId" defaultValue={site?.entityId ?? entities[0]?.id ?? ''} required>
            {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label className="field">Adresse (facultatif)<textarea name="address" defaultValue={site?.address ?? ''} rows={2} maxLength={300} /></label>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Enregistrement…' : site ? 'Enregistrer' : 'Créer'}</button>
        </div>
      </form>
    </Drawer>
  );
}
