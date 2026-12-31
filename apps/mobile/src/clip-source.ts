import { RENDER_PLAN_VERSION, cropRect, fitMatrix, frameToUs, usToFrame } from "@stackreel/core";
import type { AudioEntry, Crop, PlanCanvas, RenderPlan, SourceTiming, VideoLayer } from "@stackreel/core";
import { cutBounds, readClipCuts, sourceRanges } from "./clip-cuts";
import { getClipCrop, sameCrop } from "./clip-reframe";
import type { ClipReframe } from "./clip-reframe";
import { readCaptionPosition, readTimedCaptions, singleClipCaptionLayer } from "./single-clip-caption";
import type { CaptionPosition, TimedCaption } from "./single-clip-caption";

export const canvas = { width: 720, height: 1280, fps: 30, background: "#000000" } satisfies PlanCanvas;

export type ClipMetadata = { width: number; height: number; startUs: number; durationUs: number };
export type SingleClipFit = "contain" | "cover";
export type SingleClipResolution = 720 | 1080;

export const exportCanvases: Readonly<Record<SingleClipResolution, PlanCanvas>> = {
  720: canvas,
  1080: { ...canvas, width: 1080, height: 1920 },
};

export function isSingleClipFit(value: unknown): value is SingleClipFit {
  return value === "contain" || value === "cover";
}

export function isSingleClipResolution(value: unknown): value is SingleClipResolution {
  return value === 720 || value === 1080;
}

/** Absolute frames at the output rate. The end frame is exclusive. */
export type ClipFrameRange = { startFrame: number; endFrame: number };

export function getClipFrameRange(
  { width, height, startUs, durationUs }: ClipMetadata,
  fps = canvas.fps,
): ClipFrameRange {
  const endUs = startUs + durationUs;
  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0 ||
    !Number.isSafeInteger(startUs) ||
    !Number.isSafeInteger(durationUs) ||
    durationUs <= 0 ||
    !Number.isSafeInteger(endUs) ||
    endUs <= 0
  ) {
    throw new Error("This video has invalid dimensions or timing.");
  }

  const firstFrame = usToFrame(Math.max(0, startUs), fps, "ceil");
  const endFrame = usToFrame(endUs, fps, "floor");
  if (endFrame <= firstFrame) throw new Error(`This video is too short for a ${fps} fps export.`);
  return { startFrame: firstFrame, endFrame };
}

export function createClipSource(
  uri: string,
  media: ClipMetadata,
  targetCanvas: PlanCanvas = canvas,
  fit: VideoLayer["fit"] = "contain",
  gainDb = 0,
  crop?: Crop,
  cuts?: ClipFrameRange[],
): string {
  // A reframe preview passes only the visible interval in the shortened timeline.
  const range = getClipFrameRange(media, targetCanvas.fps);
  return buildClipSource(uri, media, range, targetCanvas, fit, gainDb, crop, cuts);
}

export function createTrimmedClipSource(
  uri: string,
  media: ClipMetadata,
  selection: ClipFrameRange,
  fit: SingleClipFit = "contain",
  reframe?: ClipReframe,
  gainDb = 0,
  caption?: string,
  resolution: SingleClipResolution = 720,
  captionPosition?: CaptionPosition,
  captions?: TimedCaption[],
  cuts?: ClipFrameRange[],
): string {
  if (!isSingleClipFit(fit)) throw new RangeError("Invalid single-clip fit.");
  if (!isSingleClipResolution(resolution)) throw new RangeError("Invalid single-clip resolution.");
  const original = getClipFrameRange(media);
  const removed = readClipCuts(cuts, original);
  const bounds = cutBounds(original, removed);
  const { startFrame, endFrame } = selection;
  if (
    !Number.isSafeInteger(startFrame) ||
    !Number.isSafeInteger(endFrame) ||
    startFrame < bounds.startFrame ||
    endFrame > bounds.endFrame ||
    endFrame <= startFrame
  ) {
    throw new RangeError("Select at least one whole frame within the video.");
  }
  const crop = reframe === undefined ? undefined : getClipCrop(media, canvas, reframe);
  // Centered cover already has its historical full-source rectangle and transform.
  const customCrop = fit === "cover" && crop && !sameCrop(crop, getClipCrop(media, canvas)) ? crop : undefined;
  if (captions !== undefined && (caption !== undefined || captionPosition !== undefined))
    throw new Error("Choose either timed captions or a whole-clip caption.");
  const position = readCaptionPosition(captionPosition);
  const track = captions === undefined ? [] : readTimedCaptions(captions, bounds);
  if (caption) track.push({ ...selection, text: caption, position });
  return buildClipSource(uri, media, selection, exportCanvases[resolution], fit, gainDb, customCrop, removed, track);
}

function buildClipSource(
  uri: string,
  { width, height }: ClipMetadata,
  selection: ClipFrameRange,
  targetCanvas: PlanCanvas,
  fit: VideoLayer["fit"],
  gainDb: number,
  crop?: Crop,
  cuts?: ClipFrameRange[],
  captions: TimedCaption[] = [],
): string {
  if (!Number.isFinite(gainDb) || gainDb < -60 || gainDb > 12) {
    throw new RangeError("Clip gain must be between -60 and 12 dB.");
  }
  const { fps } = targetCanvas;
  const { startFrame, endFrame } = selection;
  const timelineEndUs = frameToUs(endFrame - startFrame, fps);
  const assetId = "clip";
  const sourceSize = { width, height };
  const cropPx = cropRect(sourceSize, crop);
  const transform = fitMatrix(sourceSize, targetCanvas, fit, cropPx);
  const layers: RenderPlan["layers"] = [];
  const audio: AudioEntry[] = [];
  let cursor = 0;
  for (const range of sourceRanges(selection, cuts)) {
    const sourceStartUs = frameToUs(range.startFrame, fps);
    const sourceEndUs = frameToUs(range.endFrame, fps);
    const startUs = frameToUs(cursor, fps);
    cursor += range.endFrame - range.startFrame;
    const endUs = frameToUs(cursor, fps);
    const source: SourceTiming = {
      assetUri: assetId,
      sourceStartUs,
      sourceEndUs,
      // Equal frame counts can differ by one microsecond when rounded at different offsets.
      rate: (sourceEndUs - sourceStartUs) / (endUs - startUs),
      afterEnd: "hold",
      fitMode: "trim",
    };
    const itemIndex = audio.length;
    const clip = {
      id: `video/${itemIndex}`,
      kind: "video",
      slotId: assetId,
      startUs,
      endUs,
      source,
      gainDb,
      fadeInUs: 0,
      fadeOutUs: 0,
    } as const satisfies AudioEntry;
    audio.push(clip);
    layers.push({ ...clip, trackId: "video", itemIndex, z: 0, opacity: 1, fit, sourceSize, cropPx, transform });
  }
  for (const cue of captions) {
    // Cues and trim are both on the shortened timeline, so a cue can span several source ranges.
    const first = Math.max(cue.startFrame, startFrame);
    const end = Math.min(cue.endFrame, endFrame);
    if (first >= end) continue;
    const startUs = frameToUs(first - startFrame, fps);
    const endUs = frameToUs(end - startFrame, fps);
    // Hidden cues must not renumber visible layers and invalidate an otherwise identical export.
    const itemIndex = layers.length - audio.length;
    layers.push(singleClipCaptionLayer(cue.text, targetCanvas, endUs, cue.position, startUs, itemIndex));
  }
  layers.sort((a, b) => a.startUs - b.startUs || a.z - b.z || a.itemIndex - b.itemIndex);
  const plan: RenderPlan = {
    renderPlanVersion: RENDER_PLAN_VERSION,
    templateId: "single-clip",
    canvas: targetCanvas,
    durationUs: timelineEndUs,
    layers,
    transitions: [],
    audio,
    warnings: [],
  };
  return JSON.stringify({ plan, assets: { [assetId]: uri } });
}
