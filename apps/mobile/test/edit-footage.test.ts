import { checkPlanInvariants, frameToUs } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { validate } from "@stackreel/template-schema";
import { expect, it, vi } from "vitest";
import {
  duplicateFootageClip,
  footageFamily,
  footageTemplate,
  mapFootagePlayhead,
  nextFootageId,
  readFootageShots,
  splitFootageClip,
} from "../src/footage-reel";
import {
  createDraftMediaFile,
  createDraftSource,
  createTemplateDraftSession,
  loadTemplateDraft,
  removeFootageClip,
  saveTemplateDraft,
} from "../src/template-drafts";
import { storage } from "./draft-filesystem-fixture";

vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

const time = (frame: number) => frameToUs(frame, 30);

function reel(uri = "file:///pour.mp4") {
  const take = { uri, name: "pour.mp4", width: 1080, height: 1920, sourceStartUs: 0, sourceEndUs: time(120) };
  return {
    footageShots: [
      { id: "shot-4", frames: 31, fit: "contain" },
      { id: "shot-1", frames: 59, fit: "cover", captionPosition: "top" },
      { id: "shot-3", frames: 1 },
    ],
    clips: {
      "shot-4": { ...take, trimInUs: 0, trimOutUs: time(31) },
      "shot-1": {
        ...take,
        trimInUs: time(10),
        trimOutUs: time(69),
        volumePercent: 0,
        reframe: { zoom: 2, x: 1, y: 0.5 },
      },
      "shot-3": { ...take, trimInUs: time(99), trimOutUs: time(100) },
    },
    textOverrides: { "caption-shot-1/0": "Pour", "caption-shot-3/0": "Serve" },
    music: null,
    exportResolution: 1080,
  } as const;
}

it("splits a trimmed shot on the source frame under the playhead and keeps the cut through history and reopen", () => {
  storage.directories = new Set([storage.document]);
  storage.files = new Map();
  const file = createDraftMediaFile(footageFamily, "pour.mp4");
  file.writeSync("take");
  const draft = reel(file.uri);
  const source = createDraftSource(footageFamily, draft);
  saveTemplateDraft(footageFamily, draft);
  const history = createTemplateDraftSession(footageFamily);
  const split = splitFootageClip(draft, "shot-1", time(35) + 100);
  expect(split.selectedId).toBe("shot-5");
  expect(split.cueUs).toBe(time(35));
  expect(split.footageShots.map((shot) => shot.frames)).toEqual([31, 4, 55, 1]);
  expect(split.clips["shot-1"]).toEqual({ ...draft.clips["shot-1"], trimOutUs: time(14) });
  expect(split.clips["shot-5"]).toEqual({ ...draft.clips["shot-1"], trimInUs: time(14) });
  expect(draft).toEqual(reel(file.uri));
  const after = { ...draft, ...split, source, outputUri: "file:///export.mp4" };
  const saved = history.commit(after, "split");
  expect(saved.outputUri).toBeNull();
  const plan: RenderPlan = JSON.parse(saved.source!).plan;
  expect(checkPlanInvariants(plan)).toEqual([]);
  expect(plan.durationUs).toBe(time(91));
  const cut = [
    { startUs: time(31), endUs: time(35), source: { sourceStartUs: time(10), sourceEndUs: time(14) } },
    { startUs: time(35), endUs: time(90), source: { sourceStartUs: time(14), sourceEndUs: time(69) } },
  ];
  const videos = plan.layers.filter((layer) => layer.kind === "video");
  expect(videos.slice(1, 3)).toMatchObject(cut);
  expect(videos[1]!.cropPx).toEqual(videos[2]!.cropPx);
  expect(plan.audio.slice(1, 3)).toMatchObject(cut.map((entry) => ({ ...entry, gainDb: -60 })));
  const captions = plan.layers.filter((layer) => layer.kind === "text" && layer.text === "Pour");
  expect(captions).toMatchObject(
    cut.map(({ startUs, endUs }) => ({
      startUs,
      endUs,
      placement: { anchor: "top", xPx: 540, yPx: 480 },
      style: { sizePx: 57, background: { paddingPx: 30, cornerRadiusPx: 24 } },
    })),
  );
  const undone = history.undo(saved)!;
  expect(undone.source).toBe(source);
  expect(mapFootagePlayhead(after, undone, time(81))).toBe(time(81));
  const redone = history.redo(undone)!;
  expect(redone.source).toBe(saved.source);
  expect(mapFootagePlayhead(undone, redone, time(81))).toBe(time(81));
  history.close();
  const reopened = loadTemplateDraft(footageFamily)!;
  expect(reopened.footageShots).toEqual(split.footageShots);
  expect(createDraftSource(footageFamily, reopened)).toBe(saved.source);
});

it("duplicates immediately after the selected shot with an independent, optional caption and the same media", () => {
  const draft = reel();
  const copy = duplicateFootageClip(draft, "shot-1");
  expect(copy.footageShots.map((shot) => shot.id)).toEqual(["shot-4", "shot-1", "shot-5", "shot-3"]);
  expect(copy.cueUs).toBe(time(90));
  expect(copy.selectedId).toBe("shot-5");
  expect(copy.clips["shot-5"]).toEqual(draft.clips["shot-1"]);
  expect(copy.textOverrides).toEqual({ ...draft.textOverrides, "caption-shot-5/0": "Pour" });
  const withoutCaption = duplicateFootageClip(draft, "shot-1", false);
  expect(withoutCaption.textOverrides).toEqual(draft.textOverrides);
  const plan: RenderPlan = JSON.parse(createDraftSource(footageFamily, { ...draft, ...withoutCaption })!).plan;
  expect(checkPlanInvariants(plan)).toEqual([]);
  expect(plan.layers.filter((layer) => layer.kind === "text" && layer.text).map((layer) => layer.startUs)).toEqual([
    time(31),
    time(149),
  ]);
  const remaining = removeFootageClip({ ...draft, ...copy }, "shot-1");
  expect(remaining.clips["shot-5"]).toEqual(draft.clips["shot-1"]);
  expect(remaining.textOverrides["caption-shot-5/0"]).toBe("Pour");
  expect(mapFootagePlayhead(draft, copy, time(90))).toBe(time(149));
  expect(draft).toEqual(reel());
});

it("cues the next retained shot when undo removes an entire batch of inserted footage", () => {
  const draft = reel();
  const [first, ...rest] = draft.footageShots;
  const batch = [
    { id: "shot-5", frames: 10 },
    { id: "shot-6", frames: 12 },
  ];
  const added = { ...draft, footageShots: [first, ...batch, ...rest] };
  expect(mapFootagePlayhead(added, draft, time(47))).toBe(time(31));
  expect(mapFootagePlayhead(draft, added, time(31))).toBe(time(53));
});

it("allows one-frame halves and rejects empty halves, unavailable media and fixed templates", () => {
  const draft = reel();
  for (const frame of [32, 89]) {
    const split = splitFootageClip(draft, "shot-1", time(frame));
    expect(validate(footageTemplate(split.footageShots)).ok).toBe(true);
    const plan: RenderPlan = JSON.parse(createDraftSource(footageFamily, { ...draft, ...split })!).plan;
    expect(checkPlanInvariants(plan)).toEqual([]);
    expect(split.footageShots.map((shot) => shot.frames)).toEqual([31, frame - 31, 90 - frame, 1]);
  }
  for (const frame of [30, 31, 90, 91])
    expect(() => splitFootageClip(draft, "shot-1", time(frame))).toThrow(/playhead/);
  expect(() => splitFootageClip(draft, "shot-3", time(90))).toThrow(/playhead/);
  expect(() => duplicateFootageClip(draft, "shot-2")).toThrow(/unavailable/);
  expect(() => duplicateFootageClip({ ...draft, missingSlots: ["shot-4"] }, "shot-4")).toThrow(/unavailable/);
  expect(() => duplicateFootageClip({ clips: {}, textOverrides: {}, music: null }, "shot-1")).toThrow(/footage reels/);
});

it("keeps saved identifiers valid even at the digit limit and rejects unknown shot styling", () => {
  const shots = [{ id: "shot-99999999999", frames: 1 }, ...reel().footageShots];
  const appended = [...shots, { id: nextFootageId(shots), frames: 1 }];
  expect(readFootageShots(appended)).toEqual(appended);
  expect(() => readFootageShots([{ ...shots[0], fit: "stretch" }])).toThrow(/framing/);
  expect(() => readFootageShots([{ ...shots[0], captionPosition: "left" }])).toThrow(/caption/);
});
