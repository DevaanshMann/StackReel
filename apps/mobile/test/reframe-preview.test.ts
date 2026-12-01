import { frameToUs, usToFrame } from "@stackreel/core";
import { describe, expect, it } from "vitest";
import { getReframePreviewCueUs } from "../src/reframe-preview";
import { createTemplateClip, createTemplateSource, getVideoSlots, mobileTemplates } from "../src/template-editor";

describe("reframe preview cue", () => {
  const template = mobileTemplates[0]!;
  // Each file starts at an offset. The first shot holds its last frame during the dissolve.
  const clips = Object.fromEntries(
    getVideoSlots(template).map((slot) => [
      slot.id,
      createTemplateClip(slot, `file:///${slot.id}.mov`, slot.label, {
        width: 720,
        height: 1280,
        startUs: frameToUs(31, 30),
        durationUs: slot.minDurationUs,
      }),
    ]),
  );
  const source = createTemplateSource(template, clips);
  function previewFrame(slotId: string, reelCueUs: number) {
    return usToFrame(getReframePreviewCueUs(source, slotId, reelCueUs, clips[slotId]!.trimInUs), 30);
  }

  it("opens the selected side of a dissolve and holds the last retained output frame", () => {
    expect(previewFrame("before", 3_600_000)).toBe(104);
    expect(previewFrame("after", 3_500_000)).toBe(0);
    expect(previewFrame("after", 3_600_000)).toBe(3);
  });

  it("keeps every trimmed frame of the second shot through the exclusive reel end", () => {
    for (let frame = 105; frame < 240; frame++) {
      expect(previewFrame("after", frameToUs(frame, 30))).toBe(frame - 105);
    }
    expect(previewFrame("after", template.durationUs)).toBe(134);
  });

  it("maps a repeated slot from the current occurrence's start, rate and loop boundary", () => {
    const first = {
      kind: "video",
      slotId: "shot",
      startUs: 0,
      endUs: 1_000_000,
      itemIndex: 0,
      z: 0,
      opacity: 1,
      source: { assetUri: "video", sourceStartUs: 1_000_000, sourceEndUs: 2_000_000, rate: 1, afterEnd: "hold" },
    };
    const repeat = {
      ...first,
      itemIndex: 1,
      startUs: 800_000,
      endUs: 3_000_000,
      source: { ...first.source, sourceStartUs: 1_500_000, sourceEndUs: 2_500_000, rate: 2, afterEnd: "loop" },
    };
    const repeated = JSON.stringify({
      plan: { durationUs: 3_000_000, canvas: { fps: 30 }, layers: [first, repeat] },
      assets: { video: "file:///shared.mov" },
    });
    const frameAt = (cueUs: number) => usToFrame(getReframePreviewCueUs(repeated, "shot", cueUs, 1_000_000), 30);
    expect(frameAt(600_000)).toBe(18);
    expect(frameAt(860_000)).toBe(17);
    expect(frameAt(1_300_000)).toBe(15);
    expect(frameAt(2_000_000)).toBe(27);
  });

  it("opens at the trim start if the cue or selected footage is unavailable", () => {
    expect(getReframePreviewCueUs(source, "before", NaN, 0)).toBe(0);
    expect(getReframePreviewCueUs(source, "before", 6_000_000, 0)).toBe(0);
    for (const missing of [null, "{}", "broken", JSON.stringify({ ...JSON.parse(source!), assets: {} })]) {
      expect(getReframePreviewCueUs(missing, "before", 2_000_000, 0)).toBe(0);
    }
  });
});
