/**
 * Plain text for the caption line, taken from the active WebVTT cues (U3.2.4.2).
 *
 * The player draws the subtitle itself (design: `.caption`), so its size and position follow the
 * device and the controls. WebVTT cues can carry markup such as <i> or <c.class>; the caption shows
 * text only, and keeps each cue on its own line.
 */
export function captionTextFromCues(cues: ArrayLike<unknown> | null | undefined): string {
    if (!cues || cues.length === 0) return '';
    const lines: string[] = [];
    for (let i = 0; i < cues.length; i += 1) {
        // VTTCue exposes `text`; a bare TextTrackCue does not. Only a string text is used.
        const raw = (cues[i] as { text?: unknown } | undefined)?.text;
        const plain = (typeof raw === 'string' ? raw : '')
            .replace(/<[^>]*>/g, '')
            .replace(/\r/g, '')
            .trim();
        if (plain) lines.push(plain);
    }
    return lines.join('\n');
}
