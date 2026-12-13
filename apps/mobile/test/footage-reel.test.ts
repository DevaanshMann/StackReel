import { frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { probeVideo } from "@stackreel/engine";
import { validate } from "@stackreel/template-schema";
import { beforeEach, expect, it, vi } from "vitest";
import type { FootageProgress } from "../src/footage-import";
import { startFootageDraft } from "../src/footage-import";
import { errorMessage } from "../src/error-message";
import {
  arrangeFootage,
  footageFamily,
  footageTemplate,
  mapFootagePlayhead,
  updateFootageLengths,
} from "../src/footage-reel";
import {
  createDraftSource,
  createFootageTrimPreview,
  createTemplateDraftSession,
  listTemplateDraftIds,
  loadTemplateDraft,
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
