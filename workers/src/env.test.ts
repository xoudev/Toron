import { describe, expect, it } from 'vitest';

import { parseWorkerEnv } from './env.ts';

const base = { DATABASE_URL_APP: 'postgres://app@db/toron' };

describe('environnement du worker', () => {
  it('sans TORON_ENV, applique la politique la plus stricte', () => {
    const { runtime, schedulerMs } = parseWorkerEnv(base);
    expect(runtime).toEqual({ appSecret: null, policy: { allowLocal: false, privateHosts: [] }, publicBaseUrl: 'http://localhost:3000' });
    expect(schedulerMs).toBe(60_000);
  });

  it('lit les hôtes internes autorisés et retire la barre finale de l’adresse publique', () => {
    const { runtime } = parseWorkerEnv({ ...base, TORON_ENV: 'local', PUBLIC_BASE_URL: 'https://toron.exemple.fr/', BETTER_AUTH_SECRET: 's', OUTBOUND_PRIVATE_HOSTS: 'jira.interne.fr' });
    expect(runtime).toEqual({ appSecret: 's', policy: { allowLocal: true, privateHosts: ['jira.interne.fr'] }, publicBaseUrl: 'https://toron.exemple.fr' });
  });

  it('traite une variable vide comme absente (compose, helm) et liste les erreurs', () => {
    expect(parseWorkerEnv({ ...base, BETTER_AUTH_SECRET: '', OUTBOUND_PRIVATE_HOSTS: '' }).runtime.appSecret).toBeNull();
    expect(() => parseWorkerEnv({ TORON_ENV: 'prod' })).toThrow(/DATABASE_URL_APP.*TORON_ENV/s);
  });
});
