import type { FootageShot } from "./footage-reel";

export const footageSpeeds = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type FootageSpeed = (typeof footageSpeeds)[number];
export type FootageTransition = {
  type: "crossfade" | "slide";
  frames: number;
  direction?: "left" | "right" | "up" | "down";
};

export function readFootageSpeed(value: unknown): FootageSpeed {
  const speed = footageSpeeds.find((option) => option === value);
  if (speed === undefined) throw new RangeError("The saved clip has an unsupported playback speed.");
  return speed;
}

export function readFootageTransition(value: unknown): FootageTransition {
  if (
    !value ||
    typeof value !== "object" ||
    !("type" in value) ||
    (value.type !== "crossfade" && value.type !== "slide") ||
    !("frames" in value) ||
    typeof value.frames !== "number" ||
    !Number.isInteger(value.frames) ||
    value.frames < 1 ||
    value.frames > 30
  )
    throw new RangeError("The saved clip has an invalid transition.");
  const transition: FootageTransition = { type: value.type, frames: value.frames };
  if ("direction" in value) {
    const { direction } = value;
    if (direction !== "left" && direction !== "right" && direction !== "up" && direction !== "down")
      throw new RangeError("The saved transition has an invalid direction.");
    transition.direction = direction;
  }
  return transition;
}

export type FootageSpan = {
  id: string;
  startFrame: number;
  /** Exclusive playback end, including footage under the following transition. */
  endFrame: number;
  /** Exclusive end for the storyboard selection and the shot's captions. */
  visibleEndFrame: number;
  transitionFrames: number;
  sourceFrames: number;
};

/** Transition settings belong to the incoming shot. Resolve them afresh after trim, reorder or speed edits. */
export function footageTimeline(shots: readonly FootageShot[]): FootageSpan[] {
  const spans: FootageSpan[] = [];
  for (const { id, frames, speed = 1, transition } of shots) {
    const duration = Math.max(1, Math.round(frames / speed));
    const previous = spans.at(-1);
    let transitionFrames = 0;
    if (previous && transition) {
      const previousDuration = previous.endFrame - previous.startFrame;
      // Keep one frame between back-to-back transitions for a clear shot cue.
      transitionFrames = Math.min(
        transition.frames,
        Math.floor(duration / 2),
        Math.floor(previousDuration / 2),
        previousDuration - previous.transitionFrames - 1,
      );
    }
    const startFrame = (previous?.endFrame ?? 0) - transitionFrames;
    if (previous) previous.visibleEndFrame = startFrame;
    const endFrame = startFrame + duration;
    spans.push({ id, startFrame, endFrame, visibleEndFrame: endFrame, transitionFrames, sourceFrames: frames });
  }
  return spans;
}

/** The source frame showing at a local playback frame. Exact ends map to exclusive ends. */
export function sourceOffset(span: FootageSpan, localFrame: number) {
  const duration = span.endFrame - span.startFrame;
  if (localFrame >= duration) return span.sourceFrames;
  return Math.floor((Math.max(0, localFrame) * span.sourceFrames) / duration);
}

/** First playback frame at or beyond a source edge, including repeated slow-motion frames. */
export function playbackOffset(span: FootageSpan, sourceFrame: number) {
  const duration = span.endFrame - span.startFrame;
  if (sourceFrame >= span.sourceFrames) return duration;
  return Math.ceil((Math.max(0, sourceFrame) * duration) / span.sourceFrames);
}

/** Keep the same occurrence of a repeated picture where possible. Shift is old In minus new In. */
export function remapPlaybackOffset(before: FootageSpan, after: FootageSpan, local: number, shift: number) {
  const frame = Math.max(0, Math.min(before.endFrame - before.startFrame - 1, local));
  const offset = sourceOffset(before, frame);
  const repeat = frame - playbackOffset(before, offset);
  const source = offset + shift;
  const target = playbackOffset(after, source);
  if (repeat > 0 && source >= 0 && target + repeat < playbackOffset(after, source + 1)) return target + repeat;
  return Math.min(after.endFrame - after.startFrame - 1, target);
}
