/**
 * Audio-track options for the player.
 *
 * Owner rule (27-12-2026): every audio track the file has is listed, each one on its own, in file
 * order. No language is filtered out. A track's name is its title, else its language name, else
 * "Track n". Two tracks with the same name get "(Track n)" so every row stays separate. The file's
 * default track is marked "Default". One track, or none, means there is no choice to offer.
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
    isDefault: boolean;
}

export interface AudioSelection {
    /** Empty or single-item lists mean there is nothing to choose: the selector is hidden. */
    options: AudioOption[];
    /** Track the file plays by default (its default flag, else the first track). */
    defaultIndex: number | null;
}

// Language tags → menu names. Must match LANGUAGE_NAMES in backend/app/languages.py.
// A Map, so keys such as "constructor" or "__proto__" are never found through the prototype chain.
const LANGUAGE_NAMES = new Map<string, string>(Object.entries({
    en: 'English', eng: 'English',
    hi: 'Hindi', hin: 'Hindi',
    te: 'Telugu', tel: 'Telugu',
    ta: 'Tamil', tam: 'Tamil',
    ml: 'Malayalam', mal: 'Malayalam',
    kn: 'Kannada', kan: 'Kannada',
    bn: 'Bengali', ben: 'Bengali',
    mr: 'Marathi', mar: 'Marathi',
    gu: 'Gujarati', guj: 'Gujarati',
    pa: 'Punjabi', pan: 'Punjabi',
    ur: 'Urdu', urd: 'Urdu',
    es: 'Spanish', spa: 'Spanish',
    fr: 'French', fra: 'French', fre: 'French',
    de: 'German', deu: 'German', ger: 'German',
    it: 'Italian', ita: 'Italian',
    pt: 'Portuguese', por: 'Portuguese',
    ru: 'Russian', rus: 'Russian',
    ja: 'Japanese', jpn: 'Japanese',
    ko: 'Korean', kor: 'Korean',
    zh: 'Chinese', zho: 'Chinese', chi: 'Chinese',
    ar: 'Arabic', ara: 'Arabic',
    tr: 'Turkish', tur: 'Turkish',
    id: 'Indonesian', ind: 'Indonesian',
    th: 'Thai', tha: 'Thai',
    vi: 'Vietnamese', vie: 'Vietnamese',
    nl: 'Dutch', nld: 'Dutch', dut: 'Dutch',
    sv: 'Swedish', swe: 'Swedish',
    pl: 'Polish', pol: 'Polish',
    fa: 'Persian', fas: 'Persian', per: 'Persian',
    he: 'Hebrew', heb: 'Hebrew',
    el: 'Greek', ell: 'Greek', gre: 'Greek',
}));

/** Menu name of a language tag, or null when the tag is unknown or missing. */
export function languageNameOf(tag: string | null | undefined): string | null {
    const key = (tag ?? '').trim().toLowerCase();
    return key ? (LANGUAGE_NAMES.get(key) ?? null) : null;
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

/** Base name of a track: a title, else a language name (also when the stored label is a bare tag), else "Track n". */
function trackBaseName(track: AudioTrackInfo, position: number): string {
    const label = (track.label ?? '').trim();
    if (label) return languageNameOf(label) ?? label;
    return languageNameOf(track.language) ?? `Track ${position + 1}`;
}

/**
 * Final menu names, one per track, in file order. Names that occur once keep their name and are reserved
 * first. Each repeated name then gets "(Track n)" with the smallest n that is free, checked case-insensitively
 * against reserved and already generated names (CodeRabbit, PR 174: a title "Commentary (Track 1)" must not
 * be given to a second "Commentary").
 */
function displayNames(bases: readonly string[]): string[] {
    const counts = new Map<string, number>();
    for (const base of bases) {
        const key = base.toLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const taken = new Set<string>();
    for (const base of bases) {
        if (counts.get(base.toLowerCase()) === 1) taken.add(base.toLowerCase());
    }
    const next = new Map<string, number>();
    return bases.map(base => {
        const key = base.toLowerCase();
        if ((counts.get(key) ?? 0) === 1) return base;
        let n = next.get(key) ?? 0;
        let candidate: string;
        do {
            n += 1;
            candidate = `${base} (Track ${n})`;
        } while (taken.has(candidate.toLowerCase()));
        next.set(key, n);
        taken.add(candidate.toLowerCase());
        return candidate;
    });
}

export function selectAudioOptions(tracks: readonly AudioTrackInfo[]): AudioSelection {
    if (tracks.length === 0) return { options: [], defaultIndex: null };
    const defaultTrack = tracks.find(t => t.default) ?? tracks[0];
    const defaultIndex = defaultTrack.index;

    const names = displayNames(tracks.map((track, position) => trackBaseName(track, position)));

    const options: AudioOption[] = tracks.map((track, position) => {
        const name = names[position];
        const isDefault = track.index === defaultIndex;
        const parts = [name, ...audioDetailOf(track), ...(isDefault ? ['Default'] : [])];
        return { index: track.index, label: parts.join(' · '), isDefault };
    });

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
