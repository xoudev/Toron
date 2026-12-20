import { moduleForSegment } from '@toron/core';
import type { NavGroup } from '@toron/ui';

import { tNav, type ToronLocale } from '@/lib/i18n';

/**
 * Navigation organisée en 5 domaines clairs et modulaires :
 *  1. Pilotage (cockpit, tâches, analytique, calendrier, rapport, actions)
 *  2. Conformité & Preuves (référentiels, contrôles, documents, preuves, audits, revues d’accès, obligations, RGPD, systèmes IA)
 *  3. Risques & Cyber (registre, EBIOS RM, vulnérabilités, incidents NIS 2, continuité, actifs, dérogations)
 *  4. Tiers & Confiance (fournisseurs, questionnaires sortants/entrants, centre de confiance)
 *  5. Qualité & Système (processus, NC, satisfaction, sensibilisation, revue direction, connecteurs, automatisations, import, paramètres)
 */
export function buildNav(
  slug: string,
  pathname: string,
  urgentWork = 0,
  disabledModules: readonly string[] = [],
  locale: ToronLocale = 'fr',
): NavGroup[] {
  const base = `/t/${slug}`;
  const isActive = (href: string): boolean =>
    href === base ? pathname === base : pathname === href || pathname.startsWith(`${href}/`);
  const l = (k: string) => tNav(locale, k);

  const groups: NavGroup[] = [
    {
      title: l('group_pilotage'),
      items: [
        { label: l('dashboard'), href: base, active: isActive(base), iconPath: '' },
        {
          label: l('my_work'),
          href: `${base}/mon-travail`,
          active: isActive(`${base}/mon-travail`),
          iconPath: '',
          badge: urgentWork > 0 ? String(urgentWork) : undefined,
        },
        { label: l('analytics'), href: `${base}/analytique`, active: isActive(`${base}/analytique`), iconPath: '' },
        { label: l('calendar'), href: `${base}/calendrier`, active: isActive(`${base}/calendrier`), iconPath: '' },
        { label: l('board_report'), href: `${base}/rapport`, active: isActive(`${base}/rapport`), iconPath: '' },
        { label: l('action_plan'), href: `${base}/plan-action`, active: isActive(`${base}/plan-action`), iconPath: '' },
      ],
    },
    {
      title: l('group_conformite'),
      items: [
        { label: l('frameworks'), href: `${base}/referentiels`, active: isActive(`${base}/referentiels`), iconPath: '' },
        { label: l('controls'), href: `${base}/controles`, active: isActive(`${base}/controles`), iconPath: '' },
        { label: l('documents'), href: `${base}/documents`, active: isActive(`${base}/documents`), iconPath: '' },
        { label: l('evidences'), href: `${base}/preuves`, active: isActive(`${base}/preuves`), iconPath: '' },
        { label: l('audits'), href: `${base}/audits`, active: isActive(`${base}/audits`), iconPath: '' },
        { label: l('access_reviews'), href: `${base}/revues-acces`, active: isActive(`${base}/revues-acces`), iconPath: '' },
        { label: l('obligations'), href: `${base}/obligations`, active: isActive(`${base}/obligations`), iconPath: '' },
        { label: l('processing'), href: `${base}/traitements`, active: isActive(`${base}/traitements`), iconPath: '' },
        { label: l('ai_systems'), href: `${base}/systemes-ia`, active: isActive(`${base}/systemes-ia`), iconPath: '' },
      ],
    },
    {
      title: l('group_risques'),
      items: [
        { label: l('risks'), href: `${base}/risques`, active: isActive(`${base}/risques`), iconPath: '' },
        { label: l('ebios'), href: `${base}/ebios`, active: isActive(`${base}/ebios`), iconPath: '' },
        { label: l('vulnerabilities'), href: `${base}/vulnerabilites`, active: isActive(`${base}/vulnerabilites`), iconPath: '' },
        { label: l('incidents'), href: `${base}/incidents`, active: isActive(`${base}/incidents`), iconPath: '' },
        { label: l('continuity'), href: `${base}/continuite`, active: isActive(`${base}/continuite`), iconPath: '' },
        { label: l('assets'), href: `${base}/actifs`, active: isActive(`${base}/actifs`), iconPath: '' },
        { label: l('exceptions'), href: `${base}/derogations`, active: isActive(`${base}/derogations`), iconPath: '' },
      ],
    },
    {
      title: l('group_tiers'),
      items: [
        { label: l('suppliers'), href: `${base}/fournisseurs`, active: isActive(`${base}/fournisseurs`), iconPath: '' },
        { label: l('questionnaires'), href: `${base}/questionnaires`, active: isActive(`${base}/questionnaires`), iconPath: '' },
        { label: l('trust_center'), href: `${base}/confiance`, active: isActive(`${base}/confiance`), iconPath: '' },
      ],
    },
    {
      title: l('group_systeme'),
      items: [
        { label: l('processes'), href: `${base}/processus`, active: isActive(`${base}/processus`), iconPath: '' },
        { label: l('nc'), href: `${base}/non-conformites`, active: isActive(`${base}/non-conformites`), iconPath: '' },
        { label: l('satisfaction'), href: `${base}/satisfaction`, active: isActive(`${base}/satisfaction`), iconPath: '' },
        { label: l('training'), href: `${base}/sensibilisation`, active: isActive(`${base}/sensibilisation`), iconPath: '' },
        { label: l('mgmt_review'), href: `${base}/revue-direction`, active: isActive(`${base}/revue-direction`), iconPath: '' },
        { label: l('connectors'), href: `${base}/connecteurs`, active: isActive(`${base}/connecteurs`), iconPath: '' },
        { label: l('automations'), href: `${base}/automatisations`, active: isActive(`${base}/automatisations`), iconPath: '' },
        { label: l('import_excel'), href: `${base}/import`, active: isActive(`${base}/import`), iconPath: '' },
        { label: l('settings'), href: `${base}/parametres`, active: isActive(`${base}/parametres`), iconPath: '' },
      ],
    },
  ];

  const hidden = (href: string) => {
    const m = moduleForSegment(href.slice(base.length + 1));
    return m !== null && disabledModules.includes(m);
  };
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !hidden(i.href)) }))
    .filter((g) => g.items.length > 0);
}
