import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PolicyLimits } from './policy.config.js';
import type { PdfPageText, PdfTextItem } from './sectionize.js';

export type PdfRejection = 'NOT_A_PDF' | 'ENCRYPTED' | 'CORRUPT' | 'TOO_MANY_PAGES' | 'TOO_MUCH_TEXT' | 'TIMEOUT';

/** The file cannot be used. `code` is stable; `message` is safe to show to the PM. */
export class PdfRejectedError extends Error {
  constructor(
    readonly code: PdfRejection,
    message: string,
  ) {
    super(message);
    this.name = 'PdfRejectedError';
  }
}

const MAX_CHARACTERS = 2_000_000;
const MAGIC = Buffer.from('%PDF-');

/** The client's file name and MIME type are never trusted: only the first bytes decide. */
function assertPdfBytes(data: Buffer): void {
  if (data.length < MAGIC.length + 8 || !data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new PdfRejectedError('NOT_A_PDF', 'This file is not a PDF.');
  }
}

function classify(error: unknown): PdfRejectedError {
  if (error instanceof PdfRejectedError) return error;
  const name = error instanceof Error ? error.name : '';
  if (name === 'PasswordException') {
    return new PdfRejectedError('ENCRYPTED', 'This PDF is password protected. Remove the password and upload it again.');
  }
  return new PdfRejectedError('CORRUPT', 'This PDF could not be read. It may be damaged.');
}

/**
 * Reads the text of every page with its font size and position.
 *
 * Nothing embedded in the file runs. pdfjs 6 has no `eval` / `new Function` code path left (checked in
 * the 6.5.438 build; the old `isEvalSupported` option is gone), and we also switch off XFA forms, system
 * fonts and network fetches. We only read text; we never render or run PDF scripts.
 *
 * Time limit: pdfjs parses on this thread and never yields by itself, so a timer cannot interrupt it.
 * Instead the deadline is checked before every page, after letting the event loop run. One single
 * pathological page can therefore still block the server for a while. The file size limit, the page
 * limit and the text limit are the first defence; moving the parser to a worker thread is the next step
 * if untrusted PDFs ever come from outside the PM team.
 */
export async function readPdfText(
  data: Buffer,
  limits: Pick<PolicyLimits, 'maxPages' | 'parseTimeoutMs'>,
): Promise<{ pages: PdfPageText[]; pageCount: number }> {
  assertPdfBytes(data);

  // pdfjs takes ownership of the buffer it is given, so it gets a copy.
  const task = getDocument({
    data: new Uint8Array(data),
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0,
  });

  const deadline = Date.now() + limits.parseTimeoutMs;
  const checkDeadline = async () => {
    // Let other requests run, then stop if this file has used up its time.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (Date.now() > deadline) {
      throw new PdfRejectedError('TIMEOUT', 'Reading this PDF took too long. Try a smaller or simpler file.');
    }
  };

  try {
    const doc: PDFDocumentProxy = await task.promise;
    if (doc.numPages > limits.maxPages) {
      throw new PdfRejectedError('TOO_MANY_PAGES', `This PDF has ${doc.numPages} pages. The limit is ${limits.maxPages}.`);
    }
    const pages: PdfPageText[] = [];
    let characters = 0;
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      await checkDeadline();
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const view = page.view;
      const items: PdfTextItem[] = [];
      for (const item of content.items) {
        if (!('str' in item) || item.str.trim() === '') continue;
        characters += item.str.length;
        if (characters > MAX_CHARACTERS) {
          throw new PdfRejectedError('TOO_MUCH_TEXT', 'This PDF has too much text to import.');
        }
        const t = item.transform as number[];
        items.push({
          str: item.str,
          x: t[4] ?? 0,
          y: t[5] ?? 0,
          width: item.width,
          size: Math.hypot(t[0] ?? 0, t[1] ?? 0) || item.height,
        });
      }
      pages.push({ pageNumber, height: (view[3] ?? 0) - (view[1] ?? 0), items });
      page.cleanup();
    }
    return { pages, pageCount: doc.numPages };
  } catch (error) {
    throw classify(error);
  } finally {
    // Best effort: a failure to clean up must not hide the real result.
    await task.destroy().catch(() => undefined);
  }
}
