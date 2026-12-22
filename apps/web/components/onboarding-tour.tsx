'use client';

import { BrandMark } from '@toron/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

const STORAGE_DONE_KEY = 'toron-onboarding-v1-done';
const STORAGE_STEP_KEY = 'toron-onboarding-v1-step';
const TOUR_START_EVENT = 'toron:onboarding:start';

interface TourStep {
  id: string;
  routeSuffix: string;
  selector: string | null;
  badge: string;
  title: string;
  body: string;
  bullets?: string[];
  placement?: 'auto' | 'right' | 'bottom' | 'top' | 'left';
}

const STEPS: TourStep[] = [
  {
    id: 'welcome',
    routeSuffix: '',
    selector: null,
    badge: 'Bienvenue',
    title: 'Faites le tour de Toron en une minute',
    body: 'On vous montre où trouver votre travail, comment suivre la conformité et que faire en cas d’incident.',
    bullets: [
      'Vous naviguez dans les vrais écrans de votre organisation',
      'Rien n’est modifié pendant la visite',
      'Vous pouvez l’arrêter avec Échap et la relancer depuis le menu',
    ],
  },
  {
    id: 'travail',
    routeSuffix: '',
    selector: '.cockpit-next',
    badge: 'Votre travail',
    title: 'Commencez par ce qui vous attend',
    body: 'Actions, validations, documents à lire : tout ce qu’on vous confie est ici, le plus urgent en premier. Une ligne ouvre directement l’élément à traiter.',
    placement: 'bottom',
  },
  {
    id: 'posture',
    routeSuffix: '',
    selector: '.cockpit-posture',
    badge: 'Conformité',
    title: 'Où en est votre organisation',
    body: 'Le pourcentage résume vos évaluations. Un contrôle rempli une fois compte pour tous les référentiels qui l’exigent, sans double saisie.',
    placement: 'bottom',
  },
  {
    id: 'vitals',
    routeSuffix: '',
    selector: '.cockpit-vitals',
    badge: 'En bref',
    title: 'Vos risques et vos chiffres clés',
    body: 'La répartition de vos risques, puis les contrôles, actions, preuves et documents. Chaque ligne ouvre l’écran concerné.',
    placement: 'left',
  },
  {
    id: 'triage',
    routeSuffix: '',
    selector: '.cockpit-triage',
    badge: 'À surveiller',
    title: 'Ce qui bloque, pour toute l’organisation',
    body: 'Les points critiques d’abord, ceux à surveiller ensuite. Chaque ligne ouvre la liste à corriger.',
    placement: 'right',
  },
  {
    id: 'sidebar',
    routeSuffix: '',
    selector: '.sidebar-nav',
    badge: 'Menu',
    title: 'Tous les écrans, rangés par thème',
    body: 'Cliquez sur un thème pour le déplier. Seuls les modules activés pour votre organisation apparaissent.',
    placement: 'right',
  },
  {
    id: 'topbar',
    routeSuffix: '',
    selector: '.topbar-actions',
    badge: 'Recherche',
    title: 'Retrouvez tout avec Ctrl K',
    body: 'Depuis n’importe quel écran, cherchez un risque, une exigence ou une preuve. À côté : vos notifications et le choix entre affichage clair et sombre.',
    placement: 'bottom',
  },
  {
    id: 'risques',
    routeSuffix: '/risques',
    selector: '.risk-overview',
    badge: 'Risques',
    title: 'La carte de vos risques',
    body: 'Cliquez sur une case pour voir les risques qui s’y trouvent. Ouvrez un risque pour le traiter ou faire signer son acceptation.',
    placement: 'bottom',
  },
  {
    id: 'ebios',
    routeSuffix: '/ebios',
    selector: '.eb-killchain',
    badge: 'EBIOS RM',
    title: 'L’analyse de risques pas à pas',
    body: 'Décrivez comment une attaque pourrait se dérouler, en quatre phases. Toron en déduit la vraisemblance et ajoute le risque au registre.',
    placement: 'top',
  },
  {
    id: 'incidents',
    routeSuffix: '/incidents',
    selector: '.inc-detail',
    badge: 'Incidents',
    title: 'Les délais de déclaration sont suivis pour vous',
    body: 'Dès qu’un incident est jugé important, Toron lance les échéances ANSSI (24 h, 72 h, un mois) et CNIL, et garde la trace de chaque étape.',
    placement: 'left',
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function OnboardingTourTrigger() {
  return (
    <button
      type="button"
      className="sidebar-tour-btn"
      onClick={() => window.dispatchEvent(new CustomEvent(TOUR_START_EVENT))}
    >
      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" />
        <path d="M6.6 5.4 10.6 8l-4 2.6V5.4z" fill="currentColor" stroke="none" />
      </svg>
      <span>Visite guidée</span>
    </button>
  );
}

export function OnboardingTour({ slug }: { slug: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [active, setActive] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [vw, setVw] = useState(1440);
  const [vh, setVh] = useState(900);

  const base = `/t/${slug}`;
  const step = STEPS[stepIdx] ?? STEPS[0]!;

  const finishTour = useCallback((returnToDashboard = false) => {
    setActive(false);
    setRect(null);
    try {
      localStorage.setItem(STORAGE_DONE_KEY, '1');
      sessionStorage.removeItem(STORAGE_STEP_KEY);
    } catch {
      // ignore storage errors
    }
    if (returnToDashboard && pathname !== base) {
      router.push(base);
    }
  }, [base, pathname, router]);

  const goToStep = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0) return;
      if (nextIndex >= STEPS.length) {
        finishTour(true);
        return;
      }
      const nextStep = STEPS[nextIndex]!;
      setStepIdx(nextIndex);
      try {
        sessionStorage.setItem(STORAGE_STEP_KEY, String(nextIndex));
      } catch {
        // ignore
      }
      const targetPath = `${base}${nextStep.routeSuffix}`;
      if (pathname !== targetPath) {
        setRect(null);
        router.push(targetPath);
      }
    },
    [base, finishTour, pathname, router],
  );

  // Resume cross-route tour or auto-start once on first visit to the dashboard
  useEffect(() => {
    try {
      const savedStep = sessionStorage.getItem(STORAGE_STEP_KEY);
      if (savedStep !== null) {
        const parsed = Number(savedStep);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed < STEPS.length) {
          setStepIdx(parsed);
          setActive(true);
          return;
        }
      }
      const done = localStorage.getItem(STORAGE_DONE_KEY);
      if (!done && pathname === base) {
        const timer = window.setTimeout(() => {
          setStepIdx(0);
          setActive(true);
        }, 550);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // ignore
    }
  }, [base, pathname]);

  // Listen for manual replay trigger
  useEffect(() => {
    const onStart = () => {
      setStepIdx(0);
      setActive(true);
      try {
        sessionStorage.setItem(STORAGE_STEP_KEY, '0');
      } catch {
        // ignore
      }
      if (pathname !== base) {
        setRect(null);
        router.push(base);
      }
    };
    window.addEventListener(TOUR_START_EVENT, onStart);
    return () => window.removeEventListener(TOUR_START_EVENT, onStart);
  }, [base, pathname, router]);

  // Keyboard shortcuts (Esc / Left / Right)
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finishTour(false);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToStep(stepIdx + 1);
      } else if (e.key === 'ArrowLeft' && stepIdx > 0) {
        e.preventDefault();
        goToStep(stepIdx - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, finishTour, goToStep, stepIdx]);

  // Locate target element and track its live bounding rect across route changes/scroll/resize
  useLayoutEffect(() => {
    if (!active) return;
    const updateViewport = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
    };
    updateViewport();

    if (!step.selector) {
      setRect(null);
      window.addEventListener('resize', updateViewport);
      return () => window.removeEventListener('resize', updateViewport);
    }

    const expectedPath = `${base}${step.routeSuffix}`;
    if (pathname !== expectedPath) {
      setRect(null);
      return;
    }

    let rafId = 0;
    let scrolledOnce = false;
    let ro: ResizeObserver | null = null;
    let observedEl: HTMLElement | null = null;

    const measure = () => {
      const el = document.querySelector<HTMLElement>(step.selector!);
      if (!el) {
        setRect(null);
        return;
      }

      if (observedEl !== el) {
        ro?.disconnect();
        observedEl = el;
        ro = new ResizeObserver(() => {
          window.cancelAnimationFrame(rafId);
          rafId = window.requestAnimationFrame(measure);
        });
        ro.observe(el);
      }

      const inChrome = Boolean(el.closest('.topbar, .sidebar'));

      if (!scrolledOnce && !inChrome) {
        scrolledOnce = true;
        const r0 = el.getBoundingClientRect();
        const headerClearance = 76;
        if (r0.top < headerClearance || r0.bottom > window.innerHeight - 28) {
          const targetY = Math.max(0, window.scrollY + r0.top - headerClearance - 16);
          window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
        }
      }

      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return;
      const pad = inChrome ? 6 : 10;
      const minTop = inChrome ? 4 : 64;
      const top = Math.max(minTop, r.top - pad);
      const left = Math.max(6, r.left - pad);
      const right = Math.min(window.innerWidth - 6, r.right + pad);
      const bottom = Math.min(window.innerHeight - 6, r.bottom + pad);
      setRect({
        top,
        left,
        width: Math.max(40, right - left),
        height: Math.max(40, bottom - top),
      });
      setVw(window.innerWidth);
      setVh(window.innerHeight);
    };

    measure();
    const mo = new MutationObserver(() => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    });
    mo.observe(document.body, { childList: true, subtree: true });

    const settle1 = window.setTimeout(measure, 120);
    const settle2 = window.setTimeout(measure, 420);
    const onScrollOrResize = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      mo.disconnect();
      ro?.disconnect();
      window.clearTimeout(settle1);
      window.clearTimeout(settle2);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [active, base, pathname, step]);

  if (!active) return null;

  const isWelcome = step.selector === null || rect === null;
  const isLast = stepIdx === STEPS.length - 1;
  const pct = Math.round(((stepIdx + 1) / STEPS.length) * 100);

  // Smart popover coordinates clamped safely within viewport with zero overlap
  let cardStyle: React.CSSProperties = {};
  if (!isWelcome && rect) {
    const cardW = Math.min(390, vw - 32);
    const cardH = 264;
    const gap = 18;
    let top: number;
    let left: number;

    const pref = step.placement ?? 'auto';
    if (pref === 'right' && rect.left + rect.width + gap + cardW < vw - 16) {
      left = rect.left + rect.width + gap;
      top = rect.top;
    } else if (pref === 'left' && rect.left - gap - cardW > 16) {
      left = rect.left - gap - cardW;
      top = rect.top;
    } else if (pref === 'top' && rect.top - gap - cardH > 16) {
      top = rect.top - gap - cardH;
      left = rect.left;
    } else if (rect.top + rect.height + gap + cardH < vh - 16) {
      top = rect.top + rect.height + gap;
      left = rect.left;
    } else if (rect.top - gap - cardH > 16) {
      top = rect.top - gap - cardH;
      left = rect.left;
    } else if (rect.left - gap - cardW > 16) {
      left = rect.left - gap - cardW;
      top = Math.max(16, rect.top);
    } else {
      top = Math.max(16, vh - cardH - 20);
      left = Math.max(16, (vw - cardW) / 2);
    }

    left = Math.min(vw - cardW - 16, Math.max(16, left));
    top = Math.min(vh - cardH - 16, Math.max(16, top));
    cardStyle = { top, left, width: cardW };
  }

  return (
    <div className="tour-root" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {/* 4-panel frosted backdrop blur leaving the focused UI 100% sharp & unblurred */}
      {isWelcome || !rect ? (
        <div className="tour-blur-full" onClick={() => finishTour(false)} />
      ) : (
        <>
          <div
            className="tour-blur-pane"
            style={{ top: 0, left: 0, right: 0, height: rect.top }}
            onClick={() => finishTour(false)}
          />
          <div
            className="tour-blur-pane"
            style={{ top: rect.top + rect.height, left: 0, right: 0, bottom: 0 }}
            onClick={() => finishTour(false)}
          />
          <div
            className="tour-blur-pane"
            style={{ top: rect.top, left: 0, width: rect.left, height: rect.height }}
            onClick={() => finishTour(false)}
          />
          <div
            className="tour-blur-pane"
            style={{
              top: rect.top,
              left: rect.left + rect.width,
              right: 0,
              height: rect.height,
            }}
            onClick={() => finishTour(false)}
          />
          <div
            className="tour-spotlight"
            aria-hidden="true"
            style={{
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
            }}
          />
        </>
      )}

      {/* Floating Tour Card */}
      <div
        className={`tour-card${isWelcome ? ' tour-card--center' : ''}`}
        style={isWelcome ? undefined : cardStyle}
      >
        <div className="tour-progress" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>

        <div className="tour-head">
          <span className="tour-badge">
            {isWelcome ? <BrandMark size={14} /> : null}
            {step.badge}
          </span>
          <button
            type="button"
            className="tour-close"
            onClick={() => finishTour(false)}
            aria-label="Fermer la visite guidée"
            title="Fermer (Échap)"
          >
            ×
          </button>
        </div>

        <h2 id="tour-title" className="tour-title">{step.title}</h2>
        <p className="tour-body">{step.body}</p>

        {step.bullets ? (
          <ul className="tour-bullets">
            {step.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        ) : null}

        <div className="tour-foot">
          <div className="tour-step-meta">
            <span className="mono">{stepIdx + 1} / {STEPS.length}</span>
            <button type="button" className="tour-skip" onClick={() => finishTour(false)}>
              Passer
            </button>
          </div>
          <div className="tour-nav">
            {stepIdx > 0 ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => goToStep(stepIdx - 1)}
              >
                Précédent
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => goToStep(stepIdx + 1)}
            >
              {stepIdx === 0 ? 'Démarrer la visite' : isLast ? 'Terminer' : 'Suivant →'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
