import type { PlanCanvas, TextLayer } from "@stackreel/core";
import type { ClipFrameRange } from "./clip-source";

export const captionLimit = 80;
const captionHeight = { top: 0.25, center: 0.5, bottom: 0.75 } as const;
export type CaptionPosition = keyof typeof captionHeight;
export type TimedCaption = ClipFrameRange & { text: string; position: CaptionPosition };

export function readCaptionPosition(value: unknown): CaptionPosition {
  if (value === undefined) return "bottom";
  if (value === "top" || value === "center" || value === "bottom") return value;
  throw new RangeError("Choose Top, Center, or Bottom for the caption.");
}

// Let the renderer wrap one paragraph to the canvas, including text pasted from other apps.
export function captionParagraph(value: string) {
  // U+0085 (NEXT LINE) also starts a new line in Core Text.
  return value.replace(/[\s\u0085]+/gu, " ").trim();
}

export function readSingleClipCaption(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new TypeError("The caption must be text.");
  const text = captionParagraph(value);
  if ([...text].length > captionLimit) throw new RangeError(`Use ${captionLimit} characters or fewer.`);
  return text || undefined;
}

/** Validate against the original source, including captions outside the current trim. */
export function readTimedCaptions(value: unknown, bounds: ClipFrameRange): TimedCaption[] {
  if (!Array.isArray(value)) throw new TypeError("The caption track must be a list.");
  const captions: TimedCaption[] = [];
  for (const cue of value) {
    if (!cue || typeof cue !== "object" || cue.position === undefined) throw new Error("Invalid timed caption.");
    const { startFrame, endFrame } = cue;
    if (
      !Number.isSafeInteger(startFrame) ||
      !Number.isSafeInteger(endFrame) ||
      startFrame < bounds.startFrame ||
      endFrame > bounds.endFrame ||
      endFrame <= startFrame
    )
      throw new RangeError("Choose at least one frame within the video for each caption.");
    const text = readSingleClipCaption(cue.text);
    if (!text) throw new Error("Enter text for each caption.");
    captions.push({ startFrame, endFrame, text, position: readCaptionPosition(cue.position) });
  }
  captions.sort((a, b) => a.startFrame - b.startFrame);
  if (captions.some((cue, index) => index > 0 && cue.startFrame < captions[index - 1]!.endFrame))
    throw new RangeError("Captions cannot overlap.");
  return captions;
}

export function singleClipCaptionLayer(
  text: string,
  canvas: PlanCanvas,
  endUs: number,
  position: CaptionPosition = "bottom",
  startUs = 0,
  itemIndex = 0,
): TextLayer {
  const scale = canvas.width / 720;
  return {
    id: `caption/${itemIndex}`,
    trackId: "caption",
    itemIndex,
    kind: "text",
    z: 1,
    startUs,
    endUs,
    opacity: 1,
    text,
    style: {
      font: "Inter-Bold",
      sizePx: 38 * scale,
      align: "center",
      color: "#FFFFFF",
      background: { color: "#000000BF", paddingPx: 20 * scale, cornerRadiusPx: 16 * scale },
    },
    placement: {
      anchor: position,
      xPx: canvas.width / 2,
      yPx: canvas.height * captionHeight[position],
      rotationDeg: 0,
    },
    animation: { in: "none", out: "none", inDurationUs: 0, outDurationUs: 0 },
  };
}
