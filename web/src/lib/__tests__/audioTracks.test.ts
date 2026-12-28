import { describe, expect, it } from 'vitest';
import { audioDetailOf, directPlaybackFits, languageNameOf, selectAudioOptions } from '../audioTracks';

const t = (index: number, language: string | null, extra: Partial<{ label: string; default: boolean; codec: string }> = {}) => ({
    index, language, label: extra.label ?? (language ?? `Track ${index + 1}`), codec: extra.codec ?? 'aac', default: extra.default ?? false,
});

describe('languageNameOf', () => {
    it.each([
        ['tel', 'Telugu'], ['TE', 'Telugu'], ['hin', 'Hindi'], ['eng', 'English'], ['jpn', 'Japanese'], ['zho', 'Chinese'],
    ])('%j -> %j', (tag, expected) => {
        expect(languageNameOf(tag)).toBe(expected);
    });

    it('unknown and missing tags have no name', () => {
        expect(languageNameOf('xyz')).toBeNull();
        expect(languageNameOf(null)).toBeNull();
        expect(languageNameOf('')).toBeNull();
    });

    it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])('%s is not a language', (word) => {
        expect(languageNameOf(word)).toBeNull();
    });
});

describe('selectAudioOptions: every track is listed (owner rule 27-12-2026)', () => {
    it('shows no selector for a single-track file', () => {
        expect(selectAudioOptions([t(0, 'eng', { default: true })]).options).toEqual([]);
    });

    it('lists every track in file order, numbering duplicate names', () => {
        const sel = selectAudioOptions([
            t(0, 'eng', { default: true }), t(1, 'tel'), t(2, 'hin'), t(3, 'tel'), t(4, 'eng'), t(5, 'zho'),
        ]);
        expect(sel.options.map(o => o.label)).toEqual([
            'English (Track 1) · AAC · Default',
            'Telugu (Track 1) · AAC',
            'Hindi · AAC',
            'Telugu (Track 2) · AAC',
            'English (Track 2) · AAC',
            'Chinese · AAC',
        ]);
        expect(sel.options.map(o => o.index)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(sel.defaultIndex).toBe(0);
    });

    it('keeps non-preferred languages as their own selectable tracks', () => {
        const sel = selectAudioOptions([t(0, 'zho', { default: true }), t(1, 'jpn'), t(2, 'tel'), t(3, 'kor')]);
        expect(sel.options.map(o => o.label)).toEqual([
            'Chinese · AAC · Default', 'Japanese · AAC', 'Telugu · AAC', 'Korean · AAC',
        ]);
        expect(sel.options.map(o => o.index)).toEqual([0, 1, 2, 3]);
    });

    it('marks only the default track', () => {
        const sel = selectAudioOptions([t(0, 'eng'), t(1, 'hin', { default: true })]);
        expect(sel.options.map(o => o.isDefault)).toEqual([false, true]);
        expect(sel.defaultIndex).toBe(1);
    });

    it('uses the first track as the default when no default flag is set', () => {
        const sel = selectAudioOptions([t(0, 'eng'), t(1, 'tel')]);
        expect(sel.defaultIndex).toBe(0);
        expect(sel.options.map(o => o.label)).toEqual(['English · AAC · Default', 'Telugu · AAC']);
    });

    it('a title is shown as the name, ahead of the language', () => {
        const sel = selectAudioOptions([t(0, 'eng', { label: 'Director commentary', default: true }), t(1, 'eng')]);
        expect(sel.options.map(o => o.label)).toEqual([
            'Director commentary · AAC · Default',
            'English · AAC',
        ]);
    });

    it('a stored bare language tag is shown by its name', () => {
        const sel = selectAudioOptions([t(0, 'eng', { default: true }), { index: 1, language: 'hin', label: 'hin', codec: 'aac', default: false }]);
        expect(sel.options.map(o => o.label)).toEqual(['English · AAC · Default', 'Hindi · AAC']);
    });

    it('a track with no language and no title gets a numbered name', () => {
        const sel = selectAudioOptions([t(0, 'eng', { default: true }), { index: 1, language: null, label: '', codec: 'aac', default: false }]);
        expect(sel.options[1].label).toBe('Track 2 · AAC');
    });

    it('returns nothing for an empty track list', () => {
        expect(selectAudioOptions([])).toEqual({ options: [], defaultIndex: null });
    });
});

describe('selectAudioOptions: generated names never collide with real titles (CodeRabbit, PR 174)', () => {
    it('two "Commentary" tracks next to a real "Commentary (Track 1)" get distinct names', () => {
        const sel = selectAudioOptions([
            { index: 0, language: 'eng', label: 'Main', codec: 'aac', channels: 2, default: true },
            { index: 1, language: null, label: 'Commentary', codec: 'aac', channels: 2, default: false },
            { index: 2, language: null, label: 'Commentary', codec: 'aac', channels: 2, default: false },
            { index: 3, language: null, label: 'Commentary (Track 1)', codec: 'aac', channels: 2, default: false },
        ]);
        const names = sel.options.map(o => o.label.split(' · ')[0]);
        expect(names).toEqual(['Main', 'Commentary (Track 2)', 'Commentary (Track 3)', 'Commentary (Track 1)']);
        expect(new Set(names.map(n => n.toLowerCase())).size).toBe(names.length);
    });

    it('matches names case-insensitively', () => {
        const sel = selectAudioOptions([
            { index: 0, language: null, label: 'Dub', codec: 'aac', channels: 2, default: true },
            { index: 1, language: null, label: 'dub (track 1)', codec: 'aac', channels: 2, default: false },
            { index: 2, language: null, label: 'DUB', codec: 'aac', channels: 2, default: false },
        ]);
        const names = sel.options.map(o => o.label.split(' · ')[0]);
        expect(names[0]).toBe('Dub (Track 2)');
        expect(names[1]).toBe('dub (track 1)');
        expect(names[2]).toBe('DUB (Track 3)');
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
        expect(sel.options.map(o => o.label)).toEqual(['English · Default', 'Telugu']);
    });
});
