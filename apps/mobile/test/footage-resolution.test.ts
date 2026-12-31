import { checkPlanInvariants } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { probeVideo } from "@stackreel/engine";
import { expect, it, vi } from "vitest";
import { restoreDraftExport, retainDraftExport } from "../src/draft-export";
import { startFootageDraft } from "../src/footage-import";
import { footageFamily } from "../src/footage-reel";
import {
  createDraftSource,
  createFootageTrimPreview,
  createTemplateDraftSession,
  loadTemplateDraft,
} from "../src/template-drafts";
import { pickOrderedVideos } from "../src/video-picker";
import { File, storage } from "./draft-filesystem-fixture";

vi.mock("@stackreel/engine", () => ({ probeVideo: vi.fn() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("../src/video-picker", () => ({ pickOrderedVideos: vi.fn() }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

it("switches a footage reel to 1080p without moving its crop, captions or sound, and remembers the size", async () => {
  const draftId = "11111111-1111-4111-8111-111111111111";
  const files = ["grind.mp4", "pour.mp4"].map((name) => ({ uri: `file:///Files/${name}`, name, draftFileName: name }));
  storage.directories = new Set([storage.document, "file:///Caches", "file:///Files"]);
  storage.files = new Map(files.map(({ uri, name }) => [uri, name]));
  vi.mocked(pickOrderedVideos).mockResolvedValue(files);
  vi.mocked(probeVideo).mockResolvedValue({ width: 1080, height: 1920, startUs: 0, durationUs: 2_000_000 });
  const imported = await startFootageDraft(draftId, "Files", () => true);
  if (imported?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const { draft } = imported;
  const history = createTemplateDraftSession(footageFamily, draftId);
  const pour = { ...draft.clips["shot-2"]!, trimInUs: 500_000, reframe: { zoom: 2, x: 1, y: 0.5 }, volumePercent: 0 };
  const edits = {
    ...draft,
    clips: { ...draft.clips, "shot-2": pour },
    textOverrides: { "caption-shot-1/0": "Grind", "caption-shot-2/0": "Pour" },
  };
  const saved = history.commit(edits, "prepare reel");
  const hd: RenderPlan = JSON.parse(saved.source!).plan;
  expect(hd.canvas).toMatchObject({ width: 720, height: 1280, fps: 30 });
  const key = { kind: "template", template: footageFamily, draftId } as const;
  const native = new File("file:///Caches/export.mp4");
  native.writeSync("720p export");
  const outputUri = retainDraftExport(key, saved.source!, native.uri);
  expect(restoreDraftExport(key, saved.source)).toBe(outputUri);

  const current = { ...edits, ...saved, outputUri };
  expect(history.commit({ ...current, exportResolution: 720 }, "export resolution").outputUri).toBe(outputUri);
  const next = { ...current, exportResolution: 1080 as const };
  const full = history.commit(next, "export resolution");
  expect(full.outputUri).toBeNull();
  expect(restoreDraftExport(key, full.source)).toBeNull();
  const plan: RenderPlan = JSON.parse(full.source!).plan;
  expect(checkPlanInvariants(plan)).toEqual([]);
  expect(plan.canvas).toMatchObject({ width: 1080, height: 1920, fps: 30 });
  expect(plan.durationUs).toBe(3_500_000);
  expect(plan.audio).toEqual(hd.audio);
  expect(plan.audio[1]).toMatchObject({ slotId: "shot-2", gainDb: -60, source: { sourceStartUs: 500_000 } });
  const videos = plan.layers.filter((layer) => layer.kind === "video");
  expect(videos[1]).toMatchObject({
    slotId: "shot-2",
    cropPx: { x: 540, y: 480, width: 540, height: 960 },
    transform: [2, 0, -1080, 0, 2, -960, 0, 0, 1],
  });
  const labels = plan.layers.filter((layer) => layer.kind === "text");
  expect(labels).toMatchObject([
    { text: "Grind", startUs: 0, endUs: 2_000_000 },
    { text: "Pour", startUs: 2_000_000, endUs: 3_500_000 },
  ]);
  expect(history.commit({ ...next, ...full }, "export resolution").source).toBe(full.source);
  const undone = history.undo(full)!;
  expect(undone.source).toBe(saved.source);
  expect(history.redo(undone)?.source).toBe(full.source);
  history.close();
  const reopened = loadTemplateDraft(footageFamily, draftId)!;
  expect(reopened.exportResolution).toBe(1080);
  expect(createDraftSource(footageFamily, reopened)).toBe(full.source);
  expect(createFootageTrimPreview(reopened, "shot-2", { startFrame: 15, endFrame: 60 })).toBe(full.source);

  const resumed = createTemplateDraftSession(footageFamily, draftId);
  resumed.commit({ ...reopened, ...full, exportResolution: 720 }, "export resolution");
  resumed.close();
  expect(createDraftSource(footageFamily, loadTemplateDraft(footageFamily, draftId)!)).toBe(saved.source);
});
