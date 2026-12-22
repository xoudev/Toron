import { createHash } from 'node:crypto';

// Organisation de démonstration : Nullsec Corp, entreprise fictive de sécurité
// managée. Adresses en « .example » (RFC 2606) : aucun e-mail ne peut partir
// vers une vraie boîte. Noms de personnes, clients et fournisseurs inventés.

/** UUID stable d'un objet de démonstration : même clé, même identifiant à chaque exécution. */
export function demoId(kind: string, key: string): string {
  const h = createHash('sha256').update(`nullsec:${kind}:${key}`, 'utf8').digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const NULLSEC = {
  tenantId: demoId('tenant', 'nullsec'),
  entityId: demoId('entite', 'nullsec'),
  slug: 'nullsec-corp',
  name: 'Nullsec Corp',
  domain: 'nullsec.example',
  // Identifiant de démonstration local, affiché par la commande de seed.
  password: 'Nullsec#Demo2026',
} as const;

/** Logo de Nullsec Corp (PNG 192 × 192). */
export const LOGO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAYAAABS3GwHAAAD50lEQVR42u3aPy4FYRhH4bsDyXXjX6HQikqrE6VaolFpaOzCLqzCLqzCDqzAyBdrkPniPMXp5UzOuJnfu9nb2y5AlQ0JEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAfwhFyfbZXk+mYbPhyN+VvaTCuDlcjfVA367OeBnZT+pAN5vD6Z6wPfnO35W9pMK4OvxeJqH+/10vJzu+FnbTyaA67P9qd5uH3eH/EzgJxPA69Vc/97H38PP+n4yAYw3ykwPeLxx+VnfTyKA8Vty/Kac5eGO39r8zOEnEcD4mjDT2218beFnDj+JAMb35Jke8Pjezs8cfhIBjEVxpgc8Fld+5vDz7wNw/sBPOgDnD/ykA3D+wE86AOcP/GQDcP7ATzoA5w/8pANw/sBPNgDnD/ykA3D+wE86AOcP/KQDcP7ATzYA5w/8pANw/sBPOgDnD/ykA3D+wE82APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8ZAMw7/OTDsC8z086APM+P+kAzPv8ZAMw7/OTDsC8z086APM+P+kAzPv8ZAMw7/OTDsC8z086APM+P9kAzPv8pAMw7/OTDsC8z086APM+P9kAzPv8pAMw7/OTDsC8z086APM+P9kAzPv8pAMw7/OTDsC8z082APM+P+kAzPv8pAMw7/OTDsC8z082APM+P+kAzPv8pAMw7/OTDsC8z082APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8ZAMw7/OTDsC8z086APM+P+kAzPv8ZAMw7/OTDsC8z086APM+P+kAzPv8ZAMw7/OTDsC8z086APM+P9kAzPv8pAMw7/OTDsC8z086APM+P9kAzPv8pAMw7/OTDsC8z086APM+P9kAzPv8pAMw7/OTDsC8z082APM+P+kAzPv8pAMw7/OTDsC8z082APM+P+kAzPv8pAMw7/OTDsC8z082APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8pAMw7/OTDcC8z086APM+P+kAzPv8ZAMw7/OTDsC8z086APM+P+kAzPv82AEAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAQACAAQACAAQAPDLD9Fgx5afhCdbAAAAAElFTkSuQmCC';

export const SITES = [
  { key: 'lyon', name: 'Siège et SOC — Lyon', address: 'Cours Charlemagne, 69002 Lyon', effectif: 54 },
  { key: 'lille', name: 'Centre de services managés — Lille', address: 'Boulevard de Turin, 59777 Lille', effectif: 23 },
  { key: 'nantes', name: 'Bureau recherche et développement — Nantes', address: 'Boulevard de la Prairie-au-Duc, 44200 Nantes', effectif: 15 },
] as const;
export type SiteKey = (typeof SITES)[number]['key'];

export type Person = 'adrien' | 'ines' | 'sofia' | 'yanis' | 'elodie' | 'hugo' | 'thomas' | 'nadia';

export const PEOPLE: Readonly<Record<Person, { name: string; email: string; role: string; job: string }>> = {
  adrien: { name: 'Adrien Valmont', email: `adrien.valmont@${NULLSEC.domain}`, role: 'direction', job: 'Directeur général' },
  ines: { name: 'Inès Carvalho', email: `ines.carvalho@${NULLSEC.domain}`, role: 'rssi', job: 'Responsable de la sécurité des systèmes d’information' },
  sofia: { name: 'Sofia Brandt', email: `sofia.brandt@${NULLSEC.domain}`, role: 'resp_qualite', job: 'Responsable qualité et conformité, déléguée à la protection des données' },
  yanis: { name: 'Yanis Ferrand', email: `yanis.ferrand@${NULLSEC.domain}`, role: 'pilote', job: 'Responsable du SOC' },
  elodie: { name: 'Élodie Marchetti', email: `elodie.marchetti@${NULLSEC.domain}`, role: 'pilote', job: 'Directrice technique, produit Hune' },
  hugo: { name: 'Hugo Lenoir', email: `hugo.lenoir@${NULLSEC.domain}`, role: 'pilote', job: 'Responsable infrastructure et SI interne' },
  thomas: { name: 'Thomas Okafor', email: `thomas.okafor@${NULLSEC.domain}`, role: 'auditeur', job: 'Auditeur interne' },
  nadia: { name: 'Nadia Belkacem', email: `nadia.belkacem@${NULLSEC.domain}`, role: 'lecteur', job: 'Responsable des ressources humaines' },
};

export const userId = (p: Person): string => demoId('user', p);

export interface Employee {
  matricule: string;
  name: string;
  login: string;
  site: SiteKey;
  service: string;
  job: string;
  poste: string;
}

const FIRST = [
  'Camille', 'Mehdi', 'Louise', 'Arthur', 'Fatou', 'Romain', 'Chloé', 'Karim', 'Manon', 'Lucas', 'Aïcha', 'Théo',
  'Julie', 'Samir', 'Clara', 'Bastien', 'Linh', 'Maxime', 'Sarah', 'Florian', 'Awa', 'Quentin', 'Emma', 'Rachid',
  'Pauline', 'Dimitri', 'Léa', 'Guillaume',
] as const;
const LAST = [
  'Moreau', 'Benali', 'Garnier', 'Diop', 'Lefèvre', 'Rossi', 'Perrin', 'Nguyen', 'Faure', 'Haddad', 'Colin', 'Traoré',
  'Renaud', 'Kowalski', 'Masson', 'Da Silva', 'Brunet', 'Cissé', 'Gauthier', 'Popescu', 'Leroux', 'Mansouri', 'Vidal',
] as const;

/** Répartition des postes hors comité de pilotage : [site, service, fonction, nombre]. */
const TEAMS: readonly (readonly [SiteKey, string, string, number])[] = [
  ['lyon', 'SOC', 'Analyste SOC niveau 1', 9],
  ['lyon', 'SOC', 'Analyste SOC niveau 2', 6],
  ['lyon', 'SOC', 'Analyste réponse à incident', 4],
  ['lyon', 'Tests d’intrusion', 'Consultant tests d’intrusion', 8],
  ['lyon', 'Conseil', 'Consultant SMSI', 6],
  ['lyon', 'Commerce', 'Ingénieur commercial', 6],
  ['lyon', 'Administration', 'Assistante de gestion', 3],
  ['lyon', 'Administration', 'Comptable', 2],
  ['lyon', 'SI interne', 'Administrateur systèmes', 3],
  ['lille', 'Services managés', 'Technicien support Hune', 11],
  ['lille', 'Services managés', 'Ingénieur déploiement', 5],
  ['lille', 'SOC', 'Analyste SOC niveau 1', 4],
  ['lille', 'Relation client', 'Responsable de compte', 3],
  ['nantes', 'Développement Hune', 'Développeur', 9],
  ['nantes', 'Développement Hune', 'Ingénieur DevSecOps', 3],
  ['nantes', 'Développement Hune', 'Responsable produit', 1],
  ['nantes', 'Développement Hune', 'Ingénieur qualité logicielle', 1],
];

const LEADERS: readonly (readonly [Person, SiteKey, string])[] = [
  ['adrien', 'lyon', 'Direction'], ['ines', 'lyon', 'Sécurité'], ['sofia', 'lyon', 'Qualité et conformité'],
  ['yanis', 'lyon', 'SOC'], ['hugo', 'lyon', 'SI interne'], ['thomas', 'lyon', 'Audit interne'],
  ['nadia', 'lyon', 'Ressources humaines'], ['elodie', 'nantes', 'Développement Hune'],
];

function slug(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, '-');
}

/** Les 92 salariés, dans un ordre fixe : sert aux exports (MFA, inventaire, émargements). */
export function employees(): Employee[] {
  const rows: Omit<Employee, 'matricule' | 'poste'>[] = LEADERS.map(([p, site, service]) => ({
    name: PEOPLE[p].name, login: PEOPLE[p].email.split('@')[0]!, site, service, job: PEOPLE[p].job,
  }));
  let n = 0;
  for (const [site, service, job, count] of TEAMS) {
    for (let i = 0; i < count; i += 1) {
      // 28 prénoms et 23 noms, premiers entre eux : aucun couple répété sur 84 personnes.
      const first = FIRST[n % FIRST.length]!;
      const last = LAST[n % LAST.length]!;
      rows.push({ name: `${first} ${last}`, login: `${slug(first)}.${slug(last)}`, site, service, job });
      n += 1;
    }
  }
  return rows.map((r, i) => ({
    ...r,
    matricule: `NS${String(1001 + i)}`,
    poste: `NS-${r.site.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(3, '0')}`,
  }));
}
