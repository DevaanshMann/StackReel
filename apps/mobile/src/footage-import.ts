import { probeVideo } from "@stackreel/engine";
import { nextDraftName } from "./draft-names";
import { allocateDraftMedia, discardPickerCopy } from "./draft-files";
import { clipFrames, footageFamily } from "./footage-reel";
import type { FootageShot } from "./footage-reel";
import { createDraftSource, saveTemplateDraft, withNewTemplateDraft } from "./template-drafts";
import { createTemplateClip } from "./template-editor";
import type { TemplateClip } from "./template-editor";
import { copyPickedVideo } from "./template-video-import";
import { importSingleClipDraft } from "./single-clip-draft";
import type { VideoPickerSource } from "./video-picker";
import { pickOrderedVideos } from "./video-picker";

export type FootageProgress =
  { kind: "preparing" } | { kind: "importing"; number: number; total: number; filename: string };

export async function startFootageDraft(
  draftId: string,
  source: VideoPickerSource,
  isCurrent: () => boolean,
  siblings: Readonly<Record<string, { name?: string | null }>> = {},
  onProgress?: (progress: FootageProgress) => void,
) {
  onProgress?.({ kind: "preparing" });
  const videos = await pickOrderedVideos(0, source);
  if (!videos?.length) return null;
  const selection = videos;
  async function importItem<T>(index: number, run: () => Promise<T>): Promise<T> {
    const { name } = selection[index]!;
    onProgress?.({ kind: "importing", number: index + 1, total: selection.length, filename: name });
    try {
      return await run();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "The video could not be read.";
      throw new Error(`Clip ${index + 1} of ${selection.length}, “${name}”: ${detail}`, { cause });
    }
  }
  try {
    if (!isCurrent()) return null;
    if (videos.length === 1) {
      const asset = videos[0]!;
      const clip = await importItem(0, async () => {
        const media = await probeVideo(asset.uri);
        return importSingleClipDraft(asset, media, isCurrent, draftId);
      });
      return clip ? { kind: "single" as const, clip } : null;
    }
    return await withNewTemplateDraft(footageFamily, draftId, async (directory) => {
      const clips: Record<string, TemplateClip> = {};
      const footageShots: FootageShot[] = [];
      const lastUse = new Map(videos.map(({ uri }, index) => [uri, index]));
      for (const [index, asset] of videos.entries()) {
        const id = `shot-${index + 1}`;
        const clip = await importItem(index, async () => {
          const metadata = await probeVideo(asset.uri);
          if (!isCurrent()) return null;
          const target = allocateDraftMedia(directory, asset.draftFileName);
          const slot = { id, label: `Clip ${index + 1}`, minDurationUs: 1, trimDurationUs: 1, freeTrim: true };
          const staged = createTemplateClip(slot, target.uri, asset.name, metadata);
          await copyPickedVideo(asset.uri, target, lastUse.get(asset.uri) !== index);
          return staged;
        });
        if (!clip || !isCurrent()) return null;
        clips[id] = clip;
        footageShots.push({ id, frames: clipFrames(clip) });
      }
      const base = videos[0]!.name.replace(/\.[^.]+$/, "").trim() || "Footage reel";
      const name = Object.values(siblings).some((draft) => draft.name?.toLowerCase() === base.toLowerCase())
        ? nextDraftName(base, siblings)
        : base;
      const draft = {
        name,
        footageShots,
        clips,
        music: null,
        textOverrides: {},
        missingSlots: [],
        recoverableSlots: {},
        missingMusic: false,
        recoverableMusic: null,
      };
      const source = createDraftSource(footageFamily, draft);
      if (!source) throw new Error("The selected footage could not be assembled.");
      saveTemplateDraft(footageFamily, draft, draftId);
      return { kind: "template" as const, draft: { ...draft, source, outputUri: null } };
    });
  } finally {
    for (const uri of new Set(videos.map(({ uri }) => uri))) discardPickerCopy(uri);
  }
}
