// PDF minimal et déterministe pour les preuves du jeu de démonstration :
// texte, titres, listes et tableaux en Helvetica (police standard, non
// embarquée). Même contenu, mêmes octets : l'empreinte SHA-256 reste stable.

export type PdfBlock =
  | { h: string }
  | { p: string }
  | { li: readonly string[] }
  | { table: { widths: readonly number[]; head: readonly string[]; rows: readonly (readonly string[])[] } };

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 56;
const BOTTOM = 64;
const WIDTH = PAGE_W - 2 * MARGIN;

/** Chasses Helvetica (millièmes de cadratin), caractères 32 à 126. */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const WIN_ANSI: Readonly<Record<string, number>> = {
  '€': 0x80, '…': 0x85, 'Œ': 0x8c, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, 'œ': 0x9c, '\u202f': 0xa0,
};

function charWidth(ch: string): number {
  const base = ch.normalize('NFD').charCodeAt(0);
  return HELVETICA[base - 32] ?? 556;
}
function textWidth(text: string, size: number, bold: boolean): number {
  let total = 0;
  for (const ch of text) total += charWidth(ch);
  return (total * size * (bold ? 1.07 : 1)) / 1000;
}
function encode(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = WIN_ANSI[ch] ?? ch.charCodeAt(0);
    if (code > 255) throw new Error(`Caractère absent de l’encodage du PDF de démonstration : ${ch}`);
    out += ch === '(' || ch === ')' || ch === '\\' ? `\\${ch}` : code < 127 ? ch : `\\${code.toString(8).padStart(3, '0')}`;
  }
  return out;
}
function wrap(text: string, size: number, bold: boolean, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size, bold) > max) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  lines.push(line);
  return lines;
}

export function demoPdf(input: { title: string; subtitle: string; blocks: readonly PdfBlock[] }): Buffer {
  const pages: string[][] = [[]];
  let y = PAGE_H - MARGIN;
  const ops = () => pages[pages.length - 1]!;
  const room = (height: number) => {
    if (y - height < BOTTOM) {
      pages.push([]);
      y = PAGE_H - MARGIN;
    }
  };
  const text = (value: string, x: number, size: number, bold = false, gray = 0.1) => {
    ops().push(`${gray} g BT /F${bold ? 2 : 1} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${encode(value)}) Tj ET`);
  };
  const paragraph = (value: string, size: number, bold: boolean, leading: number, x = MARGIN, gray = 0.1) => {
    for (const line of wrap(value, size, bold, PAGE_W - MARGIN - x)) {
      room(leading);
      y -= leading;
      text(line, x, size, bold, gray);
    }
  };

  // Marque : deux barres obliques, comme le logo.
  ops().push('1 0.42 0.1 rg 56 786 m 61 786 l 66 804 l 61 804 l f 66 786 m 71 786 l 76 804 l 71 804 l f');
  y = 790;
  text('Nullsec Corp', 84, 11, true);
  y = 770;
  paragraph(input.title, 17, true, 21);
  paragraph(input.subtitle, 9.5, false, 15, MARGIN, 0.4);
  y -= 8;

  for (const block of input.blocks) {
    if ('h' in block) {
      room(52);
      y -= 12;
      paragraph(block.h, 12, true, 16);
      y -= 2;
    } else if ('p' in block) {
      paragraph(block.p, 10, false, 14);
      y -= 5;
    } else if ('li' in block) {
      for (const item of block.li) {
        room(14);
        const lines = wrap(item, 10, false, WIDTH - 14);
        lines.forEach((line, i) => {
          room(14);
          y -= 14;
          if (i === 0) text('•', MARGIN + 2, 10);
          text(line, MARGIN + 14, 10);
        });
      }
      y -= 5;
    } else {
      const total = block.table.widths.reduce((a, b) => a + b, 0);
      const cols = block.table.widths.map((w) => (w / total) * WIDTH);
      const row = (cells: readonly string[], bold: boolean) => {
        const wrapped = cells.map((c, i) => wrap(c, 9, bold, cols[i]! - 8));
        const height = Math.max(...wrapped.map((l) => l.length)) * 12 + 6;
        room(height);
        const top = y;
        let x = MARGIN;
        wrapped.forEach((lines, i) => {
          y = top;
          for (const line of lines) {
            y -= 12;
            text(line, x + 3, 9, bold);
          }
          x += cols[i]!;
        });
        y = top - height;
        ops().push(`0.8 G 0.5 w ${MARGIN} ${y.toFixed(1)} m ${PAGE_W - MARGIN} ${y.toFixed(1)} l S`);
      };
      row(block.table.head, true);
      for (const r of block.table.rows) row(r, false);
      y -= 8;
    }
  }

  pages.forEach((page, i) => {
    page.push(`0.45 g BT /F1 8 Tf ${MARGIN} 36 Td (${encode(`Nullsec Corp, entreprise fictive — usage interne — page ${i + 1} sur ${pages.length}`)}) Tj ET`);
  });

  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R /Lang (fr-FR) >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  pages.forEach((page, i) => {
    const stream = page.join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  });
  // Flux en ASCII pur (échappements octaux) : une longueur en caractères vaut une longueur en octets.
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
