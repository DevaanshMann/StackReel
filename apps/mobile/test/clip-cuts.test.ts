import { frameToUs, usToFrame } from "@stackreel/core";
import { describe, expect, it } from "vitest";
import {
  cutBounds,
  cutClipEdits,
  readClipCuts,
  remapCutPlayhead,
  sourceFrameFor,
  sourceRanges,
  timelineFrameFor,
} from "../src/clip-cuts";

const range = (startFrame: number, endFrame: number) => ({ startFrame, endFrame });

describe("mapping an edited take to its original frames", () => {
  it("retains exactly the same pictures as splicing the original frame list, even across earlier cuts", () => {
    const bounds = range(10, 18);
    const original = Array.from({ length: 8 }, (_, i) => 10 + i);
    for (let mask = 0; mask < 255; mask++) {
      let clip = { selection: bounds, cuts: [] as ReturnType<typeof range>[] };
      for (let i = 7; i >= 0; i--) {
        if (mask & (1 << i)) clip = cutClipEdits(clip, range(10 + i, 11 + i));
      }
      const { selection, cuts } = clip;
      expect(readClipCuts(cuts, bounds)).toEqual(cuts);
      expect(cutBounds(bounds, cuts)).toEqual(selection);
      const keep = original.filter((_, i) => !(mask & (1 << i)));
      const actual = sourceRanges(selection, cuts).flatMap(({ startFrame, endFrame }) =>
        original.filter((n) => startFrame <= n && n < endFrame),
      );
      expect(actual).toEqual(keep);
      keep.forEach((source, i) => {
        expect(sourceFrameFor(10 + i, cuts)).toBe(source);
        expect(timelineFrameFor(source, cuts)).toBe(10 + i);
      });
    }
  });

  it("merges overlapping cuts without losing the untrimmed ends or hidden captions", () => {
    const caption = { ...range(101, 120), text: "End", position: "bottom" as const };
    const draft = { selection: range(20, 100), cuts: [range(30, 40), range(60, 80)], captions: [caption] };
    const next = cutClipEdits(draft, range(25, 55));
    expect(next.cuts).toEqual([range(25, 85)]);
    expect(next.captions).toEqual([{ ...caption, ...range(71, 90) }]);
    expect(sourceRanges(next.selection, next.cuts)).toEqual([range(20, 25), range(85, 130)]);
    expect(sourceRanges(range(10, 25), next.cuts)).toEqual([range(10, 25)]);
    expect(sourceRanges(range(25, 30), next.cuts)).toEqual([range(85, 90)]);
  });

  it("keeps the playhead on a retained frame through undo and redo, clamping a removed frame to the join", () => {
    const before = { selection: range(30, 130) };
    const after = cutClipEdits(before, range(50, 100));
    const time = (frame: number) => frameToUs(frame, 30);
    expect(usToFrame(remapCutPlayhead(time(20), after, before, 30), 30)).toBe(70);
    expect(usToFrame(remapCutPlayhead(time(65), before, after, 30), 30)).toBe(20);
    expect(usToFrame(remapCutPlayhead(time(99), before, after, 30), 30)).toBe(49);
  });

  it("refuses invalid persisted ranges and removals outside the current trim", () => {
    const selection = range(5, 15);
    for (const invalid of [null, {}, [null], [range(7, 9), range(8, 11)], [range(10, 11), range(7, 8)]])
      expect(() => readClipCuts(invalid, selection)).toThrow();
    for (const invalid of [selection, range(4, 9), range(12, 16), range(6, 6), range(6.2, 7)]) {
      expect(() => readClipCuts([invalid], selection)).toThrow();
      expect(() => cutClipEdits({ selection }, invalid)).toThrow();
    }
  });
});
