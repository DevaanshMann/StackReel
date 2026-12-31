import { itemKey, usToFrame } from "@stackreel/core";
import type { CaptionEdit } from "./caption-timing";
import { canvas } from "./clip-source";
import type { FootageShot } from "./footage-reel";
import type { FootageSpan } from "./footage-timing";
import { readCaptionPosition } from "./single-clip-caption";
import type { TimedCaption } from "./single-clip-caption";
import type { TemplateDraftEdits } from "./template-drafts";
import type { TemplateTextOverrides } from "./template-editor";

// Store edges in source frames. Fractional edges let repeated frames at slow speed
// have independent captions. An edit always displays whole frames on the reel.
export type FootageCaptionTrack = { originFrame: number; cues: TimedCaption[] };
export const footageCaptionLimit = 140;

function captionText(value: unknown) {
  if (typeof value !== "string") throw new TypeError("The caption must be text.");
  if ([...value].length > footageCaptionLimit) throw new RangeError(`Use ${footageCaptionLimit} characters or fewer.`);
  return value.trim() ? value : "";
}

export function readFootageCaptionTrack(value: unknown): FootageCaptionTrack {
  if (
    !value ||
    typeof value !== "object" ||
    !("originFrame" in value) ||
    typeof value.originFrame !== "number" ||
    !Number.isSafeInteger(value.originFrame) ||
    value.originFrame < 0 ||
    !("cues" in value) ||
    !Array.isArray(value.cues)
  )
    throw new Error("Invalid saved clip captions.");
  const cues: TimedCaption[] = [];
  for (const cue of value.cues) {
    if (
      !cue ||
      !Number.isFinite(cue.startFrame) ||
      !Number.isFinite(cue.endFrame) ||
      cue.startFrame < (cues.at(-1)?.endFrame ?? 0) ||
      cue.endFrame <= cue.startFrame ||
      cue.endFrame > Number.MAX_SAFE_INTEGER ||
      cue.position === undefined
    ) {
      throw new Error("A saved caption has invalid text or timing.");
    }
    const text = captionText(cue.text);
    if (!text) throw new Error("Enter text for each caption.");
    cues.push({
      startFrame: cue.startFrame,
      endFrame: cue.endFrame,
      text,
      position: readCaptionPosition(cue.position),
    });
  }
  return { originFrame: value.originFrame, cues };
}

/** Project saved cues onto this clip's output clock, leaving trimmed edges recoverable. */
export function playbackCaptions(track: FootageCaptionTrack, span: FootageSpan) {
  const scale = (span.endFrame - span.startFrame) / span.sourceFrames;
  function local(edge: number) {
    const frame = (edge - track.originFrame) * scale;
    // Adding and subtracting a large trim origin can leave a fractional edge
    // just above the frame where it was entered. Round only that residue.
    const tolerance = 4 * Number.EPSILON * Math.max(edge, track.originFrame, 1) * scale;
    const nearest = Math.round(frame);
    const boundary = Math.abs(frame - nearest) <= tolerance ? nearest : Math.ceil(frame);
    return boundary === 0 ? 0 : boundary;
  }
  return track.cues.map((cue) => ({ ...cue, startFrame: local(cue.startFrame), endFrame: local(cue.endFrame) }));
}

export function footageCaptionEdit(
  shot: FootageShot,
  span: FootageSpan,
  overrides: TemplateTextOverrides,
): CaptionEdit {
  if (shot.captionTrack)
    return { captions: playbackCaptions(shot.captionTrack, span).filter((cue) => cue.endFrame > cue.startFrame) };
  const text = overrides[itemKey(`caption-${shot.id}`, 0)];
  return text ? { text, position: shot.captionPosition ?? "bottom" } : { captions: [] };
}

export function applyFootageCaptions(draft: TemplateDraftEdits, span: FootageSpan, edit: CaptionEdit) {
  const shots = draft.footageShots;
  const index = shots?.findIndex((shot) => shot.id === span.id) ?? -1;
  const shot = shots?.[index];
  const clip = draft.clips[span.id];
  if (!shots || !shot || !clip) throw new Error("The clip is unavailable.");
  const key = itemKey(`caption-${shot.id}`, 0);
  const textOverrides = { ...draft.textOverrides };
  const updated = { ...shot };
  delete updated.captionTrack;
  delete textOverrides[key];
  if ("text" in edit) {
    const text = captionText(edit.text);
    if (text) {
      textOverrides[key] = text;
      // Preserve the original outlined style when only changing a legacy caption's wording.
      if (!draft.textOverrides[key] || shot.captionPosition || shot.captionTrack || edit.position !== "bottom")
        updated.captionPosition = readCaptionPosition(edit.position);
    }
  } else {
    const originFrame = usToFrame(clip.trimInUs, canvas.fps);
    const scale = span.sourceFrames / (span.endFrame - span.startFrame);
    const prior = shot.captionTrack;
    const original = prior ? playbackCaptions(prior, span) : [];
    const starts = new Map<number, number>();
    const ends = new Map<number, number>();
    // Several source edges can land on the same fast playback frame. End the
    // earlier cue at the first such edge and start the next one at the last,
    // preserving any gap or hidden cue between them.
    original.forEach((cue, index) => {
      const saved = prior!.cues[index]!;
      for (const edge of ["startFrame", "endFrame"] as const) {
        if (!ends.has(cue[edge])) ends.set(cue[edge], saved[edge]);
        starts.set(cue[edge], saved[edge]);
      }
    });
    const cues = edit.captions.map((cue) => {
      if (
        !Number.isSafeInteger(cue.startFrame) ||
        !Number.isSafeInteger(cue.endFrame) ||
        cue.startFrame >= cue.endFrame
      )
        throw new RangeError("Choose at least one whole frame for each caption.");
      return {
        ...cue,
        startFrame: starts.get(cue.startFrame) ?? originFrame + cue.startFrame * scale,
        endFrame: ends.get(cue.endFrame) ?? originFrame + cue.endFrame * scale,
      };
    });
    // Cues hidden by a faster rate, trim or outgoing overlap may reappear later.
    // Keep them unless the user placed new words over the same source range.
    original.forEach((cue, index) => {
      if (
        cue.startFrame !== cue.endFrame &&
        cue.endFrame > 0 &&
        cue.startFrame < span.visibleEndFrame - span.startFrame
      )
        return;
      const saved = prior!.cues[index]!;
      if (!cues.some((c) => c.startFrame < saved.endFrame && c.endFrame > saved.startFrame)) cues.push(saved);
    });
    if (cues.length || prior?.cues.length === 0)
      updated.captionTrack = readFootageCaptionTrack({
        originFrame,
        cues: cues.sort((a, b) => a.startFrame - b.startFrame),
      });
    if (!cues.length && draft.textOverrides[key] === "") textOverrides[key] = "";
  }
  const footageShots = [...shots];
  footageShots[index] = updated;
  return { footageShots, textOverrides };
}
