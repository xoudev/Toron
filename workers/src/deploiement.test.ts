import { readdirSync, readFileSync } from 'node:fs';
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
