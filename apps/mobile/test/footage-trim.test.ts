import { checkPlanInvariants, frameToUs, usToFrame } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { expect, it, vi } from "vitest";
import type { FootageCaptionTrack } from "../src/footage-captions";
import { createFootageTrim } from "../src/footage-trim";
import { footageSpeeds, remapPlaybackOffset } from "../src/footage-timing";
import type { FootageSpeed } from "../src/footage-timing";
import type { TemplateDraftEdits } from "../src/template-drafts";
import { trimMonitorTimeUs, trimOutAudition } from "../src/trim-filmstrip";

vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

const us = (frame: number) => frameToUs(frame, 30);
const original = { startFrame: 20, endFrame: 80 };
const shorter = { startFrame: 28, endFrame: 44 };
const full = { startFrame: 3, endFrame: 123 };

function reel(speed: FootageSpeed): TemplateDraftEdits {
  const take = {
    name: "take.mov",
    uri: "file:///take.mov",
    sourceStartUs: us(full.startFrame),
    sourceEndUs: us(full.endFrame),
    width: 1920,
    height: 1080,
    trimInUs: us(full.startFrame),
    trimOutUs: us(full.endFrame),
  };
  return {
    exportResolution: 1080,
    footageShots: [
      { id: "shot-1", frames: 120 },
      { id: "shot-2", frames: 60, speed, transition: { type: "crossfade", frames: 18 }, fit: "contain" },
      { id: "shot-3", frames: 120, transition: { type: "slide", frames: 6 } },
    ],
    clips: {
      "shot-1": take,
      "shot-2": {
        ...take,
        trimInUs: us(original.startFrame),
        trimOutUs: us(original.endFrame),
        reframe: { zoom: 2, x: 0.8, y: 0.5 },
      },
      "shot-3": take,
    },
    textOverrides: { "caption-shot-1/0": "Before", "caption-shot-2/0": "Pour" },
    music: { name: "Song", uri: "file:///song.m4a", sourceStartUs: 0, sourceEndUs: us(360) },
  };
}

function plan(source: string) {
  const parsed: { plan: RenderPlan } = JSON.parse(source);
  expect(checkPlanInvariants(parsed.plan)).toEqual([]);
  return parsed.plan;
}

it("retimes the provisional cut and its Out replay when a shorter clip reduces both overlaps", () => {
  const trim = createFootageTrim(reel(2), "shot-2");
  expect(trim.span(original)).toMatchObject({ startFrame: 105, endFrame: 135, visibleEndFrame: 129 });
  const span = trim.span(shorter);
  expect(span).toMatchObject({ startFrame: 116, endFrame: 124, visibleEndFrame: 121 });
  const preview = plan(trim.preview(shorter));
  const shot = preview.layers.find((layer) => layer.kind === "video" && layer.slotId === "shot-2");
  expect(shot).toMatchObject({
    startUs: us(span.startFrame),
    endUs: us(span.endFrame),
    source: { sourceStartUs: us(shorter.startFrame), sourceEndUs: us(shorter.endFrame) },
  });
  expect(preview.transitions).toHaveLength(2);
  expect(preview.audio.some((entry) => entry.kind === "music")).toBe(true);
  const replay = trimOutAudition(span, 30, us(span.startFrame));
  expect(replay.playFromUs).toBe(us(116));
  expect(usToFrame(replay.stillUs, 30)).toBe(123);
});

it("follows the paused source frame across a shifted transition, clamps erased frames and resets", () => {
  const trim = createFootageTrim(reel(2), "shot-2");
  // Source frame 32 is offset 12 in the original selection and offset 4 in the new one.
  expect(trim.remapCue(us(111), original, shorter)).toBe(us(118));
  expect(trim.remapCue(us(118), shorter, original)).toBe(us(111));
  expect(trim.remapCue(us(106), original, shorter)).toBe(us(116));
  expect(trim.remapCue(us(132), original, shorter)).toBe(us(123));
  const single = { startFrame: 70, endFrame: 71 };
  expect(trim.remapCue(us(132), original, single)).toBe(us(120));
  expect(trim.span(single)).toMatchObject({ startFrame: 120, endFrame: 121, transitionFrames: 0 });
});

it("preserves the second occurrence of a repeated frame when nudging a slow clip", () => {
  const trim = createFootageTrim(reel(0.5), "shot-2");
  expect(trim.span(original)).toMatchObject({ startFrame: 102, endFrame: 222 });
  const nudged = { ...original, startFrame: 21 };
  expect(trim.remapCue(us(113), original, nudged)).toBe(us(111));
  expect(trim.remapCue(us(111), nudged, original)).toBe(us(113));
});

it.each(footageSpeeds)("keeps playback offsets stable at %s× and clamps missing frames", (speed) => {
  const span = createFootageTrim(reel(speed), "shot-2").span({ startFrame: 20, endFrame: 49 });
  const duration = span.endFrame - span.startFrame;
  for (let local = 0; local < duration; local++) {
    expect(remapPlaybackOffset(span, span, local, 0)).toBe(local);
    expect(remapPlaybackOffset(span, span, local, -span.sourceFrames)).toBe(0);
    expect(remapPlaybackOffset(span, span, local, span.sourceFrames)).toBe(duration - 1);
  }
});

it("previews timed captions against the proposed In and restores hidden ones on reset", () => {
  const draft = reel(2);
  const captionTrack: FootageCaptionTrack = {
    originFrame: original.startFrame,
    cues: [
      { text: "Early", startFrame: 20, endFrame: 24, position: "top" },
      { text: "Later", startFrame: 30, endFrame: 42, position: "center" },
    ],
  };
  const trim = createFootageTrim(
    {
      ...draft,
      footageShots: draft.footageShots!.map((shot) => (shot.id === "shot-2" ? { ...shot, captionTrack } : shot)),
      textOverrides: {},
    },
    "shot-2",
  );
  const captions = (source: string) => plan(source).layers.filter((layer) => layer.kind === "text" && layer.text);
  // The incoming transition starts at frame 116, and the next shot takes over at 121.
  expect(captions(trim.preview(shorter))).toMatchObject([{ text: "Later", startUs: us(117), endUs: us(121) }]);
  expect(captions(trim.preview(original))).toMatchObject([
    { text: "Early", startUs: us(105), endUs: us(107) },
    { text: "Later", startUs: us(110), endUs: us(116) },
  ]);
  expect(captions(trim.monitor(full))).toMatchObject([
    { text: "Early", startUs: us(17), endUs: us(21) },
    { text: "Later", startUs: us(27), endUs: us(39) },
  ]);
});

it("shows every source frame at 1× while dragging, with the active shot's framing and caption alone", () => {
  const trim = createFootageTrim(reel(2), "shot-2");
  const monitor = plan(trim.monitor(full));
  expect(monitor.durationUs).toBe(us(120));
  expect(monitor.canvas.width).toBe(1080);
  expect(monitor.transitions).toEqual([]);
  expect(monitor.audio.map((entry) => entry.kind)).toEqual(["video"]);
  expect(monitor.layers).toMatchObject([
    { kind: "video", fit: "contain", cropPx: { width: 1920, height: 1080 }, source: { sourceStartUs: us(3), rate: 1 } },
    { kind: "text", text: "Pour" },
  ]);
  const out = trimMonitorTimeUs(full.startFrame, 30, 0, { boundary: "endFrame", frame: shorter.endFrame });
  expect(usToFrame(out!, 30) + full.startFrame).toBe(shorter.endFrame - 1);
});
