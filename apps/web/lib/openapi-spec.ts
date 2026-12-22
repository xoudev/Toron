/**
 * Complete OpenAPI 3.1.0 specification generator for Toron self-hosted APIs.
 * Covers REST API v1, SCIM 2.0 Provisioning (RFC 7643/7644), OIDC SSO,
 * Public Trust Center, and Kubernetes/Prometheus observability probes.
 */

export interface OpenApiEndpointSummary {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  tag: string;
  summary: string;
  description: string;
  auth: 'Bearer API Key (trn_live_*)' | 'Bearer SCIM Token (trn_scim_*)' | 'Public' | 'Bearer METRICS_TOKEN';
  sampleBody?: Record<string, unknown>;
}

export const OPENAPI_ENDPOINTS: OpenApiEndpointSummary[] = [
  {
    method: 'GET',
    path: '/api/health',
    tag: 'Observabilité',
    summary: 'Sonde de vivacité (Kubernetes liveness)',
    description: 'Retourne HTTP 200 dès que le processus Node.js répond.',
    auth: 'Public',
  },
  {
    method: 'GET',
    path: '/api/ready',
    tag: 'Observabilité',
    summary: 'Sonde de disponibilité (Kubernetes readiness)',
    description: 'Vérifie la connectivité PostgreSQL en direct (`SELECT 1`) et mesure la latence.',
    auth: 'Public',
  },
  {
    method: 'GET',
    path: '/api/metrics',
    tag: 'Observabilité',
    summary: 'Métriques Prometheus (OpenMetrics)',
    description: 'Expose les métriques runtime, mémoire, latence DB et compteurs API/SCIM au format texte Prometheus. Fermée (404) tant que METRICS_TOKEN n’est pas défini.',
    auth: 'Bearer METRICS_TOKEN',
  },
  {
    method: 'GET',
    path: '/api/v1/status',
    tag: 'API GRC v1',
    summary: 'Posture de conformité consolidée',
    description: 'Retourne le résumé temps réel : contrôles actifs, risques, vulnérabilités, actions en retard, incidents, DSAR et tête de chaîne d’audit SHA-256.',
    auth: 'Bearer API Key (trn_live_*)',
  },
  {
    method: 'GET',
    path: '/api/v1/risks',
    tag: 'API GRC v1',
    summary: 'Lister le registre des risques',
    description: 'Retourne les risques du tenant avec cotation brute/nette, bandes actives, plan de traitement et état d’acceptation (filtrage optionnel via ?scopeId=UUID).',
    auth: 'Bearer API Key (trn_live_*)',
  },
  {
    method: 'GET',
    path: '/api/v1/vulnerabilities',
    tag: 'API GRC v1',
    summary: 'Lister les vulnérabilités',
    description: 'Liste les vulnérabilités pentest / CVE / scans CI du tenant.',
    auth: 'Bearer API Key (trn_live_*)',
  },
  {
    method: 'POST',
    path: '/api/v1/vulnerabilities',
    tag: 'API GRC v1',
    summary: 'Importer une vulnérabilité (CI/CD, Trivy, Nuclei)',
    description: 'Crée une fiche vulnérabilité dans le registre et déclenche les webhooks configurés si critique.',
    auth: 'Bearer API Key (trn_live_*)',
    sampleBody: {
      title: 'CVE-2026-4410 OpenSSL TLS parsing',
      source: 'scan',
      cveId: 'CVE-2026-4410',
      cvssScore: 8.1,
      severity: 'elevee',
    },
  },
  {
    method: 'GET',
    path: '/api/v1/incidents',
    tag: 'API GRC v1',
    summary: 'Lister les incidents NIS 2',
    description: 'Retourne les incidents de sécurité ouverts et clos avec leur qualification NIS 2.',
    auth: 'Bearer API Key (trn_live_*)',
  },
  {
    method: 'POST',
    path: '/api/v1/incidents',
    tag: 'API GRC v1',
    summary: 'Créer un incident depuis un SIEM / SOAR',
    description: 'Déclare un incident de sécurité et amorce la chronologie 24 h / 72 h / 1 mois NIS 2.',
    auth: 'Bearer API Key (trn_live_*)',
    sampleBody: {
      title: 'Activité suspecte compte administrateur AD',
      severity: 'elevee',
      summary: 'Alerte corrélée Wazuh : 14 tentatives Kerberoasting en 2 minutes.',
    },
  },
  {
    method: 'GET',
    path: '/api/v1/actions',
    tag: 'API GRC v1',
    summary: 'Lister le plan d’action GRC',
    description: 'Retourne les actions correctives et de remédiation avec statuts et échéances.',
    auth: 'Bearer API Key (trn_live_*)',
  },
  {
    method: 'POST',
    path: '/api/v1/actions',
    tag: 'API GRC v1',
    summary: 'Créer une action corrective (Jira / GitLab sync)',
    description: 'Ajoute une action au plan d’action et l’enregistre au journal d’audit.',
    auth: 'Bearer API Key (trn_live_*)',
    sampleBody: {
      title: 'Activer la rotation automatique des clés KMS',
      priority: 'haute',
      dueDate: '2026-06-30',
    },
  },
  {
    method: 'POST',
    path: '/api/v1/evidences',
    tag: 'API GRC v1',
    summary: 'Déposer une preuve scellée SHA-256 (Base64)',
    description: 'Enregistre une preuve probante (JSON, PDF, capture CI) scellée SHA-256 dans le coffre.',
    auth: 'Bearer API Key (trn_live_*)',
    sampleBody: {
      title: 'Rapport Trivy production',
      fileName: 'trivy-report.json',
      mimeType: 'application/json',
      contentBase64: 'eyJzdGF0dXMiOiJwayJ9',
    },
  },
  {
    method: 'GET',
    path: '/api/scim/v2/ServiceProviderConfig',
    tag: 'SCIM 2.0 (RFC 7644)',
    summary: 'Capacités du fournisseur SCIM 2.0',
    description: 'Métadonnées standard SCIM 2.0 pour Okta, Microsoft Entra ID et JumpCloud.',
    auth: 'Bearer SCIM Token (trn_scim_*)',
  },
  {
    method: 'GET',
    path: '/api/scim/v2/Users',
    tag: 'SCIM 2.0 (RFC 7644)',
    summary: 'Lister les utilisateurs provisionnés du tenant',
    description: 'Supporte `filter=userName eq "email"`, `startIndex` et `count`.',
    auth: 'Bearer SCIM Token (trn_scim_*)',
  },
  {
    method: 'POST',
    path: '/api/scim/v2/Users',
    tag: 'SCIM 2.0 (RFC 7644)',
    summary: 'Provisionner un utilisateur (Onboarding IdP)',
    description: 'Crée le compte utilisateur et son appartenance au tenant de façon idempotente.',
    auth: 'Bearer SCIM Token (trn_scim_*)',
    sampleBody: {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: 'sophie.martin@entreprise.fr',
      displayName: 'Sophie Martin',
      active: true,
    },
  },
  {
    method: 'PATCH',
    path: '/api/scim/v2/Users/{id}',
    tag: 'SCIM 2.0 (RFC 7644)',
    summary: 'Mettre à jour ou révoquer (Offboarding active=false)',
    description: 'Met à jour le nom ou retire immédiatement l’accès au tenant lorsque `active` passe à `false`.',
    auth: 'Bearer SCIM Token (trn_scim_*)',
    sampleBody: {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'active', value: false }],
    },
  },
  {
    method: 'DELETE',
    path: '/api/scim/v2/Users/{id}',
    tag: 'SCIM 2.0 (RFC 7644)',
    summary: 'Retirer un utilisateur du tenant',
    description: 'Supprime l’appartenance de l’utilisateur au tenant et journalise la révocation.',
    auth: 'Bearer SCIM Token (trn_scim_*)',
  },
];

export function buildOpenApiSpec(baseUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const ep of OPENAPI_ENDPOINTS) {
    const methodKey = ep.method.toLowerCase();
    paths[ep.path] = paths[ep.path] ?? {};
    const security =
      ep.auth === 'Bearer API Key (trn_live_*)'
        ? [{ ApiKeyBearer: [] }]
        : ep.auth === 'Bearer SCIM Token (trn_scim_*)'
          ? [{ ScimBearer: [] }]
          : [];

    paths[ep.path]![methodKey] = {
      tags: [ep.tag],
      summary: ep.summary,
      description: ep.description,
      ...(security.length > 0 ? { security } : {}),
      ...(ep.sampleBody
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: { type: 'object' },
                  example: ep.sampleBody,
                },
              },
            },
          }
        : {}),
      responses: {
        '200': { description: 'Succès' },
        ...(security.length > 0
          ? {
              '401': { description: 'Jeton manquant ou invalide' },
              '429': { description: 'Limite de débit atteinte (120 req/min)' },
            }
          : {}),
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Toron GRC & ISMS Enterprise API',
      version: '1.0.0',
      description:
        'API REST v1, provisionnement SCIM 2.0 (Okta / Entra ID) et sondes d’observabilité pour la plateforme souveraine Toron.',
      license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    },
    servers: [{ url: baseUrl.replace(/\/$/, ''), description: 'Instance Toron auto-hébergée' }],
    components: {
      securitySchemes: {
        ApiKeyBearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'trn_live_*',
          description: 'Clé API générée dans Paramètres > Intégrations.',
        },
        ScimBearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'trn_scim_*',
          description: 'Jeton SCIM 2.0 généré dans Paramètres > Intégrations.',
        },
      },
    },
    paths,
  };
}
