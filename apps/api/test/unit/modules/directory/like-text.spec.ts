import { escapeLikeText } from '../../../../src/modules/directory/like-text.js';

const BACKSLASH = String.fromCharCode(92);

describe('escapeLikeText', () => {
  it('puts a backslash before "%", "_" and the backslash itself', () => {
    expect(escapeLikeText('100%')).toBe(`100${BACKSLASH}%`);
    expect(escapeLikeText('my_name')).toBe(`my${BACKSLASH}_name`);
    expect(escapeLikeText(`a${BACKSLASH}b`)).toBe(`a${BACKSLASH}${BACKSLASH}b`);
    expect(escapeLikeText(`%_${BACKSLASH}`)).toBe(`${BACKSLASH}%${BACKSLASH}_${BACKSLASH}${BACKSLASH}`);
  });

  it('leaves an ordinary text as it is', () => {
    expect(escapeLikeText('Sanid Mahmud')).toBe('Sanid Mahmud');
    expect(escapeLikeText('BS23001')).toBe('BS23001');
    expect(escapeLikeText('')).toBe('');
  });
});
