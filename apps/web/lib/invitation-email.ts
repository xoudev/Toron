import 'server-only';

import { randomUUID } from 'node:crypto';

import { enqueueInvitationEmail, getCurrentTenant, listTenantMemberDetails, type InvitationEmailResult, type TenantTx } from '@toron/db';
import { displayName } from '@toron/mail';

import { outboxSealer, type OutboxSealer } from './email-outbox.ts';

/** « desactive » : aucune clé de scellement sur ce poste, le lien se transmet à la main. */
export type InvitationDelivery = InvitationEmailResult | 'desactive';

/** Dépose l'e-mail dans la transaction qui crée l'invitation : l'un n'existe pas sans l'autre. */
export async function queueInvitationEmail(
  tx: TenantTx,
  invitation: { id: string; token: string; expiresAt: Date },
  invitedBy: string,
  sealer: OutboxSealer | null = outboxSealer(),
): Promise<InvitationDelivery> {
  if (!sealer) return 'desactive';
  const [tenant, members] = [await getCurrentTenant(tx), await listTenantMemberDetails(tx)];
  const id = randomUUID();
  const { box, keyId } = sealer.seal({ id, kind: 'invitation' }, invitation.token);
  return enqueueInvitationEmail(tx, {
    id, invitationId: invitation.id, secretBox: box, secretKeyId: keyId, correlationId: randomUUID(),
    params: {
      organisation: displayName(tenant?.name),
      inviteur: displayName(members.find((m) => m.userId === invitedBy)?.name),
      valableJusquau: invitation.expiresAt.toISOString(),
    },
  });
}
