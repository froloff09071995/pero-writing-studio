import { describe, expect, it } from 'vitest';
import { countWords } from './words.js';

describe('countWords', () => {
  it('считает пустую строку как 0', () => {
    expect(countWords('')).toBe(0);
  });

  it('считает русские слова и игнорирует пунктуацию и тире', () => {
    expect(countWords('— Свет погас, — сказала Вера.')).toBe(4);
  });

  it('считает слово с дефисом одним словом', () => {
    expect(countWords('кто-нибудь пришёл')).toBe(2);
  });

  it('игнорирует Markdown-разметку', () => {
    expect(countWords('*Курсив* и **жирный**')).toBe(3);
  });
});
