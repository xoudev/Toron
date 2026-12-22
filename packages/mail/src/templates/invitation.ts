import type { TemplateInput } from '../render.ts';
import { parisDateTime } from '../text.ts';
import { layout, type RenderedEmail } from './layout.ts';

export function invitation(input: TemplateInput<'invitation'>): RenderedEmail {
  const { organisation, inviteur, valableJusquau } = input.params;
  return layout({
    subject: organisation ? `${organisation} vous invite sur Toron` : 'Invitation à rejoindre une organisation sur Toron',
    blocks: [
      { type: 'paragraphe', text: 'Bonjour,' },
      {
        type: 'paragraphe',
        text: `${inviteur ?? 'Un responsable'} vous invite à rejoindre ${organisation ? `l’espace de ${organisation}` : 'son organisation'} sur Toron, `
          + 'l’outil où elle suit sa conformité et ses risques.',
      },
      { type: 'paragraphe', text: 'Pour accepter, ouvrez ce lien, puis connectez-vous ou créez votre compte avec cette adresse e-mail :' },
      {
        type: 'lien',
        label: 'Rejoindre l’organisation',
        url: input.link,
        clair: 'Si le bouton ne s’ouvre pas, copiez cette adresse dans votre navigateur :',
      },
      { type: 'paragraphe', text: `Ce lien vous est personnel et reste valable jusqu’au ${parisDateTime(new Date(valableJusquau))}.` },
      { type: 'paragraphe', text: 'Vous n’attendiez pas cette invitation ? Ignorez ce message : rien n’est créé sans votre accord.' },
    ],
  });
}
