import { PolicyContentError, validatePolicyContent, validateTitle } from '../../../../src/modules/policy/policy-content.js';

const valid = {
  schemaVersion: 1,
  sections: [
    {
      id: 's1',
      heading: 'Purpose',
      blocks: [
        { type: 'paragraph', text: 'Hello' },
        { type: 'subheading', text: 'Details' },
        { type: 'list', items: ['one', 'two'] },
      ],
    },
  ],
};

describe('validatePolicyContent', () => {
  it('accepts a valid policy and returns a clean copy', () => {
    expect(validatePolicyContent(valid)).toEqual(valid);
  });

  it('drops unknown fields so nothing extra reaches the database', () => {
    const result = validatePolicyContent({
      ...valid,
      html: '<b>x</b>',
      sections: [{ ...valid.sections[0], className: 'evil', blocks: [{ type: 'paragraph', text: 'a', html: '<i>' }] }],
    });
    expect(JSON.stringify(result)).not.toMatch(/html|className|evil/);
  });

  it('keeps markup as plain text (it is rendered as text, never as HTML)', () => {
    const result = validatePolicyContent({
      schemaVersion: 1,
      sections: [{ id: 's1', blocks: [{ type: 'paragraph', text: '<script>alert(1)</script>' }] }],
    });
    expect(result.sections[0]?.blocks[0]).toEqual({ type: 'paragraph', text: '<script>alert(1)</script>' });
  });

  it.each([
    ['not an object', 'x'],
    ['wrong schemaVersion', { ...valid, schemaVersion: 2 }],
    ['sections not a list', { schemaVersion: 1, sections: {} }],
    ['section without id', { schemaVersion: 1, sections: [{ blocks: [] }] }],
    ['bad section id', { schemaVersion: 1, sections: [{ id: 'a b', blocks: [] }] }],
    ['duplicate section id', { schemaVersion: 1, sections: [{ id: 'a', blocks: [] }, { id: 'a', blocks: [] }] }],
    ['unknown block type', { schemaVersion: 1, sections: [{ id: 'a', blocks: [{ type: 'html', text: 'x' }] }] }],
    ['empty paragraph', { schemaVersion: 1, sections: [{ id: 'a', blocks: [{ type: 'paragraph', text: '  ' }] }] }],
    ['empty list', { schemaVersion: 1, sections: [{ id: 'a', blocks: [{ type: 'list', items: [] }] }] }],
    ['list item not text', { schemaVersion: 1, sections: [{ id: 'a', blocks: [{ type: 'list', items: [1] }] }] }],
    ['heading too long', { schemaVersion: 1, sections: [{ id: 'a', heading: 'x'.repeat(301), blocks: [] }] }],
  ])('rejects %s', (_name, input) => {
    expect(() => validatePolicyContent(input)).toThrow(PolicyContentError);
  });

  it('rejects too many sections and too much text', () => {
    const many = { schemaVersion: 1, sections: Array.from({ length: 501 }, (_, i) => ({ id: `s${i}`, blocks: [] })) };
    expect(() => validatePolicyContent(many)).toThrow(/at most 500 sections/);
    const long = { schemaVersion: 1, sections: [{ id: 'a', blocks: [{ type: 'paragraph', text: 'x'.repeat(20_001) }] }] };
    expect(() => validatePolicyContent(long)).toThrow(/longer than/);
  });

  it('removes control characters', () => {
    const result = validatePolicyContent({
      schemaVersion: 1,
      sections: [{ id: 'a', blocks: [{ type: 'paragraph', text: 'a\u0000b\u0007c' }] }],
    });
    expect(result.sections[0]?.blocks[0]).toEqual({ type: 'paragraph', text: 'abc' });
  });
});

describe('validateTitle', () => {
  it('trims and keeps one line', () => {
    expect(validateTitle('  Code of\nConduct ')).toBe('Code of Conduct');
  });
  it('rejects empty and non-text titles', () => {
    expect(() => validateTitle('  ')).toThrow(PolicyContentError);
    expect(() => validateTitle(5)).toThrow(PolicyContentError);
  });
});
