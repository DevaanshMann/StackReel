import { frameToUs, itemKey, usToFrame } from "@stackreel/core";
import { canvas } from "./clip-source";
import type { ClipFrameRange } from "./clip-source";
import { footageTimeline, remapPlaybackOffset } from "./footage-timing";
import { createFootageTrimPreview } from "./template-drafts";
import type { TemplateDraftEdits } from "./template-drafts";

export function createFootageTrim(draft: TemplateDraftEdits, slotId: string) {
  const shots = draft.footageShots ?? [];
  const index = shots.findIndex((shot) => shot.id === slotId);
  const shot = shots[index];
  const clip = draft.clips[slotId];
  if (!shot || !clip) throw new Error("The shot is unavailable.");

  // A shorter cut can reduce the incoming overlap, moving the shot's start as well as its end.
  function span(range: ClipFrameRange) {
    const proposed = shots.map((item, i) =>
      i === index ? { ...item, frames: range.endFrame - range.startFrame } : item,
    );
    return footageTimeline(proposed)[index]!;
  }

  function remapCue(cueUs: number, previous: ClipFrameRange, next: ClipFrameRange) {
    const before = span(previous);
    const after = span(next);
    const local = usToFrame(Math.max(0, cueUs), canvas.fps) - before.startFrame;
    const target = remapPlaybackOffset(before, after, local, previous.startFrame - next.startFrame);
    return frameToUs(after.startFrame + target, canvas.fps);
  }

  // During a drag every original frame must be reachable, even if fast playback skips it.
  // The released cut switches back to the composed reel with its transitions and soundtrack.
  const { speed: _speed, transition: _transition, ...original } = shot;
  const key = itemKey(`caption-${slotId}`, 0);
  const text = draft.textOverrides[key];
  const monitor: TemplateDraftEdits = {
    ...draft,
    footageShots: [original],
    clips: { [slotId]: clip },
    textOverrides: text === undefined ? {} : { [key]: text },
    music: null,
  };
  return {
    shot,
    span,
    remapCue,
    preview: (range: ClipFrameRange) => createFootageTrimPreview(draft, slotId, range),
    monitor: (range: ClipFrameRange) => createFootageTrimPreview(monitor, slotId, range),
  };
}
