import { describe, expect, it, vi } from "vitest";
import {
  accessiblePlayheadPercent,
  accessiblePlayheadTarget,
  createPreviewSeeker,
  stepPlayhead,
} from "../src/preview-seek";

function setup() {
  const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const seek = vi.fn((_seconds: number) => new Promise<void>((resolve, reject) => pending.push({ resolve, reject })));
  const onTarget = vi.fn();
  const onReached = vi.fn();
  const onError = vi.fn();
  const seeker = createPreviewSeeker({ seek, onTarget, onReached, onError });

  async function finish(error?: Error) {
    expect(pending).toHaveLength(1);
    const next = pending.shift()!;
    if (error) next.reject(error);
    else next.resolve();
    await Promise.resolve();
  }

  return { seeker, seek, onTarget, onReached, onError, finish };
}

describe("preview seeking", () => {
  it("steps from the displayed frame on either side of a rounded cut", () => {
    expect(stepPlayhead(1.033332, 2, 30, 1)).toBe(1.033333);
    expect(stepPlayhead(1.0333329, 2, 30, 1)).toBe(1.066667);
    expect(stepPlayhead(1.066666, 2, 30, -1)).toBe(1);
    expect(stepPlayhead(1.066667, 2, 30, -1)).toBe(1.033333);
    expect(stepPlayhead(0.041667, 2, 24, 1)).toBe(0.083333);
  });

  it("clamps to pictures, including when the playhead is parked at the exclusive end", () => {
    expect(stepPlayhead(0, 2, 30, -1)).toBe(0);
    expect(stepPlayhead(2, 2, 30, -1)).toBe(1.933333);
    expect(stepPlayhead(2, 2, 30, 1)).toBe(1.966667);
    expect(stepPlayhead(0.033333, 0.066667, 30, 1)).toBe(0.033333);
    expect(stepPlayhead(0.033333, 0.033333, 30, -1)).toBe(0);
    expect(stepPlayhead(0, 0.033333, 30, 1)).toBe(0);
    expect(stepPlayhead(0, 0, 30, 1)).toBe(0);
  });

  it("steps from the pending target during rapid taps and a reversal before the player catches up", async () => {
    const { seeker, seek, onTarget, onReached, finish } = setup();
    for (const direction of [1, 1, 1, -1] as const) {
      seeker.jump(stepPlayhead(seeker.targetSeconds ?? 1, 2, 30, direction), 2, false);
    }
    expect(onTarget.mock.calls).toEqual([[1.033333], [1.066667], [1.1], [1.066667]]);
    await finish();
    await finish();
    expect(seek.mock.calls).toEqual([[1.033333], [1.066667]]);
    expect(onReached).toHaveBeenCalledExactlyOnceWith({ seconds: 1.066667, held: false, playing: false });
  });

  it("waits for the reapplied cue and lets Play retry it after a failed initial seek", async () => {
    const { seeker, seek, onReached, onError, finish } = setup();
    seeker.jump(5, 8, false);
    expect(onReached).not.toHaveBeenCalled();
    await finish(new Error("player interrupted"));
    expect(onError).toHaveBeenCalledOnce();
    expect(onReached).not.toHaveBeenCalled();
    seeker.jump(5, 8, true);
    expect(onReached).not.toHaveBeenCalled();
    await finish();
    expect(seek.mock.calls).toEqual([[5], [5]]);
    expect(onReached).toHaveBeenCalledExactlyOnceWith({ seconds: 5, held: false, playing: true });
  });

  it("keeps both TalkBack directions available until the exact playhead endpoints", () => {
    const positions = [0, 1 / 240, 0.5, 239 / 240, 1];
    expect(positions.map(accessiblePlayheadPercent)).toEqual([0, 1, 50, 99, 100]);
  });

  it("reaches the five-second caption from fractional positions on either side", () => {
    expect(accessiblePlayheadTarget(4.8, 8, "increment")).toBe(5);
    expect(accessiblePlayheadTarget(5.6, 8, "decrement")).toBe(5);
    expect(accessiblePlayheadTarget(5, 8, "decrement")).toBe(4);
    expect(accessiblePlayheadTarget(5, 8, "increment")).toBe(6);
  });

  it("includes the exact endpoints even when the last second is incomplete", () => {
    expect(accessiblePlayheadTarget(0, 1, "increment")).toBe(1);
    expect(accessiblePlayheadTarget(0, 8, "decrement")).toBe(0);
    expect(accessiblePlayheadTarget(8, 8, "increment")).toBe(8);
    expect(accessiblePlayheadTarget(90, 90.25, "increment")).toBe(90.25);
    expect(accessiblePlayheadTarget(90.25, 90.25, "decrement")).toBe(90);
  });

  it("moves by tenths on subsecond clips without accumulating rounding error", () => {
    expect(accessiblePlayheadTarget(0.2, 0.35, "increment")).toBe(0.3);
    expect(accessiblePlayheadTarget(0.3, 0.35, "increment")).toBe(0.35);
    expect(accessiblePlayheadTarget(0.35, 0.35, "decrement")).toBe(0.3);
    expect(accessiblePlayheadTarget(0.3, 0.35, "decrement")).toBe(0.2);
  });

  it("adjusts from the pending target when the user reverses before the first seek completes", async () => {
    const { seeker, seek, onTarget, onReached, finish } = setup();
    for (let i = 0; i < 6; i++) seeker.jump(accessiblePlayheadTarget(seeker.targetSeconds ?? 0, 8, "increment"), 8);
    seeker.jump(accessiblePlayheadTarget(seeker.targetSeconds ?? 0, 8, "decrement"), 8);
    expect(onTarget.mock.calls).toEqual([[1], [2], [3], [4], [5], [6], [5]]);
    await finish();
    await finish();
    expect(seek.mock.calls).toEqual([[1], [5]]);
    expect(onReached).toHaveBeenCalledExactlyOnceWith({ seconds: 5, held: false });
  });

  it("shows the latest drag target immediately and seeks to the release position after a rapid reversal", async () => {
    const { seeker, seek, onTarget, onReached, onError, finish } = setup();
    seeker.scrub("start", 0.1, 10);
    seeker.scrub("change", 0.9, 10);
    seeker.scrub("change", 0.3, 10);
    expect(onTarget.mock.calls).toEqual([[1], [9], [3]]);
    expect(seeker.dragging).toBe(true);
    expect(seek.mock.calls).toEqual([[1]]);
    await finish();
    expect(seek.mock.calls).toEqual([[1], [3]]);
    expect(onReached).not.toHaveBeenCalled();

    seeker.scrub("change", 0.6, 10);
    seeker.scrub("complete", 0.4, 10);
    expect(seeker.dragging).toBe(false);
    expect(seeker.targetSeconds).toBe(4);
    await finish(new Error("obsolete seek"));
    expect(seek.mock.calls).toEqual([[1], [3], [4]]);
    await finish();
    expect(onReached.mock.calls).toEqual([[{ seconds: 4, held: false }]]);
    expect(seeker.targetSeconds).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  it("preserves playback intent while holding the end and when releasing back in the middle", async () => {
    const { seeker, onReached, finish } = setup();
    seeker.scrub("start", 1, 10);
    await finish();
    expect(onReached).toHaveBeenLastCalledWith({ seconds: 10, held: true });
    seeker.scrub("change", 0.6, 10);
    seeker.scrub("complete", 0.6, 10);
    await finish();
    expect(onReached).toHaveBeenLastCalledWith({ seconds: 6, held: false });

    seeker.scrub("start", 0.6, 10);
    seeker.scrub("change", 1, 10);
    seeker.scrub("complete", 1, 10);
    await finish();
    await finish();
    expect(onReached).toHaveBeenLastCalledWith({ seconds: 10, held: false, playing: false });
  });

  it("lets a new drag take over before the preceding release has reached its frame", async () => {
    const { seeker, seek, onReached, finish } = setup();
    seeker.scrub("start", 0.2, 10);
    seeker.scrub("complete", 0.7, 10);
    seeker.scrub("start", 0.7, 10);
    seeker.scrub("change", 0.4, 10);
    await finish();
    await finish();
    expect(seek.mock.calls).toEqual([[2], [4]]);
    expect(onReached.mock.calls).toEqual([[{ seconds: 4, held: true }]]);
    expect(seeker.dragging).toBe(true);
  });

  it("honors a jump during a drag and ignores the interrupted gesture until a fresh touch", async () => {
    const { seeker, seek, onReached, finish } = setup();
    seeker.scrub("start", 0.3, 10);
    seeker.jump(0, 10, true);
    expect(seeker.dragging).toBe(false);
    expect(seeker.scrub("change", 0.5, 10)).toBe(false);
    expect(seeker.scrub("complete", 0.8, 10)).toBe(false);
    await finish();
    await finish();
    expect(seek.mock.calls).toEqual([[3], [0]]);
    expect(onReached.mock.calls).toEqual([[{ seconds: 0, held: false, playing: true }]]);
    expect(seeker.scrub("start", 0.2, 10)).toBe(true);
    await finish();
    expect(onReached).toHaveBeenLastCalledWith({ seconds: 2, held: true });
  });

  it("settles the latest shot cue and accepts a fresh track tap after an interrupted release", async () => {
    const { seeker, seek, onReached, finish } = setup();
    seeker.scrub("start", 0.3, 10);
    seeker.jump(4, 10, false);
    seeker.jump(8, 10, false);
    expect(seeker.scrub("complete", 0.3, 10)).toBe(false);
    await finish();
    await finish();
    expect(onReached.mock.calls).toEqual([[{ seconds: 8, held: false, playing: false }]]);

    seeker.scrub("start", 0.55, 10);
    seeker.scrub("complete", 0.55, 10);
    await finish();
    expect(seek.mock.calls).toEqual([[3], [8], [5.5]]);
    expect(onReached).toHaveBeenLastCalledWith({ seconds: 5.5, held: false });
  });

  it("reaches frame zero on a new trim drag while the previous monitor seek is still settling", async () => {
    const { seeker, seek, onReached, onError, finish } = setup();
    seeker.jump(3, 10);
    seeker.jump(7, 10);
    seeker.cancel();
    seeker.jump(1, 10);
    seeker.jump(0, 10);
    await finish(new Error("previous drag interrupted"));
    await finish();
    expect(seek.mock.calls).toEqual([[3], [0]]);
    expect(onReached).toHaveBeenCalledExactlyOnceWith({ seconds: 0, held: false });
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([undefined, new Error("unloaded")])("discards outstanding work on cancellation", async (cause) => {
    const { seeker, seek, onError, onReached, finish } = setup();
    seeker.scrub("start", 0.2, 10);
    seeker.scrub("change", 0.8, 10);
    seeker.cancel();
    expect(seeker.dragging).toBe(false);
    expect(seeker.targetSeconds).toBeNull();
    expect(seeker.scrub("complete", 0.8, 10)).toBe(false);
    await finish(cause);
    expect(seek.mock.calls).toEqual([[2]]);
    expect(onReached).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("recovers the latest superseded frame when the final seek fails, then consumes that fallback", async () => {
    const { seeker, onReached, onError, finish } = setup();
    seeker.scrub("start", 0.1, 10);
    seeker.scrub("change", 0.6, 10);
    await finish();
    seeker.scrub("complete", 0.9, 10);
    await finish();
    expect(onReached).not.toHaveBeenCalled();
    const cause = new Error("unavailable frame");
    await finish(cause);
    expect(onError).toHaveBeenLastCalledWith(cause, 6);

    seeker.jump(8, 10);
    await finish(cause);
    expect(onError).toHaveBeenLastCalledWith(cause, undefined);
  });

  it("keeps a reached frame across an interrupted held seek until release", async () => {
    const { seeker, onError, finish } = setup();
    seeker.scrub("start", 0, 10);
    seeker.scrub("change", 0.7, 10);
    await finish();
    const cause = new Error("interrupted");
    await finish(cause);
    expect(onError).not.toHaveBeenCalled();
    seeker.scrub("complete", 0.7, 10);
    await finish(cause);
    expect(onError).toHaveBeenCalledExactlyOnceWith(cause, 0);
  });

  it("clears earlier undelivered positions when the latest target is acknowledged", async () => {
    const { seeker, onReached, onError, finish } = setup();
    seeker.scrub("start", 0.1, 10);
    seeker.scrub("change", 0.6, 10);
    await finish();
    await finish();
    expect(onReached).toHaveBeenCalledExactlyOnceWith({ seconds: 6, held: true });
    seeker.scrub("complete", 0.9, 10);
    const cause = new Error("unavailable frame");
    await finish(cause);
    expect(onError).toHaveBeenCalledExactlyOnceWith(cause, undefined);
  });

  it("discards both a remembered frame and an in-flight success when cancellation precedes a new seek", async () => {
    const { seeker, onError, onReached, finish } = setup();
    seeker.jump(2, 10);
    seeker.jump(6, 10);
    await finish();
    seeker.cancel();
    seeker.jump(8, 10);
    await finish();
    const cause = new Error("unavailable frame");
    await finish(cause);
    expect(onReached).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledExactlyOnceWith(cause, undefined);
  });

  it("retries a failed held seek on release and reports a failure of that final seek", async () => {
    const { seeker, seek, onError, onReached, finish } = setup();
    seeker.scrub("start", 0.4, 10);
    await finish(new Error("interrupted"));
    expect(seeker.dragging).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    seeker.scrub("complete", 0.4, 10);
    expect(seek.mock.calls).toEqual([[4], [4]]);
    const cause = new Error("unavailable frame");
    await finish(cause);
    expect(onError).toHaveBeenCalledExactlyOnceWith(cause, undefined);
    expect(onReached).not.toHaveBeenCalled();
    expect(seeker.targetSeconds).toBeNull();
  });

  it("retries the exact release frame if the live seek it reused was interrupted", async () => {
    const { seeker, seek, onError, onReached, finish } = setup();
    seeker.scrub("start", 0.4, 10);
    seeker.scrub("complete", 0.4, 10);
    await finish(new Error("interrupted"));
    expect(seek.mock.calls).toEqual([[4], [4]]);
    expect(onError).not.toHaveBeenCalled();
    await finish();
    expect(onReached).toHaveBeenCalledExactlyOnceWith({ seconds: 4, held: false });
  });
});
