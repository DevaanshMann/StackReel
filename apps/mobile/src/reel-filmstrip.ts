import { frameToUs, rangeContains, usToFrame } from "@stackreel/core";
import type { RenderPlan, VideoLayer } from "@stackreel/core";
import { filmstripSamples } from "./trim-filmstrip";

export type ReelFilmstripSample = { uri: string; timeUs: number } | null;

/** Samples the source footage behind each slice of the reel, including the final frame of held shots. */
export function getReelFilmstrip(source: string): ReelFilmstripSample[] {
  try {
    const { plan, assets }: { plan: RenderPlan; assets: Record<string, string> } = JSON.parse(source);
    const { fps } = plan.canvas;
    const frames = usToFrame(plan.durationUs, fps, "round");
    const videos = plan.layers
      .filter((layer): layer is VideoLayer => layer.kind === "video" && layer.opacity > 0)
      .sort((a, b) => b.z - a.z || b.itemIndex - a.itemIndex);

    return filmstripSamples(0, frames).map((frame) => {
      const timeUs = Math.floor((frameToUs(frame, fps) + frameToUs(frame + 1, fps)) / 2);
      const layer = videos.find((video) => {
        if (!rangeContains(video, timeUs)) return false;
        // A tile has room for one source. Use the dominant side of a dissolve or slide.
        return !plan.transitions.some((transition) => {
          if (!rangeContains(transition, timeUs)) return false;
          const firstHalf = timeUs - transition.startUs < (transition.endUs - transition.startUs) / 2;
          return video.id === (firstHalf ? transition.toLayerId : transition.fromLayerId);
        });
      });
      if (!layer) return null;

      const { assetUri, sourceStartUs, sourceEndUs, rate, afterEnd } = layer.source;
      const uri = assets[assetUri];
      const length = sourceEndUs - sourceStartUs;
      if (typeof uri !== "string" || !uri || sourceStartUs < 0 || length <= 0 || !(rate > 0)) return null;
      const elapsed = Math.floor((timeUs - layer.startUs) * rate);
      const offset = afterEnd === "loop" ? elapsed % length : Math.min(elapsed, length - 1);
      const sampleUs = sourceStartUs + offset;
      return Number.isSafeInteger(sampleUs) ? { uri, timeUs: sampleUs } : null;
    });
  } catch {
    // Thumbnails are optional when reopening an unreadable or unsupported preview source.
    return [];
  }
}
