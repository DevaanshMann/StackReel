import { describe, expect, it } from "vitest";
import { canvas } from "../src/clip-source";
import { singleClipCaptionLayer } from "../src/single-clip-caption";
import type { PreviewCaption } from "../src/preview-captions";
import {
  captionFrame,
  captionTarget,
  captionsAtTime,
  captionTouchTargets,
  getPreviewCaptionLayers,
} from "../src/preview-captions";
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
  it("targets only the active single-clip caption, including after a gap", () => {
    const first = singleClipCaptionLayer("Hook", canvas, 2_000_000);
    const last = { ...first, id: "caption/1", itemIndex: 1, startUs: 6_000_000, endUs: 8_000_000, text: "Reveal" };
    const plan = JSON.stringify({ plan: { layers: [first, label, last] } });
    const captions = getPreviewCaptionLayers(plan);
    const block = { width: 300, height: 90 };
    const at = (timeUs: number) =>
      captionsAtTime(captions, timeUs, { [first.id]: block, [last.id]: block }, canvas).map(({ layer }) => layer.text);
    expect(captions.map(({ id }) => id)).toEqual(["caption/0", "caption/1"]);
    expect(at(1_999_999)).toEqual(["Hook"]);
    expect(at(2_000_000)).toEqual([]);
    expect(at(6_000_000)).toEqual(["Reveal"]);
    expect(at(8_000_000)).toEqual([]);
    expect(getPreviewCaptionLayers(plan, [])).toEqual([]);
  });

  function captionAt(timeUs: number, ids = fieldIds, editSource = source) {
    return captionsAtTime(getPreviewCaptionLayers(editSource, ids), timeUs, bounds, template.canvas);
  }

  it("opens the bottom caption while the after label is also visible at 0:05", () => {
    const visible = captionAt(5_000_000);
    expect(visible.map(({ layer }) => layer.text)).toEqual(["AFTER", "Three pots, one summer"]);
    expect(visible.at(-1)?.layer.id).toBe("labels/2");
    expect(visible.at(-1)?.target).toMatchObject({ x: 380, width: 320, height: 100 });
    expect(visible.at(-1)?.target.y).toBeCloseTo(1397.6);
    expect(captionAt(7_800_000).map(({ layer }) => layer.text)).toEqual(["AFTER"]);
    expect(captionAt(5_000_000, ["labels/1"])).toHaveLength(1);
  });

  it("gives the lower caption a 44-point target centered on its visible text at 0:05", () => {
    const visible = captionAt(5_000_000);
    const scale = 0.2;
    const painted = visible.at(-1)!.target;
    const { target } = captionTouchTargets(visible, scale).at(-1)!;
    expect(target.height * scale).toBe(44);
    expect(target.width).toBe(painted.width);
    expect(target.y + target.height / 2).toBeCloseTo(painted.y + painted.height / 2);
    expect(target.regions).toEqual([{ x: 0, y: 0, width: target.width, height: target.height }]);
    expect(captionTouchTargets(visible, 0.5).at(-1)!.target).toBe(painted);
  });

  it("centers a short rotated label without taking taps from an adjacent caption", () => {
    const rotated = { ...label, placement: { anchor: "top-left" as const, xPx: 200, yPx: 200, rotationDeg: 90 } };
    const neighbor = { ...label, id: "other", placement: { ...rotated.placement, xPx: 180 } };
    const block = { width: 20, height: 10 };
    const visible = captionsAtTime(
      [rotated, neighbor],
      label.startUs + label.animation.inDurationUs,
      { [label.id]: block, other: block },
      template.canvas,
    );
    const padded = captionTouchTargets(visible.slice(0, 1), 1)[0]!.target;
    expect(padded).toMatchObject({ x: 173, y: 188, width: 44, height: 44, rotationDeg: 90 });
    expect(captionTouchTargets(visible, 1)).toEqual(visible);
  });

  it("pads only above and below a fully revealed wrapped caption, leaving the shorter line's ends free", () => {
    const caption: PreviewCaption = {
      ...layers.at(-1)!,
      text: "abcd",
      characterCount: 4,
      animation: { in: "typewriter", inDurationUs: 100_000, out: "none", outDurationUs: 0 },
    };
    const block = {
      width: 320,
      height: 128,
      lines: [
        { x: 0, y: 0, width: 320, height: 64, text: "ab", advances: [160, 320] },
        { x: 80, y: 64, width: 160, height: 64, text: "cd", advances: [80, 160] },
      ],
    };
    const at = (elapsed: number) =>
      captionsAtTime([caption], caption.startUs + elapsed, { [caption.id]: block }, template.canvas);
    const typing = at(75_000);
    expect(captionTouchTargets(typing, 0.25)).toEqual(typing);
    const visible = at(100_000);
    const { target } = captionTouchTargets(visible, 0.25)[0]!;
    expect(target.height * 0.25).toBe(44);
    expect(target.y).toBeCloseTo(visible[0]!.target.y - 24);
    expect(target.regions).toEqual([
      { x: 0, y: 0, width: 320, height: 88 },
      { x: 80, y: 88, width: 160, height: 88 },
    ]);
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

  it("limits a Top 5 Countdown name to its visible text inside the transparent 112-pixel inset", () => {
    const countdown = mobileTemplates.find(({ id }) => id === "top-5-countdown")!;
    const names = getTemplateTextFields(countdown).map(({ id }) => id);
    const footage = Object.fromEntries(
      getVideoSlots(countdown).map((slot) => [
        slot.id,
        createTemplateClip(slot, `file:///${slot.id}.mov`, slot.label, {
          width: 720,
          height: 1280,
          startUs: 0,
          durationUs: slot.minDurationUs,
        }),
      ]),
    );
    const name = getPreviewCaptionLayers(createTemplateSource(countdown, footage)!, names).find(
      (layer) => layer.text === "Sintra",
    )!;
    expect(name.style.background).toMatchObject({ color: "#00000000", paddingPx: 112 });
    const bounds = { width: 424, height: 300, lines: [{ x: 112, y: 112, width: 200, height: 76, text: "Sintra" }] };
    const visible = (cueUs: number) => captionsAtTime([name], cueUs, { [name.id]: bounds }, countdown.canvas);
    expect(visible(2_500_000)).toHaveLength(0);
    expect(visible(name.startUs + name.animation.inDurationUs / 4).map(({ layer }) => layer.text)).toEqual(["Sintra"]);
    const target = captionTarget(name, name.startUs + name.animation.inDurationUs, bounds, countdown.canvas)!;
    expect(target.regions).toEqual([{ x: 112, y: 112, width: 200, height: 76 }]);
    expect(target.regions[0]!.width).toBeLessThan(target.width);
    expect(captionTouchTargets([{ layer: name, target }], 0.1)[0]!.target).toBe(target);
  });

  it("requires positive painted area at rotated canvas corners and filters each line of a moving caption", () => {
    const canvas = { width: 100, height: 100 };
    const cueUs = label.startUs + label.animation.inDurationUs;
    const diamond = { ...label, placement: { anchor: "center" as const, xPx: -8, yPx: -8, rotationDeg: 45 } };
    const square = { width: 20, height: 20 };
    expect(captionTarget(diamond, cueUs, square, canvas)).toBeNull();
    const entering = { ...diamond, placement: { ...diamond.placement, xPx: -7, yPx: -7 } };
    expect(captionTarget(entering, cueUs, square, canvas)).not.toBeNull();

    const wrapped = {
      ...label,
      placement: { anchor: "top-left" as const, xPx: 12, yPx: -20, rotationDeg: 90 },
      style: { ...label.style, background: { color: "#00000000", paddingPx: 0, cornerRadiusPx: 0 } },
    };
    const offscreen = { x: 0, y: 0, width: 20, height: 6, text: "A" };
    const onscreen = { x: 25, y: 3, width: 16, height: 4, text: "B" };
    const block = { width: 80, height: 20, lines: [offscreen, onscreen] };
    expect(captionTarget(wrapped, cueUs, block, canvas)?.regions).toEqual([{ x: 25, y: 3, width: 16, height: 4 }]);
  });

  it("leaves transparent padding, unrevealed words and the shorter wrapped line outside the hit area", () => {
    const caption: PreviewCaption = {
      ...label,
      characterCount: 4,
      text: "iWxy",
      style: { ...label.style, background: { color: "#00000000", paddingPx: 10, cornerRadiusPx: 0 } },
      animation: { in: "typewriter", inDurationUs: 100_000, out: "none", outDurationUs: 0 },
    };
    const block = {
      width: 120,
      height: 60,
      lines: [
        { x: 10, y: 10, width: 100, height: 20, text: "iW", advances: [11, 100] },
        { x: 30, y: 30, width: 60, height: 20, text: "xy", advances: [26, 60] },
      ],
    };
    expect(captionTarget(caption, caption.startUs, block, template.canvas)).toBeNull();
    expect(captionTarget(caption, caption.startUs + 25_000, block, template.canvas)?.regions).toEqual([
      { x: 10, y: 10, width: 11, height: 20 },
    ]);
    expect(captionTarget(caption, caption.startUs + 75_000, block, template.canvas)?.regions).toEqual([
      { x: 10, y: 10, width: 100, height: 20 },
      { x: 30, y: 30, width: 26, height: 20 },
    ]);
    for (const elapsed of [25_000, 75_000]) {
      const target = captionTarget(caption, caption.startUs + elapsed, block, template.canvas)!;
      expect(captionTouchTargets([{ layer: caption, target }], 0.25)[0]!.target).toBe(target);
    }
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
