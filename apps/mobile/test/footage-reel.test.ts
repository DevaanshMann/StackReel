import { frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { probeVideo } from "@stackreel/engine";
import { validate } from "@stackreel/template-schema";
import { beforeEach, expect, it, vi } from "vitest";
import { startFootageDraft } from "../src/footage-import";
import { arrangeFootage, footageFamily, footageTemplate, updateFootageLengths } from "../src/footage-reel";
import {
  createDraftSource,
  createTemplateDraftSession,
  listTemplateDraftIds,
  loadTemplateDraft,
} from "../src/template-drafts";
import { createTemplatePreviewSource } from "../src/template-editor";
import { pickOrderedVideos } from "../src/video-picker";
import { loadSingleClipDraft } from "../src/single-clip-draft";
import { storage } from "./draft-filesystem-fixture";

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

it("leaves no partial project after a failed import or a cancelled picker", async () => {
  vi.mocked(probeVideo)
    .mockImplementationOnce(async () => ({ width: 720, height: 1280, startUs: 0, durationUs: 1_000_000 }))
    .mockRejectedValueOnce(new Error("Unreadable footage"));
  await expect(startFootageDraft(draftId, "Photos", () => true)).rejects.toThrow("Unreadable footage");
  expect(listTemplateDraftIds(footageFamily)).toEqual([]);
  expect([...storage.files.keys()].some((path) => path.includes(draftId))).toBe(false);
  vi.mocked(pickOrderedVideos).mockResolvedValue(null);
  expect(await startFootageDraft(draftId, "Photos", () => true)).toBeNull();
  expect(listTemplateDraftIds(footageFamily)).toEqual([]);
});
