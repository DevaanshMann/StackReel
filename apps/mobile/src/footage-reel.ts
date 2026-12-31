import { frameToUs, usToFrame } from "@stackreel/core";
import type { MobileTemplate, TemplateClip } from "./template-editor";
import { canvas, exportCanvases, isSingleClipResolution } from "./clip-source";
import type { ClipFrameRange, SingleClipResolution } from "./clip-source";

export const footageFamilyId = "footage-reel";
export type FootageShot = { id: string; frames: number };
const { fps } = canvas;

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
    return { id: entry.id, frames: entry.frames };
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
  shots.forEach(({ id, frames }, index) => {
    const startUs = frameToUs(cursor, fps);
    cursor += frames;
    const durationUs = frameToUs(cursor, fps) - startUs;
    const label = `Clip ${index + 1}`;
    template.slots.push(
      { id, kind: "video", label, minDurationUs: frameToUs(1, fps) },
      { id: `text-${id}`, kind: "text", label: `${label} caption`, optional: true },
    );
    video.items.push({ slot: id, startUs, durationUs, fit: "cover" });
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
          style: {
            font: "Inter-Bold",
            sizePx: 40 * scale,
            color: "#FFFFFF",
            align: "center",
            stroke: { color: "#000000", widthPx: 2.7 * scale },
          },
          position: { anchor: "bottom", x: 0.5, y: 0.8 },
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
      // Removing this shot brings the next shot to its start, or leaves the previous shot's final frame.
      return frameToUs(Math.min(start, newStart - 1), fps);
    }
    start += shot.frames;
  }
  return cueUs;
}
