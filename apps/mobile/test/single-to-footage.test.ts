import { checkPlanInvariants, frameToUs, rangeContains, usToFrame } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { validate } from "@stackreel/template-schema";
import { expect, it, vi } from "vitest";
import { footageTemplate, readFootageShots } from "../src/footage-reel";
import { createSingleClipSource } from "../src/single-clip-draft";
import type { SingleClip } from "../src/single-clip-draft";
import { singleFootagePrefix } from "../src/single-to-footage";
import { createTemplatePreviewSource, createTemplateSource } from "../src/template-editor";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));

const copy = "file:///reel/pour.mov";
const time = (frame: number) => frameToUs(frame, 30);
const range = (startFrame: number, endFrame: number) => ({ startFrame, endFrame });

function take(edits: Partial<SingleClip>): SingleClip {
  const clip = {
    draftId: "original",
    name: "Pour.mov",
    uri: "file:///single/pour.mov",
    media: { width: 1920, height: 1080, startUs: 410_000, durationUs: 8_000_000 },
    selection: range(24, 48),
    fit: "cover",
    volumePercent: 40,
    reframe: { zoom: 2, x: 0.25, y: 0.75 },
    exportResolution: 1080,
    ...edits,
  } as const;
  return { ...clip, source: createSingleClipSource(clip) };
}

function frameAt(plan: RenderPlan, frame: number) {
  const visible = plan.layers.filter((layer) => rangeContains(layer, time(frame)));
  const video = visible.find((layer) => layer.kind === "video")!;
  const captions = visible
    .filter((layer) => layer.kind === "text")
    .filter((layer) => layer.text)
    .map(({ text, style, placement }) => ({ text, style, placement }));
  const sourceFrame = usToFrame(video.source.sourceStartUs, 30) + frame - usToFrame(video.startUs, 30);
  const { fit, cropPx, transform } = video;
  const audio = plan.audio.find((entry) => rangeContains(entry, time(frame)))!;
  return { sourceFrame, fit, cropPx, transform, captions, gainDb: audio.gainDb };
}

function checkConversion(clip: SingleClip) {
  const saved = structuredClone(clip);
  const { footageShots, clips, textOverrides } = singleFootagePrefix(clip, copy);
  expect(clip).toEqual(saved);
  expect(readFootageShots(footageShots)).toEqual(footageShots);
  for (const resolution of [720, 1080] as const) {
    const template = footageTemplate(footageShots, resolution);
    expect(validate(template).ok).toBe(true);
    const output = createTemplateSource(template, clips, textOverrides)!;
    expect(createTemplatePreviewSource(template, clips, textOverrides)).toBe(output);
    const { plan, assets }: { plan: RenderPlan; assets: Record<string, string> } = JSON.parse(output);
    expect(checkPlanInvariants(plan)).toEqual([]);
    expect(new Set(Object.values(assets))).toEqual(new Set([copy]));
    const original: RenderPlan = JSON.parse(createSingleClipSource(clip, resolution)).plan;
    expect(plan.durationUs).toBe(original.durationUs);
    for (let frame = 0; frame < usToFrame(plan.durationUs, 30); frame++) {
      expect(frameAt(plan, frame)).toEqual(frameAt(original, frame));
    }
    const video = plan.layers.filter((layer) => layer.kind === "video");
    expect(plan.audio).toMatchObject(video.map(({ startUs, endUs, source }) => ({ startUs, endUs, source })));
  }
  return { footageShots, clips, textOverrides };
}

it("turns only the visible cut and caption edges into editable shots of the same copied take", () => {
  const clip = take({
    cuts: [range(17, 21), range(31, 35), range(39, 49), range(58, 62)],
    captions: [
      { ...range(13, 15), text: "Hidden", position: "top" },
      { ...range(22, 28), text: "Pour", position: "top" },
      { ...range(28, 29), text: "Now", position: "center" },
      { ...range(31, 44), text: "Wait", position: "bottom" },
      { ...range(47, 50), text: "Serve", position: "top" },
      { ...range(52, 59), text: "Hidden", position: "bottom" },
    ],
  });
  const { footageShots, clips, textOverrides } = checkConversion(clip);
  expect(footageShots.map((shot) => shot.frames)).toEqual([3, 1, 1, 2, 9, 4, 3, 1]);
  expect(textOverrides).toEqual({
    "caption-shot-1/0": "Pour",
    "caption-shot-2/0": "Pour",
    "caption-shot-3/0": "Now",
    "caption-shot-5/0": "Wait",
    "caption-shot-6/0": "Wait",
    "caption-shot-8/0": "Serve",
  });
  expect(clips["shot-1"]).toMatchObject({
    name: clip.name,
    sourceStartUs: 410_000,
    sourceEndUs: 8_410_000,
    trimInUs: time(28),
    trimOutUs: time(31),
    reframe: clip.reframe,
  });
  expect(clips["shot-2"]).toMatchObject({ trimInUs: time(35), trimOutUs: time(36) });
});

it("retains a whole-take caption, muted sound and dormant framing in Fit across a cut", () => {
  const clip = take({ fit: "contain", volumePercent: 0, caption: "Serve hot", cuts: [range(27, 33)] });
  const { clips, textOverrides } = checkConversion(clip);
  expect(textOverrides).toEqual({ "caption-shot-1/0": "Serve hot", "caption-shot-2/0": "Serve hot" });
  expect(clips["shot-2"]?.reframe).toEqual(clip.reframe);
});

it("keeps one uncaptioned frame selected after a leading cut on a track with a negative start", () => {
  const clip = take({
    media: { width: 720, height: 1280, startUs: -1_000, durationUs: 3_000_000 },
    selection: range(0, 1),
    cuts: [range(0, 4)],
    reframe: undefined,
    volumePercent: 100,
  });
  const { clips, textOverrides } = checkConversion(clip);
  expect(clips["shot-1"]).toMatchObject({ sourceStartUs: -1_000, trimInUs: time(4), trimOutUs: time(5) });
  expect(textOverrides).toEqual({});
});
