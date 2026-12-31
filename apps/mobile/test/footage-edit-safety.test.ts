import { checkPlanInvariants, frameToUs, rangeContains, usToFrame } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { applyFootageCaptions, footageCaptionEdit } from "../src/footage-captions";
import {
  duplicateFootageClip,
  footageFamily,
  mapFootagePlayhead,
  replaceFootageMedia,
  splitFootageClip,
} from "../src/footage-reel";
import type { FootageShot } from "../src/footage-reel";
import { footageTimeline } from "../src/footage-timing";
import type { TimedCaption } from "../src/single-clip-caption";
import {
  createDraftMediaFile,
  createDraftSource,
  createTemplateDraftSession,
  loadTemplateDraft,
  saveTemplateDraft,
} from "../src/template-drafts";
import { storage } from "./draft-filesystem-fixture";

vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

const time = (frame: number) => frameToUs(frame, 30);
const cue = (startFrame: number, endFrame: number, text: string): TimedCaption => ({
  startFrame,
  endFrame,
  text,
  position: "top",
});
const load = () => loadTemplateDraft(footageFamily)!;

beforeEach(() => {
  storage.directories = new Set([storage.document]);
  storage.files.clear();
});

function camera(name: string) {
  const file = createDraftMediaFile(footageFamily, name);
  file.writeSync(name);
  return {
    uri: file.uri,
    name,
    width: 1080,
    height: 1920,
    sourceStartUs: 0,
    sourceEndUs: time(90),
    trimInUs: 0,
    trimOutUs: time(90),
  };
}

function session() {
  const history = createTemplateDraftSession(footageFamily);
  onTestFinished(() => history.close());
  return history;
}

function editReel(captions: TimedCaption[]) {
  const footageShots: FootageShot[] = [
    { id: "shot-1", frames: 30 },
    { id: "shot-2", frames: 48, speed: 0.5, transition: { type: "crossfade", frames: 6 } },
    { id: "shot-3", frames: 30, transition: { type: "slide", frames: 6, direction: "right" } },
  ];
  const clips = {
    "shot-1": { ...camera("Grind.mov"), trimOutUs: time(30) },
    "shot-2": { ...camera("Pour.mov"), trimInUs: time(12), trimOutUs: time(60) },
    "shot-3": { ...camera("Serve.mov"), trimOutUs: time(30) },
  };
  const textOverrides = { "caption-shot-1/0": "Grind", "caption-shot-2/0": "Legacy", "caption-shot-3/0": "Serve" };
  const original = { footageShots, clips, textOverrides, music: null, exportResolution: 1080 as const };
  saveTemplateDraft(footageFamily, original);
  const history = session();
  const edit = applyFootageCaptions(original, footageTimeline(footageShots)[1]!, { captions });
  const legacy = createDraftSource(footageFamily, original);
  const render = history.commit({ ...original, ...edit, source: legacy, outputUri: "file:///old.mp4" }, "captions");
  expect(render.outputUri).toBeNull();
  const saved = load();
  expect(saved.textOverrides).not.toHaveProperty("caption-shot-2/0");
  return { history, saved, render, legacy };
}

function textsAtFrames(source: string | null) {
  const { plan }: { plan: RenderPlan } = JSON.parse(source!);
  expect(checkPlanInvariants(plan)).toEqual([]);
  return Array.from({ length: usToFrame(plan.durationUs, plan.canvas.fps) }, (_, frame) =>
    plan.layers.flatMap((layer) =>
      layer.kind === "text" && layer.text && rangeContains(layer, time(frame)) ? [layer.text] : [],
    ),
  );
}

it("keeps incoming captions exclusive and a cue continuous through a retimed split, undo and reopen", () => {
  const { history, saved, render, legacy } = editReel([cue(1, 5, "Watch"), cue(36, 60, "Crema"), cue(84, 96, "Pour")]);
  const before = textsAtFrames(render.source);
  expect(before.slice(23, 26)).toEqual([["Grind"], [], ["Watch"]]);
  expect(before.slice(113, 115)).toEqual([["Pour"], ["Serve"]]);
  const split = splitFootageClip(saved, "shot-2", time(72));
  expect(split.cueUs).toBe(time(72));
  expect(split.clips["shot-2"]?.trimOutUs).toBe(time(36));
  expect(split.clips[split.selectedId]?.trimInUs).toBe(time(36));
  expect(split.footageShots[2]?.transition).toBeUndefined();
  const result = history.commit({ ...saved, ...render, ...split }, "split");
  const after = textsAtFrames(result.source);
  expect(after.slice(71, 73)).toEqual([["Crema"], ["Crema"]]);
  expect(after).toEqual(before);
  const unsplit = history.undo(result)!;
  expect(unsplit.source).toBe(render.source);
  const whole = history.undo(unsplit)!;
  expect(whole.source).toBe(legacy);
  expect(history.redo(history.redo(whole)!)?.source).toBe(result.source);
  history.close();
  expect(createDraftSource(footageFamily, load())).toBe(result.source);
});

it("relinks both halves of a missing retimed take without changing caption or transition times", () => {
  const { history, saved, render } = editReel([cue(1, 5, "Watch"), cue(36, 60, "Crema")]);
  const split = splitFootageClip(saved, "shot-2", time(72));
  const result = history.commit({ ...saved, ...render, ...split }, "split");
  history.close();
  storage.files.delete(saved.clips["shot-2"]!.uri);
  expect(load().missingSlots).toEqual(["shot-2", split.selectedId]);
  const recovery = session();
  const imported = camera("Pour.mov");
  recovery.prepareRelink(split.selectedId)(imported);
  const restored = recovery.relink(split.selectedId, imported, { source: null, outputUri: null });
  expect(restored.missingSlots).toEqual([]);
  expect(restored.footageShots).toEqual(split.footageShots);
  expect(JSON.parse(restored.source!).plan).toEqual(JSON.parse(result.source!).plan);
  recovery.close();
  expect(createDraftSource(footageFamily, load())).toBe(restored.source);
});

it("follows the right half through split undo and redo when the shorter left clip shrinks its incoming fade", () => {
  const { history, saved, render } = editReel([cue(16, 22, "Watch")]);
  const split = splitFootageClip(saved, "shot-2", time(26));
  const result = history.commit({ ...saved, ...render, ...split }, "split");
  const splitDraft = load();
  // The first half is one source frame long. Its overlap drops from six to one playback frame.
  // The same frame of the pour now appears five frames later on the right side of the cut.
  const original = history.undo(result)!;
  expect(mapFootagePlayhead(splitDraft, original, time(47))).toBe(time(42));
  const restored = history.redo(original)!;
  expect(mapFootagePlayhead(original, restored, time(42))).toBe(time(47));
});

it("retains a collapsed adjacent caption when changing words at a faster speed", () => {
  const { history, saved, render } = editReel([cue(2, 6, "Pour"), cue(6, 7, "Flash")]);
  const faster = saved.footageShots!.map((shot) => (shot.id === "shot-2" ? { ...shot, speed: 2 as const } : shot));
  const fastRender = history.commit({ ...saved, ...render, footageShots: faster }, "speed");
  const fast = load();
  const span = footageTimeline(faster)[1]!;
  const edit = footageCaptionEdit(faster[1]!, span, fast.textOverrides);
  if (!("captions" in edit)) throw new Error("Expected timed captions");
  expect(edit.captions).toEqual([cue(1, 2, "Pour")]);
  const changed = applyFootageCaptions(fast, span, { captions: [cue(1, 2, "Watch")] });
  history.commit({ ...fast, ...fastRender, ...changed }, "captions");
  history.close();
  const reopened = load();
  expect(reopened.footageShots?.[1]?.captionTrack?.cues).toEqual([cue(13, 15, "Watch"), cue(15, 15.5, "Flash")]);
  const copy = duplicateFootageClip(reopened, "shot-2", false);
  expect(copy.footageShots[2]?.captionTrack).toBeUndefined();
});

it("rebases timed words onto a shorter replacement and restores the complete take on undo", () => {
  const { history, saved, render } = editReel([cue(1, 5, "Watch"), cue(16, 36, "Pour"), cue(40, 48, "Serve")]);
  const imported = {
    "shot-2": {
      ...camera("Replacement.mov"),
      sourceStartUs: time(2),
      sourceEndUs: time(12),
      trimInUs: time(2),
      trimOutUs: time(12),
    },
  };
  const clips = { ...saved.clips, ...imported };
  const footageShots = replaceFootageMedia(saved.footageShots!, imported);
  const changed = history.commit({ ...saved, ...render, clips, footageShots }, "replace video");
  expect(load().footageShots?.[1]).toMatchObject({
    frames: 10,
    speed: 0.5,
    captionTrack: { originFrame: 2, cues: [cue(2.5, 4.5, "Watch"), cue(10, 12, "Pour")] },
  });
  expect(textsAtFrames(changed.source).slice(24, 26)).toEqual([[], ["Watch"]]);
  expect(history.undo(changed)?.source).toBe(render.source);
  expect(load()).toEqual(saved);
});
