// A caption line needs only a small prefix of the track's cue payload.
const MAX_CUE_TEXT_LENGTH = 4096;

function plainCueText(raw: string): string {
    const truncated = raw.length > MAX_CUE_TEXT_LENGTH;
    let end = Math.min(raw.length, MAX_CUE_TEXT_LENGTH);
    // Keep both halves of a surrogate pair out if the limit falls between them.
    if (truncated && (raw.codePointAt(end - 1) ?? 0) > 0xffff) end -= 1;
    const text = raw.slice(0, end);
    const parts: string[] = [];
    let start = 0;

    while (start < text.length) {
        const open = text.indexOf('<', start);
        if (open === -1) {
            parts.push(text.slice(start));
            break;
        }
        parts.push(text.slice(start, open));
        const close = text.indexOf('>', open + 1);
        if (close === -1) {
            // Preserve unmatched text in a complete cue. Don't display a possibly cut tag.
            if (!truncated) parts.push(text.slice(open));
            break;
        }
        start = close + 1;
    }

    return parts.join('').replace(/\r/g, '').trim();
}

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
        if (typeof raw !== 'string') continue;
        const plain = plainCueText(raw);
        if (plain) lines.push(plain);
    }
    return lines.join('\n');
}
