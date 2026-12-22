import type { TemplateInput } from '../render.ts';
import { layout, type RenderedEmail } from './layout.ts';

/** Des nombres seulement : aucun titre de risque ni d'incident ne circule par e-mail. */
export function rappelEcheances(input: TemplateInput<'rappel_echeances'>): RenderedEmail {
  const { organisation, enRetard, sousSeptJours } = input.params;
  const late = enRetard > 0 ? `${enRetard} en retard` : null;
  const soon = sousSeptJours > 0 ? `${sousSeptJours} à traiter sous 7 jours` : null;
  const summary = [late, soon].filter(Boolean).join(', ');
  return layout({
    subject: `Vos échéances Toron : ${summary}`,
    blocks: [
      { type: 'paragraphe', text: 'Bonjour,' },
      { type: 'paragraphe', text: `${organisation ? `Pour ${organisation}, voici` : 'Voici'} les éléments dont vous répondez dans Toron : ${summary}.` },
      { type: 'lien', label: 'Ouvrir mon travail', url: input.link, clair: 'Si le bouton ne s’ouvre pas, copiez cette adresse dans votre navigateur :' },
      {
        type: 'paragraphe',
        text: 'Ce récapitulatif part le lundi, seulement s’il reste quelque chose à traiter. Un responsable de votre organisation peut le désactiver dans Paramètres › Organisation.',
      },
    ],
  });
}
