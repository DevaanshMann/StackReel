import { checkPlanInvariants, frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { probeVideo } from "@stackreel/engine";
import { expect, it, vi } from "vitest";
import { restoreDraftExport, retainDraftExport } from "../src/draft-export";
import { startFootageDraft } from "../src/footage-import";
import { footageFamily, mapFootagePlayhead } from "../src/footage-reel";
import {
  createDraftSource,
  createTemplateDraftSession,
  loadTemplateDraft,
  removeFootageClip,
} from "../src/template-drafts";
import { pickOrderedVideos } from "../src/video-picker";
import { File, storage } from "./draft-filesystem-fixture";

vi.mock("@stackreel/engine", () => ({ probeVideo: vi.fn() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("../src/video-picker", () => ({ pickOrderedVideos: vi.fn() }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

it("closes a middle cut, keeps the final shot in sync, and restores the edit through undo, redo and reopen", async () => {
  const draftId = "11111111-1111-4111-8111-111111111111";
  const files = ["grind.mp4", "wait.mp4", "pour.mp4"].map((name) => ({
    uri: `file:///Files/${name}`,
    name,
    draftFileName: name,
  }));
  storage.directories = new Set([storage.document, "file:///Caches", "file:///Files"]);
  storage.files = new Map(files.map(({ uri, name }) => [uri, name]));
  vi.mocked(pickOrderedVideos).mockResolvedValue(files);
  vi.mocked(probeVideo).mockResolvedValue({ width: 1080, height: 1920, startUs: 0, durationUs: 2_000_000 });
  const imported = await startFootageDraft(draftId, "Files", () => true);
  if (imported?.kind !== "template") throw new Error("Expected a multi-clip draft.");
  const history = createTemplateDraftSession(footageFamily, draftId);
  const { draft } = imported;
  const pour = { ...draft.clips["shot-3"]!, trimInUs: 500_000, volumePercent: 0 };
  const edits = {
    ...draft,
    clips: { ...draft.clips, "shot-3": pour },
    textOverrides: { "caption-shot-1/0": "Grind", "caption-shot-2/0": "Wait", "caption-shot-3/0": "Pour" },
  };
  const saved = history.commit(edits, "trim and caption");
  const key = { kind: "template", template: footageFamily, draftId } as const;
  const native = new File("file:///Caches/export.mp4");
  native.writeSync("three-shot export");
  const outputUri = retainDraftExport(key, saved.source!, native.uri);
  expect(restoreDraftExport(key, saved.source)).toBe(outputUri);

  const before = { ...edits, ...saved, outputUri };
  const next = { ...before, ...removeFootageClip(before, "shot-2") };
  const after = { ...next, ...history.commit(next, "remove clip") };
  expect(after.outputUri).toBeNull();
  expect(restoreDraftExport(key, after.source)).toBeNull();
  expect(after.clips).toEqual({ "shot-1": draft.clips["shot-1"], "shot-3": pour });
  expect(after.textOverrides).toEqual({ "caption-shot-1/0": "Grind", "caption-shot-3/0": "Pour" });
  const plan: RenderPlan = JSON.parse(after.source!).plan;
  expect(checkPlanInvariants(plan)).toEqual([]);
  expect(plan.durationUs).toBe(3_500_000);
  expect(plan.layers.filter((layer) => layer.kind === "video")).toMatchObject([
    { slotId: "shot-1", startUs: 0, endUs: 2_000_000 },
    { slotId: "shot-3", startUs: 2_000_000, endUs: 3_500_000, source: { sourceStartUs: 500_000 } },
  ]);
  expect(plan.layers.filter((layer) => layer.kind === "text")).toMatchObject([
    { text: "Grind", startUs: 0, endUs: 2_000_000 },
    { text: "Pour", startUs: 2_000_000, endUs: 3_500_000 },
  ]);
  expect(plan.audio).toMatchObject([
    { slotId: "shot-1", startUs: 0, endUs: 2_000_000 },
    { slotId: "shot-3", startUs: 2_000_000, endUs: 3_500_000, gainDb: -60 },
  ]);
  expect(mapFootagePlayhead(before, after, 1_000_000)).toBe(1_000_000);
  expect(mapFootagePlayhead(before, after, 3_000_000)).toBe(2_000_000);
  expect(mapFootagePlayhead(before, after, 5_000_000)).toBe(3_000_000);
  const onlyFirst = { ...after, ...removeFootageClip(after, "shot-3") };
  expect(mapFootagePlayhead(after, onlyFirst, 3_000_000)).toBe(frameToUs(59, 30));

  const undo = history.undo(after)!;
  expect(undo.source).toBe(before.source);
  expect(undo.textOverrides).toEqual(before.textOverrides);
  expect(new File(undo.clips["shot-2"]!.uri).textSync()).toBe("wait.mp4");
  expect(mapFootagePlayhead(after, undo, 3_000_000)).toBe(5_000_000);
  expect(history.redo(undo)?.source).toBe(after.source);
  history.close();
  const reopened = loadTemplateDraft(footageFamily, draftId)!;
  expect(reopened.clips).toEqual(after.clips);
  expect(reopened.textOverrides).toEqual(after.textOverrides);
  expect(createDraftSource(footageFamily, reopened)).toBe(after.source);
  for (const { uri, name } of files) expect(new File(uri).textSync()).toBe(name);
});
