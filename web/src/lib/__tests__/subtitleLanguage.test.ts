import { describe, expect, it } from 'vitest';
import { isEnglishSubtitle } from '../subtitleLanguage';

// Same cases as backend/tests/test_subtitle_english_rule.py (keep in sync).
describe('isEnglishSubtitle (U3.2.2)', () => {
  it.each([
    ['English', null, true],
    ['English (Track 1)', null, true],
    ['English SDH', 'en', true],
    ['English Commentary', null, true],
    [null, 'en', true],
    [null, 'eng', true],
    ['  EN  ', ' ENG ', true],
    ['en', null, true],
    ['Hindi', 'hi', false],
    ['Telugu', 'te', false],
    ['native', null, false],
    ['Englishman', null, false],
    ['English', 'fr', true],
    [null, null, false],
    ['', '', false],
  ])('label=%j language=%j -> %s', (label, language, expected) => {
    expect(isEnglishSubtitle(label, language)).toBe(expected);
  });
});
