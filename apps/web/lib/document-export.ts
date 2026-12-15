// Export de documents côté client — sans dépendance externe (CSP stricte).
//  · PDF : ouverture d'une fenêtre d'impression mise en page A4 → « Enregistrer
//    en PDF » du navigateur (couleurs, tableaux et encadrés préservés).
//  · Word : blob application/msword (HTML compatible Word / LibreOffice).
//  · Markdown : conversion propre en fichier .md téléchargeable.

import { htmlToMarkdown } from '@toron/core';

import { sanitizeDocumentHtml } from './sanitize-html';

function slugify(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'document';
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const PAGE_CSS = `
  body { font-family: 'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif; color: #14181f; line-height: 1.6; margin: 0; }
  .page { max-width: 740px; margin: 0 auto; padding: 34px 42px; }
  h1 { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; margin: 0 0 6px; color: #11161c; }
  h2 { font-size: 15px; font-weight: 700; margin: 20px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #e4e2d9; color: #11161c; }
  h3 { font-size: 13.5px; font-weight: 600; margin: 14px 0 5px; color: #1f2937; }
  p, li { font-size: 12.5px; }
  ul, ol { padding-left: 22px; }
  li { margin: 3px 0; }
  a { color: #2e4300; text-decoration: underline; }
  blockquote { margin: 10px 0; padding: 6px 0 6px 14px; border-left: 3px solid #8f987a; color: #434b56; }
  hr { border: none; border-top: 1px solid #dfddd4; margin: 16px 0; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 12px; }
  th, td { border: 1px solid #d4d1c5; padding: 7px 10px; text-align: left; vertical-align: top; }
  th { background: #f2f1eb; font-weight: 600; color: #14181f; }
  h1, h2, h3 { page-break-after: avoid; }
  table, blockquote { page-break-inside: avoid; }
  .doc-meta {
    display: flex; justify-content: space-between; align-items: center; gap: 12px;
    color: #5b6470; font-size: 11px; border-bottom: 2px solid #14181f;
    padding-bottom: 10px; margin-bottom: 18px;
  }
  .doc-meta b { color: #14181f; letter-spacing: 0.06em; }
  @page { size: A4; margin: 18mm; }
`;

function documentHtml(title: string, meta: string, bodyHtml: string): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${PAGE_CSS}</style></head><body><div class="page"><div class="doc-meta"><b>TORON · DOCUMENT MAÎTRISÉ</b><span>${escapeHtml(meta)}</span></div>${bodyHtml}</div></body></html>`;
}

export function printDocumentPdf(title: string, meta: string, bodyHtml: string): void {
  const safeBody = sanitizeDocumentHtml(bodyHtml);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) { iframe.remove(); return; }
  doc.open();
  doc.write(documentHtml(title, meta, safeBody));
  doc.close();
  const cw = iframe.contentWindow!;
  let removed = false;
  const cleanup = () => { if (!removed) { removed = true; setTimeout(() => iframe.remove(), 500); } };
  cw.onafterprint = cleanup;
  setTimeout(() => { cw.focus(); cw.print(); cleanup(); }, 350);
}

export function exportDocx(title: string, meta: string, bodyHtml: string): void {
  const safeBody = sanitizeDocumentHtml(bodyHtml);
  const header =
    '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' +
    `<head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${PAGE_CSS}</style></head><body><div class="page"><div class="doc-meta"><b>TORON · DOCUMENT MAÎTRISÉ</b><span>${escapeHtml(meta)}</span></div>`;
  const footer = '</div></body></html>';
  const bom = String.fromCharCode(0xfeff);
  const source = `${bom}${header}${safeBody}${footer}`;
  const blob = new Blob([source], { type: 'application/msword' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slugify(title)}.doc`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportMarkdown(title: string, meta: string, bodyHtml: string): void {
  const safeBody = sanitizeDocumentHtml(bodyHtml);
  const md = `<!-- ${meta} -->\n\n${htmlToMarkdown(safeBody)}`;
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slugify(title)}.md`;
  a.click();
  URL.revokeObjectURL(url);
}
