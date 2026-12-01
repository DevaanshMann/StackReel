import { frameToUs, rangeContains, usToFrame } from "@stackreel/core";
import type { RenderPlan, VideoLayer } from "@stackreel/core";
import { trimBoundaryPreviewUs } from "./trim-filmstrip";

/** Seek inside the source-only crop preview to the selected shot's frame at a reel cue. */
export function getReframePreviewCueUs(source: string | null, slotId: string, reelCueUs: number, trimInUs: number) {
  if (!source || !Number.isSafeInteger(reelCueUs)) return 0;
  try {
    const { plan, assets }: { plan: RenderPlan; assets: Record<string, string> } = JSON.parse(source);
    const { fps } = plan.canvas;
    const reelFrame = usToFrame(Math.max(0, Math.min(reelCueUs, plan.durationUs - 1)), fps);
    const frameUs = frameToUs(reelFrame, fps);
    const [layer] = plan.layers
      .filter(
        (item): item is VideoLayer =>
          item.kind === "video" && item.slotId === slotId && item.opacity > 0 && rangeContains(item, frameUs),
      )
      .sort((a, b) => b.z - a.z || b.itemIndex - a.itemIndex);
    if (!layer || !assets[layer.source.assetUri]) return 0;

    const { sourceStartUs, sourceEndUs, rate, afterEnd } = layer.source;
    const lengthUs = sourceEndUs - sourceStartUs;
    if (lengthUs <= 0 || !Number.isFinite(rate) || rate <= 0) return 0;
    // The native composition rounds each pass to whole microseconds before starting the next loop.
    const passUs = Math.max(1, Math.round(lengthUs / rate));
    const elapsedUs = frameUs - layer.startUs;
    const withinPassUs = afterEnd === "loop" ? elapsedUs % passUs : elapsedUs;
    // The reel and source have independently rounded frame starts. Allow a microsecond at a
    // boundary, but always stay inside the last retained frame, including during a hold.
    const mappedUs = Math.min(sourceEndUs - 1, sourceStartUs + Math.round(withinPassUs * rate) + 1);
    const sourceFrame = usToFrame(mappedUs, fps);
    const originFrame = usToFrame(trimInUs, fps, "ceil");
    return trimBoundaryPreviewUs(originFrame, "startFrame", sourceFrame, fps);
  } catch {
    return 0;
  }
}
