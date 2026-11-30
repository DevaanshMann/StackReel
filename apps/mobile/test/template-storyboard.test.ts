import { describe, expect, it } from "vitest";
import { getVideoSlots, mobileTemplates } from "../src/template-editor";
import type { MobileTemplate, TemplateClip } from "../src/template-editor";
import {
  getRoughCutGaps,
  getSelectedShot,
  getShotAtTime,
  getShotTimeRanges,
  getStoryboardCueTimes,
  getStoryboardShots,
} from "../src/template-storyboard";

const slots = ["intro", "detail", "reveal"].map((id) => ({
  id,
  label: id,
  minDurationUs: 500_000,
  trimDurationUs: 2_000_000,
}));
const clip: TemplateClip = {
  uri: "file:///intro.mov",
  name: "intro.mov",
  sourceStartUs: 80_000,
  sourceEndUs: 10_080_000,
  trimInUs: 2_100_000,
  trimOutUs: 4_100_000,
  width: 1080,
  height: 1920,
};
const timelines = [
  { template: mobileTemplates[0]!, cuts: [0, 3_500_000, 8_000_000] },
  { template: mobileTemplates[1]!, cuts: [0, 3_000_000, 5_000_000, 9_000_000] },
  { template: mobileTemplates[2]!, cuts: [0, 5_000_000, 9_500_000, 14_000_000, 18_500_000, 25_000_000] },
];

describe("editable shots on the reel timeline", () => {
  it.each(timelines)(
    "selects the incoming $template.name shot at its cut through its last frame",
    ({ template, cuts }) => {
      const slots = getVideoSlots(template);
      const shots = getStoryboardShots(slots, Object.fromEntries(slots.map((slot) => [slot.id, clip])), []);
      const ranges = getShotTimeRanges(template, shots);
      expect(ranges).toEqual(slots.map((slot, i) => ({ slotId: slot.id, startUs: cuts[i], endUs: cuts[i + 1] })));
      for (const range of ranges) {
        expect(getShotAtTime(ranges, range.startUs, template.durationUs)).toBe(range.slotId);
        expect(getShotAtTime(ranges, range.endUs - 1, template.durationUs)).toBe(range.slotId);
      }
      expect(getShotAtTime(ranges, template.durationUs, template.durationUs)).toBe(slots.at(-1)!.id);
    },
  );

  it("selects the frontmost footage or visible unfilled shot, including adjacent occurrences of one slot", () => {
    const template: MobileTemplate = {
      ...mobileTemplates[0]!,
      durationUs: 4_000_000,
      tracks: [
        { type: "video", id: "base", items: [{ slot: "intro", startUs: 0, durationUs: 3_520_000 }] },
        {
          type: "video",
          id: "upper",
          items: [
            { slot: "detail", startUs: 500_000, durationUs: 3_000_000 },
            { slot: "reveal", startUs: 1_000_000, durationUs: 500_000 },
            { slot: "reveal", startUs: 1_500_000, durationUs: 500_000 },
            { slot: "detail", startUs: 3_600_000, durationUs: 900_000 },
          ],
        },
      ],
    };
    const shots = getStoryboardShots(slots, { intro: clip, reveal: clip }, ["detail"]);
    const ranges = getShotTimeRanges(template, shots);
    expect(ranges).toEqual([
      { slotId: "intro", startUs: 0, endUs: 1_000_000 },
      { slotId: "reveal", startUs: 1_000_000, endUs: 1_500_000 },
      { slotId: "reveal", startUs: 1_500_000, endUs: 2_000_000 },
      { slotId: "intro", startUs: 2_000_000, endUs: 3_533_333 },
      { slotId: "detail", startUs: 3_600_000, endUs: 4_000_000 },
    ]);
    expect(getShotAtTime(ranges, 3_533_333, template.durationUs)).toBeUndefined();
    expect(getShotAtTime(ranges, 4_000_000, template.durationUs)).toBe("detail");
    expect(getRoughCutGaps(template, shots, ranges)).toEqual([
      { slotId: "detail", startUs: 3_600_000, endUs: 4_000_000, label: "detail", number: 2, missing: true },
    ]);
    const filledUpperTrack = getStoryboardShots(slots, { intro: clip, detail: clip, reveal: clip }, []);
    const filled = getShotTimeRanges(template, filledUpperTrack);
    expect(getShotAtTime(filled, 500_000, template.durationUs)).toBe("detail");
    expect(getShotAtTime(filled, 1_000_000, template.durationUs)).toBe("reveal");
    expect(getShotAtTime(filled, 2_000_000, template.durationUs)).toBe("detail");
  });

  it("leaves an uncovered final frame or unavailable player position unselected", () => {
    const ranges = [{ slotId: "intro", startUs: 0, endUs: 2_000_000 }];
    expect(getShotAtTime(ranges, 3_000_000, 3_000_000)).toBeUndefined();
    expect(getShotAtTime(ranges, NaN, 3_000_000)).toBeUndefined();
    expect(getShotAtTime(ranges, 0, 0)).toBeUndefined();
  });
});

describe("rough-cut gaps", () => {
  it.each(timelines)(
    "places each empty or missing $template.name shot at its cut, including reel boundaries",
    ({ template, cuts }) => {
      const slots = getVideoSlots(template);
      const clips = Object.fromEntries(slots.map((slot) => [slot.id, clip]));
      expect(getRoughCutGaps(template, getStoryboardShots(slots, clips, []))).toEqual([]);
      for (const [index, slot] of slots.entries()) {
        const { [slot.id]: _empty, ...others } = clips;
        for (const missing of [false, true]) {
          const shots = missing ? getStoryboardShots(slots, clips, [slot.id]) : getStoryboardShots(slots, others, []);
          expect(getRoughCutGaps(template, shots)).toEqual([
            {
              slotId: slot.id,
              label: slot.label,
              number: index + 1,
              missing,
              startUs: cuts[index],
              endUs: cuts[index + 1],
            },
          ]);
        }
      }
    },
  );

  it("snaps repeated occurrences separately and skips timeline holes and frames covered on another track", () => {
    const template: MobileTemplate = {
      ...mobileTemplates[0]!,
      tracks: [
        {
          type: "video",
          id: "main",
          items: [
            { slot: "before", startUs: 3_520_000, durationUs: 480_000 },
            { slot: "before", startUs: 10_000, durationUs: 2_010_000 },
            { slot: "before", startUs: 5_000_000, durationUs: 1 },
          ],
        },
        { type: "video", id: "other", items: [{ slot: "after", startUs: 480_000, durationUs: 520_000 }] },
      ],
    };
    const shots = getStoryboardShots(getVideoSlots(template), { after: clip }, ["before"]);
    const gap = { slotId: "before", label: "Before", number: 1, missing: true };
    expect(getRoughCutGaps(template, shots)).toEqual([
      { ...gap, startUs: 0, endUs: 466_667 },
      { ...gap, startUs: 1_000_000, endUs: 2_033_333 },
      { ...gap, startUs: 3_533_333, endUs: 4_000_000 },
    ]);
  });
});

describe("template storyboard", () => {
  it("cues the shipped shots on the first frame after their incoming transitions", () => {
    expect(mobileTemplates.map(getStoryboardCueTimes)).toEqual([
      { before: 0, after: 3_800_000 },
      { clip1: 0, clip2: 3_266_667, clip3: 5_200_000 },
      { item5: 0, item4: 5_300_000, item3: 9_800_000, item2: 14_300_000, item1: 18_766_667 },
    ]);
  });

  it("uses the earliest playable occurrence and keeps a full-length transition inside the shot", () => {
    const template = mobileTemplates[0]!;
    const cues = getStoryboardCueTimes({
      ...template,
      canvas: { ...template.canvas, fps: 24 },
      slots: [
        ...template.slots,
        { id: "unused", kind: "video", label: "Unused" },
        { id: "still", kind: "image", label: "Still" },
        { id: "short", kind: "video", label: "Short" },
      ],
      tracks: [
        {
          type: "video",
          id: "clips",
          items: [
            { slot: "after", startUs: 4_000_000, durationUs: 500_000 },
            { slot: "before", startUs: 50_000, durationUs: 500_000, transitionIn: { type: "cut", durationUs: 0 } },
            { slot: "short", startUs: 800_000, durationUs: 1 },
            {
              slot: "after",
              startUs: 1_000_000,
              durationUs: 125_000,
              transitionIn: { type: "crossfade", durationUs: 125_000 },
            },
            { slot: "still", startUs: 2_000_000, durationUs: 1_000_000 },
          ],
        },
      ],
    });
    expect(cues).toEqual({ before: 41_667, after: 1_083_333 });
  });

  it("keeps template order and excludes missing media from ready progress and thumbnail requests", () => {
    const shots = getStoryboardShots(slots, { reveal: clip, intro: clip, obsolete: clip }, ["intro"]);
    expect(
      shots.map(({ number, slot, status, thumbnailTimeUs }) => [number, slot.id, status, thumbnailTimeUs]),
    ).toEqual([
      [1, "intro", "Missing", undefined],
      [2, "detail", "Empty", undefined],
      [3, "reveal", "Ready", 3_100_000],
    ]);
    expect(getStoryboardShots(slots, {}, ["reveal"])[2]?.status).toBe("Missing");
  });

  it("samples within the current trim in absolute source time, including after a trim change", () => {
    const shifted = { ...clip, trimInUs: 5_100_000, trimOutUs: 5_133_333 };
    expect(getStoryboardShots(slots, { intro: shifted }, [])[0]?.thumbnailTimeUs).toBe(5_116_666);
  });

  it("defaults to the first empty or missing slot, or the first ready slot on a complete draft", () => {
    expect(getSelectedShot(getStoryboardShots(slots, { intro: clip }, []), undefined)?.slot.id).toBe("detail");
    expect(getSelectedShot(getStoryboardShots(slots, { intro: clip }, ["detail"]), "old-id")?.slot.id).toBe("detail");
    expect(
      getSelectedShot(getStoryboardShots(slots, { intro: clip, detail: clip, reveal: clip }, []), undefined)?.slot.id,
    ).toBe("intro");
    expect(getSelectedShot([], undefined)).toBeUndefined();
  });

  it("keeps a selected shot when media arrives, moves between slots, goes missing, or is cleared", () => {
    const changed = { ...clip, uri: "file:///replacement.mov" };
    for (const shots of [
      getStoryboardShots(slots, {}, []),
      getStoryboardShots(slots, { detail: clip }, []),
      getStoryboardShots(slots, { intro: clip, detail: changed }, []),
      getStoryboardShots(slots, {}, ["detail"]),
      getStoryboardShots(slots, { intro: clip }, []),
    ]) {
      expect(getSelectedShot(shots, "detail")?.slot.id).toBe("detail");
    }
  });
});
