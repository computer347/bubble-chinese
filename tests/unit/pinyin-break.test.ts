import { describe, it, expect } from 'vitest';
import { breakable } from '../../src/game/pinyin';
import { WORDS } from '../../src/content/words';

describe('breakable pinyin', () => {
  const parts = (s: string) => breakable(s).split('\u00AD');
  it('breaks between syllables only', () => {
    expect(parts('diànyǐngyuàn')).toEqual(['diàn', 'yǐng', 'yuàn']);
    expect(parts('hǎowánr')).toEqual(['hǎo', 'wánr']);
    expect(parts('nǚ’ér').join('')).toBe('nǚ’ér');
    expect(parts('Zhōngguó')).toEqual(['Zhōng', 'guó']);
    expect(parts('nǐ hǎo')).toEqual(['nǐ hǎo']);
  });
  it('never changes the letters of any word', () => {
    for (const w of WORDS) expect(breakable(w.p).replace(/\u00AD/g, '')).toBe(w.p);
  });
});
