import { frameToUs, rangeContains, snapToFrame, usToFrame } from "@stackreel/core";
import type { TimeRange } from "@stackreel/core";
import type { MobileTemplate, TemplateClip, TemplateVideoSlot } from "./template-editor";

export type StoryboardShot = {
  slot: TemplateVideoSlot;
  number: number;
  clip: TemplateClip | undefined;
  status: "Ready" | "Empty" | "Missing";
  thumbnailTimeUs: number | undefined;
};

export type ShotTimeRange = TimeRange & { slotId: string };

export type RoughCutGap = ShotTimeRange & {
  label: string;
  number: number;
  missing: boolean;
};

/** The editable shot at each cut, including the incoming shot throughout its transition. */
export function getShotTimeRanges(template: MobileTemplate, shots: readonly StoryboardShot[]): ShotTimeRange[] {
  const bySlot = new Map(shots.map((shot) => [shot.slot.id, shot]));
  const filled: ShotTimeRange[] = [];
  const unfilled: ShotTimeRange[] = [];
  const cuts = new Set<number>();
  const snap = (us: number) => snapToFrame(Math.min(template.durationUs, us), template.canvas.fps);
  for (const track of template.tracks) {
    if (track.type !== "video") continue;
    for (const item of track.items) {
      const shot = bySlot.get(item.slot);
      if (!shot) continue;
      const startUs = snap(item.startUs);
      const endUs = snap(item.startUs + item.durationUs);
      if (endUs <= startUs) continue;
      const occurrences = shot.status === "Ready" ? filled : unfilled;
      occurrences.push({ slotId: shot.slot.id, startUs, endUs });
      cuts.add(startUs);
      cuts.add(endUs);
    }
  }

  // Later tracks and items draw on top. A gap can only show through where no footage covers it.
  const frontToBack = [...filled.reverse(), ...unfilled.reverse()];
  const times = [...cuts].sort((a, b) => a - b);
  const ranges: ShotTimeRange[] = [];
  let previous: ShotTimeRange | undefined;
  for (let i = 1; i < times.length; i++) {
    const startUs = times[i - 1]!;
    const endUs = times[i]!;
    const visible = frontToBack.find((item) => rangeContains(item, startUs));
    if (visible) {
      if (visible === previous) ranges[ranges.length - 1]!.endUs = endUs;
      else ranges.push({ slotId: visible.slotId, startUs, endUs });
    }
    previous = visible;
  }
  return ranges;
}

export function getShotAtTime(
  ranges: readonly ShotTimeRange[],
  timeUs: number,
  durationUs: number,
): string | undefined {
  if (!Number.isFinite(timeUs) || !Number.isFinite(durationUs) || durationUs <= 0) return undefined;
  // At the end of the reel the preview still displays its last frame.
  const frameUs = Math.max(0, Math.min(timeUs, durationUs - 1));
  return ranges.find((range) => rangeContains(range, frameUs))?.slotId;
}

/** Unfilled shot occurrences, excluding frames where another video track has footage. */
export function getRoughCutGaps(
  template: MobileTemplate,
  shots: readonly StoryboardShot[],
  ranges: readonly ShotTimeRange[] = getShotTimeRanges(template, shots),
): RoughCutGap[] {
  const bySlot = new Map(shots.map((shot) => [shot.slot.id, shot]));
  return ranges.flatMap((range) => {
    const shot = bySlot.get(range.slotId);
    if (!shot || shot.status === "Ready") return [];
    return [{ ...range, label: shot.slot.label, number: shot.number, missing: shot.status === "Missing" }];
  });
}

/** Reel time for previewing each shot, independent of the trim within its source video. */
export function getStoryboardCueTimes(template: MobileTemplate): Readonly<Record<string, number>> {
  const cues: Record<string, number> = Object.create(null);
  const videoSlots = new Set(template.slots.filter((slot) => slot.kind === "video").map((slot) => slot.id));
  const fps = template.canvas.fps;
  for (const track of template.tracks) {
    if (track.type !== "video") continue;
    for (const item of track.items) {
      if (!videoSlots.has(item.slot)) continue;
      const start = usToFrame(item.startUs, fps, "round");
      const end = usToFrame(item.startUs + item.durationUs, fps, "round");
      if (end <= start) continue;

      // Match the renderer's snapped transition boundary. An item that transitions
      // for its entire duration can only be cued as far as its last visible frame.
      const transition = item.transitionIn;
      const cueFrame =
        transition && transition.type !== "cut"
          ? Math.min(usToFrame(item.startUs + transition.durationUs, fps, "round"), end - 1)
          : start;
      const cueUs = frameToUs(cueFrame, fps);
      cues[item.slot] = Math.min(cues[item.slot] ?? cueUs, cueUs);
    }
  }
  return cues;
}

export function getStoryboardShots(
  slots: readonly TemplateVideoSlot[],
  clips: Readonly<Record<string, TemplateClip>>,
  missingSlots: readonly string[],
): StoryboardShot[] {
  return slots.map((slot, index) => {
    const clip = Object.hasOwn(clips, slot.id) ? clips[slot.id] : undefined;
    const status = missingSlots.includes(slot.id) ? "Missing" : clip ? "Ready" : "Empty";
    // The native extractor takes absolute source times. trimOutUs is exclusive.
    const thumbnailTimeUs =
      clip && status === "Ready" ? clip.trimInUs + Math.floor((clip.trimOutUs - clip.trimInUs) / 2) : undefined;
    return { slot, number: index + 1, clip, status, thumbnailTimeUs };
  });
}

export function getSelectedShot(shots: readonly StoryboardShot[], selectedSlotId: string | undefined) {
  return (
    shots.find(({ slot }) => slot.id === selectedSlotId) ?? shots.find(({ status }) => status !== "Ready") ?? shots[0]
  );
}
