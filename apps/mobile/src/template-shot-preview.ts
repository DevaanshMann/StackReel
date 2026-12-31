import { frameToUs, PLAN_DEFAULTS, rangeContains, usToFrame } from "@stackreel/core";
import type { RenderPlan, VideoLayer } from "@stackreel/core";
import { createClipSource } from "./clip-source";
import type { ClipMetadata } from "./clip-source";
import { defaultClipReframe, getClipCrop, sameCrop } from "./clip-reframe";
import type { MobileTemplate, TemplateClip } from "./template-editor";
import { footageFamilyId } from "./footage-reel";

export function trimPlayheadFrame(startFrame: number, durationFrames: number, sourceCueUs: number, fps: number) {
  return startFrame + Math.min(durationFrames - 1, usToFrame(sourceCueUs, fps));
}

/** The source monitor can seek over the entire file without rebuilding a composition while the trim moves. */
export function createShotMonitor(
  template: MobileTemplate,
  slotId: string,
  clip: TemplateClip,
  media: ClipMetadata,
  gainDb: number,
  reelSource: null,
  cueUs: number,
): string;
export function createShotMonitor(
  template: MobileTemplate,
  slotId: string,
  clip: TemplateClip,
  media: ClipMetadata,
  gainDb: number,
  reelSource: string | null,
  cueUs: number,
): string | null;
export function createShotMonitor(
  template: MobileTemplate,
  slotId: string,
  clip: TemplateClip,
  media: ClipMetadata,
  gainDb: number,
  reelSource: string | null,
  cueUs: number,
) {
  const canvas = { ...template.canvas, background: template.canvas.background ?? PLAN_DEFAULTS.background };
  const frameUs = frameToUs(usToFrame(Math.max(0, Math.min(cueUs, template.durationUs - 1)), canvas.fps), canvas.fps);
  const items = template.tracks.flatMap((track) =>
    track.type === "video" ? track.items.filter((item) => item.slot === slotId) : [],
  );
  const item =
    [...items].reverse().find((item) => item.startUs <= frameUs && frameUs < item.startUs + item.durationUs) ??
    items[0];
  const fitted = template.id === footageFamilyId && item?.fit === "contain";
  const crop = !fitted && clip.reframe && getClipCrop(clip, canvas, clip.reframe);
  const customCrop = crop && !sameCrop(crop, getClipCrop(clip, canvas, defaultClipReframe)) ? crop : undefined;
  const fallback = createClipSource(clip.uri, media, canvas, item?.fit ?? PLAN_DEFAULTS.fit, gainDb, customCrop);
  if (!reelSource) return fallback;

  const { plan: reel }: { plan: RenderPlan } = JSON.parse(reelSource);
  const layer = reel.layers
    .filter(
      (item): item is VideoLayer =>
        item.kind === "video" && item.slotId === slotId && item.opacity > 0 && rangeContains(item, frameUs),
    )
    .sort((a, b) => b.z - a.z || b.itemIndex - a.itemIndex)[0];
  if (!layer) return null;

  const monitor: { plan: RenderPlan; assets: Record<string, string> } = JSON.parse(fallback);
  const picture = monitor.plan.layers[0] as VideoLayer;
  Object.assign(picture, { fit: layer.fit, cropPx: layer.cropPx, transform: layer.transform, z: layer.z });
  // A stationary caption or sticker uses exactly the same rasterization as the paused reel.
  // Animated positions and the other side of a transition return with the composed reel on release.
  for (const overlay of reel.layers) {
    if (
      (overlay.kind !== "text" && overlay.kind !== "sticker") ||
      overlay.z < layer.z ||
      !rangeContains(overlay, frameUs)
    )
      continue;
    const { animation } = overlay;
    const elapsed = frameUs - overlay.startUs;
    const remaining = overlay.endUs - frameUs;
    let opacity = overlay.opacity;
    if (elapsed < animation.inDurationUs) {
      if (animation.in !== "fade") continue;
      opacity *= elapsed / animation.inDurationUs;
    } else if (remaining < animation.outDurationUs) {
      if (animation.out !== "fade") continue;
      opacity *= remaining / animation.outDurationUs;
    }
    monitor.plan.layers.push({
      ...overlay,
      startUs: 0,
      endUs: monitor.plan.durationUs,
      opacity,
      animation: { in: "none", out: "none", inDurationUs: 0, outDurationUs: 0 },
    });
  }
  return JSON.stringify(monitor);
}
