import { frameToUs } from "@stackreel/core";
import { validate } from "@stackreel/template-schema";
import { expect, it } from "vitest";
import {
  applyFootageCaptions,
  footageCaptionEdit,
  playbackCaptions,
  readFootageCaptionTrack,
} from "../src/footage-captions";
import { footageTemplate, readFootageShots } from "../src/footage-reel";
import type { FootageShot } from "../src/footage-reel";
import { footageSpeeds, footageTimeline, sourceOffset } from "../src/footage-timing";
import type { CaptionPosition } from "../src/single-clip-caption";

const time = (frame: number) => frameToUs(frame, 30);
const cue = (startFrame: number, endFrame: number, text: string, position: CaptionPosition = "bottom") => ({
  startFrame,
  endFrame,
  text,
  position,
});
const id = "shot-2";
const key = "caption-shot-2/0";
const other = { "caption-shot-1/0": "Other clip" };

function reel(shot: FootageShot, origin = 12, textOverrides: Record<string, string> = other) {
  const footageShots = [{ id: "shot-1", frames: 60 }, shot];
  const span = footageTimeline(footageShots)[1]!;
  const clip = {
    uri: "file:///flowers.mp4",
    name: "Flowers",
    sourceStartUs: 0,
    sourceEndUs: time(origin + shot.frames + 30),
    trimInUs: time(origin),
    trimOutUs: time(origin + shot.frames),
    width: 1920,
    height: 1080,
  };
  return { span, draft: { clips: { [id]: clip }, footageShots, textOverrides, music: null } };
}

it("preserves whole-clip wording and legacy stroke style through no-op and text edits", () => {
  const shot = { id, frames: 30 };
  const { draft, span } = reel(shot, 12, { ...other, [key]: "Line 1\nLine 2" });
  const edit = footageCaptionEdit(shot, span, draft.textOverrides);
  expect(edit).toEqual({ text: "Line 1\nLine 2", position: "bottom" });
  const unchanged = applyFootageCaptions(draft, span, edit);
  expect(unchanged).toEqual({ footageShots: draft.footageShots, textOverrides: draft.textOverrides });
  const changed = applyFootageCaptions(draft, span, { text: "Updated", position: "bottom" });
  expect(changed.footageShots[1]).toEqual(shot);
  expect(changed.textOverrides).toEqual({ ...other, [key]: "Updated" });
  const moved = applyFootageCaptions(draft, span, { text: "Updated", position: "center" });
  expect(moved.footageShots[1]!.captionPosition).toBe("center");
  expect(applyFootageCaptions(draft, span, { text: "", position: "bottom" }).textOverrides).toEqual(other);
});

it("keeps a collapsed cue between two visible cues after a wording edit at 2×", () => {
  const cues = [cue(12, 13, "A", "top"), cue(13, 14, "B", "center"), cue(14, 16, "C")];
  const shot = { id, frames: 4, speed: 2, captionTrack: { originFrame: 12, cues } } as const;
  const { draft, span } = reel(shot);
  const initial = footageCaptionEdit(shot, span, other);
  expect(initial).toEqual({ captions: [cue(0, 1, "A", "top"), cue(1, 2, "C")] });
  expect(applyFootageCaptions(draft, span, initial).footageShots).toEqual(draft.footageShots);
  const changed = applyFootageCaptions(draft, span, { captions: [cue(0, 1, "New", "top"), cue(1, 2, "C")] });
  const restored = { ...changed.footageShots[1]!, speed: 1 as const };
  expect(footageCaptionEdit(restored, footageTimeline([restored])[0]!, other)).toEqual({
    captions: [cue(0, 1, "New", "top"), cue(1, 2, "B", "center"), cue(2, 4, "C")],
  });
  expect(shot.captionTrack.cues[0]!.text).toBe("A");
});

it("retains fractional source edges for separate words on two repeats of a slow frame", () => {
  const shot = { id, frames: 4, speed: 0.5 } as const;
  const { draft, span } = reel(shot, 12, { ...other, [key]: "Old" });
  const edit = { captions: [cue(2, 3, "Left", "top"), cue(3, 4, "Right", "center")] };
  const changes = applyFootageCaptions(draft, span, edit);
  expect(changes.textOverrides).toEqual(other);
  expect(changes.footageShots[1]!.captionTrack).toEqual({
    originFrame: 12,
    cues: [cue(13, 13.5, "Left", "top"), cue(13.5, 14, "Right", "center")],
  });
  const saved = readFootageShots(JSON.parse(JSON.stringify(changes.footageShots)));
  expect(footageCaptionEdit(saved[1]!, span, changes.textOverrides)).toEqual(edit);
  const whole = applyFootageCaptions({ ...draft, ...changes }, span, { text: "Whole", position: "center" });
  expect(whole.footageShots[1]).toEqual({ ...shot, captionPosition: "center" });
  expect(whole.textOverrides).toEqual({ ...other, [key]: "Whole" });
});

it.each(footageSpeeds)("round trips playback edges at %s× even with large source offsets", (speed) => {
  const origin = 1_700_003;
  const shot = { id, frames: 37, speed };
  const { draft, span } = reel(shot, origin);
  const length = span.endFrame - span.startFrame;
  const edit = { captions: Array.from({ length }, (_, i) => cue(i, i + 1, String(i))) };
  const saved = applyFootageCaptions(draft, span, edit);
  expect(footageCaptionEdit(saved.footageShots[1]!, span, other)).toEqual(edit);
  const sourceTrack = {
    originFrame: origin,
    cues: Array.from({ length: shot.frames }, (_, i) => cue(origin + i, origin + i + 1, String(i))),
  };
  const projected = playbackCaptions(sourceTrack, span);
  for (let frame = 0; frame < length; frame++) {
    const shown = projected.filter((c) => c.startFrame <= frame && frame < c.endFrame);
    expect(shown.map((c) => c.text)).toEqual([String(sourceOffset(span, frame))]);
  }
});

it("clips captions at the incoming cut and restores the hidden edges on a longer edit", () => {
  const cues = [cue(2, 8, "Earlier"), cue(10, 15, "Open"), cue(18, 22, "Finish"), cue(22, 25, "Tail")];
  const shot = { id, frames: 12, captionTrack: { originFrame: 12, cues } };
  const { draft } = reel(shot);
  const shots = [
    ...draft.footageShots,
    { id: "shot-3", frames: 30, transition: { type: "crossfade", frames: 4 } },
  ] as const;
  const span = footageTimeline(shots)[1]!;
  const template = footageTemplate(shots, 1080);
  expect(validate(template).ok).toBe(true);
  const track = template.tracks.find((t) => t.id === "caption-shot-2");
  if (track?.type !== "overlay") throw new Error("Expected a caption track.");
  expect(track.items.map((c) => [c.startUs, c.startUs + c.durationUs])).toEqual([
    [time(60), time(63)],
    [time(66), time(68)],
  ]);
  const edit = footageCaptionEdit(shot, span, other);
  if (!("captions" in edit)) throw new Error("Expected timed captions.");
  const changes = applyFootageCaptions(draft, span, {
    captions: edit.captions.map((c) => (c.text === "Open" ? { ...c, text: "New" } : c)),
  });
  expect(changes.footageShots[1]!.captionTrack!.cues).toEqual([cues[0], cue(10, 15, "New"), cues[2], cues[3]]);
});

it("validates 140 Unicode characters and rejects malformed or overlapping saved cues", () => {
  const { draft, span } = reel({ id, frames: 60 });
  const text = "🌱".repeat(140);
  expect(applyFootageCaptions(draft, span, { text, position: "top" }).textOverrides[key]).toBe(text);
  expect(
    applyFootageCaptions(draft, span, { captions: [cue(2, 3, text)] }).footageShots[1]!.captionTrack!.cues[0]!.text,
  ).toBe(text);
  expect(() => applyFootageCaptions(draft, span, { text: text + "!", position: "top" })).toThrow(/140/);
  expect(() => applyFootageCaptions(draft, span, { captions: [cue(2, 3, text + "!")] })).toThrow(/140/);
  expect(() => applyFootageCaptions(draft, span, { captions: [cue(0, 0.5, "Half")] })).toThrow(/frame/);
  for (const cues of [[cue(0, 1, " ")], [cue(0, Infinity, "Bad")], [cue(0, 3, "A"), cue(2, 5, "B")]]) {
    expect(() => readFootageCaptionTrack({ originFrame: 0, cues })).toThrow();
  }
});
