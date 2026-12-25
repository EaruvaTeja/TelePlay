import { describe, expect, it } from 'vitest';
import { audioDetailOf, directPlaybackFits, preferredLanguageOf, selectAudioOptions } from '../audioTracks';

const t = (index: number, language: string | null, extra: Partial<{ label: string; default: boolean; codec: string }> = {}) => ({
    index, language, label: extra.label ?? (language ?? `Track ${index + 1}`), codec: extra.codec ?? 'aac', default: extra.default ?? false,
});

describe('preferredLanguageOf', () => {
    it.each([
        ['tel', null, 'te'], ['te', null, 'te'], [null, 'Telugu', 'te'],
        ['hin', null, 'hi'], ['HI', null, 'hi'], [null, 'Hindi 5.1', 'hi'],
        ['eng', null, 'en'], ['en', null, 'en'], [null, 'English (SDH)', 'en'],
        ['fra', null, null], ['zho', null, null], [null, 'Japanese', null], [null, null, null],
    ])('language=%j label=%j -> %j', (language, label, expected) => {
        expect(preferredLanguageOf({ language, label })).toBe(expected);
    });
});

describe('preferredLanguageOf: present tags decide, inherited keys never match', () => {
    it('a present tag that is not preferred does not fall back to the label', () => {
        expect(preferredLanguageOf({ language: 'jpn', label: 'Telugu dub' })).toBeNull();
    });

    it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])('%s is not a language', (word) => {
        expect(preferredLanguageOf({ language: word, label: null })).toBeNull();
        expect(preferredLanguageOf({ language: null, label: word })).toBeNull();
    });
});

describe('selectAudioOptions (owner rules)', () => {
    it('shows no selector for a single-track file', () => {
        expect(selectAudioOptions([t(0, 'eng', { default: true })]).options).toEqual([]);
    });

    it('shows no selector when the only preferred option is the default', () => {
        const sel = selectAudioOptions([t(0, 'eng', { default: true }), t(1, 'zho')]);
        expect(sel.options).toEqual([]);
        expect(sel.defaultIndex).toBe(0);
    });

    it('lists every preferred track separately, in Telugu, Hindi, English order', () => {
        const sel = selectAudioOptions([
            t(0, 'eng', { default: true }), t(1, 'tel'), t(2, 'hin'), t(3, 'tel'), t(4, 'eng'), t(5, 'zho'),
        ]);
        expect(sel.options.map(o => o.label)).toEqual([
            'Telugu (Track 1) · AAC', 'Telugu (Track 2) · AAC', 'Hindi · AAC',
            'English (Track 1) · AAC · Default', 'English (Track 2) · AAC',
        ]);
        expect(sel.options.map(o => o.index)).toEqual([1, 3, 2, 0, 4]);
    });

    it('keeps a non-preferred default as one "Original / Default" and hides other non-preferred tracks', () => {
        const sel = selectAudioOptions([t(0, 'zho', { default: true }), t(1, 'jpn'), t(2, 'tel'), t(3, 'kor')]);
        expect(sel.options).toEqual([
            { index: 0, label: 'Original / Default · AAC', kind: 'original' },
            { index: 2, label: 'Telugu · AAC', kind: 'preferred' },
        ]);
        expect(sel.defaultIndex).toBe(0);
    });

    it('does not duplicate a preferred default', () => {
        const sel = selectAudioOptions([t(0, 'hin', { default: true }), t(1, 'eng')]);
        expect(sel.options.filter(o => o.kind === 'original')).toHaveLength(0);
        expect(sel.options.map(o => o.index)).toEqual([0, 1]);
    });

    it('uses the first track as the default when no default flag is set', () => {
        const sel = selectAudioOptions([t(0, 'eng'), t(1, 'tel')]);
        expect(sel.defaultIndex).toBe(0);
        expect(sel.options.map(o => o.label)).toEqual(['Telugu · AAC', 'English · AAC · Default']);
    });

    it('returns nothing for an empty track list', () => {
        expect(selectAudioOptions([])).toEqual({ options: [], defaultIndex: null });
    });

    it('a non-preferred default with no preferred tracks shows no selector', () => {
        const sel = selectAudioOptions([t(0, 'zho', { default: true }), t(1, 'jpn')]);
        expect(sel.options).toEqual([]);
    });
});

describe('directPlaybackFits', () => {
    it('is only exact when the selection and the default are both the first track', () => {
        expect(directPlaybackFits(0, 0)).toBe(true);
        expect(directPlaybackFits(1, 0)).toBe(false);
        expect(directPlaybackFits(0, 2)).toBe(false);
    });
});

describe('audioDetailOf (U3.2.4.1 label format)', () => {
    it.each([
        [{ codec: 'aac', channels: 2 }, ['AAC', 'Stereo']],
        [{ codec: 'ac3', channels: 6 }, ['AC-3', '5.1']],
        [{ codec: 'eac3', channels: 8 }, ['E-AC-3', '7.1']],
        [{ codec: 'mp3', channels: 1 }, ['MP3', 'Mono']],
        [{ codec: 'dts', channels: 4 }, ['DTS', '4 ch']],
        [{ codec: 'wavpack', channels: null }, ['WAVPACK']],
        [{ codec: null, channels: 2 }, ['Stereo']],
        [{ codec: null, channels: null }, []],
    ])('%j -> %j', (track, expected) => {
        expect(audioDetailOf(track)).toEqual(expected);
    });

    it('a track with no codec or layout gets a plain label, never "undefined"', () => {
        const sel = selectAudioOptions([
            { index: 0, language: 'eng', label: 'English', default: true },
            { index: 1, language: 'tel', label: 'Telugu', default: false },
        ]);
        expect(sel.options.map(o => o.label)).toEqual(['Telugu', 'English · Default']);
    });
});
