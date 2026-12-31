import { describe, expect, it } from 'vitest';
import { LessonError, httpsReferences, validateLesson } from '../../../../src/modules/course/course-lesson.js';

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

function lesson(opts: { body?: number; code?: string[]; sections?: string[] } = {}) {
  const sections = opts.sections ?? ['Overview', 'Theory', 'Why It Matters in Real Projects', 'Step-by-Step Guide', 'Practical Example', 'Summary'];
  const code = opts.code ?? ['const a = 1;'];
  const parts = ['# Title here'];
  for (const s of sections) {
    parts.push(`## ${s}`, s === 'Practical Example' ? code.map((c) => `\`\`\`ts\n${c}\n\`\`\``).join('\n') : words(Math.floor((opts.body ?? 600) / 6)));
  }
  return parts.join('\n\n');
}

const message = (result: unknown) => {
  try {
    validateLesson(result);
  } catch (e) {
    if (e instanceof LessonError) return e.message;
    throw e;
  }
  return null;
};

describe('validateLesson', () => {
  it('accepts a good lesson and returns its code examples', () => {
    const checked = validateLesson({ markdown: lesson(), references: [{ source: 'Docs', url: 'https://example.com' }] });
    expect(checked.codeExamples).toEqual([{ lang: 'ts', code: 'const a = 1;' }]);
    expect(checked.references).toHaveLength(1);
  });

  it('checks the headings in order and allows no extra section', () => {
    expect(message({ markdown: lesson({ sections: ['Theory', 'Overview', 'Why It Matters in Real Projects', 'Step-by-Step Guide', 'Practical Example', 'Summary'] }) })).toContain('the sections must be exactly');
    expect(message({ markdown: lesson({ sections: ['Overview', 'Theory', 'Why It Matters in Real Projects', 'Step-by-Step Guide', 'Practical Example', 'Summary', 'Extra'] }) })).toContain('the sections must be exactly');
    expect(message({ markdown: 'Overview only' })).toContain('must start with');
  });

  it('keeps the word count between 500 and 800', () => {
    expect(message({ markdown: lesson({ body: 200 }) })).toMatch(/^The lesson has \d+ words\. It must have 500 to 800/);
    expect(message({ markdown: lesson({ body: 1200 }) })).toMatch(/words/);
    expect(message({ markdown: lesson({ body: 660 }) })).toBeNull();
  });

  it('allows two code blocks of at most 15 lines', () => {
    const fifteen = Array.from({ length: 15 }, (_, i) => `line ${i}`).join('\n');
    const sixteen = `${fifteen}\nline 15`;
    expect(message({ markdown: lesson({ code: [fifteen, fifteen] }) })).toBeNull();
    expect(message({ markdown: lesson({ code: ['a', 'b', 'c'] }) })).toBe('The lesson has 3 code blocks. At most 2 are allowed.');
    expect(message({ markdown: lesson({ code: [sixteen] }) })).toBe('Code block 1 has 16 lines. At most 15 are allowed.');
    expect(message({ markdown: `${lesson()}\n\n\`\`\`ts\nopen` })).toBe('A fenced code block is not closed.');
  });

  it('allows at most 3 references of the right shape', () => {
    const ref = { source: 'Docs', url: 'https://example.com' };
    expect(message({ markdown: lesson(), references: [ref, ref, ref, ref] })).toBe('references has 4 items. At most 3 are allowed.');
    expect(message({ markdown: lesson(), references: [{ source: '', url: 'https://x.com' }] })).toContain('references item 1');
    expect(message({ markdown: lesson(), references: 'nope' })).toBe('references must be a list.');
  });

  it('never repeats submitted text in a message', () => {
    const secret = 'SECRET-TEXT-123';
    for (const markdown of [`# ${secret}\n\n${secret}`, lesson({ code: [secret, secret, secret] })]) {
      expect(message({ markdown }) ?? '').not.toContain(secret);
    }
    expect(message({ markdown: lesson(), references: [{ source: secret, url: '' }] }) ?? '').not.toContain(secret);
  });
});

describe('httpsReferences', () => {
  it('drops http and invalid links and duplicates, and keeps at most 3', () => {
    const kept = httpsReferences([
      { source: 'a', url: 'http://example.com/a' },
      { source: 'b', url: 'https://example.com/b' },
      { source: 'b2', url: 'https://example.com/b' },
      { source: 'c', url: 'nope' },
      { source: 'd', url: 'https://example.com/d' },
      { source: 'e', url: 'https://example.com/e' },
      { source: 'f', url: 'https://example.com/f' },
    ]);
    expect(kept.map((r) => r.source)).toEqual(['b', 'd', 'e']);
  });
});
