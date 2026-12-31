import { usToFrame } from "@stackreel/core";
import type { ClipFrameRange } from "./clip-source";
import type { SingleClip } from "./single-clip-draft";
import { remapTrimmedPlayhead, trimBoundaryPreviewUs } from "./trim-filmstrip";

type CutTimeline = Pick<SingleClip, "selection" | "cuts">;

// Cuts use original file frames. Trim handles and caption edges use the continuous
// timeline left after closing those gaps, including footage outside the trim.
export function sourceFrameFor(frame: number, cuts: readonly ClipFrameRange[] = []) {
  for (const cut of cuts) {
    if (frame < cut.startFrame) break;
    frame += cut.endFrame - cut.startFrame;
  }
  return frame;
}

export function timelineFrameFor(frame: number, cuts: readonly ClipFrameRange[] = []) {
  let removed = 0;
  for (const cut of cuts) {
    if (frame <= cut.startFrame) break;
    removed += Math.min(frame, cut.endFrame) - cut.startFrame;
  }
  return frame - removed;
}

export function cutBounds(bounds: ClipFrameRange, cuts?: readonly ClipFrameRange[]) {
  return { startFrame: bounds.startFrame, endFrame: timelineFrameFor(bounds.endFrame, cuts) };
}

export function readClipCuts(value: unknown, bounds: ClipFrameRange): ClipFrameRange[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("The saved cuts are unavailable.");
  const cuts: ClipFrameRange[] = [];
  for (const range of value) {
    if (
      !range ||
      !Number.isSafeInteger(range.startFrame) ||
      !Number.isSafeInteger(range.endFrame) ||
      range.startFrame < bounds.startFrame ||
      range.endFrame > bounds.endFrame ||
      range.startFrame >= range.endFrame ||
      (cuts.length && range.startFrame <= cuts[cuts.length - 1]!.endFrame)
    )
      throw new RangeError("A saved cut has invalid timing.");
    cuts.push({ startFrame: range.startFrame, endFrame: range.endFrame });
  }
  if (cutBounds(bounds, cuts).endFrame <= bounds.startFrame) throw new RangeError("Keep at least one frame.");
  return cuts;
}

export function sourceRanges(selection: ClipFrameRange, cuts: readonly ClipFrameRange[] = []) {
  let startFrame = sourceFrameFor(selection.startFrame, cuts);
  const endFrame = sourceFrameFor(selection.endFrame - 1, cuts) + 1;
  const ranges: ClipFrameRange[] = [];
  for (const cut of cuts) {
    if (cut.startFrame >= endFrame) break;
    if (cut.endFrame <= startFrame) continue;
    ranges.push({ startFrame, endFrame: cut.startFrame });
    startFrame = cut.endFrame;
  }
  ranges.push({ startFrame, endFrame });
  return ranges;
}

export function cutClipEdits(clip: CutTimeline & Pick<SingleClip, "captions">, range: ClipFrameRange) {
  const { startFrame, endFrame } = range;
  const { selection } = clip;
  if (
    !Number.isSafeInteger(startFrame) ||
    !Number.isSafeInteger(endFrame) ||
    startFrame < selection.startFrame ||
    endFrame > selection.endFrame ||
    startFrame >= endFrame ||
    (startFrame === selection.startFrame && endFrame === selection.endFrame)
  )
    throw new RangeError("Select footage to remove and keep at least one frame.");

  const removed = {
    startFrame: sourceFrameFor(startFrame, clip.cuts),
    endFrame: sourceFrameFor(endFrame - 1, clip.cuts) + 1,
  };
  const cuts: ClipFrameRange[] = [];
  for (const cut of clip.cuts ?? []) {
    if (cut.endFrame < removed.startFrame || cut.startFrame > removed.endFrame) cuts.push(cut);
    else {
      removed.startFrame = Math.min(removed.startFrame, cut.startFrame);
      removed.endFrame = Math.max(removed.endFrame, cut.endFrame);
    }
  }
  cuts.push(removed);
  cuts.sort((a, b) => a.startFrame - b.startFrame);

  const captions = clip.captions
    ?.map((cue) => ({
      ...cue,
      startFrame: timelineFrameFor(cue.startFrame, [range]),
      endFrame: timelineFrameFor(cue.endFrame, [range]),
    }))
    .filter((cue) => cue.startFrame < cue.endFrame);
  return {
    selection: { startFrame: selection.startFrame, endFrame: selection.endFrame - (endFrame - startFrame) },
    cuts,
    captions: captions?.length ? captions : undefined,
  };
}

export function remapCutPlayhead(cueUs: number, before: CutTimeline, after: CutTimeline, fps: number) {
  if (!before.cuts?.length && !after.cuts?.length)
    return remapTrimmedPlayhead(cueUs, before.selection, after.selection, fps);
  const frame = Math.min(before.selection.endFrame - 1, before.selection.startFrame + usToFrame(cueUs, fps));
  const mapped = timelineFrameFor(sourceFrameFor(frame, before.cuts), after.cuts);
  const { startFrame, endFrame } = after.selection;
  return trimBoundaryPreviewUs(startFrame, "startFrame", Math.max(startFrame, Math.min(mapped, endFrame - 1)), fps);
}
