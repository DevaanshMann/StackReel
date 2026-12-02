import { describe, expect, it } from "vitest";
import type { PreviewCaption } from "../src/preview-captions";
import { captionFrame, captionTarget, captionsAtTime, getPreviewCaptionLayers } from "../src/preview-captions";
import {
  createTemplateClip,
  createTemplateSource,
  getTemplateTextFields,
  getVideoSlots,
  mobileTemplates,
} from "../src/template-editor";

describe("editable layers on the preview", () => {
  const template = mobileTemplates.find(({ id }) => id === "before-after")!;
  const clips = Object.fromEntries(
    getVideoSlots(template).map((slot) => [
      slot.id,
      createTemplateClip(slot, `file:///${slot.id}.mov`, slot.label, {
        width: 720,
        height: 1280,
        startUs: 0,
        durationUs: slot.minDurationUs,
      }),
    ]),
  );
  const fieldIds = getTemplateTextFields(template).map(({ id }) => id);

  const bounds = Object.fromEntries(fieldIds.map((id) => [id, { width: 320, height: 100 }]));
  const source = createTemplateSource(template, clips, { "labels/2": "Three pots, one summer" })!;
  const layers = getPreviewCaptionLayers(source, fieldIds);
  const label = layers[0]!;
  function captionAt(timeUs: number, ids = fieldIds, editSource = source) {
    return captionsAtTime(getPreviewCaptionLayers(editSource, ids), timeUs, bounds, template.canvas);
  }

  it("opens the bottom caption while the after label is also visible at 0:05", () => {
    const visible = captionAt(5_000_000);
    expect(visible.map(({ layer }) => layer.text)).toEqual(["AFTER", "Three pots, one summer"]);
    expect(visible.at(-1)?.layer.id).toBe("labels/2");
    expect(visible.at(-1)?.target).toMatchObject({ x: 380, y: 1397.6, width: 320, height: 100 });
    expect(captionAt(7_800_000).map(({ layer }) => layer.text)).toEqual(["AFTER"]);
    expect(captionAt(5_000_000, ["labels/1"])).toHaveLength(1);
  });

  it("keeps a cleared, invisible or unavailable caption off the footage", () => {
    const clearedSource = createTemplateSource(template, clips, { "labels/2": "" })!;
    expect(captionAt(5_000_000, fieldIds, clearedSource).map(({ layer }) => layer.text)).toEqual(["AFTER"]);
    expect(captionAt(4_000_000).map(({ layer }) => layer.text)).toEqual(["AFTER"]);
    expect(getPreviewCaptionLayers("unavailable", fieldIds)).toEqual([]);
  });

  it("moves a wrapped or rotated label from its authored anchor using the measured block", () => {
    const first = { ...label, placement: { ...label.placement, xPx: 80, yPx: 0 } };
    const block = { width: 120, height: 84 };
    expect(captionTarget(first, first.startUs, block, template.canvas)).toBeNull();
    expect(
      captionTarget(first, first.startUs + first.animation.inDurationUs / 2, block, template.canvas),
    ).toMatchObject({ x: 80, y: -42, width: 120, height: 84 });
    const rotated = { ...first, placement: { ...first.placement, rotationDeg: 90 } };
    expect(captionTarget(rotated, first.startUs, block, template.canvas)).toMatchObject({ rotationDeg: 90 });
  });

  it("uses the native scale, pop, bounce and fade curves and waits for the first revealed character", () => {
    function anim(name: PreviewCaption["animation"]["in"]): PreviewCaption {
      const { background: _background, ...style } = label.style;
      return {
        ...label,
        style,
        animation: {
          in: name,
          inDurationUs: 100_000,
          out: "fade",
          outDurationUs: 100_000,
        },
      };
    }
    const middle = label.startUs + 50_000;
    expect(captionFrame(anim("scale"), middle)?.scale).toBe(0.5);
    expect(captionFrame(anim("pop"), middle)?.scale).toBeCloseTo(1.0875);
    expect(captionFrame(anim("bounce"), middle)?.scale).toBeCloseTo(0.765625);
    expect(captionFrame(anim("fade"), label.endUs - 25_000)?.opacity).toBe(0.25);
    expect(captionFrame(anim("typewriter"), label.startUs + 1)).toBeNull();
    expect(captionFrame(anim("typewriter"), middle)).toBeTruthy();
  });
});
