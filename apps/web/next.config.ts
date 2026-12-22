import type { NextConfig } from 'next';

// En-têtes durcis appliqués à toutes les routes (§8.1). La CSP à nonce est
// posée par le middleware (elle varie par requête) ; le reste est statique.
const HARDENED_HEADERS = [
  // HSTS : ignoré par les navigateurs en HTTP (local), actif dès HTTPS (prod).
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
];

const isDev = process.env.NODE_ENV === 'development';
const extraAllowedOrigins = (process.env.SERVER_ACTION_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const serverActionAllowedOrigins = isDev
  ? ['localhost:3000', '127.0.0.1:3000', '*.app.github.dev', ...extraAllowedOrigins]
  : extraAllowedOrigins;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // Image autonome pour le déploiement conteneurisé (ADR-9)
  output: 'standalone',
  outputFileTracingIncludes: {
    '/**': ['../../packages/frameworks/data/*.json', './assets/fonts/*.ttf'],
  },
  // Les paquets internes sont consommés en source TypeScript
  transpilePackages: ['@toron/core', '@toron/db', '@toron/ui', '@toron/frameworks', '@toron/mail', '@toron/integrations'],
  poweredByHeader: false,
  // Les dépôts de fichiers (preuves, versions de documents) passent par des
  // actions serveur : sans ces deux réglages, Next coupe à 1 Mo (actions) et
  // 10 Mo (proxy), en-têtes multipart compris. La limite métier de 10 Mo par
  // fichier est vérifiée ensuite, avec un message clair.
  experimental: {
    serverActions: {
      bodySizeLimit: '11mb',
      // En production, aucune origine tierce n'est autorisée par défaut ;
      // SERVER_ACTION_ALLOWED_ORIGINS permet d'ajouter un reverse proxy interne si nécessaire.
      ...(serverActionAllowedOrigins.length > 0 ? { allowedOrigins: serverActionAllowedOrigins } : {}),
    },
    proxyClientMaxBodySize: '11mb',
  },
  // Pas de trace des appels d'actions serveur, dont les arguments peuvent
  // porter un jeton ou des données personnelles, ni des chemins qui portent
  // un jeton (portail fournisseur, invitations, lien de réinitialisation).
  logging: {
    serverFunctions: false,
    incomingRequests: { ignore: [/^\/fournisseur\//, /^\/invitations\//, /^\/api\/auth\/reset-password\//] },
  },
  async headers() {
    return [{ source: '/:path*', headers: HARDENED_HEADERS }];
  },
};

export default nextConfig;
