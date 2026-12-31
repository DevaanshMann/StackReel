import { checkPlanInvariants, frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { validate } from "@stackreel/template-schema";
import { expect, it } from "vitest";
import type { SingleClipResolution } from "../src/clip-source";
import { footageTemplate } from "../src/footage-reel";
import { createShotMonitor } from "../src/template-shot-preview";
import {
  createTemplateClip,
  createTemplatePreviewSource,
  createTemplateSource,
  getVideoSlots,
} from "../src/template-editor";

const shots = [
  { id: "shot-3", frames: 31 },
  { id: "shot-1", frames: 59 },
];
const clips = Object.fromEntries(
  getVideoSlots(footageTemplate(shots)).map((slot, index) => [
    slot.id,
    createTemplateClip(slot, `file:///${slot.id}.mp4`, `${slot.id}.mp4`, {
      width: 1920,
      height: 1080,
      startUs: 0,
      durationUs: frameToUs(shots[index]!.frames, 30),
    }),
  ]),
);
const words = { "caption-shot-3/0": "Grind", "caption-shot-1/0": "Pour" };

function render(resolution?: SingleClipResolution) {
  const template = footageTemplate(shots, resolution);
  expect(validate(template).ok).toBe(true);
  const output = createTemplateSource(template, clips, words);
  expect(output).not.toBeNull();
  expect(createTemplatePreviewSource(template, clips, words)).toBe(output);
  const { plan }: { plan: RenderPlan } = JSON.parse(output!);
  expect(checkPlanInvariants(plan)).toEqual([]);
  return { output, plan };
}

it("keeps the default footage source identical to explicit 720p", () => {
  const original = render();
  expect(render(720).output).toBe(original.output);
  expect(original.plan.canvas).toMatchObject({ width: 720, height: 1280, fps: 30 });
  expect(original.plan.layers.find((layer) => layer.kind === "text")).toMatchObject({
    style: { sizePx: 40, stroke: { widthPx: 2.7 } },
    placement: { xPx: 360, yPx: 1024 },
  });
});

it("scales both captions and their outlines at 1080p while preserving the cut, framing and audio", () => {
  const original = render(720);
  const { output, plan } = render(1080);
  expect(output).not.toBe(original.output);
  expect(plan.canvas).toMatchObject({ width: 1080, height: 1920, fps: 30 });
  expect(plan.durationUs).toBe(original.plan.durationUs);
  expect(plan.audio).toEqual(original.plan.audio);
  const captions = plan.layers.filter((layer) => layer.kind === "text");
  expect(captions.map((cue) => cue.text)).toEqual(["Grind", "Pour"]);
  for (const cue of captions) {
    expect(cue.style.sizePx).toBe(60);
    expect(cue.style.stroke?.widthPx).toBeCloseTo(4.05);
    expect(cue.placement).toMatchObject({ anchor: "bottom", xPx: 540, yPx: 1536 });
  }
  for (const [index, layer] of plan.layers.entries()) {
    const before = original.plan.layers[index]!;
    expect(layer).toMatchObject({ id: before.id, startUs: before.startUs, endUs: before.endUs });
    if (layer.kind === "video" && before.kind === "video") {
      expect(layer.source).toEqual(before.source);
      expect(layer.cropPx).toEqual(before.cropPx);
    }
  }
});

it.each([720, 1080] as const)("keeps per-shot Fit independent of saved Fill crops at %ip", (resolution) => {
  const first = shots[0]!;
  const edited = { ...clips[first.id]!, reframe: { zoom: 2, x: 0.8, y: 0.4 } };
  const withCrop = { ...clips, [first.id]: edited };
  const fit = footageTemplate([{ ...first, fit: "contain" }, shots[1]!], resolution);
  const fill = footageTemplate(shots, resolution);
  expect(validate(fit).ok).toBe(true);
  expect(createTemplateSource(fit, withCrop)).toEqual(createTemplateSource(fit, clips));
  expect(createTemplateSource(fill, withCrop)).not.toEqual(createTemplateSource(fill, clips));
  const { plan }: { plan: RenderPlan } = JSON.parse(createTemplatePreviewSource(fit, withCrop)!);
  const video = plan.layers.filter((layer) => layer.kind === "video");
  expect(video.map((layer) => layer.fit)).toEqual(["contain", "cover"]);
  const media = { width: edited.width, height: edited.height, startUs: 0, durationUs: edited.trimOutUs };
  const monitor = createShotMonitor(fit, first.id, edited, media, 0, null, 0);
  expect(JSON.parse(monitor).plan.layers[0]).toMatchObject({ fit: "contain", cropPx: video[0]!.cropPx });
});

it("rejects unsupported output sizes", () => {
  expect(() => footageTemplate(shots, 480 as SingleClipResolution)).toThrow(/resolution/);
});
