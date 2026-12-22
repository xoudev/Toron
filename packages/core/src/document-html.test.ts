import { describe, expect, it } from 'vitest';

import { hardenDocumentHtml, htmlToMarkdown, htmlToPlainText } from './document-html.ts';

/** Durée d'exécution bornée : une entrée hostile ne doit pas occuper le serveur. */
function elapsed(run: () => unknown): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

describe('hardenDocumentHtml', () => {
  it.each([
    ['balise imbriquée', '<scr<script>ipt>alert(1)</scr</script>ipt>'],
    ['balise fermante atypique', '<script>alert(1)</script foo="bar"><p>ok</p>'],
    ['balise jamais refermée', '<p>ok</p><img src=x onerror=alert(1) '],
    ['gestionnaire sans espace', '<img/onerror="alert(1)"/src="x">'],
    ['gestionnaire entre guillemets simples', "<b onmouseover='alert(1)'>x</b>"],
    ['image vectorielle', '<svg><a href="javascript:alert(1)">x</a></svg>'],
    ['formulaire', '<form action="https://pirate.example"><button formaction="javascript:alert(1)">x</button></form>'],
    ['commentaire conditionnel', '<!--[if gte IE 4]><script>alert(1)</script><![endif]--><p>ok</p>'],
    ['balise méta', '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">'],
  ])('neutralise : %s', (_, dirty) => {
    const clean = hardenDocumentHtml(dirty);
    // Aucune balise hors liste, aucun gestionnaire dans une balise.
    expect(clean).not.toMatch(/<\/?(?:script|svg|form|button|meta|scr)/i);
    expect(clean).not.toMatch(/<[^>]*\son\w+\s*=/i);
    expect(clean).not.toMatch(/<[^>]*javascript:/i);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    ' \u0001javascript:alert(1)',
    'java&#115;cript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    '//pirate.example',
    '/\\pirate.example',
    '/\t/pirate.example',
  ])('retire l’adresse de lien %j', (href) => {
    expect(hardenDocumentHtml(`<a href="${href}">lien</a>`)).toMatch(/^<a>lien<\/a>/);
  });

  it('garde les liens et images permis, et protège l’onglet d’origine', () => {
    expect(hardenDocumentHtml('<a href="https://cyber.gouv.fr/?a=1&amp;b=2">ANSSI</a>'))
      .toBe('<a href="https://cyber.gouv.fr/?a=1&amp;b=2" rel="noopener noreferrer">ANSSI</a>');
    expect(hardenDocumentHtml('<a href="#objet">Objet</a>')).toBe('<a href="#objet">Objet</a>');
    expect(hardenDocumentHtml('<img src="data:image/png;base64,iVBORw0KGgo=" alt="Logo">'))
      .toBe('<img src="data:image/png;base64,iVBORw0KGgo=" alt="Logo">');
    expect(hardenDocumentHtml('<img src="data:image/svg+xml;base64,PHN2Zz4=">')).toBe('<img>');
  });

  it('laisse intact un document du Studio', () => {
    const html =
      '<h1 id="objet" style="text-align: center">Politique</h1>' +
      '<div data-callout="warning" data-callout-title="À lire" class="doc-callout doc-callout--warning"><p>5 &lt; 6 &amp; 7&nbsp;%</p></div>' +
      '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked=""><span></span></label><div><p>Fait</p></div></li></ul>' +
      '<table style="min-width: 50px"><colgroup><col style="min-width: 25px"></colgroup><tbody><tr><td colspan="1" rowspan="1" data-background-color="#EFF6FF" style="background-color: #EFF6FF"><p>A</p></td></tr></tbody></table>' +
      '<pre><code data-language="sql">SELECT 1</code></pre><hr><p>Fin<br>du document</p>';
    expect(hardenDocumentHtml(html)).toBe(html);
    expect(hardenDocumentHtml(hardenDocumentHtml(html))).toBe(html);
  });

  it('filtre les styles et ferme les guillemets injectés', () => {
    expect(hardenDocumentHtml('<p style="color: red; position: fixed; background-color: url(//x)">a</p>')).toBe('<p style="color: red">a</p>');
    expect(hardenDocumentHtml('<img alt=\'"><script>alert(1)</script>\' src="/logo.png">'))
      .toBe('<img alt="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" src="/logo.png">');
  });

  it.each([
    ['href', `<a href='https://exemple.fr/"onmouseover="alert(1)'>x</a>`, '<a href="https://exemple.fr/&quot;onmouseover=&quot;alert(1)" rel="noopener noreferrer">x</a>'],
    ['style', `<p style='color: red"onmouseover="alert(1)'>x</p>`, '<p style="color: red&quot;onmouseover=&quot;alert(1)">x</p>'],
    ['entité', '<img alt="&quot; onerror=&quot;alert(1)">', '<img alt="&quot; onerror=&quot;alert(1)">'],
  ])('un guillemet ne sort pas de l’attribut : %s', (_, dirty, clean) => {
    expect(hardenDocumentHtml(dirty)).toBe(clean);
  });

  it('reste rapide sur une entrée hostile', () => {
    expect(elapsed(() => hardenDocumentHtml('<div>'.repeat(60_000) + '</x>'.repeat(60_000)))).toBeLessThan(2_000);
    expect(elapsed(() => hardenDocumentHtml('<script'.repeat(60_000)))).toBeLessThan(2_000);
    expect(elapsed(() => hardenDocumentHtml(`<p style="${' '.repeat(200_000)}">`))).toBeLessThan(2_000);
  });
});

describe('htmlToPlainText', () => {
  it('décode chaque entité une seule fois', () => {
    expect(htmlToPlainText('<p>Écrire &amp;lt;b&amp;gt; pour &lt;b&gt;</p>')).toBe('Écrire &lt;b&gt; pour <b>');
  });

  it('sépare les blocs et les cellules, sans le contenu des scripts', () => {
    expect(htmlToPlainText('<h1>PSSI</h1><p>Texte <b>gras</b>.</p><script>alert(1)</script foo><table><tr><td>A</td><td>B</td></tr></table>'))
      .toBe('PSSI\nTexte gras.\nA B');
  });

  it('reste rapide sur une entrée hostile', () => {
    expect(elapsed(() => htmlToPlainText('<script'.repeat(60_000)))).toBeLessThan(2_000);
    expect(elapsed(() => htmlToPlainText(`<p>${' '.repeat(300_000)}x</p>`))).toBeLessThan(2_000);
  });
});

describe('htmlToMarkdown', () => {
  it('protège les barres et les barres obliques inverses des tableaux', () => {
    expect(htmlToMarkdown('<table><tr><th>Chemin</th></tr><tr><td>C:\\|dossier</td></tr></table>'))
      .toBe('| Chemin |\n| --- |\n| C:\\\\\\|dossier |\n');
  });

  it('ne fait pas renaître une balise écrite en texte', () => {
    expect(htmlToMarkdown('<p>Exemple : &lt;script&gt;alert(1)&lt;/script&gt; et 5 &lt; 6</p>'))
      .toBe('Exemple : &lt;script>alert(1)&lt;/script> et 5 < 6\n');
  });

  it('ne garde que les adresses sûres', () => {
    expect(htmlToMarkdown('<p><a href="https://exemple.fr/a(b)">Lien</a> <a href="javascript:alert(1)">Piège</a></p>'))
      .toBe('[Lien](https://exemple.fr/a%28b%29) Piège\n');
  });

  it('rend titres, listes et mise en forme', () => {
    expect(htmlToMarkdown('<h2>Objet</h2><ul><li>Un</li><li>Deux</li></ul><p><strong>Fort</strong> et <em>fin</em></p>'))
      .toBe('## Objet\n\n- Un\n- Deux\n\n**Fort** et *fin*\n');
  });
});
