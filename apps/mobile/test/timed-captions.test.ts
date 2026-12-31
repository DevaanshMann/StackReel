import { checkPlanInvariants, frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { captionFrame, getPreviewCaptionLayers } from "../src/preview-captions";
import type { TimedCaption } from "../src/single-clip-caption";
import {
  createSingleClipDraftId,
  createSingleClipDraftSession,
  createSingleClipSource,
  importSingleClipDraft,
  loadSingleClipDraft,
  setSingleClipCaptions,
  trimSingleClipDraft,
} from "../src/single-clip-draft";
import type { SingleClip } from "../src/single-clip-draft";
import { storage } from "./draft-filesystem-fixture";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));

const uri = "file:///Files/espresso.mov";
const cut = { startFrame: 60, endFrame: 300 };
const hook: TimedCaption = { text: "Watch the crema", position: "top", startFrame: 60, endFrame: 120 };
const result: TimedCaption = { text: "18 g in · 36 g out", position: "bottom", startFrame: 240, endFrame: 300 };

beforeEach(() => {
  storage.files = new Map([[uri, "espresso footage"]]);
  storage.directories = new Set([storage.document, "file:///Caches", "file:///Files"]);
});

async function editEspresso() {
  const clip = await importSingleClipDraft(
    { name: "Espresso.mov", draftFileName: "espresso.mov", uri },
    { width: 1080, height: 1920, startUs: 0, durationUs: 12_000_000 },
    () => true,
    createSingleClipDraftId(),
  );
  return setSingleClipCaptions(trimSingleClipDraft(clip!, cut), [hook, result]);
}

function expectEspresso(clip: SingleClip, headTrimSeconds: number) {
  const length = 8 - headTrimSeconds;
  const hookEnd = 2 - headTrimSeconds;
  const resultStart = 6 - headTrimSeconds;
  expect(clip.captions).toEqual([hook, result]);
  const captions = getPreviewCaptionLayers(clip.source);
  const visible = (frame: number) =>
    captions.filter((layer) => captionFrame(layer, frameToUs(frame, 30))).map((layer) => layer.text);
  expect(visible(0)).toEqual([hook.text]);
  expect(visible(hookEnd * 30 - 1)).toEqual([hook.text]);
  expect(visible(hookEnd * 30)).toEqual([]);
  expect(visible(resultStart * 30 - 1)).toEqual([]);
  expect(visible(resultStart * 30)).toEqual([result.text]);
  expect(visible(length * 30 - 1)).toEqual([result.text]);
  expect(visible(length * 30)).toEqual([]);

  for (const resolution of [720, 1080] as const) {
    const source = createSingleClipSource(clip, resolution);
    if (resolution === 720) expect(source).toBe(clip.source);
    const plan: RenderPlan = JSON.parse(source).plan;
    expect(checkPlanInvariants(plan)).toEqual([]);
    expect(plan.canvas).toMatchObject({ width: resolution, fps: 30 });
    expect(plan.durationUs).toBe(length * 1_000_000);
    expect(plan.layers.filter((layer) => layer.kind === "text")).toMatchObject([
      { text: hook.text, startUs: 0, endUs: hookEnd * 1_000_000, placement: { anchor: hook.position } },
      {
        text: result.text,
        startUs: resultStart * 1_000_000,
        endUs: plan.durationUs,
        placement: { anchor: result.position },
      },
    ]);
  }
}

describe("timed captions on a single take", () => {
  it("keeps the pour clear in preview and both export sizes through a head trim, undo and reopen", async () => {
    const clip = await editEspresso();
    expectEspresso(clip, 0);
    const session = createSingleClipDraftSession(clip.draftId);
    const shorter = trimSingleClipDraft(clip, { ...cut, startFrame: 90 });
    expectEspresso(shorter, 1);
    expect(session.undo()).toEqual(clip);
    session.close();
    expectEspresso(loadSingleClipDraft(clip.draftId)!, 0);
  });

  it("retains both hidden captions across reopen and restores them when the trim expands", async () => {
    const clip = await editEspresso();
    const pour = trimSingleClipDraft(clip, { startFrame: 120, endFrame: 240 });
    expect(getPreviewCaptionLayers(pour.source)).toEqual([]);
    for (const resolution of [720, 1080] as const) {
      const plan: RenderPlan = JSON.parse(createSingleClipSource(pour, resolution)).plan;
      expect(plan.layers.map((layer) => layer.kind)).toEqual(["video"]);
    }
    const reopened = loadSingleClipDraft(clip.draftId)!;
    expect(reopened.captions).toEqual([hook, result]);
    expectEspresso(trimSingleClipDraft(reopened, cut), 0);
  });

  it("saves a hidden caption change even when the rendered cut stays identical", async () => {
    const clip = await editEspresso();
    const pour = trimSingleClipDraft(clip, { startFrame: 120, endFrame: 240 });
    const revised = { ...result, text: "18 g in · 38 g out" };
    const changed = setSingleClipCaptions(pour, [hook, revised]);
    expect(changed.source).toBe(pour.source);
    expect(() => trimSingleClipDraft(pour, cut)).toThrow(/changed/);
    const restored = trimSingleClipDraft(loadSingleClipDraft(clip.draftId)!, cut);
    expect(getPreviewCaptionLayers(restored.source).map((layer) => layer.text)).toEqual([hook.text, revised.text]);
  });
});
