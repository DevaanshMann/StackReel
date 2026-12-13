import type { RenderPlan, VideoLayer } from "@stackreel/core";
import { frameToUs } from "@stackreel/core";
import { describe, expect, it } from "vitest";
import { getReframePreviewCueUs } from "../src/reframe-preview";
import {
  createTemplateClip,
  createTemplatePreviewSource,
  getTemplateTextFields,
  getVideoSlots,
  mobileTemplates,
  setTemplateClipReframe,
  setTemplateClipTrim,
} from "../src/template-editor";
import { createShotMonitor, trimPlayheadFrame } from "../src/template-shot-preview";
import { trimMonitorTimeUs } from "../src/trim-filmstrip";

const template = mobileTemplates.find((item) => item.id === "before-after")!;
const after = getVideoSlots(template).find((slot) => slot.id === "after")!;
const fps = template.canvas.fps;
const media = { width: 1920, height: 1080, startUs: frameToUs(17, fps), durationUs: 12_000_000 };
const clip = setTemplateClipReframe(
  createTemplateClip(after, "file:///landscape.mov", "Landscape", media),
  template.canvas,
  { zoom: 2, x: 0.8, y: 0.1 },
);
const caption = getTemplateTextFields(template).find((field) => field.label === "Caption")!;
const overrides = { [caption.id]: "Balcony in bloom" };
const reel = createTemplatePreviewSource(template, { after: clip }, overrides)!;
const cueUs = 5_000_000;
function plan(source: string) {
  return (JSON.parse(source) as { plan: RenderPlan }).plan;
}
function picture(source: string) {
  return plan(source).layers.find((layer): layer is VideoLayer => layer.kind === "video")!;
}

describe("shot inspector preview", () => {
  it("keeps a single After monitor cued to the retained frame across nudges and a drag release", () => {
    const monitor = createShotMonitor(template, after.id, clip, media, 0, reel, cueUs);
    expect(monitor).not.toBeNull();
    const origin = 17;
    for (const startFrame of [origin, origin + 1, origin + 2, 67, origin]) {
      const trimmed = setTemplateClipTrim(after, clip, startFrame);
      const cut = createTemplatePreviewSource(template, { after: trimmed }, overrides)!;
      expect(createShotMonitor(template, after.id, trimmed, media, 0, cut, cueUs)).toBe(monitor);
      const offset = getReframePreviewCueUs(cut, after.id, cueUs, trimmed.trimInUs);
      const parkedFrame = trimPlayheadFrame(startFrame, 135, offset, fps);
      const time = trimMonitorTimeUs(origin, fps, 0, null, parkedFrame);
      const drag = { boundary: "startFrame" as const, frame: parkedFrame };
      expect(trimMonitorTimeUs(origin, fps, 0, drag, origin)).toBe(time);
      // After begins at 3.5 s, so the inspected five-second picture is 45 frames into the cut.
      expect(time).toBeGreaterThan(frameToUs(startFrame - origin + 45, fps));
      expect(time).toBeLessThan(frameToUs(startFrame - origin + 46, fps));
    }
  });

  it("matches the composed crop, fit, canvas and visible wording across full-source drag frames", () => {
    const monitor = createShotMonitor(template, after.id, clip, media, 0, reel, cueUs)!;
    for (const source of [monitor, createShotMonitor(template, after.id, clip, media, -10, null, cueUs)]) {
      const actual = picture(source);
      expect(actual.transform).toEqual(picture(reel).transform);
      expect(actual.cropPx).toEqual(picture(reel).cropPx);
      expect(actual.fit).toBe("cover");
      expect(plan(source).canvas).toEqual(plan(reel).canvas);
    }
    const texts = plan(monitor).layers.filter((layer) => layer.kind === "text");
    expect(texts.map((layer) => layer.text)).toEqual(["AFTER", "Balcony in bloom"]);
    for (const text of texts) {
      expect(text.startUs).toBe(0);
      expect(text.endUs).toBe(plan(monitor).durationUs);
      expect(text.animation.in).toBe("none");
    }
  });

  it("seeks to the mapped playhead inside each new trim, including after an inspector scrub", () => {
    for (const inspected of [5_000_000, 5_900_000, template.durationUs]) {
      const delta = getReframePreviewCueUs(reel, after.id, inspected, clip.trimInUs);
      const startFrame = 44;
      const updated = setTemplateClipTrim(after, clip, startFrame);
      const changed = createTemplatePreviewSource(template, { after: updated }, overrides);
      const newDelta = getReframePreviewCueUs(changed, after.id, inspected, updated.trimInUs);
      const frames = 135;
      expect(trimPlayheadFrame(startFrame, frames, delta, fps)).toBe(
        trimPlayheadFrame(startFrame, frames, newDelta, fps),
      );
      if (inspected === 5_000_000) expect(trimPlayheadFrame(startFrame, frames, delta, fps)).toBe(89);
      if (inspected === 5_900_000) expect(trimPlayheadFrame(startFrame, frames, delta, fps)).toBe(116);
      if (inspected === template.durationUs) expect(trimPlayheadFrame(startFrame, frames, delta, fps)).toBe(178);
    }
    expect(createShotMonitor(template, after.id, clip, media, 0, reel, 1_000_000)).toBeNull();
  });
});
