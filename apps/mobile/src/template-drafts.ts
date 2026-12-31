import { frameToUs, itemKey, usToFrame } from "@stackreel/core";
import { Id } from "@stackreel/template-schema";
import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import {
  allocateDraftMedia,
  commitDraftManifest,
  draftSnapshots,
  lastDraftSaveTime,
  mediaName,
  pendingName,
  readableSize,
  snapshotName,
} from "./draft-files";
import {
  createTemplateMusic,
  createTemplateSource,
  createTemplatePreviewSource,
  getTemplateCrop,
  getTemplateMusicStartRange,
  getTemplateTextFields,
  getTemplateTrimWindow,
  getVideoSlots,
  normalizeTemplateText,
  setTemplateClipVolume,
  setTemplateMusicStart,
  setTemplateMusicVolume,
} from "./template-editor";
import type {
  MobileTemplate,
  TemplateClip,
  TemplateMusic,
  TemplateTextOverrides,
  TemplateVideoSlot,
} from "./template-editor";

import {
  footageFamily,
  footageFamilyId,
  footageTemplate,
  readFootageShots,
  updateFootageLengths,
} from "./footage-reel";
import { isSingleClipResolution } from "./clip-source";
import type { ClipFrameRange, SingleClipResolution } from "./clip-source";
import type { FootageShot } from "./footage-reel";

export type TemplateDraftEdits = {
  footageShots?: readonly FootageShot[];
  exportResolution?: SingleClipResolution;
  name?: string | null;
  clips: Readonly<Record<string, TemplateClip>>;
  textOverrides: TemplateTextOverrides;
  music: TemplateMusic | null;
  missingSlots?: readonly string[];
  recoverableSlots?: Readonly<Record<string, string>>;
  missingMusic?: boolean;
  recoverableMusic?: Pick<TemplateMusic, "name" | "starterId"> | null;
};

const draftUuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const copyingDirectories = new Set<string>();
type SessionFiles = {
  historyMedia: Set<string>;
  allocated: Set<string>;
  staged: Set<string>;
  preserveRecoveryFiles: boolean;
};
const activeSessionFiles = new Map<string, SessionFiles>();
const maxHistoryEdits = 20;

function templateDirectory(template: MobileTemplate, root: "StackReelDrafts" | "StackReelDraftInstances") {
  return new Directory(Paths.document, root, Id.parse(template.id));
}

function draftDirectory(template: MobileTemplate, draftId: string) {
  if (draftId === template.id) return templateDirectory(template, "StackReelDrafts");
  if (!draftUuid.test(draftId)) throw new Error("Invalid draft ID.");
  return new Directory(templateDirectory(template, "StackReelDraftInstances"), draftId);
}

export function templateDraftSaveTime(template: MobileTemplate, draftId: string) {
  return lastDraftSaveTime(draftDirectory(template, draftId));
}

function hasDiscoverableDraft(directory: Directory) {
  try {
    if (directory.list().some((entry) => entry instanceof File && snapshotName.test(entry.name))) return true;
  } catch {
    // Keep an inaccessible directory visible so its individual load can report the failure.
    return true;
  }
  // An open editor can still be staging its first import.
  if (!activeSessionFiles.has(directory.uri)) pruneDraftFiles(directory, new Set());
  return false;
}

export function listTemplateDraftIds(template: MobileTemplate): string[] {
  const legacy = draftDirectory(template, template.id);
  const ids = legacy.exists && hasDiscoverableDraft(legacy) ? [template.id] : [];
  const instances = templateDirectory(template, "StackReelDraftInstances");
  if (instances.exists) {
    const saved = instances.list().flatMap((entry) => {
      if (!(entry instanceof Directory) || entry.name === template.id || !draftUuid.test(entry.name)) return [];
      return hasDiscoverableDraft(entry) ? [entry.name] : [];
    });
    ids.push(...saved.sort());
  }
  return ids;
}

export function removeDraftFile(file: File) {
  try {
    if (file.exists) file.delete();
    const session = activeSessionFiles.get(file.parentDirectory.uri);
    session?.allocated.delete(file.name);
    session?.staged.delete(file.name);
  } catch {
    // An interrupted cleanup can be retried the next time the draft is opened or saved.
  }
}

function pruneDraftFiles(directory: Directory, keep: ReadonlySet<string>) {
  // Discovery can run while a new draft is still copying media into its unpublished folder.
  const session = activeSessionFiles.get(directory.uri);
  if (copyingDirectories.has(directory.uri)) return;
  try {
    for (const entry of directory.list()) {
      if (!(entry instanceof File) || keep.has(entry.name)) continue;
      if (session?.historyMedia.has(entry.name) || session?.staged.has(entry.name)) continue;
      if (session?.preserveRecoveryFiles && !session.allocated.has(entry.name)) continue;
      if (entry.name === pendingName || snapshotName.test(entry.name) || mediaName.test(entry.name)) {
        removeDraftFile(entry);
      }
    }
    // Directory.delete() is recursive. Leave any unrecognized file or subdirectory in place.
    if (keep.size === 0 && directory.list().length === 0) directory.delete();
  } catch {
    // Cleanup must not turn a committed save into a failed edit.
  }
}

export function createDraftMediaFile(template: MobileTemplate, importedName: string, draftId = template.id) {
  const directory = draftDirectory(template, draftId);
  const file = allocateDraftMedia(directory, importedName);
  const session = activeSessionFiles.get(directory.uri);
  session?.allocated.add(file.name);
  session?.staged.add(file.name);
  return file;
}

function latestRevision(directory: Directory) {
  return directory.exists ? (draftSnapshots(directory).at(-1)?.revision ?? 0) : 0;
}

/** An add operation can outlive its editor or an intervening edit in the same session. */
export function guardFootageImport(draftId: string) {
  const directory = draftDirectory(footageFamily, draftId);
  const session = activeSessionFiles.get(directory.uri);
  const revision = latestRevision(directory);
  return () => {
    if (session !== activeSessionFiles.get(directory.uri) || latestRevision(directory) !== revision)
      throw new Error("The saved draft changed. Reopen it before adding clips.");
  };
}

export function discardStagedVideo(file: File) {
  const session = activeSessionFiles.get(file.parentDirectory.uri);
  // A UI callback can fail after the history commit has already published the file.
  if (session?.allocated.has(file.name)) {
    if (!session.staged.has(file.name)) return;
  } else {
    // The original session may have closed before the callback returned.
    try {
      const { manifest } = currentManifest(footageFamily, file.parentDirectory);
      const clips = Object.values(manifest?.clips ?? {});
      if (clips.some((clip) => hasDraftMediaFile(clip) && clip.file === file.name)) return;
    } catch {
      // Keep possible recovery files until a readable cold load.
      return;
    }
  }
  removeDraftFile(file);
}

export function deleteTemplateDraft(template: MobileTemplate, draftId = template.id) {
  const directory = draftDirectory(template, draftId);
  if (!directory.exists) return;

  // Delete the current snapshot last so an interrupted deletion cannot restore an older revision.
  for (const { file } of draftSnapshots(directory)) file.delete();
  activeSessionFiles.delete(directory.uri);
  pruneDraftFiles(directory, new Set());
}

export function renameTemplateDraft(template: MobileTemplate, name: string, draftId = template.id) {
  const trimmedName = name.trim();
  if (!trimmedName) throw new Error("Enter a name for the draft.");

  const directory = draftDirectory(template, draftId);
  const snapshots = draftSnapshots(directory);
  const snapshot = snapshots.at(-1);
  if (!snapshot) throw new Error("The saved draft is unavailable.");
  const { saved } = readDraftManifest(template, snapshot.file);

  // Keep the stored edits and media references, including files the editor could not reopen.
  commitDraftManifest(directory, snapshot.revision, { ...saved, name: trimmedName });
  for (const { file } of snapshots) removeDraftFile(file);
}

/** Reserve a new instance folder. The writer publishes its first manifest or returns null to cancel. */
export async function withNewTemplateDraft<T>(
  template: MobileTemplate,
  draftId: string,
  write: (directory: Directory) => Promise<T>,
): Promise<T> {
  if (draftId === template.id) throw new Error("A new draft needs a unique ID.");
  const directory = draftDirectory(template, draftId);
  directory.parentDirectory.create({ intermediates: true, idempotent: true });
  directory.create();
  copyingDirectories.add(directory.uri);
  let committed = false;
  try {
    const result = await write(directory);
    committed = result !== null;
    return result;
  } finally {
    copyingDirectories.delete(directory.uri);
    if (!committed) pruneDraftFiles(directory, new Set());
  }
}

export async function duplicateTemplateDraft(template: MobileTemplate, sourceId: string, name: string) {
  const trimmedName = name.trim();
  if (!trimmedName) throw new Error("Enter a name for the draft.");
  const original = draftDirectory(template, sourceId);
  const snapshot = draftSnapshots(original).at(-1);
  if (!snapshot) throw new Error("The saved draft is unavailable.");
  const manifest = readDraftManifest(template, snapshot.file);
  const saved = { ...manifest.saved, name: trimmedName };
  const files = new Set<string>();
  for (const reference of [...Object.values(manifest.clips), manifest.saved.music]) {
    if (hasDraftMediaFile(reference)) files.add(reference.file);
  }

  const instances = templateDirectory(template, "StackReelDraftInstances");
  let draftId = randomUUID();
  while (draftId === template.id || new Directory(instances, draftId).exists) draftId = randomUUID();
  return withNewTemplateDraft(template, draftId, async (destination) => {
    for (const basename of files) {
      const file = new File(original, basename);
      if (file.exists) await file.copy(new File(destination, basename));
    }
    const draft = restoreDraftEdits(destination, { ...manifest, saved });
    const source = createDraftSource(template, draft);
    commitDraftManifest(destination, 0, saved);
    return { draftId, draft, source };
  });
}

type Manifest = ReturnType<typeof readDraftManifest>;
type RenderState = { source: string | null; outputUri: string | null };

function currentManifest(template: MobileTemplate, directory: Directory) {
  const snapshot = directory.exists ? draftSnapshots(directory).at(-1) : undefined;
  // Never overwrite an unsupported or unreadable snapshot.
  return snapshot
    ? { revision: snapshot.revision, manifest: readDraftManifest(template, snapshot.file) }
    : { revision: 0, manifest: null };
}

function footageResolution(value: unknown): SingleClipResolution {
  if (value === undefined) return 720;
  if (!isSingleClipResolution(value)) throw new RangeError("Invalid footage reel resolution.");
  return value;
}

function buildDraftManifest(
  directory: Directory,
  {
    name,
    clips,
    textOverrides,
    music,
    footageShots,
    exportResolution,
    missingSlots = [],
    missingMusic = false,
  }: TemplateDraftEdits,
  previous: Manifest | null,
) {
  function storeAsset(asset: TemplateClip | TemplateMusic, original: unknown) {
    const { uri, ...settings } = asset;
    const file = new File(uri).name;
    if (!mediaName.test(file) || new File(directory, file).uri !== uri) {
      throw new Error("The draft can only save media imported into its own folder.");
    }
    // Keep extension fields on the same asset, including when its slot changes.
    const originalAsset =
      hasDraftMediaFile(original) && original.file === file
        ? original
        : Object.values(previous?.clips ?? {}).find((entry) => hasDraftMediaFile(entry) && entry.file === file);
    const prior = record(originalAsset) ? originalAsset : {};
    const reframe =
      "reframe" in asset && asset.reframe
        ? { ...(record(prior.reframe) ? prior.reframe : {}), ...asset.reframe }
        : undefined;
    return { ...prior, volumePercent: undefined, ...settings, reframe, file };
  }

  const storedClips: [string, unknown][] = Object.entries(clips).map(([slot, clip]) => [
    slot,
    storeAsset(clip, previous?.clips[slot]),
  ]);
  let storedMusic: unknown = music
    ? { ...storeAsset(music, previous?.saved.music), startFrame: music.startFrame }
    : null;
  if (previous) {
    for (const slot of missingSlots) {
      if (!Object.hasOwn(clips, slot) && Object.hasOwn(previous.clips, slot)) {
        storedClips.push([slot, previous.clips[slot]]);
      }
    }
    if (missingMusic && !music) storedMusic = previous.saved.music ?? null;
  }

  return {
    ...previous?.saved,
    version: 1,
    // Override the previous snapshot even when returning to the implicit 720p default.
    ...(footageShots && {
      footageShots,
      exportResolution: footageResolution(exportResolution) === 720 ? undefined : exportResolution,
    }),
    name: name ?? undefined,
    clips: Object.fromEntries(storedClips),
    textOverrides,
    music: storedMusic,
  };
}

// Collect safe basenames from the raw manifest, even for unavailable or unrecognized media settings.
function collectMediaFiles(value: unknown, files: Set<string>) {
  if (!record(value) && !Array.isArray(value)) return;
  if (hasDraftMediaFile(value)) files.add(value.file);
  for (const item of Object.values(value)) collectMediaFiles(item, files);
}

function publishManifest(directory: Directory, revision: number, saved: Record<string, unknown>) {
  const keep = new Set<string>();
  collectMediaFiles(saved, keep);
  directory.create({ intermediates: true, idempotent: true });
  keep.add(commitDraftManifest(directory, revision, saved));
  // Other imports can still be copying. Only the published references are finished staging.
  const session = activeSessionFiles.get(directory.uri);
  if (session) for (const name of keep) session.staged.delete(name);
  return keep;
}

export function saveTemplateDraft(template: MobileTemplate, edits: TemplateDraftEdits, draftId = template.id) {
  const directory = draftDirectory(template, draftId);
  const { revision, manifest } = currentManifest(template, directory);
  const next = fitFootageTimeline(edits);
  const keep = publishManifest(directory, revision, buildDraftManifest(directory, next, manifest));
  pruneDraftFiles(directory, keep);
}

function fitFootageTimeline<T extends TemplateDraftEdits>(draft: T): T {
  if (!draft.footageShots) return draft;
  const footageShots = updateFootageLengths(draft.footageShots, draft.clips);
  let music = draft.music;
  if (music?.startFrame) {
    // A lengthened reel can push an existing music start beyond the last whole window.
    const durationUs = footageTemplate(footageShots, draft.exportResolution).durationUs;
    const fromStart = { ...music, startFrame: 0 };
    const { maxFrame } = getTemplateMusicStartRange(fromStart, durationUs);
    if (music.startFrame > maxFrame) music = setTemplateMusicStart(fromStart, maxFrame, durationUs);
  }
  return { ...draft, footageShots, music };
}

/** The open inspector auditions the provisional timeline, including its music mix and other shots. */
export function createFootageTrimPreview(draft: TemplateDraftEdits, slotId: string, selection: ClipFrameRange) {
  const clip = draft.clips[slotId];
  if (!draft.footageShots || !clip) throw new Error("The shot is unavailable.");
  const updated = {
    ...clip,
    trimInUs: frameToUs(selection.startFrame, 30),
    trimOutUs: frameToUs(selection.endFrame, 30),
  };
  return createFootagePlaybackPreview({ ...draft, clips: { ...draft.clips, [slotId]: updated } }, draft.footageShots);
}

/** Match the committed timing, including a music start clamped by a longer edit. */
export function createFootagePlaybackPreview(draft: TemplateDraftEdits, shots: readonly FootageShot[]) {
  const next = fitFootageTimeline({ ...draft, footageShots: shots });
  const source = createTemplatePreviewSource(
    footageTemplate(next.footageShots, next.exportResolution),
    next.clips,
    next.textOverrides,
    next.music,
  );
  if (!source) throw new Error("The footage preview is unavailable.");
  return source;
}

export function createDraftSource(template: MobileTemplate, draft: TemplateDraftEdits) {
  return createTemplateSource(
    draft.footageShots ? footageTemplate(draft.footageShots, draft.exportResolution) : template,
    draft.clips,
    draft.textOverrides,
    draft.music,
  );
}

function renderDraftUpdate(template: MobileTemplate, draft: TemplateDraftEdits, current: RenderState) {
  const source = createDraftSource(template, draft);
  const render = { source, outputUri: source === current.source ? current.outputUri : null };
  return draft.footageShots
    ? {
        ...render,
        footageShots: draft.footageShots,
        music: draft.music,
        exportResolution: footageResolution(draft.exportResolution),
      }
    : render;
}

export function commitTemplateDraftUpdate(
  template: MobileTemplate,
  draft: TemplateDraftEdits & RenderState,
  draftId = template.id,
) {
  draft = fitFootageTimeline(draft);
  const render = renderDraftUpdate(template, draft, draft);
  saveTemplateDraft(template, draft, draftId);
  return render;
}

// Object key order can change when clips are swapped or restored from a missing slot.
function comparableManifest(saved: Record<string, unknown>) {
  return JSON.stringify(saved, (_key, value: unknown) =>
    record(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

type HistoryEntry = { label: string; manifest: Manifest };
export type TemplateDraftSession = ReturnType<typeof createTemplateDraftSession>;

export function createTemplateDraftSession(template: MobileTemplate, draftId = template.id) {
  const directory = draftDirectory(template, draftId);
  // A footage editor can start with a long picker operation before its first commit.
  let lastRevision: number | undefined;
  let openError: Error | undefined;
  if (template.id === footageFamilyId) {
    try {
      lastRevision = latestRevision(directory);
    } catch (cause) {
      // Session setup runs during navigation. Keep the reel visible but refuse unverified writes.
      openError = new Error("Couldn’t verify the saved draft. Reopen it before editing.", { cause });
    }
  }
  const sessionFiles: SessionFiles = {
    historyMedia: new Set(),
    allocated: new Set(),
    staged: new Set(),
    preserveRecoveryFiles: false,
  };
  activeSessionFiles.set(directory.uri, sessionFiles);
  let past: HistoryEntry[] = [];
  let future: HistoryEntry[] = [];
  let musicRelinkRevision: number | undefined;

  function current() {
    if (activeSessionFiles.get(directory.uri) !== sessionFiles) throw new Error("The draft session has ended.");
    if (openError) throw openError;
    const state = currentManifest(template, directory);
    if (lastRevision !== undefined && state.revision !== lastRevision) {
      throw new Error("The saved draft changed. Reopen it before editing.");
    }
    return state;
  }

  let footageRelinkRevision: number | undefined;

  function missingSlot(slotId: string) {
    const { revision, manifest } = current();
    const original = manifest?.clips[slotId];
    if (!manifest || !hasDraftMediaFile(original)) throw new Error("The saved slot is unavailable for relinking.");
    // Split shots share a draft file even after reordering. Fixed template slots recover independently.
    const bindings = getVideoSlots(manifest.template).flatMap((slot) => {
      if (!manifest.footageShots && slot.id !== slotId) return [];
      const binding = manifest.clips[slot.id];
      if (!hasDraftMediaFile(binding) || binding.file !== original.file) return [];
      return [{ slot, binding, savedClip: readClipSettings(manifest.template, slot, binding, directory) }];
    });
    if (!bindings.length) throw new Error("The saved slot is unavailable for relinking.");
    if (hasReadableMedia(new File(directory, original.file))) throw new Error("The saved video is already available.");
    function validate(imported: TemplateClip) {
      for (const { slot, savedClip } of bindings) checkRelinkSource(slot, savedClip, imported);
    }
    return { bindings, validate, revision, manifest };
  }

  function missingSoundtrack() {
    const { revision, manifest } = current();
    const original = manifest?.saved.music;
    if (!manifest || !hasDraftMediaFile(original))
      throw new Error("The saved soundtrack is unavailable for relinking.");
    const savedMusic = readMusicSettings(manifest.template, original, directory);
    if (hasReadableMedia(new File(savedMusic.uri))) throw new Error("The saved soundtrack is already available.");
    if (!musicRecoveryInfo(original, savedMusic)) throw new Error("The saved soundtrack settings are unsupported.");
    return { revision, manifest, original, savedMusic };
  }

  function stagedFile(uri: string, kind: "video" | "soundtrack") {
    const file = new File(uri);
    if (new File(directory, file.name).uri !== file.uri || !sessionFiles.staged.has(file.name))
      throw new Error(`The selected ${kind} must be staged in this draft.`);
    if (!hasReadableMedia(file)) throw new Error(`The selected ${kind} is empty or unreadable.`);
    return file;
  }

  function publish(
    revision: number,
    saved: Record<string, unknown>,
    nextPast: HistoryEntry[],
    nextFuture: HistoryEntry[],
    degraded: boolean,
  ) {
    const files = new Set<string>();
    for (const entry of [...nextPast, ...nextFuture]) collectMediaFiles(entry.manifest.saved, files);
    const keep = publishManifest(directory, revision, saved);
    // Only a successful atomic rename changes history or releases any of its media.
    // A damaged reference can point at the wrong basename. Any pre-existing file or
    // revision could be needed for recovery, even if no readable reference names it.
    if (sessionFiles.preserveRecoveryFiles && lastRevision !== undefined) {
      removeDraftFile(new File(directory, `draft-${lastRevision}.json`));
    }
    sessionFiles.preserveRecoveryFiles ||= degraded;
    lastRevision = revision + 1;
    past = nextPast;
    future = nextFuture;
    sessionFiles.historyMedia = files;
    pruneDraftFiles(directory, keep);
  }

  function step(direction: "undo" | "redo", render: RenderState) {
    const entry = (direction === "undo" ? past : future).at(-1);
    if (!entry) return null;
    const { revision, manifest } = current();
    if (!manifest) throw new Error("The saved draft is unavailable.");
    const edits = restoreDraftEdits(directory, entry.manifest);
    const restored = { ...edits, ...renderDraftUpdate(template, edits, render) };
    const inverse = { label: entry.label, manifest };
    const degraded = isDegraded(edits) || isDegraded(restoreDraftEdits(directory, manifest));
    if (direction === "undo")
      publish(revision, entry.manifest.saved, past.slice(0, -1), [...future, inverse], degraded);
    else publish(revision, entry.manifest.saved, [...past, inverse], future.slice(0, -1), degraded);
    return restored;
  }

  return {
    get undoLabel() {
      return past.at(-1)?.label ?? null;
    },
    get redoLabel() {
      return future.at(-1)?.label ?? null;
    },
    commit(draft: TemplateDraftEdits & RenderState, label: string) {
      const { revision, manifest } = current();
      draft = fitFootageTimeline(draft);
      const render = renderDraftUpdate(template, draft, draft);
      const saved = buildDraftManifest(directory, draft, manifest);
      // A first edit can undo to an ordinary, named empty draft without deleting the project.
      const baseline =
        manifest ??
        parseDraftManifest(template, {
          version: 1,
          name: draft.name ?? undefined,
          ...(draft.footageShots && { footageShots: draft.footageShots }),
          clips: {},
          textOverrides: {},
          music: null,
        });
      const priorEdits = restoreDraftEdits(directory, baseline);
      // A legacy encoding of the same edits (e.g. an omitted music field) is a no-op.
      const comparable = buildDraftManifest(directory, priorEdits, baseline);
      if (comparableManifest(comparable) !== comparableManifest(saved)) {
        publish(
          revision,
          saved,
          [...past, { label, manifest: baseline }].slice(-maxHistoryEdits),
          [],
          isDegraded(priorEdits) || isDegraded(draft),
        );
      } else if (!manifest) {
        publish(revision, saved, past, future, false);
      }
      return render;
    },
    prepareRelink(slotId: string) {
      const { validate, revision, manifest } = missingSlot(slotId);
      // A change made while the picker or file copy is open must invalidate this recovery.
      lastRevision = revision;
      if (manifest.footageShots) footageRelinkRevision = revision;
      return validate;
    },
    relink(slotId: string, imported: TemplateClip, render: RenderState) {
      const { bindings, validate, revision, manifest } = missingSlot(slotId);
      if (footageRelinkRevision !== undefined && footageRelinkRevision !== revision)
        throw new Error("The saved draft changed. Reopen it before relinking.");
      validate(imported);
      const file = stagedFile(imported.uri, "video");
      const clips = { ...manifest.clips };
      for (const { slot, binding } of bindings) {
        clips[slot.id] = {
          ...binding,
          file: file.name,
          sourceStartUs: imported.sourceStartUs,
          sourceEndUs: imported.sourceEndUs,
        };
      }
      const saved = { ...manifest.saved, clips };
      const edits = restoreDraftEdits(directory, parseDraftManifest(template, saved));
      if (bindings.some(({ slot }) => !edits.clips[slot.id]))
        throw new Error("Couldn’t restore the saved video edits.");
      const restored = { ...edits, ...renderDraftUpdate(template, edits, render) };
      // Undo can start with the next edit without bringing back the missing file.
      publish(revision, saved, [], [], isDegraded(edits));
      footageRelinkRevision = undefined;
      return restored;
    },
    prepareMusicRelink() {
      const { savedMusic, revision } = missingSoundtrack();
      lastRevision = revision;
      musicRelinkRevision = revision;
      return (music: TemplateMusic) => checkMusicRelinkSource(savedMusic, music, template.canvas.fps);
    },
    relinkMusic(imported: TemplateMusic, render: RenderState) {
      const { revision, manifest, original, savedMusic } = missingSoundtrack();
      if (musicRelinkRevision !== undefined && musicRelinkRevision !== revision)
        throw new Error("The saved draft changed. Reopen it before relinking.");
      checkMusicRelinkSource(savedMusic, imported, template.canvas.fps);
      const file = stagedFile(imported.uri, "soundtrack");
      const music = {
        ...original,
        file: file.name,
        sourceStartUs: imported.sourceStartUs,
        sourceEndUs: imported.sourceEndUs,
      };
      const saved = { ...manifest.saved, music };
      const edits = restoreDraftEdits(directory, parseDraftManifest(template, saved));
      if (!edits.music) throw new Error("Couldn’t restore the saved soundtrack edits.");
      const restored = { ...edits, ...renderDraftUpdate(template, edits, render) };
      publish(revision, saved, [], [], isDegraded(edits));
      musicRelinkRevision = undefined;
      return restored;
    },
    undo: (render: RenderState) => step("undo", render),
    redo: (render: RenderState) => step("redo", render),
    close() {
      past = [];
      future = [];
      if (activeSessionFiles.get(directory.uri) !== sessionFiles) return;
      sessionFiles.historyMedia.clear();
      sessionFiles.staged.clear();
      try {
        readTemplateDraft(template, directory, true);
      } catch {
        // An unreadable current manifest must keep all its files. Retry on the next cold load.
      } finally {
        activeSessionFiles.delete(directory.uri);
        sessionFiles.allocated.clear();
      }
    },
  };
}

export function clearTemplateVideoSlot(draft: TemplateDraftEdits, slotId: string) {
  const { [slotId]: _cleared, ...clips } = draft.clips;
  const { [slotId]: _relinked, ...recoverableSlots } = draft.recoverableSlots ?? {};
  return { clips, missingSlots: (draft.missingSlots ?? []).filter((id) => id !== slotId), recoverableSlots };
}

export function removeFootageClip(draft: TemplateDraftEdits, slotId: string) {
  if (!draft.footageShots) throw new Error("You can only remove clips from footage reels.");
  const footageShots = draft.footageShots.filter((shot) => shot.id !== slotId);
  if (footageShots.length === draft.footageShots.length) throw new Error("The clip is unavailable.");
  if (!footageShots.length) throw new Error("Keep at least one clip in the reel.");
  const { [itemKey(`caption-${slotId}`, 0)]: _caption, ...textOverrides } = draft.textOverrides;
  return { ...clearTemplateVideoSlot(draft, slotId), footageShots, textOverrides };
}

export function clearTemplateMusic<T extends TemplateDraftEdits>({
  music: _music,
  missingMusic: _missingMusic,
  recoverableMusic: _recoverableMusic,
  ...draft
}: T) {
  return { ...draft, music: null, missingMusic: false, recoverableMusic: null };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasDraftMediaFile(value: unknown): value is Record<string, unknown> & { file: string } {
  return record(value) && typeof value.file === "string" && mediaName.test(value.file);
}

function readDraftManifest(template: MobileTemplate, snapshot: File) {
  return parseDraftManifest(template, JSON.parse(snapshot.textSync()));
}

function parseDraftManifest(template: MobileTemplate, saved: unknown) {
  if (!record(saved) || saved.version !== 1 || !record(saved.clips) || !record(saved.textOverrides)) {
    throw new Error("The saved draft has an unsupported format.");
  }
  const footageShots = template.id === footageFamilyId ? readFootageShots(saved.footageShots) : undefined;
  const exportResolution = footageResolution(footageShots ? saved.exportResolution : undefined);
  if (footageShots) template = footageTemplate(footageShots, exportResolution);
  const videoSlotIds = new Set(template.slots.filter((slot) => slot.kind === "video").map((slot) => slot.id));
  if (Object.keys(saved.clips).some((id) => !videoSlotIds.has(id))) {
    throw new Error("The saved draft references a video slot that is unavailable in this template.");
  }
  if (saved.music !== undefined && saved.music !== null && !template.audio?.music) {
    throw new Error("The saved draft references music that is unavailable in this template.");
  }
  const fields = getTemplateTextFields(template);
  const textOverrides: Record<string, string> = {};
  for (const [id, value] of Object.entries(saved.textOverrides)) {
    const field = fields.find((field) => field.id === id);
    if (!field) throw new Error(`The saved draft references an unavailable text field at "${id}".`);
    // A saved override remains explicit even when a newer template has the same default.
    textOverrides[id] = normalizeTemplateText(field, value);
  }
  return { saved, clips: saved.clips, textOverrides, template, footageShots, exportResolution };
}

function readAssetSettings(value: unknown, directory: Directory) {
  if (!hasDraftMediaFile(value)) {
    throw new Error("Invalid draft media reference.");
  }
  const file = new File(directory, value.file);
  if (
    typeof value.name !== "string" ||
    !Number.isSafeInteger(value.sourceStartUs) ||
    !Number.isSafeInteger(value.sourceEndUs)
  ) {
    throw new Error("Draft media is unavailable.");
  }
  if (value.volumePercent !== undefined && typeof value.volumePercent !== "number") {
    throw new Error("Invalid saved volume.");
  }
  return {
    uri: file.uri,
    name: value.name,
    sourceStartUs: value.sourceStartUs as number,
    sourceEndUs: value.sourceEndUs as number,
    volumePercent: value.volumePercent ?? 100,
  };
}

function readClipSettings(template: MobileTemplate, slot: TemplateVideoSlot, value: unknown, directory: Directory) {
  if (
    !record(value) ||
    typeof value.width !== "number" ||
    typeof value.height !== "number" ||
    typeof value.trimInUs !== "number" ||
    typeof value.trimOutUs !== "number"
  ) {
    throw new Error("Invalid saved video settings.");
  }
  const { volumePercent, ...asset } = readAssetSettings(value, directory);
  const clip: TemplateClip = {
    ...asset,
    width: value.width,
    height: value.height,
    trimInUs: value.trimInUs,
    trimOutUs: value.trimOutUs,
  };
  if (value.reframe !== undefined) {
    const reframe = value.reframe;
    if (
      !record(reframe) ||
      typeof reframe.zoom !== "number" ||
      typeof reframe.x !== "number" ||
      typeof reframe.y !== "number"
    ) {
      throw new Error("Invalid saved framing.");
    }
    clip.reframe = { zoom: reframe.zoom, x: reframe.x, y: reframe.y };
    getTemplateCrop(clip, template.canvas);
  }
  getTemplateTrimWindow(slot, clip);
  return setTemplateClipVolume(clip, volumePercent);
}

function checkRelinkSource(slot: TemplateVideoSlot, savedClip: TemplateClip, imported: TemplateClip) {
  if (savedClip.width !== imported.width || savedClip.height !== imported.height)
    throw new Error(`Select the original video with dimensions ${savedClip.width} × ${savedClip.height}.`);
  const expected = getTemplateTrimWindow(slot, savedClip);
  const selected = getTemplateTrimWindow(slot, imported);
  if (expected.firstFrame !== selected.firstFrame || expected.sourceEndFrame !== selected.sourceEndFrame)
    throw new Error("Select the original, untrimmed video. The source frame range differs from this draft.");
}

function readMusicSettings(template: MobileTemplate, value: unknown, directory: Directory) {
  if (!hasDraftMediaFile(value)) throw new Error("Invalid draft soundtrack reference.");
  const { uri, name, sourceStartUs, sourceEndUs, volumePercent } = readAssetSettings(value, directory);
  const track = createTemplateMusic(uri, name, { startUs: sourceStartUs, durationUs: sourceEndUs - sourceStartUs });
  if (value.starterId === "daybreak") track.starterId = value.starterId;
  const music = setTemplateMusicVolume(track, volumePercent);
  if (value.startFrame === undefined) return music;
  const { startFrame } = value;
  if (typeof startFrame !== "number" || !Number.isSafeInteger(startFrame) || startFrame < 0)
    throw new Error("Invalid saved music start.");
  // A longer revision of the template can leave less room to move the soundtrack.
  const { maxFrame } = getTemplateMusicStartRange(music, template.durationUs);
  return setTemplateMusicStart(music, Math.min(startFrame, maxFrame), template.durationUs);
}

function musicRecoveryInfo(original: unknown, music: TemplateMusic) {
  // Playback tolerates unknown starter IDs, but recovery needs to know the original source.
  if (!record(original) || original.starterId !== music.starterId || original.sourceStartUs !== music.sourceStartUs)
    return null;
  return { name: music.name, ...(music.starterId && { starterId: music.starterId }) };
}

function checkMusicRelinkSource(saved: TemplateMusic, imported: TemplateMusic, fps: number) {
  if (saved.starterId !== imported.starterId) throw new Error("Select the original soundtrack from the same source.");
  if (
    usToFrame(saved.sourceStartUs, fps, "ceil") !== usToFrame(imported.sourceStartUs, fps, "ceil") ||
    usToFrame(saved.sourceEndUs, fps, "floor") !== usToFrame(imported.sourceEndUs, fps, "floor")
  )
    throw new Error("Select the original, untrimmed soundtrack. The source frame range differs from this draft.");
}

function hasReadableMedia(file: File) {
  try {
    readableSize(file);
    return true;
  } catch {
    return false;
  }
}

function isDegraded(draft: TemplateDraftEdits) {
  return Boolean(draft.missingSlots?.length || draft.missingMusic);
}

export function loadTemplateDraft(template: MobileTemplate, draftId = template.id) {
  const directory = draftDirectory(template, draftId);
  // Reads during an editor session can race an async import before its files reach the manifest.
  return readTemplateDraft(template, directory, !activeSessionFiles.has(directory.uri));
}

function readTemplateDraft(template: MobileTemplate, directory: Directory, cleanup: boolean) {
  if (!directory.exists) return null;
  const snapshot = draftSnapshots(directory).at(-1);
  const keep = new Set<string>();
  if (!snapshot) {
    if (cleanup) pruneDraftFiles(directory, keep);
    return null;
  }
  keep.add(snapshot.file.name);
  const manifest = readDraftManifest(template, snapshot.file);
  const draft = restoreDraftEdits(directory, manifest);
  if (cleanup) {
    const session = activeSessionFiles.get(directory.uri);
    const degraded = isDegraded(draft);
    // On exit we still know which imports are ours. A cold load has no ownership record.
    if (session) session.preserveRecoveryFiles = degraded;
    if (!degraded || session) {
      collectMediaFiles(manifest.saved, keep);
      pruneDraftFiles(directory, keep);
    }
  }
  return draft;
}

function restoreDraftEdits(directory: Directory, manifest: ReturnType<typeof readDraftManifest>) {
  const { saved, clips: savedClips, textOverrides, footageShots } = manifest;
  const template = manifest.template;
  const name = typeof saved.name === "string" ? saved.name.trim() || null : null;

  const clips: Record<string, TemplateClip> = {};
  const missingSlots: string[] = [];
  const recoverableSlots: Record<string, string> = {};
  for (const slot of getVideoSlots(template)) {
    const value = savedClips[slot.id];
    if (value === undefined) continue;
    try {
      const clip = readClipSettings(template, slot, value, directory);
      if (hasReadableMedia(new File(clip.uri))) clips[slot.id] = clip;
      else {
        recoverableSlots[slot.id] = clip.name;
        missingSlots.push(slot.id);
      }
    } catch {
      missingSlots.push(slot.id);
    }
  }

  let music: TemplateMusic | null = null;
  let missingMusic = false;
  let recoverableMusic: Pick<TemplateMusic, "name" | "starterId"> | null = null;
  if (saved.music) {
    try {
      const track = readMusicSettings(template, saved.music, directory);
      if (hasReadableMedia(new File(track.uri))) music = track;
      else {
        missingMusic = true;
        recoverableMusic = musicRecoveryInfo(saved.music, track);
      }
    } catch {
      missingMusic = true;
    }
  }

  return {
    ...(footageShots && { footageShots, exportResolution: manifest.exportResolution }),
    name,
    clips,
    textOverrides,
    music,
    missingSlots,
    recoverableSlots,
    missingMusic,
    recoverableMusic,
  };
}
