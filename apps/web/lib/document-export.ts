// Utilitaires legers cote client : impression A4 navigateur et telechargement Markdown (.md).
// Les exports PDF vectoriels (.pdf) et Word natifs (.docx) sont generes cote serveur.

import { htmlToMarkdown } from '@toron/core';

import { sanitizeDocumentHtml } from './sanitize-html';

function slugify(s: string): string {
  return (
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'document'
  );
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const PRINT_PAGE_CSS = `
  @page { size: A4 portrait; margin: 20mm; }
  * { box-sizing: border-box; }
  body {
    font-family: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: #111827;
    font-size: 10.5pt;
    line-height: 1.6;
    margin: 0;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page { max-width: 190mm; margin: 0 auto; padding: 12mm 8mm; }
  .doc-meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12pt;
    color: #64748b;
    font-size: 8.5pt;
    border-bottom: 0.75pt solid #cbd5e1;
    padding-bottom: 8pt;
    margin-bottom: 16pt;
  }
  .doc-meta b { color: #111827; letter-spacing: 0.06em; }
  h1 { font-size: 17pt; font-weight: 700; margin: 14pt 0 6pt; color: #1e293b; break-after: avoid; }
  h2 { font-size: 14pt; font-weight: 700; margin: 14pt 0 6pt; padding-bottom: 3pt; border-bottom: 0.75pt solid #e2e8f0; color: #1e293b; break-after: avoid; }
  h3 { font-size: 12pt; font-weight: 600; margin: 11pt 0 4pt; color: #111827; break-after: avoid; }
  p { margin: 0 0 7pt; }
  ul, ol { padding-left: 18pt; margin: 4pt 0 8pt; }
  li { margin: 3pt 0; }
  a { color: #1e293b; text-decoration: underline; }
  blockquote { margin: 10pt 0; padding: 7pt 12pt; border-left: 2.5pt solid #cbd5e1; background: #f8fafc; color: #4b5563; break-inside: avoid; }
  hr { border: none; border-top: 0.75pt solid #e2e8f0; margin: 12pt 0; }
  table { width: 100%; border-collapse: collapse; margin: 10pt 0 12pt; font-size: 9.25pt; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { border: none; border-bottom: 0.5pt solid #e2e8f0; padding: 6pt 8pt; text-align: left; vertical-align: top; }
  th { background: #f8fafc; font-weight: 700; color: #1e293b; border-bottom: 1pt solid #cbd5e1; }
  code { font-family: "IBM Plex Mono", Consolas, monospace; font-size: 0.88em; background: #f1f5f9; padding: 1pt 3pt; border-radius: 3pt; }
  pre { background: #f1f5f9; padding: 8pt 10pt; border-radius: 4pt; border: 0.5pt solid #e2e8f0; font-family: "IBM Plex Mono", Consolas, monospace; font-size: 9pt; white-space: pre-wrap; break-inside: avoid; }
  [data-page-break="true"] { break-after: page; page-break-after: always; height: 0; visibility: hidden; }
`;

function buildQuickPrintHtml(title: string, meta: string, bodyHtml: string): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${PRINT_PAGE_CSS}</style></head><body><div class="page"><div class="doc-meta"><b>TORON · DOCUMENT MAÎTRISÉ</b><span>${escapeHtml(meta)}</span></div>${bodyHtml}</div></body></html>`;
}

export function printDocumentPdf(title: string, meta: string, bodyHtml: string): void {
  const safeBody = sanitizeDocumentHtml(bodyHtml);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(buildQuickPrintHtml(title, meta, safeBody));
  doc.close();
  const cw = iframe.contentWindow!;
  let removed = false;
  const cleanup = () => {
    if (!removed) {
      removed = true;
      setTimeout(() => iframe.remove(), 500);
    }
  };
  cw.onafterprint = cleanup;
  setTimeout(() => {
    cw.focus();
    cw.print();
    cleanup();
  }, 350);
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
