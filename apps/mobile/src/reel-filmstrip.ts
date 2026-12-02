import { frameToUs, rangeContains, usToFrame } from "@stackreel/core";
import type { RenderPlan, TimeRange, VideoLayer } from "@stackreel/core";
import { filmstripSamples } from "./trim-filmstrip";
import { getVolumeGainDb } from "./volume";

export type ReelFilmstripSample = { uri: string; timeUs: number } | null;

type ReelTimelineMedia = {
  durationUs: number;
  music: (TimeRange & { muted: boolean }) | undefined;
  samples: ReelFilmstripSample[];
};

/** Sample the actual sources under the timeline, including the final frame of held shots. */
export function getReelTimelineMedia(source: string): ReelTimelineMedia {
  try {
    const { plan, assets }: { plan: RenderPlan; assets: Record<string, string> } = JSON.parse(source);
    const { fps } = plan.canvas;
    const frames = usToFrame(plan.durationUs, fps, "round");
    const videos = plan.layers
      .filter((layer): layer is VideoLayer => layer.kind === "video" && layer.opacity > 0)
      .sort((a, b) => b.z - a.z || b.itemIndex - a.itemIndex);

    const samples = filmstripSamples(0, frames).map((frame) => {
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
    const entry = plan.audio?.find((audio) => audio.kind === "music" && assets[audio.source.assetUri]);
    const music = entry && { startUs: entry.startUs, endUs: entry.endUs, muted: entry.gainDb <= getVolumeGainDb(0) };
    return { durationUs: plan.durationUs, samples, music };
  } catch {
    // Thumbnails are optional when reopening an unreadable or unsupported preview source.
    return { durationUs: 0, music: undefined, samples: [] };
  }
}

export function getReelFilmstrip(source: string): ReelFilmstripSample[] {
  return getReelTimelineMedia(source).samples;
}
