import 'server-only';

import { DOCUMENT_CLASSIFICATION_LABEL, htmlToMarkdown } from '@toron/core';

import { generateDocumentDocxBuffer } from './document-docx';
import { generateDocumentPdfBuffer } from './document-pdf';
import { generateDocumentPrintHtml, type DocumentExportPayload } from './document-print-html';

export type { DocumentExportPayload };
export { generateDocumentDocxBuffer, generateDocumentPdfBuffer, generateDocumentPrintHtml };

export function buildMarkdownExport(payload: DocumentExportPayload): string {
  const classLabel = DOCUMENT_CLASSIFICATION_LABEL[payload.classification];
  return `# ${payload.title}\n\n> ${payload.tenantName} · ${payload.docCode} · v${payload.semver} · ${classLabel}\n\n${htmlToMarkdown(payload.html)}`;
}

export function generateDocumentMarkdownBuffer(payload: DocumentExportPayload): Buffer {
  return Buffer.from(buildMarkdownExport(payload), 'utf-8');
}

// Alias retrocompatibles conserves pour les modules externes (scellement, Trust Center, tests)
export const buildRealPdfBuffer = generateDocumentPdfBuffer;
export const buildRealDocxBuffer = generateDocumentDocxBuffer;
export const buildStandaloneHtml = generateDocumentPrintHtml;
