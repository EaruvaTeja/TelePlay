import { describe, it, expect } from "vitest";
import { PLAYBACK_SPEEDS, isPlaybackSpeed } from "../playbackSpeeds";
import { useAppStore } from "../store";

// U2.4.4 (O-47): one speed list. Every speed the player offers must survive the saved preference.
describe("single playback speed list (U2.4.4)", () => {
  it("the saved preference keeps every speed the player offers (1.1x and 1.2x were reset before)", () => {
    for (const rate of PLAYBACK_SPEEDS) {
      useAppStore.getState().setPlayerPrefs({ playbackRate: rate });
      expect(useAppStore.getState().playerPrefs.playbackRate).toBe(rate);
    }
  });

  it("an unknown rate falls back to normal speed", () => {
    useAppStore.getState().setPlayerPrefs({ playbackRate: 1.3 });
    expect(useAppStore.getState().playerPrefs.playbackRate).toBe(1);
  });

  it("isPlaybackSpeed accepts only listed speeds", () => {
    expect(isPlaybackSpeed(1.1)).toBe(true);
    expect(isPlaybackSpeed(1.3)).toBe(false);
    expect(isPlaybackSpeed("1")).toBe(false);
  });
});
