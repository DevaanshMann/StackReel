import { probeVideo } from "@stackreel/engine";
import type { File } from "expo-file-system";
import { nextDraftName } from "./draft-names";
import { allocateDraftMedia, discardPickerCopy } from "./draft-files";
import { clipFrames, footageFamily, nextFootageId } from "./footage-reel";
import type { FootageShot } from "./footage-reel";
import {
  createDraftMediaFile,
  createDraftSource,
  discardStagedVideo,
  guardFootageImport,
  saveTemplateDraft,
  withNewTemplateDraft,
} from "./template-drafts";
import { createTemplateClip } from "./template-editor";
import type { TemplateClip } from "./template-editor";
import { copyPickedVideo } from "./template-video-import";
import { importSingleClipDraft } from "./single-clip-draft";
import type { SingleClip } from "./single-clip-draft";
import { singleFootagePrefix } from "./single-to-footage";
import type { PickedVideo, VideoPickerSource } from "./video-picker";
import { pickOrderedVideos } from "./video-picker";

export type FootageProgress =
  { kind: "preparing" } | { kind: "importing"; number: number; total: number; filename: string };

type FootageSelection = {
  videos: PickedVideo[];
  isCurrent: () => boolean;
  onProgress: ((progress: FootageProgress) => void) | undefined;
};

async function withSelection<T>(
  source: VideoPickerSource,
  isCurrent: () => boolean,
  onProgress: FootageSelection["onProgress"],
  run: (selection: FootageSelection) => Promise<T>,
) {
  onProgress?.({ kind: "preparing" });
  const videos = await pickOrderedVideos(0, source);
  if (!videos?.length) return null;
  try {
    if (!isCurrent()) return null;
    return await run({ videos, isCurrent, onProgress });
  } finally {
    for (const uri of new Set(videos.map(({ uri }) => uri))) discardPickerCopy(uri);
  }
}

async function importItem<T>(
  { videos, onProgress, isCurrent }: FootageSelection,
  index: number,
  run: (asset: PickedVideo) => Promise<T>,
) {
  const asset = videos[index]!;
  onProgress?.({ kind: "importing", number: index + 1, total: videos.length, filename: asset.name });
  if (!isCurrent()) return null;
  try {
    return await run(asset);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "The video could not be read.";
    throw new Error(`Clip ${index + 1} of ${videos.length}, “${asset.name}”: ${detail}`, { cause });
  }
}

async function stageShots(
  selection: FootageSelection,
  shots: readonly FootageShot[],
  insertAt: number,
  allocate: (name: string) => File,
) {
  const { videos, isCurrent } = selection;
  const footageShots = [...shots];
  const clips: Record<string, TemplateClip> = {};
  const lastUse = new Map(videos.map(({ uri }, index) => [uri, index]));
  for (const index of videos.keys()) {
    const id = nextFootageId(footageShots);
    const clip = await importItem(selection, index, async (asset) => {
      const metadata = await probeVideo(asset.uri);
      if (!isCurrent()) return null;
      const target = allocate(asset.draftFileName);
      const slot = { id, label: `Clip ${insertAt + index + 1}`, minDurationUs: 1, trimDurationUs: 1, freeTrim: true };
      const staged = createTemplateClip(slot, target.uri, asset.name, metadata);
      await copyPickedVideo(asset.uri, target, lastUse.get(asset.uri) !== index);
      return staged;
    });
    if (!clip || !isCurrent()) return null;
    clips[id] = clip;
    footageShots.splice(insertAt + index, 0, { id, frames: clipFrames(clip) });
  }
  return { footageShots, clips };
}

export async function addFootageClips({
  draftId,
  source,
  shots,
  afterId,
  isCurrent,
  onProgress,
  commit,
}: {
  draftId: string;
  source: VideoPickerSource;
  shots: readonly FootageShot[];
  afterId?: string | undefined;
  isCurrent: () => boolean;
  onProgress: (progress: FootageProgress) => void;
  commit: (added: { footageShots: FootageShot[]; clips: Record<string, TemplateClip> }, firstId: string) => void;
}) {
  const insertAt = afterId === undefined ? shots.length : shots.findIndex(({ id }) => id === afterId) + 1;
  if (afterId !== undefined && !insertAt) throw new Error("The selected clip is no longer available.");
  const checkRevision = guardFootageImport(draftId);
  await withSelection(source, isCurrent, onProgress, async (selection) => {
    const staged: File[] = [];
    try {
      checkRevision();
      const added = await stageShots(selection, shots, insertAt, (name) => {
        const target = createDraftMediaFile(footageFamily, name, draftId);
        staged.push(target);
        return target;
      });
      if (!added || !isCurrent()) return;
      checkRevision();
      commit(added, added.footageShots[insertAt]!.id);
      staged.length = 0;
    } finally {
      for (const file of staged) discardStagedVideo(file);
    }
  });
}

export async function startFootageDraft(
  draftId: string,
  source: VideoPickerSource,
  isCurrent: () => boolean,
  siblings: Readonly<Record<string, { name?: string | null }>> = {},
  onProgress?: (progress: FootageProgress) => void,
  initialClip?: SingleClip,
) {
  return withSelection(source, isCurrent, onProgress, async (selection) => {
    const { videos } = selection;
    if (!initialClip && videos.length === 1) {
      const clip = await importItem(selection, 0, async (asset) => {
        const media = await probeVideo(asset.uri);
        return importSingleClipDraft(asset, media, isCurrent, draftId);
      });
      return clip ? { kind: "single" as const, clip } : null;
    }
    return withNewTemplateDraft(footageFamily, draftId, async (directory) => {
      let prefix;
      if (initialClip) {
        // Keep all existing cuts on one independent copy, never moving the original draft's video.
        const target = allocateDraftMedia(directory, initialClip.uri);
        await copyPickedVideo(initialClip.uri, target, true);
        if (!isCurrent()) return null;
        prefix = singleFootagePrefix(initialClip, target.uri);
      }
      const shots = prefix?.footageShots ?? [];
      const added = await stageShots(selection, shots, shots.length, (name) => allocateDraftMedia(directory, name));
      if (!added || !isCurrent()) return null;
      const base = (initialClip?.name ?? videos[0]!.name).replace(/\.[^.]+$/, "").trim() || "Footage reel";
      const name = Object.values(siblings).some((draft) => draft.name?.toLowerCase() === base.toLowerCase())
        ? nextDraftName(base, siblings)
        : base;
      const draft = {
        name,
        footageShots: added.footageShots,
        clips: { ...prefix?.clips, ...added.clips },
        music: null,
        textOverrides: prefix?.textOverrides ?? {},
        exportResolution: initialClip?.exportResolution ?? 720,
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
  });
}
