import { describe, expect, it } from 'vitest';

import {
  decodeHtmlEntities,
  inlineRunsToPlainText,
  isSafeRasterDataUrl,
  normalizeCssColor,
  parseDocumentAst,
} from './document-ast.ts';

describe('decodeHtmlEntities & helpers', () => {
  it('décode les entités nommées françaises, typographiques, décimales et hexadécimales', () => {
    expect(decodeHtmlEntities('A&nbsp;&amp;&nbsp;B &lt;C&gt; &quot;D&quot; &#39;E&#39;')).toBe('A & B <C> "D" \'E\'');
    expect(decodeHtmlEntities('L&rsquo;&oelig;uvre &laquo; 100&nbsp;&euro; &raquo; &#x2192; &#10003;')).toBe(
      'L\u2019\u0153uvre \u00ab 100 \u20ac \u00bb \u2192 \u2713',
    );
  });

  it('normalise les couleurs hex courtes, longues et rgb()', () => {
    expect(normalizeCssColor('#AbC')).toBe('#aabbcc');
    expect(normalizeCssColor('#1E293B')).toBe('#1e293b');
    expect(normalizeCssColor('rgb(220, 38, 38)')).toBe('#dc2626');
    expect(normalizeCssColor('rgba(254, 240, 138, 0.9)')).toBe('#fef08a');
    expect(normalizeCssColor('rgba(0, 0, 0, 0)')).toBeUndefined();
    expect(normalizeCssColor('not-a-color')).toBeUndefined();
  });

  it('accepte uniquement les images data:image raster (png/jpeg/webp)', () => {
    expect(isSafeRasterDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeRasterDataUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(true);
    expect(isSafeRasterDataUrl('data:image/webp;base64,UklGRh4=')).toBe(true);
    expect(isSafeRasterDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeRasterDataUrl('https://evil.example/img.png')).toBe(false);
    expect(isSafeRasterDataUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('parseDocumentAst', () => {
  it('parse les titres, alignements et runs imbriqués (gras + italique + couleur + surlignage + lien + sub/sup)', () => {
    const html =
      '<h1 style="text-align: center">Politique <strong>PSSI</strong></h1>' +
      '<p style="text-align: justify">' +
      'Texte <strong><em><span style="color: #dc2626"><mark style="background-color: rgb(254, 240, 138)">critique</mark></span></em></strong> ' +
      'avec <u>souligné</u>, <s>barré</s>, <code>SHA-256</code>, H<sub>2</sub>O, m<sup>2</sup> et ' +
      '<a href="https://toron.app">référence</a>.' +
      '</p>';

    const ast = parseDocumentAst(html);
    expect(ast).toHaveLength(2);

    expect(ast[0]).toEqual({
      type: 'heading',
      level: 1,
      align: 'center',
      runs: [
        { text: 'Politique ' },
        { text: 'PSSI', bold: true },
      ],
    });

    const p = ast[1];
    expect(p?.type).toBe('paragraph');
    if (p?.type === 'paragraph') {
      expect(p.align).toBe('justify');
      const critical = p.runs.find((r) => r.text === 'critique');
      expect(critical).toEqual({
        text: 'critique',
        bold: true,
        italic: true,
        color: '#dc2626',
        highlight: '#fef08a',
      });
      expect(p.runs.find((r) => r.text === 'souligné')?.underline).toBe(true);
      expect(p.runs.find((r) => r.text === 'barré')?.strike).toBe(true);
      expect(p.runs.find((r) => r.text === 'SHA-256')?.code).toBe(true);
      expect(p.runs.find((r) => r.text === '2' && r.sub)).toBeTruthy();
      expect(p.runs.find((r) => r.text === '2' && r.sup)).toBeTruthy();
      expect(p.runs.find((r) => r.text === 'référence')?.href).toBe('https://toron.app');
      expect(inlineRunsToPlainText(p.runs)).toContain('critique');
    }
  });

  it('parse les callouts structurés avec tonalité, titre et plusieurs paragraphes imbriqués', () => {
    const html =
      '<div data-callout="warning" data-callout-title="Délais légaux NIS 2">' +
      '<p>Alerte précoce sous <strong>24 h</strong>.</p>' +
      '<div><p>Notification complète sous <em>72 h</em>.</p></div>' +
      '</div>' +
      '<div data-callout="critical"><p>Arrêt immédiat requis.</p></div>';

    const ast = parseDocumentAst(html);
    expect(ast).toHaveLength(2);

    expect(ast[0]).toEqual({
      type: 'callout',
      tone: 'warning',
      title: 'Délais légaux NIS 2',
      paragraphs: [
        [{ text: 'Alerte précoce sous ' }, { text: '24 h', bold: true }, { text: '.' }],
        [{ text: 'Notification complète sous ' }, { text: '72 h', italic: true }, { text: '.' }],
      ],
    });

    expect(ast[1]).toEqual({
      type: 'callout',
      tone: 'critical',
      paragraphs: [[{ text: 'Arrêt immédiat requis.' }]],
    });
  });

  it('parse les tableaux avec en-têtes colorés, cellules riches, alignement et colspan', () => {
    const html =
      '<table>' +
      '<thead><tr><th style="background-color: #1e293b">Activité</th><th style="text-align: right">RTO</th></tr></thead>' +
      '<tbody>' +
      '<tr><td><p><strong>Production</strong></p><p>Site principal</p></td><td style="background-color: #fef2f2; text-align: center">4 h</td></tr>' +
      '<tr><td colspan="2">Note de synthèse</td></tr>' +
      '</tbody>' +
      '</table>';

    const ast = parseDocumentAst(html);
    expect(ast).toHaveLength(1);
    const tbl = ast[0];
    expect(tbl?.type).toBe('table');
    if (tbl?.type === 'table') {
      expect(tbl.rows).toHaveLength(3);
      expect(tbl.rows[0]!.isHeader).toBe(true);
      expect(tbl.rows[0]!.cells[0]!.bg).toBe('#1e293b');
      expect(tbl.rows[0]!.cells[1]!.align).toBe('right');

      expect(tbl.rows[1]!.isHeader).toBe(false);
      expect(tbl.rows[1]!.cells[0]!.runs).toEqual([
        { text: 'Production', bold: true },
        { text: '\nSite principal' },
      ]);
      expect(tbl.rows[1]!.cells[1]!.bg).toBe('#fef2f2');
      expect(tbl.rows[1]!.cells[1]!.align).toBe('center');

      expect(tbl.rows[2]!.cells[0]!.colspan).toBe(2);
    }
  });

  it('parse les listes à puces, ordonnées et listes de tâches TipTap', () => {
    const html =
      '<ul><li><strong>MFA</strong> obligatoire</li><li>Chiffrement AES-256</li></ul>' +
      '<ol><li>Détection</li><li>Confinement</li></ol>' +
      '<ul data-type="taskList">' +
      '<li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Sauvegarde testée</p></div></li>' +
      '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Audit externe</p></div></li>' +
      '</ul>';

    const ast = parseDocumentAst(html);
    expect(ast).toHaveLength(3);

    expect(ast[0]).toEqual({
      type: 'list',
      kind: 'bullet',
      items: [
        { runs: [{ text: 'MFA', bold: true }, { text: ' obligatoire' }] },
        { runs: [{ text: 'Chiffrement AES-256' }] },
      ],
    });
    expect(ast[1]).toEqual({
      type: 'list',
      kind: 'ordered',
      items: [{ runs: [{ text: 'Détection' }] }, { runs: [{ text: 'Confinement' }] }],
    });
    expect(ast[2]).toEqual({
      type: 'list',
      kind: 'task',
      items: [
        { runs: [{ text: 'Sauvegarde testée' }], checked: true },
        { runs: [{ text: 'Audit externe' }], checked: false },
      ],
    });
  });

  it('parse les blocs de code, citations, images sûres, séparateurs et sauts de page', () => {
    const html =
      '<blockquote><p>Citation <em>officielle</em>.</p></blockquote>' +
      '<pre><code class="language-yaml">version: 1.0\nmode: strict\n</code></pre>' +
      '<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="Schéma réseau"></p>' +
      '<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="Bloqué">' +
      '<hr>' +
      '<div data-page-break="true"></div>';

    const ast = parseDocumentAst(html);
    expect(ast).toEqual([
      {
        type: 'blockquote',
        paragraphs: [[{ text: 'Citation ' }, { text: 'officielle', italic: true }, { text: '.' }]],
      },
      {
        type: 'codeBlock',
        language: 'yaml',
        code: 'version: 1.0\nmode: strict',
      },
      {
        type: 'image',
        src: 'data:image/png;base64,iVBORw0KGgo=',
        alt: 'Schéma réseau',
      },
      { type: 'hr' },
      { type: 'pageBreak' },
    ]);
  });

  it('gère le HTML malformé et ignore les scripts ou liens javascript:', () => {
    const html =
      '<script>alert("xss")</script>' +
      '<p>Paragraphe non fermé <strong>gras' +
      '<p>Deuxième <a href="javascript:evil()">lien bloqué</a></p>' +
      '</div></span>';

    const ast = parseDocumentAst(html);
    expect(ast).toEqual([
      {
        type: 'paragraph',
        runs: [{ text: 'Paragraphe non fermé ' }, { text: 'gras', bold: true }],
      },
      {
        type: 'paragraph',
        runs: [{ text: 'Deuxième lien bloqué' }],
      },
    ]);
  });
});
