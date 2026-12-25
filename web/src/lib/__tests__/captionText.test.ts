import { describe, expect, it } from 'vitest';
import { captionTextFromCues } from '../captionText';

describe('captionTextFromCues (U3.2.4.2)', () => {
    it('returns an empty line when no cue is active', () => {
        expect(captionTextFromCues(undefined)).toBe('');
        expect(captionTextFromCues(null)).toBe('');
        expect(captionTextFromCues([])).toBe('');
    });

    it('returns the text of one cue', () => {
        expect(captionTextFromCues([{ text: 'Hello there' }])).toBe('Hello there');
    });

    it('removes WebVTT markup and keeps the words', () => {
        expect(captionTextFromCues([{ text: '<i>Whisper</i> in the <c.yellow>dark</c>' }]))
            .toBe('Whisper in the dark');
    });

    it('keeps each active cue on its own line and drops empty cues', () => {
        expect(captionTextFromCues([{ text: 'First line' }, { text: '   ' }, { text: 'Second line' }]))
            .toBe('First line\nSecond line');
    });

    it('ignores cues without a text string', () => {
        expect(captionTextFromCues([{ id: 'no-text' }, { text: 7 }, { text: 'kept' }])).toBe('kept');
    });

    it('handles Windows line endings inside a cue', () => {
        expect(captionTextFromCues([{ text: 'one\r\ntwo' }])).toBe('one\ntwo');
    });
});
