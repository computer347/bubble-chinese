import { describe, it, expect } from 'vitest';
import { whatItIs } from '../../src/modes/layered';
import type { Question } from '../../src/game/questions';
import type { Word } from '../../src/content/words';

const words = [{ id: 'a', h: '再', p: 'zài', e: 'again' }, { id: 'b', h: '猫', p: 'māo', e: 'cat' }] as unknown as Word[];
const q = (o: Partial<Question>) => ({ type: 0, chipZh: false, ...o }) as Question;

describe('what a wrong answer means', () => {
  it('names the word behind a meaning, and the meaning behind characters', () => {
    expect(whatItIs(q({ type: 0 }), 'cat', words)).toBe('“cat” is 猫 māo');
    expect(whatItIs(q({ type: 2, chipZh: true }), '再', words)).toBe('再 zài is “again”');
  });
  it('says nothing about pinyin, or a word it does not know', () => {
    expect(whatItIs(q({ type: 1 }), 'māo', words)).toBe('');
    expect(whatItIs(q({ type: 0 }), 'dog', words)).toBe('');
  });
});
