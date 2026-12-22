import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Les tests du moteur démarrent un vrai Postgres.
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
