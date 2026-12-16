import { NextResponse } from 'next/server';

import { SCIM_CONTENT_TYPE, authenticateScimRequest } from '@/lib/scim-auth';

export const dynamic = 'force-dynamic';

/**
 * SCIM 2.0 ServiceProviderConfig (RFC 7643 §5).
 * Consumed by Okta, Microsoft Entra ID, and JumpCloud during connector setup.
 */
export async function GET(req: Request) {
  const auth = await authenticateScimRequest(req);
  if (!auth.ok) return auth.response;

  return NextResponse.json(
    {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      documentationUri: '/api/docs',
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [
        {
          type: 'oauthbearertoken',
          name: 'SCIM Bearer Token',
          description: 'Token generated per tenant in Toron Paramètres > Intégrations.',
          specUri: 'https://datatracker.ietf.org/doc/html/rfc6750',
          primary: true,
        },
      ],
    },
    { headers: { 'Content-Type': SCIM_CONTENT_TYPE, 'Cache-Control': 'no-store', ...auth.headers } },
  );
}
