import { getDeviceKind, isTV, type DeviceKind } from './device';

export type PlayerDragSide = 'left' | 'right';
export type LockGestureClassification = 'tap' | 'drag' | 'ignore';
export type LockNoticeAction = 'locked' | 'paused' | 'playing';
export type SeekDirection = -1 | 1;

export interface SeekCounterState {
    direction: SeekDirection;
    total: number;
    lastAt: number;
}

export function isPhonePlayer(): boolean {
    return getDeviceKind() === 'phone' && !isTV();
}

export function resolveSurfaceTap(kind: DeviceKind): 'toggle-controls' | 'toggle-play' {
    return kind === 'phone' ? 'toggle-controls' : 'toggle-play';
}

export function shouldUseWebkitFullscreenFallback(
    isPhone: boolean,
    fullscreenEnabled: boolean,
    hasWebkitEnterFullscreen: boolean,
): boolean {
    return isPhone && !fullscreenEnabled && hasWebkitEnterFullscreen;
}

export function sliderRatio(
    rect: { left: number; top: number; width: number; height: number },
    clientX: number,
    clientY: number,
    rotated: boolean,
): number {
    const offset = rotated ? clientY - rect.top : clientX - rect.left;
    const length = rotated ? rect.height : rect.width;
    if (length <= 0) return 0;
    return Math.min(1, Math.max(0, offset / length));
}

export function shouldClaimVerticalDrag(deltaX: number, deltaY: number): boolean {
    return Math.abs(deltaY) > 12 && Math.abs(deltaY) > 1.3 * Math.abs(deltaX);
}

export function calculateDragValue(
    startValue: number,
    startY: number,
    currentY: number,
    stageHeight: number,
): number {
    if (!Number.isFinite(stageHeight) || stageHeight <= 0
        || !Number.isFinite(startValue) || !Number.isFinite(startY) || !Number.isFinite(currentY)) {
        return clampVolume(startValue);
    }
    return clampVolume(startValue + (startY - currentY) / (0.65 * stageHeight));
}

export function clampBrightness(value: number): number {
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}

export function clampVolume(value: number): number {
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

export function nextPlaybackRate(
    speeds: readonly number[],
    currentRate: number,
    direction: 1 | -1,
): number {
    if (speeds.length === 0) return currentRate;
    const currentIndex = speeds.indexOf(currentRate);
    const startIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = (startIndex + direction + speeds.length) % speeds.length;
    return speeds[nextIndex];
}

export function stepGestureLevel(value: number, direction: SeekDirection): number {
    return clampVolume(Math.round((clampVolume(value) + direction * 0.05) * 20) / 20);
}

export function nextSeekCounterTotal(
    previous: SeekCounterState | null,
    direction: SeekDirection,
    now: number,
    resetAfterMs = 1000,
): number {
    return previous
        && previous.direction === direction
        && now >= previous.lastAt
        && now - previous.lastAt < resetAfterMs
        ? previous.total + 10
        : 10;
}

export function phoneDoubleTapDirection(
    previousSide: PlayerDragSide | null,
    previousAt: number,
    side: PlayerDragSide,
    now: number,
    doubleTapMs = 320,
): SeekDirection | null {
    if (previousSide !== side || now < previousAt || now - previousAt >= doubleTapMs) return null;
    return side === 'left' ? -1 : 1;
}

export function selectDragSide(clientX: number, stageLeft: number, stageWidth: number): PlayerDragSide {
    return clientX < stageLeft + stageWidth / 2 ? 'left' : 'right';
}

export function shouldUseDeviceVolumeButtons(isPhone: boolean, volumeWritable: boolean | null): boolean {
    return isPhone && volumeWritable !== true;
}

export function classifyLockGesture(deltaX: number, deltaY: number): LockGestureClassification {
    const horizontal = Math.abs(deltaX);
    const vertical = Math.abs(deltaY);
    if (Math.sqrt(horizontal * horizontal + vertical * vertical) < 8) return 'tap';
    if (deltaY > 8 && vertical > 1.3 * horizontal) return 'drag';
    return 'ignore';
}

export function shouldToggleLockedPlayback(deltaY: number, threshold = 32): boolean {
    return Number.isFinite(deltaY) && Number.isFinite(threshold) && deltaY >= Math.max(0, threshold);
}

export function getLockedDragProgress(deltaY: number, threshold = 32): number {
    if (!Number.isFinite(deltaY) || !Number.isFinite(threshold) || threshold <= 0) return 0;
    return Math.min(1, Math.max(0, deltaY / threshold));
}

export function getLockNotice(action: LockNoticeAction): { title: string; subtitle: string } {
    if (action === 'paused') {
        return { title: 'Paused', subtitle: '' };
    }
    if (action === 'playing') {
        return { title: 'Playing', subtitle: '' };
    }
    return { title: 'Locked', subtitle: 'Tap the handle to unlock' };
}

export function getLockedPlaybackAction(isPlaying: boolean): 'pause' | 'play' {
    return isPlaying ? 'pause' : 'play';
}

export function shouldAutoUnlockControlLock(
    videoEnded: boolean,
    hasError: boolean,
    dialogOpen: boolean,
): boolean {
    return videoEnded || hasError || dialogOpen;
}
