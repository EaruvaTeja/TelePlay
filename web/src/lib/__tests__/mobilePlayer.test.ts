import { afterEach, describe, expect, it } from 'vitest';
import {
    isPhonePlayer,
    classifyLockGesture,
    calculateDragValue,
    clampBrightness,
    clampVolume,
    getLockNotice,
    getLockedDragProgress,
    getLockedPlaybackAction,
    nextSeekCounterTotal,
    nextPlaybackRate,
    phoneDoubleTapDirection,
    resolveSurfaceTap,
    selectDragSide,
    shouldClaimVerticalDrag,
    shouldAutoUnlockControlLock,
    shouldToggleLockedPlayback,
    shouldUseDeviceVolumeButtons,
    shouldUseWebkitFullscreenFallback,
    sliderRatio,
    stepGestureLevel,
} from '../mobilePlayer';

function setUserAgent(userAgent: string) {
    Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value: userAgent,
    });
}

afterEach(() => {
    Reflect.deleteProperty(navigator, 'userAgent');
});

describe('isPhonePlayer', () => {
    it.each([
        ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'],
        ['Android phone', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36'],
    ])('accepts a phone user agent (%s)', (_label, userAgent) => {
        setUserAgent(userAgent);
        expect(isPhonePlayer()).toBe(true);
    });

    it.each([
        ['TV', 'Mozilla/5.0 (SMART-TV; Tizen 7.0)'],
        ['tablet', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'],
        ['computer', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'],
    ])('rejects a non-phone user agent (%s)', (_label, userAgent) => {
        setUserAgent(userAgent);
        expect(isPhonePlayer()).toBe(false);
    });
});

describe('shouldUseWebkitFullscreenFallback', () => {
    it.each([
        [true, false, true, true],
        [false, false, true, false],
        [true, true, true, false],
        [true, false, false, false],
    ])('requires a phone without standard fullscreen and with video fullscreen support: %o', (
        isPhone,
        fullscreenEnabled,
        hasWebkitEnterFullscreen,
        expected,
    ) => {
        expect(shouldUseWebkitFullscreenFallback(
            isPhone,
            fullscreenEnabled,
            hasWebkitEnterFullscreen,
        )).toBe(expected);
    });
});

describe('resolveSurfaceTap', () => {
    it.each([
        ['phone', 'toggle-controls'],
        ['tv', 'toggle-play'],
        ['computer', 'toggle-play'],
        ['tablet', 'toggle-play'],
    ] as const)('%s keeps its established surface action', (kind, expected) => {
        expect(resolveSurfaceTap(kind)).toBe(expected);
    });
});

describe('sliderRatio', () => {
    const rect = { left: 10, top: 20, width: 100, height: 80 };

    it('uses the horizontal axis for an unrotated slider', () => {
        expect(sliderRatio(rect, 35, 75, false)).toBeCloseTo(0.25);
    });

    it('uses the vertical axis for a rotated slider', () => {
        expect(sliderRatio(rect, 85, 40, true)).toBeCloseTo(0.25);
    });

    it.each([
        [0, 50, false, 0],
        [120, 50, false, 1],
        [50, 0, true, 0],
        [50, 120, true, 1],
    ])('clamps pointer position (%s, %s, rotated=%s)', (clientX, clientY, rotated, expected) => {
        expect(sliderRatio(rect, clientX, clientY, rotated)).toBe(expected);
    });

    it.each([
        [{ ...rect, width: 0 }, false],
        [{ ...rect, height: 0 }, true],
    ])('returns zero for a zero-sized active axis', (degenerateRect, rotated) => {
        expect(sliderRatio(degenerateRect, 50, 50, rotated)).toBe(0);
    });
});

describe('playback speed cycling', () => {
    const speeds = [0.5, 0.75, 1, 1.1, 1.2, 1.25, 1.5, 1.75, 2] as const;

    it('wraps from 2x to 0.5x and from 0.5x to 2x', () => {
        expect(nextPlaybackRate(speeds, 2, 1)).toBe(0.5);
        expect(nextPlaybackRate(speeds, 0.5, -1)).toBe(2);
    });

    it('moves through the normal 1x value without stopping', () => {
        expect(nextPlaybackRate(speeds, 0.75, 1)).toBe(1);
        expect(nextPlaybackRate(speeds, 1, 1)).toBe(1.1);
    });
});

describe('brightness and volume gesture helpers', () => {
    it.each([
        [0, 13, true],
        [0, -13, true],
        [10, 13, false],
        [10, 14, true],
        [0, 12, false],
    ])('claims only a clearly vertical drag (%s, %s)', (deltaX, deltaY, expected) => {
        expect(shouldClaimVerticalDrag(deltaX, deltaY)).toBe(expected);
    });

    it('maps vertical displacement to a clamped adjustment value', () => {
        expect(calculateDragValue(0.5, 500, 435, 1000)).toBeCloseTo(0.6);
        expect(calculateDragValue(0.5, 500, 100, 1000)).toBe(1);
        expect(calculateDragValue(0.5, 500, 900, 1000)).toBe(0);
        expect(calculateDragValue(0.5, 500, 400, 0)).toBe(0.5);
    });

    it('clamps brightness and volume to their valid bounds', () => {
        expect(clampBrightness(0)).toBe(0);
        expect(clampBrightness(0.6)).toBe(0.6);
        expect(clampBrightness(-0.2)).toBe(0);
        expect(clampBrightness(1.2)).toBe(1);
        expect(clampVolume(-0.2)).toBe(0);
        expect(clampVolume(0.6)).toBe(0.6);
        expect(clampVolume(1.2)).toBe(1);
    });

    it('steps brightness and volume in 5-percent increments', () => {
        expect(stepGestureLevel(0.5, 1)).toBe(0.55);
        expect(stepGestureLevel(0.5, -1)).toBe(0.45);
        expect(stepGestureLevel(0.02, -1)).toBe(0);
        expect(stepGestureLevel(0.98, 1)).toBe(1);
    });

    it('selects the drag side at pointerdown using the stage midpoint', () => {
        expect(selectDragSide(149, 100, 100)).toBe('left');
        expect(selectDragSide(150, 100, 100)).toBe('right');
    });

    it('uses the device-volume hint only for phones with non-writable volume', () => {
        expect(shouldUseDeviceVolumeButtons(true, false)).toBe(true);
        expect(shouldUseDeviceVolumeButtons(true, true)).toBe(false);
        expect(shouldUseDeviceVolumeButtons(true, null)).toBe(true);
        expect(shouldUseDeviceVolumeButtons(false, false)).toBe(false);
    });
});

describe('player seek gestures', () => {
    it('accumulates 10-second seeks on the same direction and resets after a pause', () => {
        const first = { direction: 1 as const, total: 10, lastAt: 100 };
        expect(nextSeekCounterTotal(first, 1, 1099)).toBe(20);
        expect(nextSeekCounterTotal(first, 1, 1100)).toBe(10);
        expect(nextSeekCounterTotal(first, -1, 200)).toBe(10);
    });

    it('recognizes a double tap only on the same phone half within the tap window', () => {
        expect(phoneDoubleTapDirection('left', 100, 'left', 419)).toBe(-1);
        expect(phoneDoubleTapDirection('right', 100, 'right', 419)).toBe(1);
        expect(phoneDoubleTapDirection('left', 100, 'right', 200)).toBeNull();
        expect(phoneDoubleTapDirection('left', 100, 'left', 420)).toBeNull();
    });
});

describe('phone lock gesture helpers', () => {
    it('classifies a stationary handle tap separately from drag-to-toggle', () => {
        expect(classifyLockGesture(1, 1)).toBe('tap');
        expect(shouldToggleLockedPlayback(31)).toBe(false);
        expect(shouldToggleLockedPlayback(32)).toBe(true);
    });

    it.each([
        [0, 0, 'tap'],
        [7, 0, 'tap'],
        [7, -7, 'ignore'],
        [8, 0, 'ignore'],
        [0, 9, 'drag'],
        [0, 24, 'drag'],
        [9, 0, 'ignore'],
        [0, -24, 'ignore'],
        [10, 12, 'ignore'],
    ] as const)('classifies lock movement (%s, %s)', (deltaX, deltaY, expected) => {
        expect(classifyLockGesture(deltaX, deltaY)).toBe(expected);
    });

    it.each([
        [31.9, false],
        [32, true],
        [56, true],
        [-56, false],
    ])('requires a downward drag of at least 32px (%s)', (deltaY, expected) => {
        expect(shouldToggleLockedPlayback(deltaY)).toBe(expected);
    });

    it('uses the screen midpoint distance as the drag threshold', () => {
        expect(shouldToggleLockedPlayback(319, 320)).toBe(false);
        expect(shouldToggleLockedPlayback(320, 320)).toBe(true);
        expect(getLockedDragProgress(160, 320)).toBe(0.5);
    });

    it('shows Pause while playing and Play while paused', () => {
        expect(getLockedPlaybackAction(true)).toBe('pause');
        expect(getLockedPlaybackAction(false)).toBe('play');
    });

    it.each([
        [-8, 0],
        [0, 0],
        [16, 0.5],
        [32, 1],
        [56, 1],
        [Number.NaN, 0],
    ])('maps downward travel to drag progress (%s px)', (deltaY, expected) => {
        expect(getLockedDragProgress(deltaY)).toBe(expected);
    });

    it('provides clear unlock instructions and locked playback feedback', () => {
        expect(getLockNotice('locked')).toEqual({
            title: 'Locked',
            subtitle: 'Tap the handle to unlock',
        });
        expect(getLockNotice('paused')).toEqual({
            title: 'Paused',
            subtitle: '',
        });
        expect(getLockNotice('playing')).toEqual({
            title: 'Playing',
            subtitle: '',
        });
    });

    it.each([
        [true, false, false, true],
        [false, true, false, true],
        [false, false, true, true],
        [false, false, false, false],
    ])('unlocks on end, error, or dialog (%s, %s, %s)', (ended, hasError, dialogOpen, expected) => {
        expect(shouldAutoUnlockControlLock(ended, hasError, dialogOpen)).toBe(expected);
    });
});
