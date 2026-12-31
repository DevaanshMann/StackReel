import { frameToUs, itemKey } from "@stackreel/core";
import { captionTrack } from "./caption-timing";
import { sourceRanges } from "./clip-cuts";
import { canvas } from "./clip-source";
import type { FootageShot } from "./footage-reel";
import type { SingleClip } from "./single-clip-draft";
import type { TemplateClip, TemplateTextOverrides } from "./template-editor";

/** Each reel shot has one caption and one continuous trim of the new draft's copy. */
export function singleFootagePrefix(
  clip: SingleClip,
  uri: string,
): { footageShots: FootageShot[]; clips: Record<string, TemplateClip>; textOverrides: TemplateTextOverrides } {
  const footageShots: FootageShot[] = [];
  const clips: Record<string, TemplateClip> = {};
  const textOverrides: Record<string, string> = {};
  const { width, height, startUs, durationUs } = clip.media;
  const captions = captionTrack(
    clip.caption
      ? { text: clip.caption, position: clip.captionPosition ?? "bottom" }
      : { captions: clip.captions ?? [] },
    clip.selection,
  );

  // Captions use the shortened timeline. Within each kept range a constant
  // offset maps their boundaries back to the original video frames.
  let frame = clip.selection.startFrame;
  let index = 0;
  for (const range of sourceRanges(clip.selection, clip.cuts)) {
    const offset = range.startFrame - frame;
    const end = range.endFrame - offset;
    while (frame < end) {
      while (index < captions.length && captions[index]!.endFrame <= frame) index++;
      const next = captions[index];
      const active = next && next.startFrame <= frame ? next : undefined;
      const boundary = Math.min(end, active?.endFrame ?? next?.startFrame ?? end);
      const id = `shot-${footageShots.length + 1}`;
      footageShots.push({
        id,
        frames: boundary - frame,
        fit: clip.fit,
        ...(active && { captionPosition: active.position }),
      });
      clips[id] = {
        uri,
        name: clip.name,
        width,
        height,
        sourceStartUs: startUs,
        sourceEndUs: startUs + durationUs,
        trimInUs: frameToUs(frame + offset, canvas.fps),
        trimOutUs: frameToUs(boundary + offset, canvas.fps),
        ...(clip.volumePercent !== 100 && { volumePercent: clip.volumePercent }),
        ...(clip.reframe && { reframe: { ...clip.reframe } }),
      };
      if (active) textOverrides[itemKey(`caption-${id}`, 0)] = active.text;
      frame = boundary;
    }
  }
  return { footageShots, clips, textOverrides };
}
