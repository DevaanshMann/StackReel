import { frameToUs, usToFrame } from "@stackreel/core";
import { canvas } from "./clip-source";
import type { ClipFrameRange } from "./clip-source";
import { trimBoundaryPreviewUs } from "./trim-filmstrip";

const { fps } = canvas;

/** Begin at the playhead and suggest up to one second, keeping at least one picture if possible. */
export function initialCutRange(clip: ClipFrameRange, positionUs: number): ClipFrameRange {
  const startFrame = Math.min(clip.endFrame - 1, clip.startFrame + usToFrame(Math.max(0, positionUs), fps));
  const maxLength = Math.max(1, clip.endFrame - clip.startFrame - 1);
  return { startFrame, endFrame: Math.min(startFrame + Math.min(fps, maxLength), clip.endFrame) };
}

/** Show the incoming picture, or the last one left by a tail cut. Start playback just before the join. */
export function cutAudition(clip: ClipFrameRange, range: ClipFrameRange) {
  const join = range.startFrame - clip.startFrame;
  const remaining = join + clip.endFrame - range.endFrame;
  if (!remaining) return undefined;
  return {
    stillUs: trimBoundaryPreviewUs(0, "startFrame", Math.min(join, remaining - 1), fps),
    playFromUs: frameToUs(Math.max(0, join - fps), fps),
  };
}
