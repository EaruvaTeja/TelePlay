/**
 * Hearth — DeleteConfirmModal  ·  the irreversible-delete gate (README §4.10, §8.4)
 * ─────────────────────────────────────────────────────────────────────────────
 * BEFORE → AFTER
 *  · "Are you sure?" + generic warning   → plain language: removes it from Telegram too,
 *                                          cannot be undone, name shown in full
 *  · Cancel was a quiet text link        → Cancel is a real button and takes DEFAULT FOCUS
 *  · no focus contract                   → focus trap, arrows/Tab cycle, OK activates,
 *                                          Back / Esc / Backspace / webOS 461 / Tizen 10009 close
 *  · legacy teal confirmation            → the Home design's themed confirmation dialog
 *  · fire-and-forget onConfirm           → awaits async work: spinner, locked buttons,
 *                                          inline error with retry, success closes
 *  · background kept scrolling           → scroll locked, focus restored on unmount
 *  · z-50 (under the player)             → the Home design's modal layer above page content
 *
 * Works with the existing contract (type / name / count / onConfirm / onClose) and with
 * controlled `busy` / `error` props. Sync or async onConfirm both behave correctly.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, Folder as FolderIcon, Loader2, Trash2 } from 'lucide-react';
import { errorMessage } from '../lib/api';

export interface DeleteConfirmModalProps {
    type: 'file' | 'folder' | 'multiple';
    name?: string;
    count?: number;
    onConfirm: () => void | boolean | Promise<void | boolean>;
    onClose: () => void;
    /** Optional controlled pending state (parent-driven mutations). */
    busy?: boolean;
    /** Optional controlled error message. */
    error?: string | null;
}

const DIALOG_CSS = `
[data-hearth-dialog]{-webkit-tap-highlight-color:transparent;}
.hb-home [data-hearth-dialog] .hd-focus:focus{outline:3px solid var(--focus,#2a7cf6);outline-offset:3px;border-radius:10px;}
@keyframes hdPop{from{opacity:0;transform:scale(.96) translateY(8px)}to{opacity:1;transform:none}}
@keyframes hdSpin{to{transform:rotate(360deg)}}
.hd-pop{animation:hdPop .16s ease-out backwards}
.hd-spin{animation:hdSpin .9s linear infinite}
[data-hearth-dialog] .hd-error{display:flex;align-items:flex-start;gap:10px;margin-top:16px;padding:12px 14px;border:1px solid color-mix(in oklab,var(--error,#b42318) 35%,transparent);border-radius:12px;background:var(--error-wash,#fdeceb);color:var(--error,#b42318)}
[data-hearth-dialog] .hd-error p{margin:0;color:var(--error,#b42318);font-size:.82rem;font-weight:600;line-height:1.45}
@media (prefers-reduced-motion:reduce){.hd-pop{animation:none}}
`;
function ensureDialogStyles() {
    if (typeof document === 'undefined' || document.getElementById('hearth-dialog-css')) return;
    const el = document.createElement('style');
    el.id = 'hearth-dialog-css';
    el.textContent = DIALOG_CSS;
    document.head.appendChild(el);
}
ensureDialogStyles();

export default function DeleteConfirmModal({
    type, name, count = 1, onConfirm, onClose, busy = false, error = null,
}: DeleteConfirmModalProps) {
    const dialogRef = useRef<HTMLElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const alive = useRef(true);
    const [selfBusy, setSelfBusy] = useState(false);
    const [selfError, setSelfError] = useState<string | null>(null);

    const pending = busy || selfBusy;
    const message = error ?? selfError;
    const many = count > 1;
    const isFolder = type === 'folder' && !many;

    const title = many
        ? `Delete ${count} videos?`
        : isFolder
            ? 'Delete this folder?'
            : 'Delete this video?';

    useEffect(() => {
        alive.current = true;
        const previous = document.activeElement as HTMLElement | null;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const raf = requestAnimationFrame(() => cancelRef.current?.focus());
        return () => {
            alive.current = false;
            cancelAnimationFrame(raf);
            document.body.style.overflow = prevOverflow;
            if (previous && previous.isConnected) previous.focus();
        };
    }, []);

    /* The dialog owns the keyboard while it is open (capture beats other window listeners). */
    useEffect(() => {
        const focusables = () =>
            Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('[data-delete-dialog-action]:not([disabled])') ?? [])
                .filter(el => el.getClientRects().length > 0);
        const move = (dir: 1 | -1) => {
            const items = focusables();
            if (!items.length) return;
            const i = items.indexOf(document.activeElement as HTMLElement);
            (items[(i + dir + items.length) % items.length] ?? items[0]).focus();
        };
        const onKey = (e: KeyboardEvent) => {
            const k = e.key, code = e.keyCode;
            const back = k === 'Escape' || k === 'Backspace' || k === 'BrowserBack' || k === 'GoBack'
                || code === 461 || code === 10009;
            if (back) {
                e.preventDefault(); e.stopPropagation();
                if (!pending) onClose();
                return;
            }
            if (k === 'Tab') { e.preventDefault(); e.stopPropagation(); move(e.shiftKey ? -1 : 1); return; }
            if (k === 'ArrowDown' || k === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); move(1); return; }
            if (k === 'ArrowUp' || k === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); move(-1); return; }
            if (k === ' ' || k === 'Enter') {
                const t = e.target as HTMLElement | null;
                if (t?.closest?.('button')) return;         // native activation
                e.preventDefault(); e.stopPropagation();
                return;
            }
            if (k.startsWith('Arrow')) { e.preventDefault(); e.stopPropagation(); }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [pending, onClose]);

    const run = async () => {
        if (pending) return;
        setSelfError(null);
        try {
            const result = onConfirm();
            if (result && typeof (result as Promise<void>).then === 'function') {
                setSelfBusy(true);
            }
            const completed = await result;
            if (completed === false) return;
            if (alive.current) onClose();
        } catch (e) {
            if (alive.current) {
                setSelfError(
                    errorMessage(
                        e,
                        'Delete could not be confirmed. Refresh the library before retrying.',
                    ),
                );
            }
        } finally {
            if (alive.current) setSelfBusy(false);
        }
    };

    /* W5.5.1: one dialog for single and batch delete, with the design's copy (design/hearth-home-v2.html). */
    const body: ReactNode = many ? (
        <>
            These <strong>{count} videos</strong> will be removed from your library and <strong>Telegram</strong>. This can’t be undone.
        </>
    ) : isFolder ? (
        <>
            This folder will be removed. The videos inside it stay in your library and move to the top level.
        </>
    ) : (
        <>This video will be removed from your library and Telegram. This can’t be undone.</>
    );

    return (
        <div
            className="hb-home"
            style={{ display: "contents" }}
        >
            <div
                data-hearth-dialog
                className="scrim open"
                role="presentation"
            >
                <section
                    ref={dialogRef}
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="hd-title"
                    aria-describedby="hd-body"
                    aria-busy={pending}
                    className="dialog"
                >
                    <div className="dialog-head">
                        <span className={`dialog-icon${isFolder ? " warn" : ""}`}>
                            {isFolder ? (
                                <FolderIcon aria-hidden="true" />
                            ) : (
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M3 6h18M8 6V4h8v2m-9 2 1 12h8l1-12" />
                                </svg>
                            )}
                        </span>
                        <div>
                            <h2 id="hd-title">{title}</h2>
                            <p id="hd-body">{body}</p>
                        </div>
                    </div>

                    {!many ? <div className="file-name">{name || (isFolder ? "This folder" : "This video")}</div> : null}

                    {message && (
                        <div role="alert" className="hd-error hd-pop">
                            <AlertTriangle size={17} aria-hidden="true" />
                            <p>{message}</p>
                        </div>
                    )}

                    <div className="dialog-actions">
                        <button
                            ref={cancelRef}
                            type="button"
                            data-delete-dialog-action
                            data-hb-autofocus
                            disabled={pending}
                            onClick={onClose}
                            className="btn hd-focus"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            data-delete-dialog-action
                            disabled={pending}
                            onClick={() => { void run(); }}
                            className="btn danger hd-focus"
                        >
                            {pending ? <Loader2 className="hd-spin" size={16} /> : <Trash2 size={16} />}
                            {pending ? 'Deleting…' : message ? 'Try again' : many ? 'Delete videos' : isFolder ? 'Delete' : 'Delete video'}
                        </button>
                    </div>
                </section>
            </div>
        </div>
    );
}
