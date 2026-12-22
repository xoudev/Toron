import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');
const k8s = (dir: string) =>
  readdirSync(join(ROOT, dir))
    .filter((name) => name.endsWith('.yaml'))
    .map((name) => `${dir}/${name}`);

/** Documents YAML d'un fichier, y compris ceux qu'install.sh génère. */
const documents = (path: string) =>
  read(path)
    .split(/^(?:---|EOF)$/m)
    .filter((doc) => /^kind: /m.test(doc));

const WORKLOAD = /^kind: (Deployment|StatefulSet|Job|Pod)$/m;
const workloads = [...k8s('infra/k8s'), ...k8s('infra/podman'), 'install.sh'].flatMap((path) =>
  documents(path)
    .filter((doc) => WORKLOAD.test(doc))
    .map((doc) => ({ path, doc, name: `${path} : ${/^ {2}name: (\S+)$/m.exec(doc)?.[1] ?? 'sans nom'}` })),
);

/** Conteneurs d'un pod : de « - name: x » suivi d'une image jusqu'au suivant. */
const containers = (doc: string) =>
  doc
    .split(/^(?= {4,8}- name: \S+\n\s+(?:#.*\n\s+)*image: )/m)
    .slice(1)
    .map((block) => ({ name: /- name: (\S+)/.exec(block)![1]!, block }));

/** Services d'un fichier compose. */
const services = (path: string) =>
  Object.fromEntries(
    (/^services:\n([\s\S]*?)(?=^\S)/m.exec(read(path))?.[1] ?? '')
      .split(/^(?= {2}[a-z][a-z-]*:\n)/m)
      .filter((block) => /^ {2}[a-z]/.test(block))
      .map((block) => [/^ {2}([a-z-]+):/.exec(block)![1]!, block]),
  );

describe('installation sur serveur : identifiants', () => {
  it('trouve bien les services attendus', () => {
    expect(workloads.length).toBeGreaterThanOrEqual(14);
    expect(Object.keys(services('infra/compose.selfhost.yaml'))).toEqual(
      expect.arrayContaining(['db', 'web', 'worker', 'mail', 'clamav', 'caddy', 'ollama']),
    );
  });

  it('ne laisse l’identifiant d’administration de la base dans aucun service permanent', () => {
    for (const { doc, name } of workloads) {
      if (/^kind: (Job|Pod)$/m.test(doc) && /name: toron-(init-db|admin-cli)$/m.test(doc)) continue;
      expect(doc, name).not.toContain('DATABASE_URL_ADMIN');
    }
    for (const [name, block] of Object.entries(services('infra/compose.selfhost.yaml'))) {
      expect(block, name).not.toContain('DATABASE_URL_ADMIN');
    }
    for (const path of ['deployment-web.yaml', 'deployment-worker.yaml']) {
      expect(read(`infra/helm/toron/templates/${path}`), path).not.toContain('DATABASE_URL_ADMIN');
    }
  });

  it('réserve l’accès aux comptes et mots de passe au service web', () => {
    const permanents = workloads.filter(({ doc }) => !/name: toron-(init-db|admin-cli)$/m.test(doc));
    for (const { doc, name } of permanents) {
      for (const container of containers(doc)) {
        if (container.name === 'web') continue;
        expect(container.block, `${name}/${container.name}`).not.toContain('DATABASE_URL_AUTH');
      }
    }
    const { web, ...others } = services('infra/compose.selfhost.yaml');
    expect(web).toContain('DATABASE_URL_AUTH');
    for (const [name, block] of Object.entries(others)) expect(block, name).not.toContain('DATABASE_URL_AUTH');
    expect(read('infra/helm/toron/templates/deployment-worker.yaml')).not.toContain('DATABASE_URL_AUTH');
  });

  it('ne donne jamais le Secret entier à un conteneur', () => {
    const files = [...k8s('infra/k8s'), ...k8s('infra/podman'), ...k8s('infra/helm/toron/templates'), 'install.sh'];
    for (const path of files) expect(read(path), path).not.toMatch(/secretRef:/);
  });
});

describe('installation sur serveur : droits des conteneurs', () => {
  it('retire les capacités, l’élévation de privilèges et le jeton du cluster', () => {
    for (const { path, doc, name } of workloads) {
      const blocks = containers(doc);
      expect(blocks.length, name).toBeGreaterThan(0);
      for (const container of blocks) {
        const label = `${name}/${container.name}`;
        expect(container.block, label).toContain('allowPrivilegeEscalation: false');
        expect(container.block, label).toMatch(/drop: ?\["ALL"\]/);
        if (container.name !== 'clamav') {
          expect(container.block, label).toContain('readOnlyRootFilesystem: true');
        }
      }
      if (path.startsWith('infra/podman') || doc.includes('localhost/toron-web')) continue;
      expect(doc, name).toContain('automountServiceAccountToken: false');
      expect(doc, name).toMatch(/seccompProfile:\s*(\{ )?type: RuntimeDefault/);
    }
  });

  it('applique les mêmes limites avec Docker Compose', () => {
    const all = services('infra/compose.selfhost.yaml');
    for (const [name, block] of Object.entries(all)) {
      expect(block, name).toContain('no-new-privileges:true');
      expect(block, name).toMatch(/cap_drop:\n\s+- ALL/);
      expect(block, name).toMatch(/^ {4}networks:$/m);
    }
    for (const name of ['db', 'web', 'worker', 'mail']) expect(all[name], name).toContain('read_only: true');
    // La base ne vit que sur le réseau interne, sans accès à Internet.
    expect(/^ {4}networks:\n((?: {6}- \S+\n)+)/m.exec(all['db']!)?.[1]).toBe('      - backend\n');
    expect(read('infra/compose.selfhost.yaml')).toMatch(/^ {2}backend:\n {4}internal: true$/m);
  });
});

describe('installation sur serveur : provenance des composants', () => {
  it('fige chaque image tierce par empreinte', () => {
    const files = ['infra/compose.yaml', 'infra/compose.selfhost.yaml', 'infra/web.Dockerfile', 'infra/worker.Dockerfile'];
    for (const path of files) {
      const images = [...read(path).matchAll(/^(?:\s+image:|FROM) (\S+[:/]\S+)/gm)].map((match) => match[1]!);
      expect(images.length, path).toBeGreaterThan(0);
      for (const image of images.filter((ref) => !ref.startsWith('toron-'))) {
        expect(image, path).toMatch(/@sha256:[0-9a-f]{64}$/);
      }
    }
  });

  it('installe dans les images le même pnpm que le dépôt, vérifié par empreinte', () => {
    const version = (JSON.parse(read('package.json')) as { packageManager: string }).packageManager.split('@')[1];
    const manifest = JSON.parse(read('infra/pnpm/package.json')) as { dependencies: Record<string, string> };
    const lock = JSON.parse(read('infra/pnpm/package-lock.json')) as {
      packages: Record<string, { version?: string; integrity?: string }>;
    };
    expect(manifest.dependencies['pnpm']).toBe(version);
    expect(lock.packages['node_modules/pnpm']?.version).toBe(version);
    expect(lock.packages['node_modules/pnpm']?.integrity).toMatch(/^sha512-/);
  });

  it('n’appelle aucun service tiers pour connaître l’adresse du serveur', () => {
    expect(read('install.sh')).not.toMatch(/ipify|ifconfig\.me|icanhazip|checkip/);
  });
});

describe('installation sur serveur : réglages transmis à l’application', () => {
  const sources = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .map((name) => `${dir}/${name.replaceAll('\\', '/')}`)
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.|\/node_modules\//.test(path));
  const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]!);

  // PUBLIC_BASE_URL n'est qu'un repli de BETTER_AUTH_URL, toujours fourni ;
  // NODE_ENV est fixé dans l'image, ANTIVIRUS_DESACTIVE est réservé aux essais.
  const IGNORED = new Set(['NODE_ENV', 'PUBLIC_BASE_URL', 'ANTIVIRUS_DESACTIVE']);
  const expected = [
    ...new Set([
      ...names(read('apps/web/lib/env.ts'), /^ {2}([A-Z][A-Z0-9_]+): z/gm),
      ...['apps/web/lib', 'apps/web/app', 'packages/db/src/queries'].flatMap(sources).flatMap((path) => names(read(path), /process\.env\.([A-Z][A-Z0-9_]+)/g)),
    ]),
  ].filter((name) => !IGNORED.has(name));

  /** Variables qu'un conteneur web reçoit, ConfigMap compris. */
  const web = (paths: string[]) => {
    const pod = paths.flatMap(documents).filter((doc) => WORKLOAD.test(doc)).flatMap(containers).find((c) => c.name === 'web')!.block;
    const config = paths.flatMap(documents).find((doc) => /^kind: ConfigMap$/m.test(doc) && /name: toron-config$/m.test(doc));
    return pod + (pod.includes('configMapRef') ? (config ?? '') : '');
  };

  it('retrouve les réglages connus dans le code', () => {
    expect(expected).toEqual(expect.arrayContaining(['CLAMAV_URL', 'METRICS_TOKEN', 'OIDC_SCOPES', 'S3_BUCKET', 'TORON_OLLAMA_MODEL']));
  });

  const generated = read('install.sh');
  const podman = /cat > "\$PODMAN_POD_LOCAL"[\s\S]*?^EOF$/m.exec(generated)?.[0] ?? '';
  it.each([
    ['Docker Compose', () => services('infra/compose.selfhost.yaml')['web']!],
    ['Kubernetes', () => web(k8s('infra/k8s'))],
    ['Podman', () => web(['infra/k8s/01-configmap.yaml', 'infra/podman/toron-pod.yaml'])],
    ['Helm', () => read('infra/helm/toron/templates/deployment-web.yaml')],
    ['install.sh (Kubernetes)', () => generated.slice(generated.indexOf('write_k8s_local_files() {'), generated.indexOf('write_podman_local_pod() {'))],
    ['install.sh (Podman)', () => podman],
  ])('%s : le service web reçoit tous les réglages lus par l’application', (_name, text) => {
    const received = new Set(names(text(), /\b([A-Z][A-Z0-9_]+)\b/g));
    expect(expected.filter((name) => !received.has(name))).toEqual([]);
  });

  it('documente chaque réglage dans l’exemple et dans le fichier écrit par install.sh', () => {
    const written = /cat > "\$ENV_FILE" <<EOF\n([\s\S]*?)^EOF$/m.exec(generated)![1]!;
    const wanted = expected.filter((name) => name !== 'BETTER_AUTH_URL');
    for (const [path, text] of [['install.sh', written], ['.env.selfhost.example', read('infra/.env.selfhost.example')]] as const) {
      const documented = new Set(names(text, /^(?:# )?([A-Z][A-Z0-9_]+)=/gm));
      expect(wanted.filter((name) => !documented.has(name)), path).toEqual([]);
    }
  });

  it('sait activer chaque service optionnel de Docker Compose', () => {
    const profiles = names(read('infra/compose.selfhost.yaml'), /profiles: \["([a-z]+)"\]/g);
    const build = /^build_compose_profiles\(\) \{[\s\S]*?^\}/m.exec(generated)![0];
    expect(profiles.length).toBeGreaterThanOrEqual(4);
    expect(profiles.filter((profile) => !build.includes(`--profile ${profile}`))).toEqual([]);
  });
});

// Hors Linux et macOS, `bash` peut désigner WSL : seulement depuis Git Bash.
describe.skipIf(process.platform === 'win32' && !process.env['MSYSTEM'])('installation sur serveur : saisie de valeurs spéciales', () => {
  const bash = (script: string, env: Record<string, string>) => {
    // Sans cette garde, charger le script lancerait l'installation pour de vrai.
    expect(read('install.sh').trimEnd().endsWith('if [ "${BASH_SOURCE[0]}" = "$0" ]; then\n  main "$@"\nfi')).toBe(true);
    const result = spawnSync('bash', ['-c', `. ./install.sh\n${script}`], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  const SECRET = 'p$HOME #1 "q" \\n;rm & (z) `id`';
  const SENDER = 'Toron <toron@exemple.fr>';

  it('relit à l’identique le mot de passe et l’expéditeur saisis', () => {
    const dir = mkdtempSync(join(tmpdir(), 'toron-install-'));
    try {
      const output = bash(
        `ENV_FILE="$DIR/env"
write_env_file production grc.exemple.fr 127.0.0.1 3000 https://grc.exemple.fr false \\
  true smtp.exemple.fr 587 starttls "compte smtp" "$SECRET_SAISI" "$EXPEDITEUR" admin@exemple.fr >/dev/null
unset SMTP_PASS MAIL_FROM
load_env_file
printf '%s\\n%s\\n%s\\n' "$SMTP_USER" "$SMTP_PASS" "$MAIL_FROM"
yaml_quote "$SMTP_PASS"`,
        { DIR: dir.replaceAll('\\', '/'), SECRET_SAISI: SECRET, EXPEDITEUR: SENDER },
      ).split('\n');
      expect(output.slice(0, 3)).toEqual(['compte smtp', SECRET, SENDER]);
      expect(JSON.parse(output[3]!)).toBe(SECRET);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('n’accepte que les adresses et hôtes que l’application accepte', () => {
    const output = bash(
      `ask_email ADRESSE "Adresse" "defaut@exemple.fr" >/dev/null 2>&1 <<< $'Toron <toron@exemple.fr>\\ntoron@localhost\\ntoron@exemple.fr'
ask_host HOTE "Hôte" "defaut.fr" >/dev/null 2>&1 <<< $'grc exemple.fr\\nhttps://grc.exemple.fr/connexion'
printf '%s %s' "$ADRESSE" "$HOTE"`,
      {},
    );
    expect(output).toBe('toron@exemple.fr grc.exemple.fr');
  });

  it('repère la base d’une installation précédente, quel que soit son nom de projet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'toron-install-'));
    try {
      const output = bash(
        `docker() { case "$1" in info) return 0 ;; volume) [ "$3" = "$VOLUME" ] ;; *) return 1 ;; esac; }
ENV_FILE="$DIR/env"
unset COMPOSE_PROJECT_NAME
VOLUME=toron_pgdata; existing_database docker; echo
VOLUME=infra_pgdata; existing_database docker || echo aucune
echo 'TORON_TARGET=docker' > "$ENV_FILE"
VOLUME=infra_pgdata; existing_database docker; echo
echo 'COMPOSE_PROJECT_NAME=siege' > "$ENV_FILE"
VOLUME=siege_pgdata; existing_database docker`,
        { DIR: dir.replaceAll('\\', '/') },
      );
      expect(output.split('\n')).toEqual(['volume toron_pgdata', 'aucune', 'volume infra_pgdata', 'volume siege_pgdata']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('redemande une valeur qui contient une apostrophe', () => {
    const output = bash(`ask REPONSE "Valeur" >/dev/null 2>&1 <<< $'l\\'été\\nautre'\nprintf '%s' "$REPONSE"`, {});
    expect(output).toBe('autre');
  });
});
