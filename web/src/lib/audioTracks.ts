/**
 * Audio-track options for the player (U3.2.1, owner rules 24-12-2026).
 *
 * Exposed to the user: every Telugu, Hindi and English track (each one separately), plus the
 * file's default track when it is some other language, shown once as "Original / Default".
 * Never exposed: other non-preferred tracks. Nothing is removed from playback; the default
 * track always plays when nothing else is chosen.
 */

export interface AudioTrackInfo {
    index: number;
    label?: string | null;
    language?: string | null;
    codec?: string | null;
    channels?: number | null;
    default?: boolean;
}

export interface AudioOption {
    /** Ordinal the remux route uses (0 = first audio stream). */
    index: number;
    label: string;
    kind: 'original' | 'preferred';
}

export interface AudioSelection {
    /** Empty or single-item lists mean there is nothing to choose: the selector is hidden. */
    options: AudioOption[];
    /** Track the file plays by default (its default flag, else the first track). */
    defaultIndex: number | null;
}

export type PreferredLanguage = 'te' | 'hi' | 'en';

const PREFERRED_ORDER: PreferredLanguage[] = ['te', 'hi', 'en'];
const LANGUAGE_NAMES: Record<PreferredLanguage, string> = { te: 'Telugu', hi: 'Hindi', en: 'English' };

// ISO 639-1, 639-2/T and 639-2/B codes and common names → one of the preferred languages.
// A Map, so keys such as "constructor" or "__proto__" are never found through the prototype chain.
const LANGUAGE_ALIASES = new Map<string, PreferredLanguage>([
    ['te', 'te'], ['tel', 'te'], ['telugu', 'te'],
    ['hi', 'hi'], ['hin', 'hi'], ['hindi', 'hi'],
    ['en', 'en'], ['eng', 'en'], ['english', 'en'],
]);

/**
 * Preferred language of a track. A language tag that is present decides on its own, even when it is
 * not a preferred language. The label is read only when the tag is missing.
 */
export function preferredLanguageOf(track: Pick<AudioTrackInfo, 'language' | 'label'>): PreferredLanguage | null {
    const tag = (track.language ?? '').trim().toLowerCase();
    if (tag) return LANGUAGE_ALIASES.get(tag) ?? null;
    const label = (track.label ?? '').trim().toLowerCase();
    const first = label.split(/[\s(·-]+/)[0] ?? '';
    return LANGUAGE_ALIASES.get(first) ?? null;
}

const CODEC_NAMES: Record<string, string> = {
    aac: 'AAC', ac3: 'AC-3', eac3: 'E-AC-3', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis',
    flac: 'FLAC', dts: 'DTS', truehd: 'TrueHD',
};

const LAYOUT_NAMES: Record<number, string> = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1' };

/**
 * Codec and channel layout shown after a track's name (U3.2.4.1), for example "AAC · Stereo" or
 * "AC-3 · 5.1". A part the probe did not record is left out, so nothing reads as "undefined".
 */
export function audioDetailOf(track: Pick<AudioTrackInfo, 'codec' | 'channels'>): string[] {
    const codec = (track.codec ?? '').trim().toLowerCase();
    const codecLabel = codec ? (CODEC_NAMES[codec] ?? codec.toUpperCase()) : null;
    const channels = track.channels ?? null;
    const layout = channels === null ? null : (LAYOUT_NAMES[channels] ?? `${channels} ch`);
    return [codecLabel, layout].filter((part): part is string => !!part);
}

export function selectAudioOptions(tracks: readonly AudioTrackInfo[]): AudioSelection {
    if (tracks.length === 0) return { options: [], defaultIndex: null };
    const defaultTrack = tracks.find(t => t.default) ?? tracks[0];
    const defaultIndex = defaultTrack.index;
    const defaultLang = preferredLanguageOf(defaultTrack);

    const options: AudioOption[] = [];
    if (defaultLang === null) {
        options.push({
            index: defaultIndex,
            label: ['Original / Default', ...audioDetailOf(defaultTrack)].join(' · '),
            kind: 'original',
        });
    }

    for (const lang of PREFERRED_ORDER) {
        const group = tracks.filter(t => preferredLanguageOf(t) === lang);
        group.forEach((track, n) => {
            const base = group.length > 1 ? `${LANGUAGE_NAMES[lang]} (Track ${n + 1})` : LANGUAGE_NAMES[lang];
            const isDefault = track.index === defaultIndex;
            const parts = [base, ...audioDetailOf(track), ...(isDefault ? ['Default'] : [])];
            options.push({
                index: track.index,
                label: parts.join(' · '),
                kind: 'preferred',
            });
        });
    }

    // One option, or none, means there is no real choice to offer.
    if (options.length <= 1) return { options: [], defaultIndex };
    return { options, defaultIndex };
}

/**
 * True when the direct stream can play this selection as is. The direct stream plays the
 * browser's own first track, so it is only exact when the default track is the first one.
 */
export function directPlaybackFits(selectedIndex: number, defaultIndex: number): boolean {
    return selectedIndex === 0 && defaultIndex === 0;
}
