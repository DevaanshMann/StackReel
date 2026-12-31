import { checkPlanInvariants, frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { expect, it, vi } from "vitest";
import {
  createSingleClipDraftId,
  createSingleClipDraftSession,
  createSingleClipSource,
  cutSingleClipDraft,
  importSingleClipDraft,
  loadSingleClipDraft,
  setSingleClipCaptions,
  setSingleClipVolume,
  trimSingleClipDraft,
} from "../src/single-clip-draft";
import type { SingleClip } from "../src/single-clip-draft";
import { getVolumeGainDb } from "../src/volume";
import { File, storage } from "./draft-filesystem-fixture";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));

const time = (frame: number) => frameToUs(frame, 30);

function expectCut(clip: SingleClip, kept: [number, number][], captions: [string, number, number][]) {
  let cursor = 0;
  const segments = kept.map(([first, end]) => {
    const startUs = time(cursor);
    cursor += end - first;
    return {
      startUs,
      endUs: time(cursor),
      source: { sourceStartUs: time(first), sourceEndUs: time(end) },
      gainDb: getVolumeGainDb(50),
    };
  });
  for (const resolution of [720, 1080] as const) {
    const source = createSingleClipSource(clip, resolution);
    if (resolution === 720) expect(source).toBe(clip.source);
    const { plan, assets }: { plan: RenderPlan; assets: Record<string, string> } = JSON.parse(source);
    expect(checkPlanInvariants(plan)).toEqual([]);
    expect(plan.canvas).toMatchObject({ width: resolution, fps: 30 });
    expect(plan.durationUs).toBe(time(cursor));
    const video = plan.layers.filter((layer) => layer.kind === "video");
    expect(video).toMatchObject(segments);
    expect(plan.audio).toMatchObject(segments);
    for (const { source, startUs, endUs } of [...video, ...plan.audio]) {
      expect(assets[source.assetUri]).toBe(clip.uri);
      expect((endUs - startUs) * source.rate).toBeCloseTo(source.sourceEndUs - source.sourceStartUs);
    }
    expect(plan.layers.filter((layer) => layer.kind === "text")).toMatchObject(
      captions.map(([text, first, end]) => ({ text, startUs: time(first), endUs: time(end) })),
    );
  }
}

it("cuts two pauses from one take, keeps captions and sound in sync, and never rewrites the footage", async () => {
  const uri = "file:///Files/espresso.mov";
  storage.files = new Map([[uri, "original take"]]);
  storage.directories = new Set([storage.document, "file:///Caches", "file:///Files"]);
  const id = createSingleClipDraftId();
  const imported = await importSingleClipDraft(
    { name: "Espresso.mov", draftFileName: "espresso.mov", uri },
    { width: 1080, height: 1920, startUs: 1_000_000, durationUs: 12_000_000 },
    () => true,
    id,
  );
  const leveled = setSingleClipVolume(imported!, 50);
  const captioned = setSingleClipCaptions(leveled, [
    { text: "Grind", startFrame: 60, endFrame: 90, position: "top" },
    { text: "Wait", startFrame: 130, endFrame: 160, position: "center" },
    { text: "Pour", startFrame: 240, endFrame: 300, position: "bottom" },
    { text: "Serve", startFrame: 300, endFrame: 330, position: "top" },
  ]);
  const trimmed = trimSingleClipDraft(captioned, { startFrame: 60, endFrame: 300 });
  const history = createSingleClipDraftSession(id);
  const first = cutSingleClipDraft(trimmed, { startFrame: 120, endFrame: 180 });
  expect(first.selection).toEqual({ startFrame: 60, endFrame: 240 });
  expectCut(
    first,
    [
      [60, 120],
      [180, 300],
    ],
    [
      ["Grind", 0, 30],
      ["Pour", 120, 180],
    ],
  );

  // A second cut inside “Pour” uses the shortened timeline. The saved cuts still refer to the original.
  const second = cutSingleClipDraft(first, { startFrame: 191, endFrame: 205 });
  expect(second.cuts).toEqual([
    { startFrame: 120, endFrame: 180 },
    { startFrame: 251, endFrame: 265 },
  ]);
  expectCut(
    second,
    [
      [60, 120],
      [180, 251],
      [265, 300],
    ],
    [
      ["Grind", 0, 30],
      ["Pour", 120, 166],
    ],
  );
  expect(history.undo()).toEqual(first);
  expect(history.undo()).toEqual(trimmed);
  expect(history.redo()).toEqual(first);
  expect(history.redo()).toEqual(second);
  history.close();

  const reopened = loadSingleClipDraft(id)!;
  expect(reopened).toEqual(second);
  const extended = trimSingleClipDraft(reopened, { startFrame: 60, endFrame: 256 });
  expectCut(
    extended,
    [
      [60, 120],
      [180, 251],
      [265, 330],
    ],
    [
      ["Grind", 0, 30],
      ["Pour", 120, 166],
      ["Serve", 166, 196],
    ],
  );
  expect(extended.uri).toBe(imported!.uri);
  expect(new File(extended.uri).textSync()).toBe("original take");
  expect(new File(uri).textSync()).toBe("original take");
});
