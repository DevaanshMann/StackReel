import { checkPlanInvariants, frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { validate } from "@stackreel/template-schema";
import { expect, it } from "vitest";
import { footageTemplate } from "../src/footage-reel";
import type { FootageShot } from "../src/footage-reel";
import { createTemplatePreviewSource, createTemplateSource } from "../src/template-editor";
import type { TemplateClip } from "../src/template-editor";

const time = (frame: number) => frameToUs(frame, 30);
const shots = [
  { id: "shot-1", frames: 61, speed: 2 },
  { id: "shot-2", frames: 23, speed: 0.5, transition: { type: "crossfade", frames: 7 } },
  { id: "shot-3", frames: 44, speed: 1.5, transition: { type: "slide", direction: "up", frames: 9 } },
] as const;

function mediaFor({ id, frames }: FootageShot, start: number): TemplateClip {
  return {
    uri: "file:///garden.mp4",
    name: "Garden",
    sourceStartUs: 0,
    sourceEndUs: time(300),
    trimInUs: time(start),
    trimOutUs: time(start + frames),
    width: 1080,
    height: 1920,
    volumePercent: id === "shot-2" ? 50 : 100,
  };
}
const clips = {
  "shot-1": mediaFor(shots[0], 5),
  "shot-2": mediaFor(shots[1], 101),
  "shot-3": mediaFor(shots[2], 121),
};

function readPlan(source: string | null) {
  expect(source).not.toBeNull();
  const { plan }: { plan: RenderPlan } = JSON.parse(source!);
  expect(checkPlanInvariants(plan)).toEqual([]);
  expect(plan.warnings).toEqual([]);
  return plan;
}

it.each([720, 1080] as const)("retimes entire trims and crossfades only their original audio at %ip", (resolution) => {
  const template = footageTemplate(shots, resolution);
  expect(validate(template).ok).toBe(true);
  const music = { uri: "file:///audio.wav", name: "Audio", sourceStartUs: 0, sourceEndUs: time(300) };
  const output = createTemplateSource(template, clips, {}, music);
  expect(createTemplatePreviewSource(template, clips, {}, music)).toBe(output);
  const plan = readPlan(output);
  expect(plan.durationUs).toBe(time(90));
  expect(plan.transitions).toMatchObject([
    { type: "crossfade", startUs: time(24), endUs: time(31) },
    { type: "slide", direction: "up", startUs: time(61), endUs: time(70) },
  ]);
  const video = plan.layers.filter((layer) => layer.kind === "video");
  expect(video.map((layer) => [layer.startUs, layer.endUs])).toEqual([
    [0, time(31)],
    [time(24), time(70)],
    [time(61), time(90)],
  ]);
  for (const layer of video) {
    const clip = clips[layer.slotId as keyof typeof clips];
    const { trimInUs, trimOutUs } = clip;
    expect(layer.source).toMatchObject({
      sourceStartUs: trimInUs,
      sourceEndUs: trimOutUs,
      rate: (trimOutUs - trimInUs) / (layer.endUs - layer.startUs),
      fitMode: "trim",
    });
    expect(layer).toMatchObject({ fadeInUs: 0, fadeOutUs: 0 });
    expect(plan.audio.find((entry) => entry.id === layer.id)).toMatchObject({
      startUs: layer.startUs,
      endUs: layer.endUs,
      source: layer.source,
    });
  }
  const dissolve = time(31) - time(24);
  const slide = time(70) - time(61);
  expect(plan.audio.filter((entry) => entry.kind === "video")).toMatchObject([
    { fadeInUs: 0, fadeOutUs: dissolve },
    { fadeInUs: dissolve, fadeOutUs: slide, gainDb: 20 * Math.log10(0.5) },
    { fadeInUs: slide, fadeOutUs: 0 },
  ]);
  expect(plan.audio.find((entry) => entry.kind === "music")).toMatchObject({
    fadeInUs: 0,
    fadeOutUs: 0,
    source: { rate: 1, sourceEndUs: time(90) },
  });
});

it("leaves a rough cut gap at a missing clip instead of transitioning into an unavailable source", () => {
  const template = footageTemplate(shots);
  const partial = { "shot-1": clips["shot-1"], "shot-3": clips["shot-3"] };
  expect(createTemplateSource(template, partial)).toBeNull();
  const plan = readPlan(createTemplatePreviewSource(template, partial));
  expect(plan.transitions).toEqual([]);
  expect(plan.audio).toMatchObject([
    { startUs: 0, endUs: time(24), fadeOutUs: 0 },
    { startUs: time(61), endUs: time(90), fadeInUs: 0 },
  ]);
  expect(plan.layers.filter((layer) => layer.kind === "video")).toMatchObject([
    { startUs: 0, endUs: time(24), source: { sourceStartUs: time(5), sourceEndUs: time(52) } },
    { startUs: time(61), endUs: time(90), source: { sourceStartUs: time(121), sourceEndUs: time(165) } },
  ]);
});

it.each([0.5, 0.75, 1, 1.25, 1.5, 2] as const)("keeps the last selected frame in the source window at %d×", (speed) => {
  for (const frames of [1, 2, 3, 7, 13, 59, 61]) {
    const shot = { id: "shot-1", frames, speed };
    const template = footageTemplate([shot]);
    const clip = mediaFor(shot, 7);
    const plan = readPlan(createTemplateSource(template, { [shot.id]: clip }));
    expect(plan.durationUs).toBe(time(Math.max(1, Math.round(frames / speed))));
    const video = plan.layers.find((layer) => layer.kind === "video")!;
    expect(video.source).toMatchObject({
      sourceStartUs: clip.trimInUs,
      sourceEndUs: clip.trimOutUs,
      rate: (clip.trimOutUs - clip.trimInUs) / plan.durationUs,
      fitMode: "trim",
    });
    expect(plan.audio[0]!.source).toEqual(video.source);
  }
});
