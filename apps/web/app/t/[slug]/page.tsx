import { canEditModule, groupWork, onboardingProgress, onboardingSteps, urgentWorkCount, type OptionalModule } from '@toron/core';
import {
  getContinuityOverview, getDashboardExtras, getDashboardMetrics, getFrameworkCoverage, getSatisfactionOverview, getTrainingOverview, listControlLibrary,
  listExceptions, listProcesses, withTenant,
} from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';

import { DashboardPriorities, type PriorityItem } from '@/components/dashboard-priorities';
import { WorkRow } from '@/components/work-row';
import { appDb } from '@/lib/db';
import { todayParis } from '@/lib/format';
import { getMyWork } from '@/lib/my-work';
import { getOrganisationOverview } from '@/lib/organisation-overview';
import { getTenantContext } from '@/lib/tenant-context-cache';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Tableau de bord | Toron' };

const BANDS = ['critique', 'eleve', 'moyen', 'faible'] as const;
const BAND_LABEL: Record<(typeof BANDS)[number], string> = {
  critique: 'Critique',
  eleve: 'Élevé',
  moyen: 'Moyen',
  faible: 'Faible',
};

export default async function TenantAccueilPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);

  if (ctx.verdict === 'refuse' || ctx.verdict === 'non_connecte') {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <h1>Accès refusé</h1>
          <p>
            Cette organisation n’existe pas ou vous n’en êtes pas membre. Vérifiez l’adresse ou
            demandez une invitation à son administrateur.
          </p>
          <p className="auth-alt">
            <a href="/organisations">Retour à vos organisations</a>
          </p>
        </div>
      </main>
    );
  }

  if (ctx.verdict === 'totp_requis') {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <h1>{ctx.tenantName}</h1>
          <p>
            Votre rôle exige la double authentification (TOTP). Activez-la pour accéder à cette
            organisation.
          </p>
          <p className="auth-alt">
            <a href={`/securite/2fa?suite=${encodeURIComponent(`/t/${slug}`)}`}>Activer la double authentification</a>
          </p>
        </div>
      </main>
    );
  }

  const overview = await getOrganisationOverview(ctx.tenantId);
  const today = todayParis();
  const { m, x, coverage, processesAlert, controls, controlDrafts, exceptions, training, continuity, satisfaction } = await withTenant(appDb().db, ctx.tenantId, async (tx) => {
    const procs = await listProcesses(tx);
    const library = await listControlLibrary(tx, today);
    return {
      m: await getDashboardMetrics(tx),
      x: await getDashboardExtras(tx),
      coverage: await getFrameworkCoverage(tx),
      processesAlert: procs.filter((p) => p.health === 'en_alerte').length,
      controls: library.filter((c) => c.status === 'actif'),
      controlDrafts: library.filter((c) => c.status === 'brouillon').length,
      exceptions: overview.enabled('derogations') ? await listExceptions(tx, today) : [],
      training: overview.enabled('sensibilisation') ? await getTrainingOverview(tx, today) : null,
      continuity: overview.enabled('continuite') ? await getContinuityOverview(tx, today) : null,
      satisfaction: overview.enabled('satisfaction') ? await getSatisfactionOverview(tx, today) : null,
    };
  });

  const work = await getMyWork(ctx.tenantId, ctx.userId);
  const workGroups = groupWork(work, today);
  const nextUp = workGroups.flatMap((g) => g.items).slice(0, 4);
  const urgent = urgentWorkCount(work, today);
  const overdue = workGroups.find((g) => g.urgency === 'en_retard')?.items.length ?? 0;

  const controlsLate = controls.filter((c) => c.reviewState === 'en_retard').length;
  const controlsIneffective = controls.filter((c) => c.lastResult === 'inefficace').length;
  const controlsMutualized = controls.filter((c) => c.mutualized).length;
  const exceptionsPending = exceptions.filter((e) => e.state === 'en_attente').length;
  const exceptionsLapsed = exceptions.filter((e) => e.state === 'echue').length;
  const base = `/t/${slug}`;
  const steps = onboardingSteps({
    scopes: x.scopesTotal, entities: overview.profile.entityCount, frameworksActive: m.frameworksActive, members: x.membersTotal,
    controlsActive: controls.length, controlsDraft: controlDrafts, risks: m.risksTotal, actions: x.actionsTotal, assets: x.assetsTotal,
    assessments: x.assessmentsTotal, evidences: m.evidencesTotal, documentsPublished: m.documentsTotal - m.documentsUnpublished,
    firstActiveFrameworkId: coverage[0]?.frameworkId ?? null,
  });
  const progress = onboardingProgress(steps);
  const hasData = m.risksTotal + m.actionsOpen + m.evidencesTotal + m.documentsTotal + controls.length + x.incidentsOpen + x.ncOpen > 0;
  const toEvaluate = coverage.reduce((n, f) => n + (f.campaign?.score.counts.a_evaluer ?? 0), 0);

  const on = (module?: OptionalModule) => !module || overview.enabled(module);
  const rawPriorities: { n: number; one: string; many: string; tag: string; href: string; tone: 'danger' | 'warn'; module?: OptionalModule }[] = [
    { n: m.actionsOverdue, one: 'action en retard', many: 'actions en retard', tag: 'Action', href: `${base}/plan-action?statut=en_retard`, tone: 'danger' },
    { n: x.incidentsOpen, one: 'incident en cours (échéances NIS 2)', many: 'incidents en cours (échéances NIS 2)', tag: 'NIS 2', href: `${base}/incidents`, tone: 'danger', module: 'incidents' },
    { n: controlsIneffective, one: 'contrôle jugé inefficace', many: 'contrôles jugés inefficaces', tag: 'Contrôle', href: `${base}/controles`, tone: 'danger' },
    { n: exceptionsLapsed, one: 'dérogation échue sans clôture', many: 'dérogations échues sans clôture', tag: 'Dérogation', href: `${base}/derogations`, tone: 'danger', module: 'derogations' },
    { n: training && !training.ownersAsLeaders ? training.untrained : 0, one: 'dirigeant sans formation cybersécurité à jour', many: 'dirigeants sans formation cybersécurité à jour', tag: 'NIS 2', href: `${base}/sensibilisation`, tone: 'danger', module: 'sensibilisation' },
    { n: continuity?.objectiveMissed ?? 0, one: 'objectif de reprise manqué au dernier exercice', many: 'objectifs de reprise manqués au dernier exercice', tag: 'Continuité', href: `${base}/continuite`, tone: 'danger', module: 'continuite' },
    { n: x.ncOpen, one: 'non-conformité ouverte', many: 'non-conformités ouvertes', tag: 'Qualité', href: `${base}/non-conformites`, tone: 'warn', module: 'non_conformites' },
    { n: controlsLate, one: 'contrôle en retard de revue', many: 'contrôles en retard de revue', tag: 'Contrôle', href: `${base}/controles`, tone: 'warn' },
    { n: exceptionsPending, one: 'demande de dérogation à trancher', many: 'demandes de dérogation à trancher', tag: 'Dérogation', href: `${base}/derogations`, tone: 'warn', module: 'derogations' },
    { n: training?.ownersAsLeaders ? training.untrained : 0, one: 'propriétaire sans formation cybersécurité à jour', many: 'propriétaires sans formation cybersécurité à jour', tag: 'Formation', href: `${base}/sensibilisation`, tone: 'warn', module: 'sensibilisation' },
    { n: training?.dueSoon ?? 0, one: 'formation de dirigeant à renouveler sous deux mois', many: 'formations de dirigeants à renouveler sous deux mois', tag: 'Formation', href: `${base}/sensibilisation`, tone: 'warn', module: 'sensibilisation' },
    { n: training?.withoutSheet ?? 0, one: 'feuille d’émargement à déposer', many: 'feuilles d’émargement à déposer', tag: 'Formation', href: `${base}/sensibilisation`, tone: 'warn', module: 'sensibilisation' },
    { n: continuity?.criticalUntested ?? 0, one: 'activité critique sans exercice depuis un an', many: 'activités critiques sans exercice depuis un an', tag: 'Continuité', href: `${base}/continuite`, tone: 'warn', module: 'continuite' },
    { n: continuity?.biaDue ?? 0, one: 'bilan d’impact à revoir', many: 'bilans d’impact à revoir', tag: 'Continuité', href: `${base}/continuite`, tone: 'warn', module: 'continuite' },
    { n: satisfaction?.belowTarget ?? 0, one: 'enquête de satisfaction sous l’objectif', many: 'enquêtes de satisfaction sous l’objectif', tag: 'Qualité', href: `${base}/satisfaction`, tone: 'warn', module: 'satisfaction' },
    { n: m.risksAttention, one: 'acceptation de risque à traiter', many: 'acceptations de risque à traiter', tag: 'Risque', href: `${base}/risques`, tone: 'warn', module: 'risques' },
    { n: m.evidencesStale, one: 'preuve à renouveler', many: 'preuves à renouveler', tag: 'Preuve', href: `${base}/preuves`, tone: 'warn' },
    { n: m.documentsReviewOverdue, one: 'document à revoir', many: 'documents à revoir', tag: 'Document', href: `${base}/documents`, tone: 'warn' },
    { n: processesAlert, one: 'processus en alerte', many: 'processus en alerte', tag: 'Processus', href: `${base}/processus`, tone: 'warn', module: 'processus' },
  ];

  const priorities: PriorityItem[] = rawPriorities
    .filter((p) => p.n > 0 && on(p.module))
    .map((p) => ({
      id: `${p.href}:${p.one}`,
      n: p.n,
      label: p.n > 1 ? p.many : p.one,
      tag: p.tag,
      href: p.href,
      tone: p.tone,
    }));

  const rawMgmt: { label: string; value: number; sub?: string; href: string; module?: OptionalModule }[] = [
    { label: x.auditsInProgress > 1 ? 'Audits en cours' : 'Audit en cours', value: x.auditsInProgress, href: `${base}/audits`, module: 'audits' },
    { label: x.ncOpen > 1 ? 'Non-conformités ouvertes' : 'Non-conformité ouverte', value: x.ncOpen, href: `${base}/non-conformites`, module: 'non_conformites' },
    { label: x.incidentsOpen > 1 ? 'Incidents en cours' : 'Incident en cours', value: x.incidentsOpen, href: `${base}/incidents`, module: 'incidents' },
    { label: x.processesTotal > 1 ? 'Processus cartographiés' : 'Processus cartographié', value: x.processesTotal, sub: x.processesTotal === 0 ? undefined : processesAlert > 0 ? `${processesAlert} en alerte` : 'tout va bien', href: `${base}/processus`, module: 'processus' },
    { label: x.reviewsHeld > 1 ? 'Revues de direction' : 'Revue de direction', value: x.reviewsHeld, href: `${base}/revue-direction`, module: 'revue_direction' },
    { label: 'Catalogue normes', value: x.frameworksAvailable, sub: `${x.requirementsTotal.toLocaleString('fr-FR')} exigences`, href: `${base}/referentiels` },
  ];
  const mgmt = rawMgmt.filter((t) => on(t.module));

  const pct = m.coveragePct ?? 0;
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - pct / 100);
  const riskSum = Math.max(1, BANDS.reduce((s, b) => s + m.risksByBand[b], 0));

  const vitals: { label: string; value: number; status: string; tone: 'ok' | 'warn' | 'danger' | 'neutral'; href: string }[] = [
    {
      label: 'Contrôles actifs',
      value: controls.length,
      status:
        controls.length === 0
          ? controlDrafts > 0 ? `${controlDrafts} brouillons` : 'Aucun contrôle'
          : controlsIneffective > 0
            ? `${controlsIneffective} inefficace${controlsIneffective > 1 ? 's' : ''}`
            : controlsLate > 0
              ? `${controlsLate} revue${controlsLate > 1 ? 's' : ''} en retard`
              : `${controlsMutualized} mutualisé${controlsMutualized > 1 ? 's' : ''}`,
      tone: controlsIneffective > 0 ? 'danger' : controlsLate > 0 ? 'warn' : controls.length > 0 ? 'ok' : 'neutral',
      href: `${base}/controles`,
    },
    {
      label: 'Plan d’action',
      value: m.actionsOpen,
      status: m.actionsOpen === 0 ? 'Soldé' : m.actionsOverdue > 0 ? `${m.actionsOverdue} en retard` : 'Dans les délais',
      tone: m.actionsOverdue > 0 ? 'danger' : m.actionsOpen > 0 ? 'warn' : 'ok',
      href: `${base}/plan-action`,
    },
    {
      label: 'Preuves au coffre',
      value: m.evidencesTotal,
      status: m.evidencesTotal === 0 ? 'Aucune preuve' : m.evidencesStale > 0 ? `${m.evidencesStale} à renouveler` : 'Toutes valides',
      tone: m.evidencesStale > 0 ? 'warn' : m.evidencesTotal > 0 ? 'ok' : 'neutral',
      href: `${base}/preuves`,
    },
    {
      label: 'Documents SMSI',
      value: m.documentsTotal,
      status:
        m.documentsTotal === 0
          ? 'Aucun document'
          : m.documentsReviewOverdue > 0
            ? `${m.documentsReviewOverdue} à revoir`
            : m.documentsUnpublished > 0
              ? `${m.documentsUnpublished} à publier`
              : 'Revues à jour',
      tone: m.documentsReviewOverdue > 0 ? 'warn' : m.documentsTotal > 0 ? 'ok' : 'neutral',
      href: `${base}/documents`,
    },
  ];

  return (
    <>
      <Topbar crumbRoot={ctx.tenantName} crumbCurrent="Tableau de bord" actions={<ThemeToggle />} />
      <main className="app-page cockpit-page">
        <header className="cockpit-header">
          <div>
            <h1>Bonjour {ctx.userName.split(' ')[0]}</h1>
            <p className="cockpit-lead">
              {urgent === 0
                ? 'Rien d’urgent pour vous cette semaine.'
                : `${urgent} élément${urgent > 1 ? 's vous attendent' : ' vous attend'} cette semaine${overdue > 0 ? `, ${overdue === urgent ? (overdue > 1 ? 'tous en retard' : 'en retard') : `dont ${overdue} en retard`}` : ''}.`}
              {m.coveragePct === null ? null : ` ${ctx.tenantName} est à ${m.coveragePct}\u00a0% de conformité sur ${m.frameworksActive} référentiel${m.frameworksActive > 1 ? 's' : ''}.`}
            </p>
          </div>
          <div className="cockpit-header-actions">
            <a className="btn btn-ghost" href={`${base}/rapport`}>Rapport de direction</a>
            <a className="btn btn-primary" href={`${base}/mon-travail`}>Voir mon travail</a>
          </div>
        </header>

        {!progress.complete && canEditModule(ctx.access, 'referentiels') ? (
          <section className="cockpit-panel onboarding" aria-labelledby="onboarding-title">
            <div className="onboarding-head">
              <div>
                <h2 id="onboarding-title">Mise en route</h2>
                <p>Chaque étape se valide automatiquement dès que la donnée existe dans votre espace.</p>
              </div>
              <span className="onboarding-count mono">{progress.done}/{progress.total}</span>
            </div>
            <div className="onboarding-bar" aria-hidden="true"><span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} /></div>
            <ol className="onboarding-steps">
              {steps.map((s) => (
                <li key={s.key} className={s.done ? 'is-done' : undefined}>
                  <span className="onboarding-check" aria-hidden="true">{s.done ? '✓' : ''}</span>
                  <div>
                    <b>{s.title}</b>
                    <small>{s.detail}</small>
                  </div>
                  {s.done ? <span className="onboarding-state">Fait</span> : <a className="btn btn-ghost btn-sm" href={`${base}${s.path}`}>{s.cta}</a>}
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        <section className="cockpit-panel cockpit-next" aria-labelledby="next-title">
          <div className="cockpit-panel-head">
            <h2 id="next-title">Ce qui vous attend</h2>
            {work.length > nextUp.length ? <a className="vitals-link" href={`${base}/mon-travail`}>Tout voir ({work.length})</a> : null}
          </div>
          {nextUp.length === 0 ? (
            <p className="dash-empty-note">
              Aucun élément ne vous est confié pour l’instant. Les actions, validations et lectures qu’on vous attribue apparaîtront ici.
            </p>
          ) : (
            <ul className="work-items">
              {nextUp.map((i) => <li key={`${i.kind}-${i.id}`}><WorkRow slug={slug} today={today} item={i} /></li>)}
            </ul>
          )}
        </section>

        <div className="cockpit-cols">
          <div className="cockpit-side">
            <article className="cockpit-panel cockpit-posture">
              <div className="posture-top">
                <div className="posture-ring-wrap">
                  <svg className="posture-ring" viewBox="0 0 112 112" width="112" height="112" aria-hidden="true">
                    <circle className="posture-ring-track" cx="56" cy="56" r={ringRadius} />
                    <circle
                      className="posture-ring-arc"
                      cx="56"
                      cy="56"
                      r={ringRadius}
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={m.coveragePct === null ? ringCircumference : ringOffset}
                    />
                  </svg>
                  <div className="posture-ring-center">
                    <span className="posture-ring-val mono">
                      {m.coveragePct === null ? 'N/A' : `${m.coveragePct}%`}
                    </span>
                    <span className="posture-ring-sub">Conformité</span>
                  </div>
                </div>

                <div className="posture-meta">
                  <div className="posture-pills">
                    <span className="posture-pill posture-pill--volt">
                      <span className="mono">{controlsMutualized}</span> contrôle{controlsMutualized > 1 ? 's' : ''} mutualisé{controlsMutualized > 1 ? 's' : ''}
                    </span>
                    <span className="posture-pill">
                      <span className="mono">{m.frameworksActive}</span> référentiel{m.frameworksActive > 1 ? 's' : ''} actif{m.frameworksActive > 1 ? 's' : ''}
                    </span>
                  </div>
                  <p className="posture-lead">
                    {m.coveragePct === null
                      ? 'Lancez votre première campagne d’évaluation pour calculer la couverture par référentiel.'
                      : `${m.gaps} écart${m.gaps > 1 ? 's' : ''} relevé${m.gaps > 1 ? 's' : ''} et ${toEvaluate} exigence${toEvaluate > 1 ? 's' : ''} à évaluer sur la dernière campagne.`}
                  </p>
                </div>
              </div>

              {coverage.length > 0 ? (
                <div className="posture-frameworks">
                  <div className="posture-frameworks-head">
                    <span>Couverture par référentiel</span>
                    <a href={`${base}/referentiels`}>Catalogue →</a>
                  </div>
                  <ul className="fw-telemetry-list">
                    {coverage.map((f) => {
                      const score = f.campaign?.score.scorePct ?? null;
                      return (
                        <li key={f.frameworkId}>
                          <a className="fw-telemetry-row" href={`${base}/referentiels/${f.frameworkId}`}>
                            <div className="fw-telemetry-info">
                              <b>{f.name}</b>
                              <small>{f.campaign ? f.campaign.label : 'Aucune campagne lancée'}</small>
                            </div>
                            {score !== null && f.campaign ? (
                              <div className="fw-telemetry-metrics">
                                <div className="fw-telemetry-bar" aria-hidden="true">
                                  <span style={{ width: `${score}%` }} />
                                </div>
                                <div className="fw-telemetry-nums">
                                  <b className="mono">{score}%</b>
                                  <span className={f.campaign.score.gaps > 0 ? 'is-alert' : undefined}>
                                    {f.campaign.score.gaps} écart{f.campaign.score.gaps > 1 ? 's' : ''}
                                  </span>
                                  <span>{f.campaign.score.counts.a_evaluer} à évaluer</span>
                                </div>
                              </div>
                            ) : (
                              <span className="fw-telemetry-cta mono">Lancer l’évaluation →</span>
                            )}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </article>

            <DashboardPriorities items={priorities} hasData={hasData} />
          </div>

          <div className="cockpit-side">
            <article className="cockpit-panel cockpit-vitals">
              {on('risques') ? (
                <div className="vitals-risk-block">
                  <div className="cockpit-panel-head" style={{ marginBottom: 10 }}>
                    <div className="cockpit-head-title">
                      <h2>Exposition aux risques</h2>
                      <span className="cockpit-count is-zero">{m.risksTotal}</span>
                    </div>
                    <a className="vitals-link" href={`${base}/risques`}>Registre →</a>
                  </div>

                  <div className="risk-bar-stack" aria-hidden="true">
                    {BANDS.map((b) => {
                      const n = m.risksByBand[b];
                      if (n === 0) return null;
                      return (
                        <span
                          key={b}
                          className={`risk-bar-seg seg--${b}`}
                          style={{ flex: `${n} 0 0%` }}
                          title={`${n} ${BAND_LABEL[b]}`}
                        />
                      );
                    })}
                    {m.risksTotal === 0 ? <span className="risk-bar-empty" /> : null}
                  </div>

                  <div className="risk-band-chips">
                    {BANDS.map((b) => {
                      const n = m.risksByBand[b];
                      const share = m.risksTotal > 0 ? Math.round((n / riskSum) * 100) : 0;
                      return (
                        <a
                          key={b}
                          href={`${base}/risques`}
                          className={`risk-band-chip${n === 0 ? ' is-muted' : ''}`}
                          title={`${n} risque${n > 1 ? 's' : ''} (${share}%)`}
                        >
                          <span className={`risk-chip-dot seg--${b}`} />
                          <span>{BAND_LABEL[b]}</span>
                          <b className="mono">{n}</b>
                        </a>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="vitals-ledger">
                <div className="vitals-ledger-head">En bref</div>
                <ul className="ledger-list">
                  {vitals.map((v) => (
                    <li key={v.label}>
                      <a className="ledger-row" href={v.href}>
                        <span className="ledger-label">{v.label}</span>
                        <span className={`ledger-pill tone--${v.tone}`}>{v.status}</span>
                        <b className="ledger-val mono">{v.value}</b>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </article>

            <article className="cockpit-panel">
              <div className="cockpit-panel-head">
                <h2>Système de management</h2>
              </div>
              <div className="mgmt-matrix">
                {mgmt.map((t) => (
                  <a className="mgmt-cell" href={t.href} key={t.label}>
                    <span className="mgmt-val mono">{t.value}</span>
                    <span className="mgmt-label">{t.label}</span>
                    {t.sub ? <span className="mgmt-sub mono">{t.sub}</span> : null}
                  </a>
                ))}
              </div>
            </article>

            <article className="cockpit-panel">
              <div className="cockpit-panel-head">
                <h2>Accès direct</h2>
              </div>
              <div className="quick-dock">
                {on('ebios') ? (
                  <a className="quick-dock-item" href={`${base}/ebios`}>
                    <span>Ateliers EBIOS RM</span>
                    <small>L’analyse de risques guidée, étape par étape</small>
                  </a>
                ) : null}
                {on('incidents') ? (
                  <a className="quick-dock-item" href={`${base}/incidents`}>
                    <span>Incidents et alertes</span>
                    <small>Les délais de déclaration sont suivis pour vous</small>
                  </a>
                ) : null}
                <a className="quick-dock-item" href={`${base}/rapport`}>
                  <span>Rapport de direction</span>
                  <small>La synthèse à présenter en comité</small>
                </a>
                <a className="quick-dock-item" href={`${base}/import`}>
                  <span>Import Excel</span>
                  <small>Reprenez vos fichiers existants</small>
                </a>
              </div>
            </article>
          </div>
        </div>
      </main>
    </>
  );
}
