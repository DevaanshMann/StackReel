import { describe, expect, it, vi } from "vitest";
import { holdCoverFrame, prepareStudioCover } from "../src/studio-cover";

describe("Studio recent cover", () => {
  it("can wait for Android to decode a frame without issuing an early seek", () => {
    const player = {
      pause: vi.fn(),
      currentTime: -1,
      muted: false,
      audioMixingMode: "auto" as const,
      allowsExternalPlayback: true,
      bufferOptions: {},
    };
    prepareStudioCover(player);
    expect(player.currentTime).toBe(-1);
    expect(player.muted).toBe(true);
    expect(player.pause).toHaveBeenCalledOnce();
    holdCoverFrame(player, 1_900_000);
    expect(player.currentTime).toBe(1.9);
  });

  it.each([
    [0, 0],
    [1_900_000, 1.9],
    [2_733_333, 2.734],
  ])("seeks to the saved frame at %i µs without starting media playback", (timeUs, seconds) => {
    const player = {
      pause: vi.fn(),
      currentTime: -1,
      muted: false,
      audioMixingMode: "auto" as const,
      allowsExternalPlayback: true,
      bufferOptions: {},
    };
    prepareStudioCover(player, timeUs);
    expect(player.pause).toHaveBeenCalledOnce();
    expect(player.currentTime).toBe(seconds);
    expect(player.muted).toBe(true);
    expect(player.audioMixingMode).toBe("mixWithOthers");
    expect(player.allowsExternalPlayback).toBe(false);
  });

  it.each([2_033_333, 32_300_000])("stops external playback and restores %i µs on a millisecond player", (timeUs) => {
    const player = { pause: vi.fn(), currentTime: 41 };
    holdCoverFrame(player, timeUs);
    expect(player.pause).toHaveBeenCalledOnce();
    expect(Math.trunc(player.currentTime * 1000)).toBe(Math.ceil(timeUs / 1000));
  });
});
