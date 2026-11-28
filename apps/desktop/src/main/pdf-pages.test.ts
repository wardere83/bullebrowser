import { describe, expect, it } from 'vitest';
import { pdfPageCount } from './pdf-pages.js';

const pdf = (pages: number) =>
  Buffer.from(
    [
      '%PDF-1.4',
      `1 0 obj << /Type /Pages /Kids [] /Count ${pages} >> endobj`,
      ...Array.from({ length: pages }, (_, i) => `${i + 2} 0 obj << /Type /Page /Parent 1 0 R >> endobj`),
      '%%EOF',
    ].join('\n'),
    'latin1',
  );

describe('pdfPageCount', () => {
  it('counts the pages of a PDF', () => {
    expect(pdfPageCount(pdf(1))).toBe(1);
    expect(pdfPageCount(pdf(3))).toBe(3);
  });

  it('trusts the page tree count when the page objects are packed away', () => {
    expect(pdfPageCount(Buffer.from('%PDF-1.5\n1 0 obj << /Count 4 /Type /Pages /Kids [] >> endobj\n', 'latin1'))).toBe(4);
  });

  it('reads nothing as no pages', () => {
    expect(pdfPageCount(new Uint8Array())).toBe(0);
  });
});
