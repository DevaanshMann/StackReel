import { frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { probeVideo } from "@stackreel/engine";
import { validate } from "@stackreel/template-schema";
import { File as ExpoFile } from "expo-file-system";
import { beforeEach, expect, it, vi } from "vitest";
import type { FootageProgress } from "../src/footage-import";
import { startFootageDraft } from "../src/footage-import";
import { errorMessage } from "../src/error-message";
import { draftSnapshots } from "../src/draft-files";
import {
  arrangeFootage,
  footageFamily,
  footageTemplate,
  mapFootagePlayhead,
  updateFootageLengths,
} from "../src/footage-reel";
import {
  clearTemplateVideoSlot,
  createDraftMediaFile,
  createDraftSource,
  createFootageTrimPreview,
  createTemplateDraftSession,
  duplicateTemplateDraft,
  listTemplateDraftIds,
  loadTemplateDraft,
  removeFootageClip,
  saveTemplateDraft,
} from "../src/template-drafts";
import { readLastOpened, rememberLastOpened } from "../src/recent-project";
import { createTemplatePreviewSource } from "../src/template-editor";
import { pickOrderedVideos } from "../src/video-picker";
import { loadSingleClipDraft } from "../src/single-clip-draft";
import { File, storage } from "./draft-filesystem-fixture";

vi.mock("@stackreel/engine", () => ({ probeVideo: vi.fn() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("../src/video-picker", () => ({ pickOrderedVideos: vi.fn() }));
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${String(++storage.nextMedia).padStart(12, "0")}`,
}));

const draftId = "11111111-1111-4111-8111-111111111111";
const first = "file:///Caches/ImagePicker/garden.mp4";
const second = "file:///Caches/ImagePicker/flowers.mp4";

beforeEach(() => {
  vi.resetAllMocks();
  storage.document = "file:///Documents";
  storage.files = new Map([
    [first, "first clip"],
    [second, "second clip"],
  ]);
  storage.directories = new Set([storage.document, "file:///Caches", "file:///Caches/ImagePicker"]);
  storage.interruptMove = false;
  vi.mocked(pickOrderedVideos).mockResolvedValue(
    [first, second].map((uri) => ({ uri, name: uri.split("/").at(-1)!, draftFileName: "video.mp4" })),
  );
  vi.mocked(probeVideo).mockImplementation(async (uri) => ({
    startUs: 0,
    durationUs: uri === first ? 6_000_000 : 3_500_000,
    width: 1080,
    height: 1920,
  }));
});

it("imports full cuts in picker order, moves the caption and audio with a shot, and reopens the same export plan", async () => {
  const result = await startFootageDraft(draftId, "Photos", () => true);
  if (result?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const draft = result.draft;
  expect(pickOrderedVideos).toHaveBeenCalledWith(0, "Photos");
  expect(listTemplateDraftIds(footageFamily)).toEqual([draftId]);
  expect(draft.name).toBe("garden");
  expect(draft.footageShots).toEqual([
    { id: "shot-1", frames: 180 },
    { id: "shot-2", frames: 105 },
  ]);
  expect(validate(footageTemplate(draft.footageShots)).ok).toBe(true);
  const history = createTemplateDraftSession(footageFamily, draftId);
  const clip = draft.clips["shot-2"]!;
  const clips = {
    ...draft.clips,
    "shot-2": { ...clip, trimInUs: frameToUs(5, 30), trimOutUs: frameToUs(85, 30), volumePercent: 0 },
  };
  const cuts = updateFootageLengths(draft.footageShots, clips);
  const footageShots = arrangeFootage(cuts, ["shot-1", "shot-2"], ["shot-2", "shot-1"]);
  const textOverrides = { "caption-shot-2/0": "In bloom" };
  const saved = history.commit({ ...draft, footageShots, clips, textOverrides }, "trim and arrange");
  const { plan, assets } = JSON.parse(saved.source!) as { plan: RenderPlan; assets: Record<string, string> };
  const videos = plan.layers.filter((layer) => layer.kind === "video");
  expect(videos.map((layer) => [layer.slotId, layer.startUs, layer.endUs])).toEqual([
    ["shot-2", 0, frameToUs(80, 30)],
    ["shot-1", frameToUs(80, 30), frameToUs(260, 30)],
  ]);
  expect(videos[0]!.source).toMatchObject({ sourceStartUs: frameToUs(5, 30), sourceEndUs: frameToUs(85, 30) });
  expect(assets["slot:shot-2"]).toBe(clip.uri);
  expect(plan.audio.find((entry) => entry.slotId === "shot-2")?.gainDb).toBe(-60);
  expect(plan.layers.find((layer) => layer.kind === "text" && layer.text === "In bloom")).toMatchObject({
    startUs: 0,
    endUs: frameToUs(80, 30),
  });
  expect(createTemplatePreviewSource(footageTemplate(footageShots), clips, textOverrides)).toBe(saved.source);
  const undo = history.undo(saved)!;
  expect(undo.source).toBe(draft.source);
  expect(history.redo(undo)?.source).toBe(saved.source);
  history.close();
  const reopened = loadTemplateDraft(footageFamily, draftId)!;
  expect(reopened.footageShots).toEqual(footageShots);
  expect(createDraftSource(footageFamily, reopened)).toBe(saved.source);
  storage.files.delete(clip.uri);
  const missing = loadTemplateDraft(footageFamily, draftId)!;
  expect(missing.recoverableSlots).toEqual({ "shot-2": "flowers.mp4" });
  expect(createDraftSource(footageFamily, missing)).toBeNull();
});

it("returns to the implicit 720p setting on disk and in history without changing the duplicate", async () => {
  const result = await startFootageDraft(draftId, "Files", () => true);
  if (result?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const { draft } = result;
  const directory = new ExpoFile(draft.clips["shot-1"]!.uri).parentDirectory;
  const snapshot = () => JSON.parse(draftSnapshots(directory).at(-1)!.file.textSync());
  expect(snapshot()).not.toHaveProperty("exportResolution");
  const session = createTemplateDraftSession(footageFamily, draftId);
  const outputUri = "file:///Caches/original.mp4";
  expect(session.commit({ ...draft, outputUri, exportResolution: 720 }, "export resolution").outputUri).toBe(outputUri);
  expect(session.undoLabel).toBeNull();
  const hd = session.commit({ ...draft, outputUri, exportResolution: 1080 }, "export resolution");
  expect(hd.outputUri).toBeNull();
  expect(snapshot().exportResolution).toBe(1080);
  const copy = await duplicateTemplateDraft(footageFamily, draftId, "Second cut");
  expect(copy.draft.exportResolution).toBe(1080);
  expect(JSON.parse(copy.source!).plan).toEqual(JSON.parse(hd.source!).plan);

  const reset = session.commit({ ...draft, ...hd, outputUri, exportResolution: 720 }, "export resolution");
  expect(reset).toMatchObject({ source: draft.source, outputUri: null, exportResolution: 720 });
  expect(snapshot()).not.toHaveProperty("exportResolution");
  const undo = session.undo(reset)!;
  expect(undo).toMatchObject({ source: hd.source, exportResolution: 1080 });
  expect(snapshot().exportResolution).toBe(1080);
  expect(session.redo(undo)).toMatchObject({ source: draft.source, exportResolution: 720 });
  expect(snapshot()).not.toHaveProperty("exportResolution");
  session.close();
  expect(loadTemplateDraft(footageFamily, draftId)?.exportResolution).toBe(720);
  expect(loadTemplateDraft(footageFamily, copy.draftId)?.exportResolution).toBe(1080);
});

it("keeps 1080p when a missing clip is relinked through the shared footage family", async () => {
  const result = await startFootageDraft(draftId, "Photos", () => true);
  if (result?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const draft = { ...result.draft, exportResolution: 1080 as const };
  saveTemplateDraft(footageFamily, draft, draftId);
  const original = draft.clips["shot-2"]!;
  const expected = JSON.parse(createDraftSource(footageFamily, draft)!).plan;
  storage.files.delete(original.uri);
  const missing = loadTemplateDraft(footageFamily, draftId)!;
  expect(missing).toMatchObject({ exportResolution: 1080, missingSlots: ["shot-2"] });
  const session = createTemplateDraftSession(footageFamily, draftId);
  const check = session.prepareRelink("shot-2");
  const file = createDraftMediaFile(footageFamily, original.name, draftId);
  file.writeSync("recovered clip");
  const imported = { ...original, uri: file.uri };
  check(imported);
  const relinked = session.relink("shot-2", imported, { source: null, outputUri: null });
  expect(relinked.exportResolution).toBe(1080);
  expect(JSON.parse(relinked.source!).plan).toEqual(expected);
  session.close();
  expect(createDraftSource(footageFamily, loadTemplateDraft(footageFamily, draftId)!)).toBe(relinked.source);
});

it.each([2160, "1080", null])("preserves an unsupported saved footage resolution (%s) for recovery", async (value) => {
  const result = await startFootageDraft(draftId, "Photos", () => true);
  if (result?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const { draft } = result;
  const directory = new ExpoFile(draft.clips["shot-1"]!.uri).parentDirectory;
  const snapshot = draftSnapshots(directory).at(-1)!.file;
  snapshot.writeSync(JSON.stringify({ ...JSON.parse(snapshot.textSync()), exportResolution: value }));
  const before = new Map(storage.files);
  expect(() => loadTemplateDraft(footageFamily, draftId)).toThrow(/resolution/);
  expect(() => saveTemplateDraft(footageFamily, draft, draftId)).toThrow(/resolution/);
  expect(storage.files).toEqual(before);
});

it("opens a single selection with its full range in the existing single-clip editor", async () => {
  vi.mocked(pickOrderedVideos).mockResolvedValueOnce([{ uri: first, name: "garden.mov", draftFileName: "video.mov" }]);
  const result = await startFootageDraft(draftId, "Files", () => true);
  expect(pickOrderedVideos).toHaveBeenCalledWith(0, "Files");
  if (result?.kind !== "single") throw new Error("Expected a single-clip draft.");
  expect(result.clip.selection).toEqual({ startFrame: 0, endFrame: 180 });
  expect(loadSingleClipDraft(draftId)?.source).toBe(result.clip.source);
  expect(listTemplateDraftIds(footageFamily)).toEqual([]);
});

it("cleans up a failed draft write and lets the same footage import after freeing storage", async () => {
  const original = File.prototype.writeSync;
  const write = vi.spyOn(File.prototype, "writeSync");
  try {
    write.mockImplementation(function (this: File, data) {
      if (this.name === "pending.json") throw new Error("ENOSPC: no space left on device, write " + this.uri);
      original.call(this, data);
    });
    await expect(
      startFootageDraft(draftId, "Photos", () => true).catch((cause) =>
        errorMessage("Try selecting the clips again.", cause),
      ),
    ).resolves.toBe("Storage is full. Free up space on your device and try again.");
  } finally {
    write.mockRestore();
  }
  expect(listTemplateDraftIds(footageFamily)).toEqual([]);
  expect([...storage.files.keys()].some((uri) => uri.includes(draftId))).toBe(false);
  storage.files.set(first, "first clip");
  storage.files.set(second, "second clip");
  expect((await startFootageDraft(draftId, "Photos", () => true))?.kind).toBe("template");
});

it("leaves no partial project after a failed import or a cancelled picker", async () => {
  vi.mocked(probeVideo)
    .mockImplementationOnce(async () => ({ width: 720, height: 1280, startUs: 0, durationUs: 1_000_000 }))
    .mockRejectedValueOnce(new Error("Unreadable footage"));
  await expect(startFootageDraft(draftId, "Photos", () => true)).rejects.toThrow(
    "Clip 2 of 2, “flowers.mp4”: Unreadable footage",
  );
  expect(listTemplateDraftIds(footageFamily)).toEqual([]);
  expect([...storage.files.keys()].some((path) => path.includes(draftId))).toBe(false);
  vi.mocked(pickOrderedVideos).mockResolvedValue(null);
  expect(await startFootageDraft(draftId, "Photos", () => true)).toBeNull();
  expect(listTemplateDraftIds(footageFamily)).toEqual([]);
});

it("keeps the same source frame when a four-second head trim is applied, undone, redone or reordered", async () => {
  const result = await startFootageDraft(draftId, "Photos", () => true, { earlier: { name: "Garden" } });
  if (result?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const original = result.draft;
  expect(original.name).toBe("garden 2");
  const history = createTemplateDraftSession(footageFamily, draftId);
  const clips = { ...original.clips, "shot-1": { ...original.clips["shot-1"]!, trimInUs: 4_000_000 } };
  const trimmed = { ...original, clips, ...history.commit({ ...original, clips }, "trim") };
  expect(mapFootagePlayhead(original, trimmed, 5_000_000)).toBe(1_000_000);
  expect(mapFootagePlayhead(original, trimmed, 3_000_000)).toBe(0);
  expect(mapFootagePlayhead(original, trimmed, 6_500_000)).toBe(2_500_000);
  const undone = history.undo(trimmed)!;
  expect(mapFootagePlayhead(trimmed, undone, 1_000_000)).toBe(5_000_000);
  const redone = history.redo(undone)!;
  expect(mapFootagePlayhead(undone, redone, 5_000_000)).toBe(1_000_000);
  const arranged = { ...original, footageShots: [...original.footageShots].reverse() };
  expect(mapFootagePlayhead(original, arranged, 5_000_000)).toBe(8_500_000);
  expect(mapFootagePlayhead(original, arranged, 6_000_000)).toBe(0);
  history.close();
});

it("lands on the cut after removal and follows retained frames across removal and undo", () => {
  const shots = [
    { id: "shot-3", frames: 41 },
    { id: "shot-1", frames: 17 },
    { id: "shot-2", frames: 1 },
  ];
  const draft = { footageShots: shots, clips: {}, textOverrides: {}, music: null };
  const without = (id: string) => removeFootageClip(draft, id);
  const time = (frame: number) => frameToUs(frame, 30);
  const middle = without("shot-1");
  expect(mapFootagePlayhead(draft, middle, time(41) - 1)).toBe(time(40));
  expect(mapFootagePlayhead(draft, middle, time(41))).toBe(time(41));
  expect(mapFootagePlayhead(draft, middle, time(58) - 1)).toBe(time(41));
  expect(mapFootagePlayhead(draft, middle, time(58))).toBe(time(41));
  expect(mapFootagePlayhead(middle, draft, time(41))).toBe(time(58));
  expect(mapFootagePlayhead(draft, without("shot-3"), time(20))).toBe(0);
  expect(mapFootagePlayhead(draft, without("shot-3"), time(52))).toBe(time(11));
  expect(mapFootagePlayhead(draft, without("shot-2"), time(58))).toBe(time(57));
  expect(mapFootagePlayhead(draft, without("shot-2"), time(59))).toBe(time(57));
});

it("rejects removing a fixed slot, an unknown shot or the last remaining shot", () => {
  const fixed = { clips: {}, textOverrides: {}, music: null };
  const footage = { ...fixed, footageShots: [{ id: "shot-2", frames: 1 }] };
  expect(() => removeFootageClip(fixed, "before")).toThrow(/footage reels/);
  expect(() => removeFootageClip(footage, "shot-1")).toThrow(/unavailable/);
  expect(() => removeFootageClip(footage, "shot-2")).toThrow(/at least one clip/);
});

it.each(["missing", "empty"])("removes a shot marked %s and restores its recovery state on undo", async (state) => {
  const result = await startFootageDraft(draftId, "Photos", () => true);
  if (result?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const draft = result.draft;
  const session = createTemplateDraftSession(footageFamily, draftId);
  const track = createDraftMediaFile(footageFamily, "garden.m4a", draftId);
  track.writeSync("garden music");
  const music = { uri: track.uri, name: "Garden", sourceStartUs: 0, sourceEndUs: 15_000_000, startFrame: 45 };
  const textOverrides = { "caption-shot-1/0": "Garden", "caption-shot-2/0": "Flowers" };
  const clear = state === "empty" ? clearTemplateVideoSlot(draft, "shot-1") : {};
  session.commit({ ...draft, ...clear, textOverrides, music }, "prepare shots");
  if (state === "missing") storage.files.delete(draft.clips["shot-1"]!.uri);
  const incomplete = loadTemplateDraft(footageFamily, draftId)!;
  expect(incomplete.recoverableSlots).toEqual(state === "missing" ? { "shot-1": "garden.mp4" } : {});
  expect(createDraftSource(footageFamily, incomplete)).toBeNull();

  const patch = removeFootageClip(incomplete, "shot-1");
  expect(patch).toEqual({
    footageShots: [{ id: "shot-2", frames: 105 }],
    clips: { "shot-2": draft.clips["shot-2"] },
    textOverrides: { "caption-shot-2/0": "Flowers" },
    missingSlots: [],
    recoverableSlots: {},
  });
  const saved = session.commit({ ...incomplete, ...patch, source: null, outputUri: null }, "remove clip");
  expect(saved.source).not.toBeNull();
  const plan: RenderPlan = JSON.parse(saved.source!).plan;
  expect(plan.audio.find((entry) => entry.kind === "music")).toMatchObject({
    startUs: 0,
    endUs: 3_500_000,
    source: { sourceStartUs: 1_500_000 },
  });
  const undo = session.undo(saved)!;
  expect(undo).toMatchObject({ ...incomplete, source: null });
  expect(session.redo(undo)?.source).toBe(saved.source);
  session.close();
  const reopened = loadTemplateDraft(footageFamily, draftId)!;
  expect(reopened).toMatchObject({ ...patch, music });
  expect(createDraftSource(footageFamily, reopened)).toBe(saved.source);
});

it("auditions the same soundtrack passage, captions and mixed clip levels as the applied cut", async () => {
  const result = await startFootageDraft(draftId, "Photos", () => true);
  if (result?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const draft = {
    ...result.draft,
    music: {
      uri: "file:///music.m4a",
      name: "Garden track",
      sourceStartUs: 0,
      sourceEndUs: 20_000_000,
      startFrame: 45,
      volumePercent: 50,
    },
    textOverrides: { "caption-shot-2/0": "In bloom" },
  };
  const range = { startFrame: 15, endFrame: 90 };
  const preview = createFootageTrimPreview(draft, "shot-2", range);
  const clips = { ...draft.clips, "shot-2": { ...draft.clips["shot-2"]!, trimInUs: 500_000, trimOutUs: 3_000_000 } };
  const applied = { ...draft, clips, footageShots: updateFootageLengths(draft.footageShots, clips) };
  expect(preview).toBe(createDraftSource(footageFamily, applied));
  const { plan, assets } = JSON.parse(preview) as { plan: RenderPlan; assets: Record<string, string> };
  expect(assets["slot:music"]).toBe(draft.music.uri);
  expect(plan.audio.find((entry) => entry.kind === "music")).toMatchObject({
    startUs: 0,
    endUs: 8_500_000,
    source: { sourceStartUs: 1_500_000 },
  });
  expect(plan.layers.find((layer) => layer.kind === "text" && layer.text === "In bloom")).toMatchObject({
    startUs: 6_000_000,
    endUs: 8_500_000,
  });
});

it("cancels during a later import, rolls back previously staged footage and preserves the previous recent reel", async () => {
  const previousId = "22222222-2222-4222-8222-222222222222";
  const previous = await startFootageDraft(previousId, "Photos", () => true);
  if (previous?.kind !== "template") throw new Error("Expected a previous reel.");
  const key = `template/${footageFamily.id}/${previousId}`;
  rememberLastOpened(key);
  storage.files.set(first, "first clip");
  storage.files.set(second, "second clip");
  let current = true;
  const progress = vi.fn((event: FootageProgress) => {
    if (event.kind === "importing" && event.number === 2) current = false;
  });
  const cancelled = await startFootageDraft(draftId, "Photos", () => current, {}, progress);
  expect(cancelled).toBeNull();
  expect(progress.mock.calls.map(([event]) => event)).toEqual([
    { kind: "preparing" },
    { kind: "importing", number: 1, total: 2, filename: "garden.mp4" },
    { kind: "importing", number: 2, total: 2, filename: "flowers.mp4" },
  ]);
  expect(listTemplateDraftIds(footageFamily)).toEqual([previousId]);
  expect(readLastOpened()).toBe(key);
  expect([...storage.files.keys()].some((path) => path.includes(draftId))).toBe(false);
  expect(createDraftSource(footageFamily, loadTemplateDraft(footageFamily, previousId)!)).toBe(previous.draft.source);
});

it("shows cancellable preparation while Photos retrieves cloud clips and ignores its late selection", async () => {
  const last = "single/an-existing-draft";
  rememberLastOpened(last);
  let current = true;
  const progress = vi.fn();
  let deliver: (videos: Awaited<ReturnType<typeof pickOrderedVideos>>) => void = () => {
    throw Error("Picker did not start");
  };
  vi.mocked(pickOrderedVideos).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        deliver = resolve;
      }),
  );
  const pending = startFootageDraft(draftId, "Photos", () => current, {}, progress);
  expect(progress.mock.calls).toEqual([[{ kind: "preparing" }]]);
  current = false;
  deliver([{ uri: first, name: "garden.mp4", draftFileName: "video.mp4" }]);
  await expect(pending).resolves.toBeNull();
  expect(progress).toHaveBeenCalledTimes(1);
  expect(probeVideo).not.toHaveBeenCalled();
  expect(storage.files.has(first)).toBe(false);
  expect(readLastOpened()).toBe(last);
  expect(listTemplateDraftIds(footageFamily)).toEqual([]);
});
