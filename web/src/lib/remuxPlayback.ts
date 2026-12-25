/**
 * Pure helpers for the audio-track remux path (U3.2.1). The MSE engine itself is in
 * remuxEngine.ts so these helpers can be unit-tested without a browser.
 */

export type RemuxErrorCode =
    | 'REMUX_BUSY'
    | 'REMUX_UNSUPPORTED'
    | 'REMUX_UNAVAILABLE'
    | 'BROWSER_NO_MSE'
    | 'BROWSER_CODEC'
    | 'NETWORK'
    | 'APPEND'
    | 'HTTP';

export class RemuxError extends Error {
    readonly code: RemuxErrorCode;
    readonly status?: number;

    constructor(code: RemuxErrorCode, status?: number, message?: string) {
        super(message ?? code);
        this.name = 'RemuxError';
        this.code = code;
        this.status = status;
    }
}

/**
 * The remux URL for a stream URL: same path + "/remux", same signed token, the audio track
 * ordinal and the requested start. Drops any direct-path `audio=` parameter.
 */
export function buildRemuxUrl(streamUrl: string, track: number, start: number, origin = 'http://localhost'): string {
    const url = new URL(streamUrl, origin);
    url.pathname = url.pathname.replace(/\/?$/, '/remux');
    url.searchParams.delete('audio');
    url.searchParams.set('track', String(track));
    url.searchParams.set('start', start.toFixed(3));
    // An absolute stream URL keeps its own origin (the API host); a relative one stays relative.
    return isAbsoluteUrl(streamUrl) ? url.toString() : url.pathname + url.search;
}

function isAbsoluteUrl(value: string): boolean {
    return /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//');
}

export interface RemuxHeaders {
    /** Value for MediaSource.addSourceBuffer, e.g. video/mp4; codecs="avc1.64001f,mp4a.40.2" */
    mime: string;
    /** Source time of the first sample; the MSE timestamp offset. */
    offset: number;
}

export function parseRemuxHeaders(codecs: string | null, start: string | null): RemuxHeaders {
    if (!codecs || !codecs.includes(',')) throw new RemuxError('HTTP', undefined, 'missing codec header');
    // A negative offset is valid: the first kept packet can precede the requested seek point, and MSE
    // accepts any finite timestampOffset.
    const offset = Number(start);
    if (start === null || !Number.isFinite(offset)) {
        throw new RemuxError('HTTP', undefined, 'missing start header');
    }
    return { mime: `video/mp4; codecs="${codecs}"`, offset };
}

/** Whether this browser has Media Source Extensions at all. */
export function hasMediaSource(): boolean {
    return typeof window !== 'undefined' && typeof window.MediaSource !== 'undefined';
}

export function codecsSupported(mime: string): boolean {
    return hasMediaSource() && window.MediaSource.isTypeSupported(mime);
}

/** Error codes from the server to user-facing decisions. */
export function remuxErrorFromStatus(status: number, detailCode: string | undefined): RemuxError {
    if (status === 503 && detailCode === 'REMUX_BUSY') return new RemuxError('REMUX_BUSY', status);
    if (status === 422 || detailCode === 'REMUX_UNSUPPORTED') return new RemuxError('REMUX_UNSUPPORTED', status);
    if (status === 503) return new RemuxError('REMUX_UNAVAILABLE', status);
    return new RemuxError('HTTP', status);
}

/** Whether an error means alternate tracks cannot work for this file, so they should be hidden. */
export function isFileLevelRemuxFailure(err: RemuxError): boolean {
    return err.code === 'REMUX_UNSUPPORTED' || err.code === 'REMUX_UNAVAILABLE' || err.code === 'BROWSER_NO_MSE' || err.code === 'BROWSER_CODEC';
}
