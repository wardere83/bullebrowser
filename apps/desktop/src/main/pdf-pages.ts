// How many pages a PDF holds, read from its bytes. Chromium writes each page
// as an object of type /Page and the page tree with a /Count, both as plain
// text, so a scan of the file is enough; no PDF library is needed.

export function pdfPageCount(pdf: Uint8Array): number {
  const text = Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).toString('latin1');
  const pages = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
  let counted = 0;
  for (const match of text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) {
    counted = Math.max(counted, Number(match[1] ?? match[2]));
  }
  return Math.max(pages, counted);
}
