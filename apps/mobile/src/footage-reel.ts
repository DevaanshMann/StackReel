import { frameToUs, itemKey, usToFrame } from "@stackreel/core";
import type { TemplateDraftEdits } from "./template-drafts";
import type { MobileTemplate, TemplateClip } from "./template-editor";
import { canvas, exportCanvases, isSingleClipFit, isSingleClipResolution } from "./clip-source";
import type { ClipFrameRange, SingleClipFit, SingleClipResolution } from "./clip-source";
import { readCaptionPosition, singleClipCaptionLayer } from "./single-clip-caption";
import type { CaptionPosition } from "./single-clip-caption";
import {
  footageTimeline,
  remapPlaybackOffset,
  readFootageSpeed,
  readFootageTransition,
  sourceOffset,
} from "./footage-timing";
import type { FootageSpeed, FootageTransition } from "./footage-timing";
import { footageCaptionLimit, playbackCaptions, readFootageCaptionTrack } from "./footage-captions";
import type { FootageCaptionTrack } from "./footage-captions";

export const footageFamilyId = "footage-reel";
export type FootageShot = {
  id: string;
  /** Retained source frames before speed and transition processing. */
  frames: number;
  fit?: SingleClipFit;
  captionPosition?: CaptionPosition;
  captionTrack?: FootageCaptionTrack;
  speed?: FootageSpeed;
  transition?: FootageTransition;
};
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
    if ("captionTrack" in entry) shot.captionTrack = readFootageCaptionTrack(entry.captionTrack);
    if ("speed" in entry) shot.speed = readFootageSpeed(entry.speed);
    if ("transition" in entry) shot.transition = readFootageTransition(entry.transition);
    return shot;
  });
}

/** Each caption has a stable track ID, so it travels with the shot across cuts and reorders. */
export function footageTemplate(shots: readonly FootageShot[], resolution: SingleClipResolution = 720): MobileTemplate {
  if (!isSingleClipResolution(resolution)) throw new RangeError("Invalid footage reel resolution.");
  const target = exportCanvases[resolution];
  const scale = target.width / canvas.width;
  const spans = footageTimeline(shots);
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
  shots.forEach(({ id, frames, fit = "cover", captionPosition, speed, transition, captionTrack }, index) => {
    const span = spans[index]!;
    const startUs = frameToUs(span.startFrame, fps);
    const durationUs = frameToUs(span.visibleEndFrame, fps) - startUs;
    const label = `Clip ${index + 1}`;
    template.slots.push(
      { id, kind: "video", label, minDurationUs: frameToUs(1, fps) },
      { id: `text-${id}`, kind: "text", label: `${label} caption`, optional: true },
    );
    video.items.push({
      slot: id,
      startUs,
      durationUs,
      fit,
      ...(speed && speed !== 1 && { speed: frames / (span.endFrame - span.startFrame) }),
      ...(transition &&
        span.transitionFrames > 0 && {
          transitionIn: {
            type: transition.type,
            ...(transition.type === "slide" && transition.direction && { direction: transition.direction }),
            durationUs: frameToUs(span.startFrame + span.transitionFrames, fps) - startUs,
          },
        }),
    });
    const visibleFrames = span.visibleEndFrame - span.startFrame;
    const cues = captionTrack
      ? playbackCaptions(captionTrack, span)
          .map((cue) => ({
            ...cue,
            startFrame: Math.max(0, cue.startFrame),
            endFrame: Math.min(visibleFrames, cue.endFrame),
          }))
          .filter((cue) => cue.endFrame > cue.startFrame)
      : [];
    // An empty track keeps its storyboard entry so a new caption can start at the playhead.
    const items = cues.length
      ? cues
      : [{ startFrame: 0, endFrame: visibleFrames, text: "", position: captionPosition }];
    template.tracks.push({
      id: `caption-${id}`,
      type: "overlay",
      items: items.map((cue) => {
        const begin = frameToUs(span.startFrame + cue.startFrame, fps);
        const length = frameToUs(span.startFrame + cue.endFrame, fps) - begin;
        const caption = cue.position && singleClipCaptionLayer(cue.text, target, length, cue.position);
        return {
          kind: "text" as const,
          slot: `text-${id}`,
          startUs: begin,
          durationUs: length,
          text: { default: cue.text, editable: true, maxChars: footageCaptionLimit },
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
        };
      }),
    });
  });
  template.durationUs = frameToUs(spans.at(-1)?.endFrame ?? 0, fps);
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
    if (!clip) return shot;
    const updated = { ...shot, frames: clipFrames(clip) };
    if (shot.captionTrack)
      updated.captionTrack = { ...shot.captionTrack, originFrame: footageSelection(clip).startFrame };
    return updated;
  });
}

/** Replacement keeps the captions at their offsets in the cut, independent of the new file's start. */
export function replaceFootageMedia(shots: readonly FootageShot[], imported: Readonly<Record<string, TemplateClip>>) {
  return shots.map((shot) => {
    const clip = imported[shot.id];
    const track = shot.captionTrack;
    if (!track || !clip) return shot;
    const { startFrame, endFrame } = footageSelection(clip);
    const shift = startFrame - track.originFrame;
    const end = Math.min(endFrame, startFrame + shot.frames);
    const cues = track.cues
      .map((cue) => ({
        ...cue,
        startFrame: Math.max(startFrame, cue.startFrame + shift),
        endFrame: Math.min(end, cue.endFrame + shift),
      }))
      .filter((cue) => cue.endFrame > cue.startFrame);
    return { ...shot, captionTrack: { originFrame: startFrame, cues } };
  });
}

/** Both operations insert a separately editable shot backed by the same media file. */
function insertFootageCopy(draft: TemplateDraftEdits, slotId: string, includeCaption: boolean, cueUs?: number) {
  const shots = draft.footageShots;
  if (!shots) throw new Error("You can only split or duplicate clips in footage reels.");
  const index = shots.findIndex((shot) => shot.id === slotId);
  const shot = shots[index];
  const clip = draft.clips[slotId];
  if (!shot || !clip || draft.missingSlots?.includes(slotId)) throw new Error("The clip is unavailable.");
  const span = footageTimeline(shots)[index]!;
  const selectedId = nextFootageId(shots);
  const copy = { ...shot, id: selectedId };
  if (!includeCaption) delete copy.captionTrack;
  const clips = { ...draft.clips, [selectedId]: { ...clip } };
  const footageShots = [...shots];
  if (cueUs !== undefined) {
    const local = usToFrame(cueUs, fps) - span.startFrame;
    if (local <= 0 || local >= span.visibleEndFrame - span.startFrame || shot.frames < 2)
      throw new RangeError("Move the playhead inside the selected clip to split it.");
    const offset = Math.max(
      1,
      Math.min(shot.frames - 1, Math.round((local * shot.frames) / (span.endFrame - span.startFrame))),
    );
    const cut = footageSelection(clip).startFrame + offset;
    const cutUs = frameToUs(cut, fps);
    const left = { ...shot, frames: offset };
    // Splitting creates a clean join. Only the original left side keeps its incoming transition.
    delete copy.transition;
    if (shot.captionTrack) {
      const { originFrame, cues } = shot.captionTrack;
      left.captionTrack = {
        originFrame,
        cues: cues.filter((c) => c.startFrame < cut).map((c) => ({ ...c, endFrame: Math.min(c.endFrame, cut) })),
      };
      copy.captionTrack = {
        originFrame: cut,
        cues: cues.filter((c) => c.endFrame > cut).map((c) => ({ ...c, startFrame: Math.max(c.startFrame, cut) })),
      };
    }
    footageShots[index] = left;
    copy.frames -= offset;
    clips[slotId] = { ...clip, trimOutUs: cutUs };
    clips[selectedId] = { ...clip, trimInUs: cutUs };
  }
  footageShots.splice(index + 1, 0, copy);
  const textOverrides = { ...draft.textOverrides };
  const caption = textOverrides[itemKey(`caption-${slotId}`, 0)];
  if (includeCaption && caption !== undefined) textOverrides[itemKey(`caption-${selectedId}`, 0)] = caption;
  return {
    footageShots,
    clips,
    textOverrides,
    selectedId,
    cueUs: frameToUs(footageTimeline(footageShots)[index + 1]!.startFrame, fps),
  };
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

// Changing an overlap can move the seam. Recognize a split by contiguous
// trims of the same file so a duplicate or replacement never looks like one.
function splitRightId(whole: FootageDraft, divided: FootageDraft, leftId: string) {
  const original = whole.clips[leftId];
  const left = divided.clips[leftId];
  if (
    !original ||
    !left ||
    original.uri !== left.uri ||
    original.trimInUs !== left.trimInUs ||
    original.trimOutUs <= left.trimOutUs
  )
    return;
  const index = divided.footageShots?.findIndex((shot) => shot.id === leftId);
  if (index === undefined || index < 0) return;
  const rightId = divided.footageShots?.[index + 1]?.id;
  if (!rightId || whole.clips[rightId]) return;
  const right = divided.clips[rightId];
  if (right?.uri === original.uri && right.trimInUs === left.trimOutUs && right.trimOutUs === original.trimOutUs)
    return rightId;
}

/** Follow a source frame through split-length changes or moves; clamp a removed frame to the surviving cut. */
export function mapFootagePlayhead(before: FootageDraft, after: FootageDraft, cueUs: number) {
  if (!before.footageShots || !after.footageShots?.length) return cueUs;
  const frame = usToFrame(Math.max(0, cueUs), fps);
  const previous = footageTimeline(before.footageShots);
  const next = footageTimeline(after.footageShots);
  const last = next.at(-1)!.endFrame - 1;
  const current = previous.find((span) => frame < span.visibleEndFrame) ?? previous.at(-1);
  if (!current) return cueUs;
  const local = Math.min(frame, current.visibleEndFrame - 1) - current.startFrame;
  let destination = next.find((span) => span.id === current.id);
  if (next.length === previous.length + 1 && destination) {
    const right = splitRightId(before, after, current.id);
    if (right && sourceOffset(current, local) >= destination.sourceFrames) {
      destination = next.find((span) => span.id === right);
    }
  } else if (!destination && previous.length === next.length + 1) {
    const left = previous[previous.indexOf(current) - 1];
    if (left && splitRightId(after, before, left.id) === current.id)
      destination = next.find((span) => span.id === left.id);
  }
  if (!destination) {
    // An undo can remove a whole batch of imports. Land at the next surviving cut.
    const following = new Set(previous.filter((span) => span.startFrame > current.startFrame).map((span) => span.id));
    return frameToUs(next.find((span) => following.has(span.id))?.startFrame ?? last, fps);
  }
  const oldClip = before.clips[current.id];
  const newClip = after.clips[destination.id];
  const target =
    oldClip && newClip && oldClip.uri === newClip.uri
      ? remapPlaybackOffset(
          current,
          destination,
          local,
          footageSelection(oldClip).startFrame - footageSelection(newClip).startFrame,
        )
      : local;
  return frameToUs(Math.min(destination.startFrame + target, destination.visibleEndFrame - 1), fps);
}
