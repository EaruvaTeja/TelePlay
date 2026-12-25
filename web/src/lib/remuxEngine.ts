/**
 * MSE engine for the audio-track remux (U3.2.1, O-55 option C).
 *
 * One session = one fetch of /remux plus one MediaSource. The server's X-Remux-Start is the
 * MSE timestamp offset, so the video's clock stays the file's own clock. A seek or a track
 * change starts a new session at the target time. Memory is bounded: the back buffer is
 * trimmed behind the playhead.
 */
import {
    RemuxError, buildRemuxUrl, codecsSupported, hasMediaSource, parseRemuxHeaders, remuxErrorFromStatus,
} from './remuxPlayback';

const BACK_BUFFER_S = 45;          // keep this much behind the playhead
const QUOTA_BACK_BUFFER_S = 10;    // after QuotaExceededError, trim harder
const QUOTA_RETRY_MS = 500;        // a quota-blocked chunk is retried as the playhead moves on
const MAX_QUEUED_CHUNKS = 6;       // backpressure: stop reading the response when this many wait
const SEED_EPSILON_S = 0.05;

export interface RemuxEngineOptions {
    onError: (err: RemuxError) => void;
}

export class RemuxEngine {
    private ac: AbortController | null = null;
    private ms: MediaSource | null = null;
    private sb: SourceBuffer | null = null;
    private objectUrl: string | null = null;
    private gen = 0;
    private seeded = false;
    private internalSeek = false;

    constructor(readonly video: HTMLVideoElement, private readonly opts: RemuxEngineOptions) {}

    /** Start (or restart) a session for this track at this time. Errors go to onError. */
    async start(streamUrl: string, track: number, start: number, resume: boolean): Promise<void> {
        this.abortSession();
        const gen = ++this.gen;
        this.seeded = false;
        if (!hasMediaSource()) {
            this.opts.onError(new RemuxError('BROWSER_NO_MSE'));
            return;
        }
        const ac = new AbortController();
        this.ac = ac;
        const url = buildRemuxUrl(streamUrl, track, start, window.location.origin);
        try {
            const res = await fetch(url, { signal: ac.signal, cache: 'no-store' });
            if (gen !== this.gen) return;
            if (!res.ok) {
                const body = await res.json().catch(() => null) as { detail?: { code?: string } } | null;
                throw remuxErrorFromStatus(res.status, body?.detail?.code);
            }
            const { mime, offset } = parseRemuxHeaders(res.headers.get('X-Remux-Codecs'), res.headers.get('X-Remux-Start'));
            if (!codecsSupported(mime)) throw new RemuxError('BROWSER_CODEC');
            if (!res.body) throw new RemuxError('NETWORK');
            await this.attach(res.body, gen, mime, offset, start, resume);
        } catch (err) {
            if (gen !== this.gen || ac.signal.aborted) return;
            this.opts.onError(err instanceof RemuxError ? err : new RemuxError('NETWORK'));
        }
    }

    /** True once the current session has data (seeks are ignored before this). */
    isSeeded(): boolean {
        return this.seeded && !this.internalSeek;
    }

    /** True when t is inside the buffered data of the current session. */
    covers(t: number): boolean {
        const sb = this.sb;
        if (!sb) return false;
        for (let i = 0; i < sb.buffered.length; i++) {
            if (t >= sb.buffered.start(i) - SEED_EPSILON_S && t < sb.buffered.end(i)) return true;
        }
        return false;
    }

    /** Stop the session; keeps the element as it is (used before a restart). */
    private abortSession(): void {
        this.gen++;
        this.ac?.abort();
        this.ac = null;
        if (this.ms && this.ms.readyState === 'open') {
            try { this.ms.endOfStream(); } catch { /* already closed */ }
        }
        this.sb = null;
        this.ms = null;
        this.revoke();
    }

    /** Stop and detach: used when the player leaves remux mode or unmounts. */
    dispose(): void {
        this.abortSession();
        if (this.video.src && this.video.src.startsWith('blob:')) {
            this.video.removeAttribute('src');
            this.video.load();
        }
    }

    private revoke(): void {
        if (this.objectUrl) {
            URL.revokeObjectURL(this.objectUrl);
            this.objectUrl = null;
        }
    }

    private attach(body: ReadableStream<Uint8Array>, gen: number, mime: string, offset: number, start: number, resume: boolean): Promise<void> {
        const ms = new MediaSource();
        this.ms = ms;
        this.objectUrl = URL.createObjectURL(ms);
        this.video.src = this.objectUrl;
        return new Promise<void>((resolve, reject) => {
            const onOpen = () => {
                ms.removeEventListener('sourceopen', onOpen);
                if (gen !== this.gen) { resolve(); return; }
                try {
                    const sb = ms.addSourceBuffer(mime);
                    sb.mode = 'segments';
                    sb.timestampOffset = offset;
                    this.sb = sb;
                    this.pump(body, gen, sb, ms, start, resume).then(resolve, reject);
                } catch (err) {
                    reject(new RemuxError('BROWSER_CODEC', undefined, String(err)));
                }
            };
            ms.addEventListener('sourceopen', onOpen);
        });
    }

    private async pump(body: ReadableStream<Uint8Array>, gen: number, sb: SourceBuffer, ms: MediaSource, start: number, resume: boolean): Promise<void> {
        const reader = body.getReader();
        const queue: Uint8Array[] = [];
        let ended = false;
        const current = () => gen === this.gen;

        const trim = (keepBehind: number) => {
            if (!current() || sb.updating || sb.buffered.length === 0) return;
            const cut = this.video.currentTime - keepBehind;
            if (cut > sb.buffered.start(0) + 0.5) {
                try { sb.remove(sb.buffered.start(0), cut); } catch { /* busy; retried on updateend */ }
            }
        };

        // A quota-blocked append may not get an updateend (no removal was possible), so it is retried on a timer.
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        const scheduleRetry = () => {
            if (retryTimer !== null || !current()) return;
            retryTimer = setTimeout(() => {
                retryTimer = null;
                if (!current()) return;
                trim(QUOTA_BACK_BUFFER_S);
                step();
            }, QUOTA_RETRY_MS);
        };

        const step = () => {
            if (!current() || sb.updating) return;
            if (queue.length > 0) {
                const chunk = queue.shift() as Uint8Array;
                try {
                    sb.appendBuffer(chunk as BufferSource);
                } catch (err) {
                    if ((err as { name?: string }).name === 'QuotaExceededError') {
                        queue.unshift(chunk);
                        trim(QUOTA_BACK_BUFFER_S);
                        scheduleRetry();
                        return;
                    }
                    this.fail(gen, new RemuxError('APPEND', undefined, String(err)));
                }
                return;
            }
            if (ended && ms.readyState === 'open') {
                try { ms.endOfStream(); } catch { /* already ended */ }
            }
        };

        // A decode or append error on the SourceBuffer ends this session, also after the last chunk.
        sb.addEventListener('error', () => {
            this.fail(gen, new RemuxError('APPEND', undefined, 'SourceBuffer error'));
        });

        sb.addEventListener('updateend', () => {
            if (!current()) return;
            if (!this.seeded && sb.buffered.length > 0) {
                this.seeded = true;
                if (Math.abs(this.video.currentTime - start) > SEED_EPSILON_S) {
                    // Our own seek: the player must not treat it as a user seek (it would restart the session).
                    this.internalSeek = true;
                    this.video.addEventListener('seeked', () => { this.internalSeek = false; }, { once: true });
                    this.video.currentTime = start;
                }
                if (resume) this.video.play().catch(() => { /* autoplay refusal is shown by the player */ });
            }
            trim(BACK_BUFFER_S);
            step();
        });

        try {
            while (current()) {
                const { value, done } = await reader.read();
                if (!current()) break;
                if (done || !value) {
                    ended = true;
                    step();
                    break;
                }
                queue.push(value);
                step();
                while (current() && queue.length >= MAX_QUEUED_CHUNKS) {
                    await new Promise(r => setTimeout(r, 40));
                }
            }
        } catch {
            if (current()) this.fail(gen, new RemuxError('NETWORK'));
        } finally {
            reader.releaseLock();
        }
    }

    private fail(gen: number, err: RemuxError): void {
        if (gen !== this.gen) return;
        this.abortSession();
        this.opts.onError(err);
    }
}
