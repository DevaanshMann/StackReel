import { frameToUs } from "@stackreel/core";
import { footageTemplate } from "./footage-reel";
import type { FootageShot } from "./footage-reel";
import { getVideoSlots } from "./template-editor";
import { sourceFrameFor } from "./clip-cuts";
import { canvas } from "./clip-source";
import type { ReelFilmstripSample } from "./reel-filmstrip";
import type { SingleClip, SingleClipRecovery } from "./single-clip-draft";
import type { TemplateClip, TemplateVideoSlot } from "./template-editor";
import { getStoryboardShots } from "./template-storyboard";

export type TemplateProjectDraft = {
  footageShots?: readonly FootageShot[];
  name?: string | null;
  clips: Readonly<Record<string, TemplateClip>>;
  missingSlots: readonly string[];
  missingMusic: boolean;
  loadError?: string;
};

export type SingleProjectDraft = {
  clip: Pick<SingleClip, "uri" | "selection" | "cuts"> | null;
  recovery?: SingleClipRecovery;
  loadError?: string;
};

export type ProjectSummary = {
  cover: ReelFilmstripSample;
  status: string;
  tone: "neutral" | "ready" | "warning";
  detail: string;
};

export function getTemplateProjectSummary(
  slots: readonly TemplateVideoSlot[],
  draft: TemplateProjectDraft,
): ProjectSummary {
  if (draft.loadError) return { cover: null, status: "Unavailable", tone: "warning", detail: draft.loadError };

  if (draft.footageShots) slots = getVideoSlots(footageTemplate(draft.footageShots));
  const ready = getStoryboardShots(slots, draft.clips, draft.missingSlots).filter((shot) => shot.status === "Ready");
  const first = ready[0];
  const cover =
    first?.clip && first.thumbnailTimeUs !== undefined ? { uri: first.clip.uri, timeUs: first.thumbnailTimeUs } : null;
  const detail = `${ready.length} of ${slots.length} ${slots.length === 1 ? "shot" : "shots"}`;
  if (draft.missingSlots.length || draft.missingMusic)
    return { cover, status: "Missing media", tone: "warning", detail };
  if (!first) return { cover, status: "Needs footage", tone: "neutral", detail };
  if (ready.length === slots.length) return { cover, status: "Ready to edit", tone: "ready", detail };
  return { cover, status: "In progress", tone: "neutral", detail };
}

export function getSingleProjectSummary({ clip, recovery, loadError }: SingleProjectDraft): ProjectSummary {
  if (recovery) return { cover: null, status: "Missing media", tone: "warning", detail: "Relink the original video." };
  if (loadError) return { cover: null, status: "Unavailable", tone: "warning", detail: loadError };
  if (!clip) return { cover: null, status: "Empty draft", tone: "neutral", detail: "No video added" };

  const { startFrame, endFrame } = clip.selection;
  const frames = endFrame - startFrame;
  const middleFrame = sourceFrameFor(startFrame + Math.floor(frames / 2), clip.cuts);
  return {
    cover: { uri: clip.uri, timeUs: frameToUs(middleFrame, canvas.fps) },
    status: "Ready to edit",
    tone: "ready",
    detail: `${Number((frames / canvas.fps).toFixed(2))} s`,
  };
}
