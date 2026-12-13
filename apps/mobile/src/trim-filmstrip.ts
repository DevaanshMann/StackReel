import { frameToUs, usToFrame } from "@stackreel/core";
import type { ClipFrameRange } from "./clip-source";
import type { getTemplateTrimWindow } from "./template-editor";

type TrimBounds = Pick<ReturnType<typeof getTemplateTrimWindow>, "firstFrame" | "sourceEndFrame" | "durationFrames">;

export type FilmstripIntent = "pending" | "drag" | "scroll";

export function filmstripIntent(intent: FilmstripIntent, dx: number, dy: number): FilmstripIntent {
  if (intent !== "pending" || Math.max(Math.abs(dx), Math.abs(dy)) < 6) return intent;
  return Math.abs(dx) > Math.abs(dy) ? "drag" : "scroll";
}

export function filmstripSamples(firstFrame: number, sourceEndFrame: number) {
  const frames = sourceEndFrame - firstFrame;
  const count = Math.min(8, frames);
  // Each tile represents an equal slice of the playable source. Sample inside that slice.
  return Array.from({ length: count }, (_, index) => firstFrame + Math.floor(((index + 0.5) * frames) / count));
}

export function filmstripWindow(bounds: TrimBounds, startFrame: number, width: number) {
  const frames = bounds.sourceEndFrame - bounds.firstFrame;
  return {
    left: ((startFrame - bounds.firstFrame) / frames) * width,
    right: ((startFrame + bounds.durationFrames - bounds.firstFrame) / frames) * width,
  };
}

function sourceFrameAt(bounds: TrimBounds, x: number, width: number) {
  return bounds.firstFrame + (x / width) * (bounds.sourceEndFrame - bounds.firstFrame);
}

export function filmstripGrabOffset(bounds: TrimBounds, startFrame: number, x: number, width: number) {
  const offset = sourceFrameAt(bounds, x, width) - startFrame;
  // Keep the grabbed point under the finger, or center the window on an outside tap.
  return offset >= 0 && offset <= bounds.durationFrames ? offset : bounds.durationFrames / 2;
}

export function filmstripStartFrame(bounds: TrimBounds, x: number, width: number, grabOffset: number) {
  const startFrame = Math.round(sourceFrameAt(bounds, x, width) - grabOffset);
  return Math.max(bounds.firstFrame, Math.min(bounds.sourceEndFrame - bounds.durationFrames, startFrame));
}

/** The nearest handle at a point on the measured source track. A tie selects the start. */
export function trimHandleAt(
  bounds: ClipFrameRange,
  selection: ClipFrameRange,
  x: number,
  width: number,
): keyof ClipFrameRange {
  const startOffset = selection.startFrame - bounds.startFrame;
  const midpoint = startOffset + (selection.endFrame - selection.startFrame) / 2;
  return x <= (midpoint / (bounds.endFrame - bounds.startFrame)) * width ? "startFrame" : "endFrame";
}

/** Measure the drag from the original touch and selection so grabbing beside a handle never moves it. */
export function draggedTrimFrame(
  bounds: ClipFrameRange,
  selection: ClipFrameRange,
  boundary: keyof ClipFrameRange,
  dx: number,
  width: number,
) {
  if (width <= 0) return selection[boundary];
  const frame = selection[boundary] + Math.round((dx / width) * (bounds.endFrame - bounds.startFrame));
  return boundary === "startFrame"
    ? Math.max(bounds.startFrame, Math.min(selection.endFrame - 1, frame))
    : Math.max(selection.startFrame + 1, Math.min(bounds.endFrame, frame));
}

/** Target the middle of the retained frame in a preview whose first frame is originFrame. */
export function trimBoundaryPreviewUs(originFrame: number, boundary: keyof ClipFrameRange, frame: number, fps: number) {
  const target = frame - originFrame - (boundary === "endFrame" ? 1 : 0);
  return Math.floor((frameToUs(target, fps) + frameToUs(target + 1, fps)) / 2);
}

/** Keep the selected shot cued after a drag, including while a new cut seeks back to the playhead. */
export function trimMonitorTimeUs(
  originFrame: number,
  fps: number,
  offsetUs: number,
  drag: { boundary: keyof ClipFrameRange; frame: number } | null,
  standbyFrame?: number,
) {
  const frame = drag?.frame ?? standbyFrame;
  if (frame === undefined) return null;
  return offsetUs + trimBoundaryPreviewUs(originFrame, drag?.boundary ?? "startFrame", frame, fps);
}

/** Display the source frame at the editor's integer frame rate as hours, minutes, seconds and frames. */
export function trimTimecode(frame: number, fps: number) {
  const seconds = Math.floor(frame / fps);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60, frame % fps]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function trimOutPreviewUs(selection: ClipFrameRange, fps: number) {
  return trimBoundaryPreviewUs(selection.startFrame, "endFrame", selection.endFrame, fps);
}

export function trimOutAudition(selection: ClipFrameRange, fps: number, shotStartUs: number) {
  return { stillUs: shotStartUs + trimOutPreviewUs(selection, fps), playFromUs: shotStartUs };
}

/** Keep the paused source frame when moving the In point, or show the nearest retained frame. */
export function remapTrimmedPlayhead(cueUs: number, previous: ClipFrameRange, next: ClipFrameRange, fps: number) {
  const endUs = frameToUs(next.endFrame - next.startFrame, fps);
  if (previous.startFrame === next.startFrame && cueUs < endUs) return cueUs;
  if (previous.startFrame === next.startFrame && previous.endFrame === next.endFrame) return Math.min(cueUs, endUs);
  const sourceFrame = Math.min(previous.endFrame - 1, previous.startFrame + usToFrame(cueUs, fps));
  if (sourceFrame < next.startFrame) return 0;
  return trimBoundaryPreviewUs(next.startFrame, "startFrame", Math.min(sourceFrame, next.endFrame - 1), fps);
}
