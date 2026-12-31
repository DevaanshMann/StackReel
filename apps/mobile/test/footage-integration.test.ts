import { frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { expect, it, vi } from "vitest";
import { applyFootageCaptions } from "../src/footage-captions";
import {
  footageFamily,
  footageTemplate,
  mapFootagePlayhead,
  readFootageShots,
  replaceFootageMedia,
  updateFootageLengths,
} from "../src/footage-reel";
import type { FootageShot } from "../src/footage-reel";
import { footageTimeline } from "../src/footage-timing";
import { createDraftSource, createFootagePlaybackPreview } from "../src/template-drafts";
import { getTemplateTextFields } from "../src/template-editor";

vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

const time = (frame: number) => frameToUs(frame, 30);
function video(start: number, length: number) {
  return {
    name: "garden.mp4",
    uri: "file:///garden.mp4",
    width: 1080,
    height: 1920,
    sourceStartUs: 0,
    sourceEndUs: time(600),
    trimInUs: time(start),
    trimOutUs: time(start + length),
  };
}
const lead: FootageShot = { id: "shot-1", frames: 90 };
const incoming: FootageShot = { id: "shot-2", frames: 60, speed: 0.5, transition: { type: "crossfade", frames: 12 } };
const shots = [lead, incoming];
const reel = {
  footageShots: shots,
  clips: { "shot-1": video(0, 90), "shot-2": video(300, 60) },
  textOverrides: {},
  music: null,
};

it("keeps both cues on a replacement with a different track start and clips the second to the new video", () => {
  const edit = applyFootageCaptions(reel, footageTimeline(shots)[1]!, {
    captions: [
      { startFrame: 0, endFrame: 15, position: "center", text: "One" },
      { startFrame: 20, endFrame: 60, position: "top", text: "Two" },
      { startFrame: 70, endFrame: 90, position: "bottom", text: "Beyond" },
    ],
  });
  const imported = { "shot-2": { ...video(9, 15), uri: "file:///new.mov" } };
  const updated = updateFootageLengths(replaceFootageMedia(edit.footageShots, imported), imported);
  expect(updated[0]).toEqual(lead);
  expect(updated[1]).toMatchObject({
    ...incoming,
    frames: 15,
    captionTrack: {
      originFrame: 9,
      cues: [
        { startFrame: 9, endFrame: 16.5, text: "One" },
        { startFrame: 19, endFrame: 24, text: "Two" },
      ],
    },
  });
  const template = footageTemplate(updated);
  const fields = getTemplateTextFields(template);
  expect(fields.map((field) => field.label)).toEqual(["Clip 1 caption", "Clip 2 caption 1", "Clip 2 caption 2"]);
  const draft = { ...reel, footageShots: updated, clips: { ...reel.clips, ...imported } };
  const output = createDraftSource(footageFamily, draft);
  expect(createFootagePlaybackPreview(draft, updated)).toBe(output);
  const { plan }: { plan: RenderPlan } = JSON.parse(output!);
  expect(plan.layers.filter((layer) => layer.kind === "text" && layer.text)).toMatchObject([
    { startUs: time(78), endUs: time(93), text: "One" },
    { startUs: time(98), endUs: time(108), text: "Two" },
  ]);
});

it("plays provisional slow motion with a clamped music start and leaves the saved start untouched", () => {
  const music = {
    name: "music.wav",
    uri: "file:///music.wav",
    sourceStartUs: 0,
    sourceEndUs: time(225),
    startFrame: 45,
  };
  const draft = { ...reel, music, footageShots: [lead, { ...incoming, speed: 1 as const }] };
  const { plan }: { plan: RenderPlan } = JSON.parse(createFootagePlaybackPreview(draft, shots));
  expect(plan.durationUs).toBe(time(198));
  expect(plan.audio.find((audio) => audio.kind === "music")?.source.sourceStartUs).toBe(time(27));
  expect(draft.music.startFrame).toBe(45);
  expect(draft.footageShots[1]?.speed).toBe(1);
});

it("preserves the second repeated picture across trim and transitions and rejects corrupt saved playback controls", () => {
  const after = {
    footageShots: [lead, { ...incoming, frames: 58, transition: { type: "slide" as const, frames: 9 } }],
    clips: { ...reel.clips, "shot-2": video(302, 58) },
  };
  expect(mapFootagePlayhead(reel, after, time(78 + 11))).toBe(time(81 + 7));
  expect(mapFootagePlayhead(after, reel, time(81 + 7))).toBe(time(78 + 11));
  expect(readFootageShots(shots)).toEqual(shots);
  expect(() => readFootageShots([{ ...lead, speed: 0 }])).toThrow(/speed/);
  expect(() => readFootageShots([{ ...incoming, transition: { type: "wipe", frames: 5 } }])).toThrow(/transition/);
  expect(() => readFootageShots([{ ...incoming, captionTrack: { originFrame: 0, cues: [{}] } }])).toThrow(/caption/);
});
