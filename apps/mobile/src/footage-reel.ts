import { frameToUs, itemKey, usToFrame } from "@stackreel/core";
import type { TemplateDraftEdits } from "./template-drafts";
import type { MobileTemplate, TemplateClip } from "./template-editor";
import { canvas, exportCanvases, isSingleClipFit, isSingleClipResolution } from "./clip-source";
import type { ClipFrameRange, SingleClipFit, SingleClipResolution } from "./clip-source";
import { readCaptionPosition, singleClipCaptionLayer } from "./single-clip-caption";
import type { CaptionPosition } from "./single-clip-caption";

export const footageFamilyId = "footage-reel";
export type FootageShot = { id: string; frames: number; fit?: SingleClipFit; captionPosition?: CaptionPosition };
const { fps } = canvas;

export function nextFootageId(shots: readonly FootageShot[]): string {
  const highest = shots.reduce((max, shot) => Math.max(max, Number(shot.id.slice(5))), 0);
  if (highest < 99_999_999_999) return `shot-${highest + 1}`;
  // Saved IDs allow up to eleven digits. Reuse a gap at that limit.
  const ids = new Set(shots.map(({ id }) => id));
  let next = 1;
  while (ids.has(`shot-${next}`)) next++;
  return `shot-${next}`;
}

export function readFootageShots(value: unknown): FootageShot[] {
  if (!Array.isArray(value) || !value.length) throw new Error("The saved footage timeline is unavailable.");
  const ids = new Set<string>();
  return value.map((entry: unknown) => {
    if (
      typeof entry !== "object" ||
      !entry ||
      !("id" in entry) ||
      typeof entry.id !== "string" ||
      !/^shot-[1-9]\d{0,10}$/.test(entry.id) ||
      ids.has(entry.id) ||
      !("frames" in entry) ||
      typeof entry.frames !== "number" ||
      !Number.isSafeInteger(entry.frames) ||
      entry.frames < 1
    )
      throw new Error("A saved shot has invalid timing or identity.");
    ids.add(entry.id);
    const shot: FootageShot = { id: entry.id, frames: entry.frames };
    if ("fit" in entry) {
      if (!isSingleClipFit(entry.fit)) throw new Error("A saved shot has invalid framing.");
      shot.fit = entry.fit;
    }
    if ("captionPosition" in entry) shot.captionPosition = readCaptionPosition(entry.captionPosition);
    return shot;
  });
}

/** Each caption has a stable track ID, so it travels with the shot across cuts and reorders. */
export function footageTemplate(shots: readonly FootageShot[], resolution: SingleClipResolution = 720): MobileTemplate {
  if (!isSingleClipResolution(resolution)) throw new RangeError("Invalid footage reel resolution.");
  const target = exportCanvases[resolution];
  const scale = target.width / canvas.width;
  let cursor = 0;
  const template: MobileTemplate = {
    id: footageFamilyId,
    schemaVersion: 1,
    name: "Footage reel",
    canvas: { ...target },
    durationUs: 1,
    slots: [{ id: "music", kind: "audio", label: "Music", optional: true }],
    tracks: [],
    audio: { music: { slot: "music", startUs: 0, gainDb: -6 } },
  };
  const video: Extract<MobileTemplate["tracks"][number], { type: "video" }> = { id: "video", type: "video", items: [] };
  template.tracks.push(video);
  shots.forEach(({ id, frames, fit = "cover", captionPosition }, index) => {
    const startUs = frameToUs(cursor, fps);
    cursor += frames;
    const durationUs = frameToUs(cursor, fps) - startUs;
    const label = `Clip ${index + 1}`;
    template.slots.push(
      { id, kind: "video", label, minDurationUs: frameToUs(1, fps) },
      { id: `text-${id}`, kind: "text", label: `${label} caption`, optional: true },
    );
    video.items.push({ slot: id, startUs, durationUs, fit });
    const caption = captionPosition && singleClipCaptionLayer("", target, durationUs, captionPosition);
    template.tracks.push({
      id: `caption-${id}`,
      type: "overlay",
      items: [
        {
          kind: "text",
          slot: `text-${id}`,
          startUs,
          durationUs,
          text: { default: "", editable: true, maxChars: 140 },
          style: caption?.style ?? {
            font: "Inter-Bold",
            sizePx: 40 * scale,
            color: "#FFFFFF",
            align: "center",
            stroke: { color: "#000000", widthPx: 2.7 * scale },
          },
          position: caption
            ? {
                anchor: caption.placement.anchor,
                x: caption.placement.xPx / target.width,
                y: caption.placement.yPx / target.height,
              }
            : { anchor: "bottom", x: 0.5, y: 0.8 },
        },
      ],
    });
  });
  template.durationUs = frameToUs(cursor, fps);
  return template;
}

// A shared directory identity for discovering projects before reading their individual timelines.
export const footageFamily = footageTemplate([{ id: "shot-1", frames: 1 }]);

export function footageSelection(clip: TemplateClip): ClipFrameRange {
  return { startFrame: usToFrame(clip.trimInUs, fps), endFrame: usToFrame(clip.trimOutUs, fps) };
}

export function clipFrames(clip: TemplateClip): number {
  const { startFrame, endFrame } = footageSelection(clip);
  return endFrame - startFrame;
}

export function updateFootageLengths(shots: readonly FootageShot[], clips: Readonly<Record<string, TemplateClip>>) {
  return shots.map((shot) => {
    const clip = clips[shot.id];
    return clip ? { ...shot, frames: clipFrames(clip) } : shot;
  });
}

function frameCount(shots: readonly FootageShot[]) {
  return shots.reduce((total, shot) => total + shot.frames, 0);
}

/** Both operations insert a separately editable shot backed by the same media file. */
function insertFootageCopy(draft: TemplateDraftEdits, slotId: string, includeCaption: boolean, cueUs?: number) {
  const shots = draft.footageShots;
  if (!shots) throw new Error("You can only split or duplicate clips in footage reels.");
  const index = shots.findIndex((shot) => shot.id === slotId);
  const shot = shots[index];
  const clip = draft.clips[slotId];
  if (!shot || !clip || draft.missingSlots?.includes(slotId)) throw new Error("The clip is unavailable.");
  const start = frameCount(shots.slice(0, index));
  const selectedId = nextFootageId(shots);
  const copy = { ...shot, id: selectedId };
  const clips = { ...draft.clips, [selectedId]: { ...clip } };
  const footageShots = [...shots];
  if (cueUs !== undefined) {
    const offset = usToFrame(cueUs, fps) - start;
    if (offset <= 0 || offset >= shot.frames)
      throw new RangeError("Move the playhead inside the selected clip to split it.");
    const cutUs = frameToUs(footageSelection(clip).startFrame + offset, fps);
    footageShots[index] = { ...shot, frames: offset };
    copy.frames -= offset;
    clips[slotId] = { ...clip, trimOutUs: cutUs };
    clips[selectedId] = { ...clip, trimInUs: cutUs };
  }
  footageShots.splice(index + 1, 0, copy);
  const textOverrides = { ...draft.textOverrides };
  const caption = textOverrides[itemKey(`caption-${slotId}`, 0)];
  if (includeCaption && caption !== undefined) textOverrides[itemKey(`caption-${selectedId}`, 0)] = caption;
  return { footageShots, clips, textOverrides, selectedId, cueUs: frameToUs(start + footageShots[index]!.frames, fps) };
}

export function splitFootageClip(draft: TemplateDraftEdits, slotId: string, cueUs: number) {
  return insertFootageCopy(draft, slotId, true, cueUs);
}

export function duplicateFootageClip(draft: TemplateDraftEdits, slotId: string, includeCaption = true) {
  return insertFootageCopy(draft, slotId, includeCaption);
}

/** Unavailable or cleared shots keep their positions while ready footage moves around them. */
export function arrangeFootage(shots: readonly FootageShot[], ready: readonly string[], order: readonly string[]) {
  const selected = new Set(ready);
  const byId = new Map(shots.map((shot) => [shot.id, shot]));
  if (
    ready.length !== order.length ||
    selected.size !== order.length ||
    new Set(order).size !== order.length ||
    !order.every((id) => byId.has(id) && selected.has(id))
  )
    throw new Error("Choose each available clip once.");
  let index = 0;
  return shots.map((shot) => (selected.has(shot.id) ? byId.get(order[index++]!)! : shot));
}

type FootageDraft = { footageShots?: readonly FootageShot[]; clips: Readonly<Record<string, TemplateClip>> };

/** Follow a source frame through split-length changes or moves; clamp a removed frame to the surviving cut. */
export function mapFootagePlayhead(before: FootageDraft, after: FootageDraft, cueUs: number) {
  if (!before.footageShots || !after.footageShots?.length) return cueUs;
  const frame = usToFrame(Math.max(0, cueUs), fps);
  // A split or its undo changes shot IDs without moving any frame on the timeline.
  if (before.footageShots.length !== after.footageShots.length) {
    const total = frameCount(after.footageShots);
    if (frameCount(before.footageShots) === total) return frameToUs(Math.min(frame, total - 1), fps);
  }
  let start = 0;
  for (const [index, shot] of before.footageShots.entries()) {
    if (frame < start + shot.frames || index === before.footageShots.length - 1) {
      let newStart = 0;
      for (const next of after.footageShots) {
        if (next.id === shot.id) {
          const oldClip = before.clips[shot.id],
            newClip = after.clips[shot.id];
          const shift =
            oldClip && newClip && oldClip.uri === newClip.uri
              ? footageSelection(oldClip).startFrame - footageSelection(newClip).startFrame
              : 0;
          const local = Math.min(shot.frames - 1, frame - start) + shift;
          return frameToUs(newStart + Math.max(0, Math.min(next.frames - 1, local)), fps);
        }
        newStart += next.frames;
      }
      // Undoing a batch insert can remove several shots together. Land at the next surviving cut.
      const following = new Set(before.footageShots.slice(index + 1).map(({ id }) => id));
      const next = after.footageShots.findIndex(({ id }) => following.has(id));
      return frameToUs(next < 0 ? newStart - 1 : frameCount(after.footageShots.slice(0, next)), fps);
    }
    start += shot.frames;
  }
  return cueUs;
}
