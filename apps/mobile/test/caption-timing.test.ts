import { frameToUs } from "@stackreel/core";
import { describe, expect, it } from "vitest";
import {
  captionAt,
  captionBoundaries,
  captionSourceFrame,
  captionTrack,
  editCaptionAt,
  moveCaptionEdge,
} from "../src/caption-timing";
import type { TimedCaption } from "../src/single-clip-caption";

const cut = { startFrame: 90, endFrame: 330 };
const first: TimedCaption = { startFrame: 90, endFrame: 150, position: "top", text: "Hook" };
const last: TimedCaption = { startFrame: 270, endFrame: 330, position: "bottom", text: "Payoff" };

describe("caption timing controls", () => {
  it("keeps a whole caption at 6s attached to the whole cut until the user actually moves an edge", () => {
    const whole = { text: "Still here", position: "center" } as const;
    const frame = captionSourceFrame(cut, 6_000_000);
    expect(captionTrack(whole, cut)).toEqual([{ ...whole, ...cut }]);
    const unchanged = moveCaptionEdge(whole, cut, frame, "endFrame", cut.endFrame);
    expect(unchanged).toBe(whole);
    const extended = { startFrame: 0, endFrame: 390 };
    expect(captionTrack(unchanged, extended)).toEqual([{ ...whole, ...extended }]);
    const changed = moveCaptionEdge(whole, cut, frame, "startFrame", frame);
    expect(captionTrack(changed, extended)).toEqual([{ ...whole, startFrame: frame, endFrame: cut.endFrame }]);
  });

  it("shows the proposed first and final frames during drags without changing the original cues", () => {
    const original = { captions: [first, last] };
    const earlier = captionTrack(moveCaptionEdge(original, cut, 270, "startFrame", 240), cut);
    const later = captionTrack(moveCaptionEdge(original, cut, 98, "endFrame", 180), cut);
    expect(captionAt(earlier, 240)?.text).toBe(last.text);
    expect(captionAt(earlier, 239)).toBeUndefined();
    expect(captionAt(later, 179)?.text).toBe(first.text);
    expect(captionAt(later, 180)).toBeUndefined();
    expect(captionAt(original.captions, 179)).toBeUndefined();
    expect(captionAt(original.captions, 240)).toBeUndefined();
  });

  it("anchors the playhead to source frames and keeps an endpoint tap on the last picture", () => {
    expect(captionSourceFrame(cut, 0)).toBe(90);
    expect(captionSourceFrame(cut, frameToUs(11, 30) - 1)).toBe(100);
    expect(captionSourceFrame(cut, frameToUs(11, 30))).toBe(101);
    expect(captionSourceFrame(cut, 8_000_000)).toBe(329);
    expect(captionSourceFrame({ startFrame: 17, endFrame: 18 }, 33_333)).toBe(17);
  });

  it("adds two seconds at the playhead, leaving a clean gap with exclusive ends", () => {
    const hook = editCaptionAt([], cut, captionSourceFrame(cut, 0), first.text, first.position);
    const track = editCaptionAt(hook, cut, captionSourceFrame(cut, 6_000_000), last.text, last.position);
    expect(hook).toEqual([first]);
    expect(track).toEqual([first, last]);
    expect(captionAt(track, 149)).toEqual(first);
    expect(captionAt(track, 150)).toBeUndefined();
    expect(captionAt(track, 269)).toBeUndefined();
    expect(captionAt(track, 270)).toEqual(last);
  });

  it("inserts in order and stops at the next cue or trim even for a one-frame gap", () => {
    const middle = { startFrame: 269, endFrame: 270, text: "Flash", position: "center" };
    expect(editCaptionAt([first, last], cut, 269, "Flash", "center")).toEqual([first, middle, last]);
    const future = { ...last, startFrame: 400, endFrame: 420 };
    const result = editCaptionAt([future], cut, 329, "End", "top");
    expect(result).toEqual([{ startFrame: 329, endFrame: 330, text: "End", position: "top" }, future]);
  });

  it("retains trimmed and hidden cues when changing or clearing the selected words", () => {
    const short = { startFrame: 120, endFrame: 160 };
    const updated = editCaptionAt([first, last], short, 128, "New hook", "center");
    expect(updated).toEqual([{ ...first, text: "New hook", position: "center" }, last]);
    expect(editCaptionAt(updated, short, 128, "", "center")).toEqual([last]);
    expect(editCaptionAt(updated, short, 157, "", "bottom")).toBe(updated);
  });

  it("keeps both controls inside the trim, between neighbours and at least one frame apart", () => {
    const middle = { ...first, startFrame: 180, endFrame: 200 };
    const track = [first, middle, last];
    expect(captionBoundaries(track, cut, middle)).toEqual({
      startFrame: { frame: 180, min: 150, max: 199 },
      endFrame: { frame: 200, min: 181, max: 270 },
    });
    expect(captionBoundaries(track, { startFrame: 181, endFrame: 182 }, middle)).toEqual({
      startFrame: { frame: 181, min: 181, max: 181 },
      endFrame: { frame: 182, min: 182, max: 182 },
    });
  });
});
