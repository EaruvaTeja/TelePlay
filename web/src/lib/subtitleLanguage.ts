/**
 * English-only subtitle rule (U3.2.2). Must match backend/app/subtitles.py
 * `is_english_subtitle` exactly: same tags, same "english " label prefix,
 * same trimming and lower-casing. Cases are pinned in both test suites.
 */
const ENGLISH_LANGUAGE_TAGS = new Set(['en', 'eng', 'english']);

export function isEnglishSubtitle(
  label: string | null | undefined,
  language: string | null | undefined,
): boolean {
  const candidates = [(language ?? '').trim().toLowerCase(), (label ?? '').trim().toLowerCase()];
  return candidates.some(c => ENGLISH_LANGUAGE_TAGS.has(c) || c.startsWith('english '));
}
