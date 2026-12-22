import { canEditModule, recommendedFrameworks, SCOPE_KIND_SHORT } from '@toron/core';
import { listControls, listFrameworks, listScopes, withTenant, type FrameworkSummary } from '@toron/db';
import { BrandMark, ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Fragment } from 'react';

import { ExportCsvLink } from '@/components/export-csv-link';
import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { ActivateFrameworkButton, CreateFrameworkButton, DeactivateFrameworkButton, FrameworkVisibilityButton } from './catalog-client';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Référentiels · Toron' };

const FRAMEWORK_SUBTITLE: Record<string, string> = {
  iso27001: 'SMSI · Annexe A',
  recyf: 'NIS 2 · ANSSI',
  rgpd: 'Données personnelles',
  iso9001: 'QMS',
  iso27701: 'Vie privée · PIMS',
  iso22301: 'Continuité d’activité',
  dora: 'Résilience TIC · Finance',
  secnumcloud: 'Cloud · ANSSI',
};

// Ce que couvre chaque référentiel, en mots simples, pour choisir avant d'activer.
const FRAMEWORK_PURPOSE: Record<string, string> = {
  iso27001: 'Norme internationale de sécurité de l’information, certifiable.',
  recyf: 'Mesures de cybersécurité attendues par l’ANSSI des entités soumises à NIS 2.',
  rgpd: 'Protection des données personnelles, applicable à toute organisation qui en traite.',
  iso9001: 'Norme internationale de management de la qualité, certifiable.',
  iso27701: 'Extension d’ISO 27001 à la protection de la vie privée.',
  iso22301: 'Norme de continuité d’activité, certifiable.',
  dora: 'Exigé des entités financières de l’UE depuis janvier 2025.',
  secnumcloud: 'Qualification ANSSI des offres de cloud de confiance.',
};

// Taux d'outillage sur les exigences feuilles : les titres de chapitre et les
// objectifs ne portent pas de contrôle, ils ne comptent pas.
function toolingRate(f: FrameworkSummary): number {
  return f.leafRequirementCount === 0 ? 0 : Math.round((f.mappedLeafCount / f.leafRequirementCount) * 100);
}

// Les versions sont saisies tantôt « v2.5 » (ReCyF) tantôt « 2022 » (ISO) :
// on normalise l'affichage à un seul préfixe « v ».
function formatVersion(version: string): string {
  return `v${version.replace(/^v/i, '')}`;
}

export default async function ReferentielsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);
  const canManage = canEditModule(ctx.access, 'referentiels');

  const { frameworks, controls, scopes } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    frameworks: await listFrameworks(tx),
    controls: await listControls(tx),
    scopes: await listScopes(tx),
  }));

  const active = frameworks.filter((f) => f.activatedScopeCount > 0);
  // Un référentiel activé n'est jamais masqué ; les autres se répartissent
  // entre disponibles (visibles) et masqués (rétablissables).
  // Les référentiels recommandés pour la nature des périmètres passent en tête.
  const recommended = recommendedFrameworks(scopes.map((s) => s.kind));
  const available = frameworks
    .filter((f) => f.activatedScopeCount === 0 && !f.hidden)
    .sort((a, b) => Number(recommended.has(b.code)) - Number(recommended.has(a.code)));
  const hidden = frameworks.filter((f) => f.activatedScopeCount === 0 && f.hidden);
  const mutualizedCount = controls.filter((c) => c.mutualized).length;
  const activeCodes = active.map((f) => f.code.toUpperCase());

  return (
    <>
      <Topbar
        crumbRoot="Pilotage"
        crumbCurrent="Référentiels"
        actions={
          <>
            <span className="topbar-crumb" style={{ marginRight: 4 }}>
              {active.length} actif{active.length > 1 ? 's' : ''}
            </span>
            {canManage ? <CreateFrameworkButton slug={slug} /> : null}
            <ExportCsvLink slug={slug} registre="controles" label="Exporter les contrôles" />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Référentiels</h1>
            <p className="sub">
              Les normes et textes que vous suivez. Un contrôle, une preuve ou un document compte pour tous les
              référentiels qui le demandent : vous ne le prouvez qu’une fois.
            </p>
          </div>
        </div>

        {active.length === 0 && available.length === 0 ? (
          <div className="empty-state">
            <span className="brand-ghost">
              <BrandMark size={34} />
            </span>
            <h2>Aucun référentiel activé</h2>
            <p>
              Activez un référentiel pour charger son arbre d’exigences, y rattacher vos contrôles
              internes, et laisser Toron mutualiser ceux qui couvrent plusieurs cadres.
            </p>
          </div>
        ) : null}

        {active.length > 0 ? (
          <>
            <div className="section-rule">
              <span className="section-rule-label">Référentiels actifs ({active.length})</span>
            </div>
            <p className="catalog-note">
              Exigence outillée : au moins un contrôle interne y est rattaché. La conformité se mesure dans une
              campagne d’évaluation, depuis la page du référentiel.
            </p>
            <div className="catalog-grid">
              {active.map((f) => (
                <article className="card fw-card" key={f.id}>
                  <div className="fw-card-head">
                    <div>
                      <div className="fw-card-title">{f.name}</div>
                      <div className="fw-card-meta">
                        {(FRAMEWORK_SUBTITLE[f.code] ?? f.code.toUpperCase())} · {formatVersion(f.version)}
                      </div>
                    </div>
                    <span className={`badge ${f.isBuiltin ? 'badge--builtin' : 'badge--custom'}`}>
                      {f.isBuiltin ? 'Intégré' : 'Interne'}
                    </span>
                  </div>
                  <div className="stat-row">
                    <div className="stat">
                      <div className="stat-value mono">{f.leafRequirementCount}</div>
                      <div className="stat-label">Exigences</div>
                    </div>
                    <div className="stat">
                      <div className="stat-value mono">{f.mappedControlCount}</div>
                      <div className="stat-label">Contrôles rattachés</div>
                    </div>
                    <div className="stat">
                      <div className="stat-value mono">{f.mappedLeafCount}<small>/{f.leafRequirementCount}</small></div>
                      <div className="stat-label">Exigences outillées</div>
                    </div>
                  </div>
                  <div className="tooling" title="Part des exigences auxquelles est rattaché au moins un contrôle interne, directement ou par leur chapitre">
                    <div className="tooling-track">
                      <div className="tooling-fill" style={{ width: `${toolingRate(f)}%` }} />
                    </div>
                    <span className="tooling-pct mono">{toolingRate(f)}%</span>
                  </div>
                  <div className="fw-card-foot">
                    <a className="btn btn-ghost btn-sm" href={`/t/${slug}/referentiels/${f.id}`}>
                      Ouvrir
                    </a>
                    {canManage ? <DeactivateFrameworkButton slug={slug} frameworkId={f.id} name={f.name} /> : null}
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : null}

        {available.length > 0 ? (
          <>
            <div className="section-rule">
              <span className="section-rule-label">Disponibles à l’activation ({available.length})</span>
            </div>
            <div className="catalog-grid catalog-grid--available">
              {available.map((f) => (
                <article className="card fw-card fw-card--available" key={f.id}>
                  <div className="fw-card-head">
                    <div>
                      <div className="fw-card-title">{f.name}</div>
                      <div className="fw-card-meta">
                        {(FRAMEWORK_SUBTITLE[f.code] ?? f.code.toUpperCase())} · {formatVersion(f.version)} ·{' '}
                        {f.leafRequirementCount} exigences
                      </div>
                    </div>
                    <span className={`badge ${f.isBuiltin ? 'badge--builtin' : 'badge--custom'}`}>
                      {f.isBuiltin ? 'Intégré' : 'Interne'}
                    </span>
                  </div>
                  {FRAMEWORK_PURPOSE[f.code] ? <p className="fw-card-desc">{FRAMEWORK_PURPOSE[f.code]}</p> : null}
                  {recommended.has(f.code) ? (
                    <span className="fw-card-reco">
                      Recommandé pour votre périmètre {SCOPE_KIND_SHORT[recommended.get(f.code)!]}
                    </span>
                  ) : null}
                  <div className="fw-card-foot">
                    {/* Consulter avant d'activer : l'activation n'est pas réversible pour l'instant. */}
                    {canManage ? <ActivateFrameworkButton slug={slug} frameworkId={f.id} scopes={scopes} /> : null}
                    <a className="btn btn-ghost btn-sm" href={`/t/${slug}/referentiels/${f.id}`}>
                      Consulter
                    </a>
                    {canManage ? <FrameworkVisibilityButton slug={slug} frameworkId={f.id} hidden={false} /> : null}
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : null}

        {hidden.length > 0 ? (
          <>
            <div className="section-rule">
              <span className="section-rule-label">Masqués ({hidden.length})</span>
            </div>
            <div className="catalog-grid catalog-grid--available">
              {hidden.map((f) => (
                <article className="card fw-card fw-card--available" key={f.id} style={{ opacity: 0.72 }}>
                  <div className="fw-card-head">
                    <div>
                      <div className="fw-card-title">{f.name}</div>
                      <div className="fw-card-meta">
                        {(FRAMEWORK_SUBTITLE[f.code] ?? f.code.toUpperCase())} · {formatVersion(f.version)}
                      </div>
                    </div>
                    <span className="badge badge--builtin">Masqué</span>
                  </div>
                  <div className="fw-card-foot">
                    {canManage ? (
                      <FrameworkVisibilityButton slug={slug} frameworkId={f.id} hidden={true} />
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : null}

        {active.length > 0 ? (
          <div className="mut-band">
            <div className="mut-thread" aria-hidden="true">
              {activeCodes.map((code, i) => (
                <Fragment key={code}>
                  {i > 0 ? <span className="mut-thread-link" /> : null}
                  <span className="chip-ref">{code}</span>
                </Fragment>
              ))}
            </div>
            {mutualizedCount > 0 ? (
              <p>
                <b>
                  {mutualizedCount} contrôle{mutualizedCount > 1 ? 's' : ''} mutualisé
                  {mutualizedCount > 1 ? 's' : ''}
                </b>{' '}
                {mutualizedCount > 1 ? 'couvrent' : 'couvre'} 2 référentiels ou plus : prouvés une
                seule fois.
              </p>
            ) : (
              <p>
                Aucun contrôle mutualisé pour l’instant : rattachez un même contrôle à deux
                référentiels pour le prouver une seule fois.
              </p>
            )}
            {active[0] ? (
              <a className="mut-band-link" href={`/t/${slug}/referentiels/${active[0].id}`}>
                Voir le mapping →
              </a>
            ) : null}
          </div>
        ) : null}
      </main>
    </>
  );
}
