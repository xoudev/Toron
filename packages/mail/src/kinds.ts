// Registre des types d'e-mails. Le web ne dépose que des types de ce
// registre ; le service mail revalide les paramètres et le secret avant
// de construire le lien et de rendre le gabarit.

import { passwordResetLink, publicOrigin, RESET_TOKEN_PATTERN } from '@toron/core';
import { z } from 'zod';

import { headerText, looksLikeLink } from './text.ts';

interface EmailKindSpec {
  /** compte : hors organisation (tenant_id NULL) ; organisation : sous RLS. */
  scope: 'compte' | 'organisation';
  /** Faux pour un type qui ne passe jamais par la file (envoi direct de la CLI). */
  outbox: boolean;
  /** Forme attendue du secret descellé, ou null si le type n'en porte pas. */
  secret: RegExp | null;
  params: z.ZodType;
  link(origin: string, secret: string | null, params: Record<string, unknown>): string;
}

const noParams = z.strictObject({});

export const DISPLAY_NAME_MAX = 80;

/**
 * Nom saisi par un client et repris dans un e-mail, ou null s'il ne peut pas
 * l'être : une organisation nommée « Gagnez sur piege.example » ferait
 * partir un lien d'hameçonnage depuis notre domaine.
 */
export function displayName(value: string | null | undefined): string | null {
  const clean = headerText(value ?? '', DISPLAY_NAME_MAX);
  return clean && !looksLikeLink(clean) ? clean : null;
}

const DisplayName = z.string().refine((v) => displayName(v) === v).nullable();
const INVITATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const Count = z.int().min(0).max(100_000);

export const EMAIL_KINDS = {
  mot_de_passe_reinitialisation: {
    scope: 'compte',
    outbox: true,
    secret: RESET_TOKEN_PATTERN,
    params: noParams,
    link: (origin: string, secret: string | null) => passwordResetLink(origin, secret ?? ''),
  },
  mot_de_passe_modifie: {
    scope: 'compte',
    outbox: true,
    secret: null,
    params: z.strictObject({ modifieLe: z.iso.datetime({ offset: true }) }),
    link: (origin: string) => `${publicOrigin(origin)}/mot-de-passe/oublie`,
  },
  invitation: {
    scope: 'organisation',
    outbox: true,
    secret: INVITATION_TOKEN_PATTERN,
    params: z.strictObject({ organisation: DisplayName, inviteur: DisplayName, valableJusquau: z.iso.datetime({ offset: true }) }),
    link: (origin: string, secret: string | null) => `${publicOrigin(origin)}/invitations/${secret ?? ''}`,
  },
  rappel_echeances: {
    scope: 'organisation',
    outbox: true,
    secret: null,
    params: z.strictObject({ organisation: DisplayName, slug: z.string().max(80).regex(SLUG_PATTERN), enRetard: Count, sousSeptJours: Count })
      .refine((p) => p.enRetard + p.sousSeptJours > 0),
    link: (origin: string, _secret: string | null, params: Record<string, unknown>) => {
      const slug = params['slug'];
      if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) throw new Error('Type rappel_echeances : organisation mal formée.');
      return `${publicOrigin(origin)}/t/${slug}/mon-travail`;
    },
  },
  essai: {
    scope: 'compte',
    outbox: false,
    secret: null,
    params: noParams,
    link: (origin: string) => `${publicOrigin(origin)}/`,
  },
} as const satisfies Record<string, EmailKindSpec>;

export type EmailKind = keyof typeof EMAIL_KINDS;
export type EmailParams<K extends EmailKind> = z.output<(typeof EMAIL_KINDS)[K]['params']>;

/** Types acceptés par la contrainte CHECK de email_outbox (migrations 0041 et 0055). */
export const OUTBOX_EMAIL_KINDS = ['mot_de_passe_reinitialisation', 'mot_de_passe_modifie', 'invitation', 'rappel_echeances'] as const satisfies readonly EmailKind[];

export function isEmailKind(value: string): value is EmailKind {
  return Object.hasOwn(EMAIL_KINDS, value);
}

const PARAM_SCHEMAS: { [K in EmailKind]: z.ZodType<EmailParams<K>> } = {
  mot_de_passe_reinitialisation: EMAIL_KINDS.mot_de_passe_reinitialisation.params,
  mot_de_passe_modifie: EMAIL_KINDS.mot_de_passe_modifie.params,
  invitation: EMAIL_KINDS.invitation.params,
  rappel_echeances: EMAIL_KINDS.rappel_echeances.params,
  essai: EMAIL_KINDS.essai.params,
};

/** Paramètres relus depuis la base ou la ligne de commande, ou null s'ils ne sont pas conformes. */
export function parseEmailParams<K extends EmailKind>(kind: K, raw: unknown): EmailParams<K> | null {
  const schema: z.ZodType<EmailParams<K>> = PARAM_SCHEMAS[kind];
  const result = schema.safeParse(raw);
  return result.success ? result.data : null;
}

/**
 * Lien de l'e-mail, construit depuis l'origine publique configurée et le
 * secret descellé. Lève une erreur si le secret manque, est en trop ou n'a
 * pas la forme attendue pour ce type.
 */
export function emailLink(kind: EmailKind, origin: string, secret: string | null, params: Record<string, unknown> = {}): string {
  const spec: EmailKindSpec = EMAIL_KINDS[kind];
  if (spec.secret === null) {
    if (secret !== null) throw new Error(`Type ${kind} : aucun secret attendu.`);
  } else if (secret === null || !spec.secret.test(secret)) {
    throw new Error(`Type ${kind} : secret absent ou mal formé.`);
  }
  return spec.link(origin, secret, params);
}
