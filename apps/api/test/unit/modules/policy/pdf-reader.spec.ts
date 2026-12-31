import { PdfRejectedError, readPdfText } from '../../../../src/modules/policy/pdf-reader.js';
import { sectionize } from '../../../../src/modules/policy/sectionize.js';
import { makePdf, samplePolicyPdf } from '../../../support/make-pdf.js';

const limits = { maxPages: 100, parseTimeoutMs: 20_000 };

async function rejection(data: Buffer, l = limits) {
  try {
    await readPdfText(data, l);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('readPdfText', () => {
  it('reads every page with positions and sizes', async () => {
    const { pages, pageCount } = await readPdfText(samplePolicyPdf(), limits);
    expect(pageCount).toBe(3);
    expect(pages[0]?.items.some((i) => i.str === 'Acme Training Policy' && Math.round(i.size) === 26)).toBe(true);
  });

  it('rejects a text file renamed .pdf (wrong magic bytes)', async () => {
    const error = await rejection(Buffer.from('This is not a PDF at all, only plain text.'));
    expect(error).toBeInstanceOf(PdfRejectedError);
    expect((error as PdfRejectedError).code).toBe('NOT_A_PDF');
  });

  it('rejects a file that starts like a PDF but is damaged', async () => {
    const error = await rejection(Buffer.from('%PDF-1.4\nthis is garbage, no objects here\n%%EOF'));
    expect((error as PdfRejectedError).code).toBe('CORRUPT');
  });

  it('rejects a password protected PDF', async () => {
    const pdf = makePdf([[{ text: 'secret', size: 12, x: 72, y: 700 }]]).toString('latin1');
    const encrypt =
      '/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <' + '00'.repeat(32) + '> /U <' + '11'.repeat(32) + '> >> /ID [<' + '22'.repeat(16) + '> <' + '22'.repeat(16) + '>]';
    const encrypted = Buffer.from(pdf.replace('/Root 1 0 R', `/Root 1 0 R ${encrypt}`), 'latin1');
    const error = await rejection(encrypted);
    expect((error as PdfRejectedError).code).toBe('ENCRYPTED');
  });

  it('rejects a PDF with more pages than the limit', async () => {
    const error = await rejection(samplePolicyPdf(), { ...limits, maxPages: 2 });
    expect((error as PdfRejectedError).code).toBe('TOO_MANY_PAGES');
  });

  it('rejects when reading takes longer than the time limit', async () => {
    const error = await rejection(samplePolicyPdf(), { ...limits, parseTimeoutMs: -1 });
    expect((error as PdfRejectedError).code).toBe('TIMEOUT');
  });
});

describe('sectionize', () => {
  it('finds the title, numbered chapters, a subheading, paragraphs and a bullet list', async () => {
    const { pages } = await readPdfText(samplePolicyPdf(), limits);
    const result = sectionize(pages);
    expect(result.title).toBe('Acme Training Policy');
    expect(result.content.sections.map((s) => s.heading)).toEqual(['1. Purpose', '2. Conduct', '3. Contact']);
    expect(result.content.sections.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(result.content.sections[0]?.blocks).toEqual([
      { type: 'paragraph', text: 'This policy explains how trainees are expected to work during the programme.' },
      { type: 'subheading', text: 'Attendance' },
      { type: 'paragraph', text: 'Trainees must attend every session. Notify your PM in advance if you cannot.' },
    ]);
    expect(result.content.sections[1]?.blocks[1]).toEqual({
      type: 'list',
      items: ['respect colleagues', 'keep company data private', 'report problems early'],
    });
  });

  it('drops page numbers and footers', async () => {
    const { pages } = await readPdfText(samplePolicyPdf(), limits);
    expect(JSON.stringify(sectionize(pages).content)).not.toMatch(/Page \d/);
  });

  it('reports no text for a page without a text layer (a scan)', async () => {
    const { pages } = await readPdfText(makePdf([[], []]), limits);
    const result = sectionize(pages);
    expect(result.characterCount).toBe(0);
    expect(result.content.sections).toEqual([]);
  });

  it('puts text that comes before any heading into a section without a heading', async () => {
    const { pages } = await readPdfText(
      makePdf([[{ text: 'Just some body text with no headings at all.', size: 11, x: 72, y: 700 }]]),
      limits,
    );
    const result = sectionize(pages);
    expect(result.content.sections).toEqual([
      { id: 's1', blocks: [{ type: 'paragraph', text: 'Just some body text with no headings at all.' }] },
    ]);
  });
});
