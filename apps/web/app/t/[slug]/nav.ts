import { moduleForSegment } from '@toron/core';
import type { NavGroup } from '@toron/ui';

import { tNav, type ToronLocale } from '@/lib/i18n';

// Navigation du produit. L'item actif est déterminé par le chemin courant ;
// « Mon travail » porte le nombre d'échéances dépassées ou à moins de 7 jours.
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
        {
          label: l('dashboard'),
          href: base,
          active: isActive(base),
          iconPath: 'M4 4.5h5.5v5.5H4z M14.5 4.5H20v5.5h-5.5z M4 14.5h5.5V20H4z M14.5 14.5H20V20h-5.5z',
        },
        {
          label: l('my_work'),
          href: `${base}/mon-travail`,
          active: isActive(`${base}/mon-travail`),
          iconPath: 'M5 6.5h2 M10 6.5h9 M5 12h2 M10 12h9 M5 17.5h2 M10 17.5h9',
          badge: urgentWork > 0 ? String(urgentWork) : undefined,
        },
        {
          label: l('analytics'),
          href: `${base}/analytique`,
          active: isActive(`${base}/analytique`),
          iconPath: 'M4 18.5h16 M5.5 15l4-4.5 3.5 3 5.5-7',
        },
        {
          label: l('calendar'),
          href: `${base}/calendrier`,
          active: isActive(`${base}/calendrier`),
          iconPath: 'M4 7.5h16v12.5H4z M8 4v3.5 M16 4v3.5 M4 11.5h16',
        },
        {
          label: l('frameworks'),
          href: `${base}/referentiels`,
          active: isActive(`${base}/referentiels`),
          iconPath: 'M4 6.5h16 M4 12h16 M4 17.5h16',
        },
        {
          label: l('controls'),
          href: `${base}/controles`,
          active: isActive(`${base}/controles`),
          iconPath: 'M5 12.5 9.5 17 19 7.5 M4 4.5h16v16H4z',
        },
        {
          label: l('obligations'),
          href: `${base}/obligations`,
          active: isActive(`${base}/obligations`),
          iconPath: 'M7 3.5h10v17H7z M10 9.5l1.6 1.6L14.5 8 M10 15h4.5',
        },
        {
          label: l('processing'),
          href: `${base}/traitements`,
          active: isActive(`${base}/traitements`),
          iconPath: 'M12 3.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z M5 20.5c.6-3.6 3.4-6 7-6s6.4 2.4 7 6',
        },
        {
          label: l('questionnaires'),
          href: `${base}/questionnaires`,
          active: isActive(`${base}/questionnaires`),
          iconPath: 'M5 4.5h14v15H5z M8.5 9h7 M8.5 12.5h7 M8.5 16h4',
        },
        {
          label: l('trust_center'),
          href: `${base}/confiance`,
          active: isActive(`${base}/confiance`),
          iconPath: 'M12 3.5 19.5 6.5v5.2c0 4.3-3.1 7.6-7.5 8.8-4.4-1.2-7.5-4.5-7.5-8.8V6.5Z M9 12.2l2 2 4-4.2',
        },
        {
          label: l('board_report'),
          href: `${base}/rapport`,
          active: isActive(`${base}/rapport`),
          iconPath: 'M5 20V10 M10 20V4 M15 20v-7 M20 20v-4 M3.5 20.5h17',
        },
        {
          label: l('action_plan'),
          href: `${base}/plan-action`,
          active: isActive(`${base}/plan-action`),
          iconPath: 'M12 4.4 20.4 19H3.6Z M12 10v4 M12 16.4v.2',
        },
      ],
    },
    {
      title: l('group_risques'),
      items: [
        {
          label: l('risks'),
          href: `${base}/risques`,
          active: isActive(`${base}/risques`),
          iconPath: 'M12 3.6 20.4 12 12 20.4 3.6 12Z',
        },
        {
          label: l('ebios'),
          href: `${base}/ebios`,
          active: isActive(`${base}/ebios`),
          iconPath: 'M6 4.5h4v4H6z M14 15.5h4v4h-4z M8 8.5v3a3 3 0 0 0 3 3h3',
        },
        {
          label: l('vulnerabilities'),
          href: `${base}/vulnerabilites`,
          active: isActive(`${base}/vulnerabilites`),
          iconPath: 'M12 3.5l7 3v5.5c0 4.5-3 7.5-7 8.5-4-1-7-4-7-8.5V6.5l7-3z M12 8.5v4 M12 15.2v.3',
        },
        {
          label: l('incidents'),
          href: `${base}/incidents`,
          active: isActive(`${base}/incidents`),
          iconPath: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 8v4.6 M12 15.8v.2',
        },
        {
          label: l('continuity'),
          href: `${base}/continuite`,
          active: isActive(`${base}/continuite`),
          iconPath: 'M19.5 11a7.5 7.5 0 0 0-13.6-4.4 M5 3.5V7h3.5 M4.5 13a7.5 7.5 0 0 0 13.6 4.4 M19 20.5V17h-3.5',
        },
        {
          label: l('assets'),
          href: `${base}/actifs`,
          active: isActive(`${base}/actifs`),
          iconPath: 'M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z M4 7.5l8 3.5 8-3.5 M12 11v9',
        },
      ],
    },
    {
      title: l('group_management'),
      items: [
        {
          label: l('documents'),
          href: `${base}/documents`,
          active: isActive(`${base}/documents`),
          iconPath: 'M7 3.5h6.5L18 8v12.5H7z M13.5 3.5V8H18 M9.5 12.5h6 M9.5 15.5h6',
        },
        {
          label: l('evidences'),
          href: `${base}/preuves`,
          active: isActive(`${base}/preuves`),
          iconPath: 'M6.5 4h11v16h-11z M9.5 8.5h5 M9.5 12h5 M9.5 15.5h3',
        },
        {
          label: l('exceptions'),
          href: `${base}/derogations`,
          active: isActive(`${base}/derogations`),
          iconPath: 'M12 3.5 19.5 6.5v5.2c0 4.3-3.1 7.6-7.5 8.8-4.4-1.2-7.5-4.5-7.5-8.8V6.5Z M9.2 12h5.6',
        },
        {
          label: l('audits'),
          href: `${base}/audits`,
          active: isActive(`${base}/audits`),
          iconPath: 'M9 5.5h6 M7 6.5h10v13H7z M9.5 12.5l1.8 1.8 3.5-3.8',
        },
        {
          label: l('suppliers'),
          href: `${base}/fournisseurs`,
          active: isActive(`${base}/fournisseurs`),
          iconPath: 'M4 8.5 12 4.5l8 4v8l-8 4-8-4z M4 8.5l8 4 8-4 M12 12.5v8',
        },
        {
          label: l('training'),
          href: `${base}/sensibilisation`,
          active: isActive(`${base}/sensibilisation`),
          iconPath: 'M3.5 9 12 5l8.5 4-8.5 4z M7 10.7v4.3c1.4 1.3 3 2 5 2s3.6-.7 5-2v-4.3 M20.5 9v5',
        },
        {
          label: l('mgmt_review'),
          href: `${base}/revue-direction`,
          active: isActive(`${base}/revue-direction`),
          iconPath: 'M4.5 6.5h15v13h-15z M4.5 10.5h15 M8.5 4v4 M15.5 4v4',
        },
      ],
    },
    {
      title: l('group_qualite'),
      items: [
        {
          label: l('processes'),
          href: `${base}/processus`,
          active: isActive(`${base}/processus`),
          iconPath: 'M5 5h5v5H5z M14 14h5v5h-5z M10 7.5h2a3 3 0 0 1 3 3V14',
        },
        {
          label: l('nc'),
          href: `${base}/non-conformites`,
          active: isActive(`${base}/non-conformites`),
          iconPath: 'M8.5 3.5h7L20.5 8.5v7L15.5 20.5h-7L3.5 15.5v-7z M9.7 9.7l4.6 4.6 M14.3 9.7l-4.6 4.6',
        },
        {
          label: l('satisfaction'),
          href: `${base}/satisfaction`,
          active: isActive(`${base}/satisfaction`),
          iconPath: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M8.5 14c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2 M9 9.5v.5 M15 9.5v.5',
        },
      ],
    },
    {
      title: l('group_systeme'),
      items: [
        {
          label: l('connectors'),
          href: `${base}/connecteurs`,
          active: isActive(`${base}/connecteurs`),
          iconPath: 'M7 7h4v4H7z M13 13h4v4h-4z M11 9h2a2 2 0 0 1 2 2v2 M7 15h4',
        },
        {
          label: l('import_excel'),
          href: `${base}/import`,
          active: isActive(`${base}/import`),
          iconPath: 'M12 3.5v10 M8.5 10 12 13.5 15.5 10 M5 15.5v3.5h14v-3.5',
        },
        {
          label: l('settings'),
          href: `${base}/parametres`,
          active: isActive(`${base}/parametres`),
          iconPath: 'M9.5 4.5h5l.7 2.1 1.8 1.1 2.1-.5 2.5 4.3-1.5 1.6v2.1l1.5 1.6-2.5 4.3-2.1-.5-1.8 1.1-.7 2.1h-5l-.7-2.1-1.8-1.1-2.1.5-2.5-4.3 1.5-1.6v-2.1L2.4 11.5l2.5-4.3 2.1.5 1.8-1.1.7-2.1z M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
        },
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
