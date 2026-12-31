import { usToFrame } from "@stackreel/core";
import { canvas } from "./clip-source";
import type { ClipFrameRange } from "./clip-source";
import type { CaptionPosition, TimedCaption } from "./single-clip-caption";

export type CaptionEdit = { text: string; position: CaptionPosition } | { captions: TimedCaption[] };

/** A whole-clip caption fills the cut without committing those edges to the draft. */
export function captionTrack(edit: CaptionEdit, cut: ClipFrameRange): TimedCaption[] {
  if ("captions" in edit) return edit.captions;
  return edit.text ? [{ ...cut, text: edit.text, position: edit.position }] : [];
}

export function captionSourceFrame(cut: ClipFrameRange, cueUs: number) {
  return Math.min(cut.endFrame - 1, cut.startFrame + usToFrame(Math.max(0, cueUs), canvas.fps));
}

export function captionAt(captions: readonly TimedCaption[], frame: number) {
  return captions.find((cue) => cue.startFrame <= frame && frame < cue.endFrame);
}

/** Keep every source range intact when changing words, including partially trimmed cues. */
export function editCaptionAt(
  captions: TimedCaption[],
  cut: ClipFrameRange,
  frame: number,
  text: string,
  position: CaptionPosition,
): TimedCaption[] {
  const active = captionAt(captions, frame);
  if (!text) return active ? captions.filter((cue) => cue !== active) : captions;
  if (active) return captions.map((cue) => (cue === active ? { ...cue, text, position } : cue));

  const next = captions.findIndex((cue) => cue.startFrame > frame);
  const endFrame = Math.min(frame + 2 * canvas.fps, captions[next]?.startFrame ?? cut.endFrame, cut.endFrame);
  const updated = [...captions];
  updated.splice(next < 0 ? captions.length : next, 0, { startFrame: frame, endFrame, text, position });
  return updated;
}

/** Controls use the visible range. A change to one edge must not rewrite the opposite edge beyond the trim. */
export function captionBoundaries(captions: readonly TimedCaption[], cut: ClipFrameRange, active: TimedCaption) {
  const index = captions.indexOf(active);
  const start = Math.max(cut.startFrame, active.startFrame);
  const end = Math.min(cut.endFrame, active.endFrame);
  return {
    startFrame: {
      frame: start,
      min: Math.max(cut.startFrame, captions[index - 1]?.endFrame ?? cut.startFrame),
      max: end - 1,
    },
    endFrame: {
      frame: end,
      min: start + 1,
      max: Math.min(cut.endFrame, captions[index + 1]?.startFrame ?? cut.endFrame),
    },
  };
}

export function moveCaptionEdge(
  edit: CaptionEdit,
  cut: ClipFrameRange,
  frame: number,
  edge: keyof ClipFrameRange,
  target: number,
): CaptionEdit {
  const captions = captionTrack(edit, cut);
  const active = captionAt(captions, frame);
  if (!active) return edit;
  const limits = captionBoundaries(captions, cut, active)[edge];
  const next = Math.max(limits.min, Math.min(limits.max, target));
  if (limits.frame === next) return edit;
  return { captions: captions.map((cue) => (cue === active ? { ...cue, [edge]: next } : cue)) };
}
