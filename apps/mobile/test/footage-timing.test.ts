import { describe, expect, it } from "vitest";
import {
  footageSpeeds,
  footageTimeline,
  playbackOffset,
  readFootageSpeed,
  readFootageTransition,
  sourceOffset,
} from "../src/footage-timing";

const dissolve = { type: "crossfade", frames: 30 } as const;
const slide = { type: "slide", direction: "down", frames: 6 } as const;

describe("saved footage timing", () => {
  it("accepts the supported rates and transition directions", () => {
    expect(footageSpeeds.map(readFootageSpeed)).toEqual([0.5, 0.75, 1, 1.25, 1.5, 2]);
    expect(readFootageTransition(dissolve)).toEqual(dissolve);
    for (const direction of ["left", "right", "up", "down"]) {
      const transition = { type: "slide", frames: 1, direction };
      expect(readFootageTransition(transition)).toEqual(transition);
    }
  });

  it("rejects invalid saved data before building a timeline", () => {
    for (const value of [null, "1", 0, -1, 0.3, 4, Infinity, NaN]) {
      expect(() => readFootageSpeed(value)).toThrow(/speed/);
    }
    for (const frames of [0, "1", -1, 3.5, 31, Infinity, NaN]) {
      expect(() => readFootageTransition({ ...slide, frames })).toThrow(/transition/);
    }
    for (const value of [null, "slide", {}, { ...slide, type: "spin" }, { ...slide, direction: "diagonal" }]) {
      expect(() => readFootageTransition(value)).toThrow(/transition/);
    }
  });
});

describe("footage timeline", () => {
  it("shortens cuts by the actual overlap, keeping full source trims and the final tail", () => {
    const shots = [
      { id: "shot-1", frames: 17, speed: 0.5, transition: slide },
      { id: "shot-2", frames: 45, speed: 1.5, transition: dissolve },
      { id: "shot-3", frames: 31, speed: 2, transition: slide },
      { id: "shot-4", frames: 1 },
    ] as const;
    expect(footageTimeline(shots)).toEqual([
      { id: "shot-1", startFrame: 0, endFrame: 34, visibleEndFrame: 19, transitionFrames: 0, sourceFrames: 17 },
      { id: "shot-2", startFrame: 19, endFrame: 49, visibleEndFrame: 43, transitionFrames: 15, sourceFrames: 45 },
      { id: "shot-3", startFrame: 43, endFrame: 59, visibleEndFrame: 59, transitionFrames: 6, sourceFrames: 31 },
      { id: "shot-4", startFrame: 59, endFrame: 60, visibleEndFrame: 60, transitionFrames: 0, sourceFrames: 1 },
    ]);
    expect(footageTimeline([])).toEqual([]);
  });

  it("keeps a solo frame between transitions, then restores the request when more footage is available", () => {
    const first = { id: "shot-1", frames: 100 };
    const last = { id: "shot-3", frames: 100, transition: dissolve };
    for (const frames of [1, 2, 3, 4, 5, 30, 60, 61, 100]) {
      const middle = { id: "shot-2", frames, transition: dissolve };
      const spans = footageTimeline([first, middle, last]);
      const incoming = spans[1]!.transitionFrames;
      const outgoing = spans[2]!.transitionFrames;
      expect(incoming).toBe(Math.min(30, Math.floor(frames / 2)));
      expect(incoming + outgoing).toBe(Math.min(60, frames - 1));
      expect(spans[1]!.startFrame + incoming).toBeLessThan(spans[1]!.visibleEndFrame);
      expect(spans[2]!.endFrame).toBe(200 + frames - incoming - outgoing);
    }
    expect(dissolve.frames).toBe(30);
  });
});

describe("source and playback frame offsets", () => {
  it("maps slow-motion repetitions back to their first appearance", () => {
    const span = footageTimeline([{ id: "shot-1", frames: 3, speed: 0.5 }])[0]!;
    expect([0, 1, 2, 3, 4, 5].map((frame) => sourceOffset(span, frame))).toEqual([0, 0, 1, 1, 2, 2]);
    expect([0, 1, 2, 3].map((frame) => playbackOffset(span, frame))).toEqual([0, 2, 4, 6]);
  });

  it("uses the full rounded playback length even when the visible cut arrives earlier", () => {
    const span = footageTimeline([
      { id: "shot-1", frames: 90 },
      { id: "shot-2", frames: 7, speed: 2, transition: slide },
      { id: "shot-3", frames: 90, transition: slide },
    ])[1]!;
    expect([-1, 0, 1, 2, 3, 4, 5].map((frame) => sourceOffset(span, frame))).toEqual([0, 0, 1, 3, 5, 7, 7]);
    expect([-1, 0, 1, 2, 3, 4, 5, 6, 7, 8].map((frame) => playbackOffset(span, frame))).toEqual([
      0, 0, 1, 2, 2, 3, 3, 4, 4, 4,
    ]);
  });

  it.each(footageSpeeds)("maps each half-open caption edge to the first applicable frame at %sx", (speed) => {
    for (const frames of [1, 2, 3, 11, 29, 30, 31, 101]) {
      const span = footageTimeline([{ id: "shot-1", frames, speed }])[0]!;
      expect(span.endFrame).toBe(Math.max(1, Math.round(frames / speed)));
      for (let source = 0; source <= frames; source++) {
        const playback = playbackOffset(span, source);
        expect(sourceOffset(span, playback)).toBeGreaterThanOrEqual(source);
        if (playback) expect(sourceOffset(span, playback - 1)).toBeLessThan(source);
      }
      expect(playbackOffset(span, frames)).toBe(span.endFrame);
      expect(sourceOffset(span, span.endFrame)).toBe(frames);
    }
  });
});
