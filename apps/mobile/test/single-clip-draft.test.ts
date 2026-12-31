import type { RenderPlan } from "@stackreel/core";
import { Directory, File, Paths } from "expo-file-system";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "expo-crypto";
import { defaultClipReframe } from "../src/clip-reframe";
import { createTrimmedClipSource } from "../src/clip-source";
import type { SingleClipFit } from "../src/clip-source";
import { restoreDraftExport, retainDraftExport } from "../src/draft-export";
import { discardPickerCopy } from "../src/draft-files";
import { captionLimit } from "../src/single-clip-caption";
import type { CaptionPosition, TimedCaption } from "../src/single-clip-caption";
import {
  createSingleClipDraftId,
  createSingleClipDraftSession,
  createSingleClipSource,
  cutSingleClipDraft,
  deleteSingleClipDraft,
  importSingleClipDraft,
  legacySingleClipDraftId,
  listSingleClipDraftIds,
  loadSingleClipDraft,
  MissingSingleClipVideoError,
  relinkSingleClipDraft,
  setSingleClipCaption,
  setSingleClipCaptions,
  setSingleClipExportResolution,
  setSingleClipFit,
  setSingleClipReframe,
  setSingleClipVolume,
  trimSingleClipDraft,
} from "../src/single-clip-draft";
import type { SingleClip } from "../src/single-clip-draft";
import { storage } from "./draft-filesystem-fixture";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));

const media = { width: 1920, height: 1080, startUs: 1_000_000, durationUs: 4_000_000 };
const external = "file:///Files/from-outside.mov";
const trimmed = { startFrame: 45, endFrame: 99 };

function importVideo(uri = external, isCurrent = () => true, draftId?: string) {
  return importSingleClipDraft(
    { name: "Concert take.MOV", draftFileName: "representation.MP4", uri },
    media,
    isCurrent,
    draftId,
  );
}

function manifest(clip: SingleClip) {
  return new File(clip.uri).parentDirectory
    .list()
    .find((entry): entry is File => entry instanceof File && /^draft-\d+\.json$/.test(entry.name))!;
}

beforeEach(() => {
  storage.document = "file:///Documents";
  storage.files = new Map([[external, "video contents"]]);
  storage.directories = new Set([
    storage.document,
    "file:///Caches",
    "file:///Caches/ImagePicker",
    "file:///Caches/DocumentPicker",
    "file:///Files",
  ]);
  storage.interruptMove = false;
  storage.blockedListing = "";
  storage.blockedRead = "";
  storage.blockedDeletion = "";
});
afterEach(() => vi.restoreAllMocks());

describe("single-clip timed captions", () => {
  const intro: TimedCaption = { startFrame: 30, endFrame: 45, text: "Doors open", position: "top" };
  const outro: TimedCaption = { startFrame: 99, endFrame: 150, text: "Encore", position: "center" };

  it("keeps fully trimmed cues through edits, undo, redo, reopen and extending the trim", async () => {
    const clip = (await importVideo())!;
    const session = createSingleClipDraftSession(clip.draftId);
    const track = setSingleClipCaptions(clip, [outro, { ...intro, text: " Doors\nopen " }]);
    expect(track.captions).toEqual([intro, outro]);
    const cut = trimSingleClipDraft(track, trimmed);
    expect(JSON.parse(cut.source).plan.layers).toHaveLength(1);
    expect(cut.source).toBe(createSingleClipSource({ ...clip, selection: trimmed }));
    expect(session.undo()).toEqual(track);
    expect(session.redo()).toEqual(cut);

    const revised = { ...intro, text: "Welcome" };
    const changed = setSingleClipCaptions(cut, [revised, outro]);
    expect(changed.source).toBe(cut.source);
    expect(setSingleClipCaptions(changed, [{ ...revised }, outro])).toBe(changed);
    expect(() => setSingleClipVolume(cut, 25)).toThrow(/changed/);
    expect(session.undo()).toEqual(cut);
    expect(session.redo()).toEqual(changed);
    session.close();

    const reopened = loadSingleClipDraft()!;
    expect(reopened.captions).toEqual([revised, outro]);
    const extended = trimSingleClipDraft(reopened, { startFrame: 42, endFrame: 150 });
    expect(JSON.parse(extended.source).plan.layers.slice(1)).toMatchObject([
      { text: "Welcome", startUs: 0, endUs: 100_000 },
      { text: "Encore", startUs: 1_900_000, endUs: 3_600_000 },
    ]);
  });

  it("saves a switch between equivalent whole and timed captions and clears either mode", async () => {
    const clip = (await importVideo())!;
    const whole = setSingleClipCaption(clip, intro.text, intro.position);
    const timed = setSingleClipCaptions(whole, [{ ...intro, ...clip.selection }]);
    expect(timed.source).toBe(whole.source);
    expect(timed).not.toHaveProperty("caption");
    expect(timed).not.toHaveProperty("captionPosition");
    expect(loadSingleClipDraft()).toEqual(timed);
    expect(() => setSingleClipCaption(whole, "Late edit")).toThrow(/changed/);
    const restored = setSingleClipCaption(timed, intro.text, intro.position);
    expect(restored).toEqual(whole);
    expect(JSON.parse(manifest(restored).textSync())).not.toHaveProperty("captions");
    expect(setSingleClipCaptions(restored, [])).toEqual(clip);
    expect(setSingleClipCaption(setSingleClipCaptions(clip, [intro]), "")).toEqual(clip);
    expect(loadSingleClipDraft()).toEqual(clip);
  });

  it("clears the track on replacement and restores it with the original video on undo", async () => {
    const clip = setSingleClipCaptions((await importVideo())!, [intro, outro]);
    const session = createSingleClipDraftSession(clip.draftId);
    const replacement = (await importVideo())!;
    expect(replacement).not.toHaveProperty("captions");
    expect(loadSingleClipDraft()).toEqual(replacement);
    expect(session.undo()).toEqual(clip);
    expect(loadSingleClipDraft()).toEqual(clip);
    session.close();
  });

  it.each([
    { captions: null },
    { captions: [null] },
    { captions: [{ ...intro, startFrame: 29 }] },
    { captions: [{ ...outro, endFrame: 151 }] },
    { captions: [{ ...intro, startFrame: 30.5 }] },
    { captions: [{ ...intro, endFrame: 30 }] },
    { captions: [{ ...intro, endFrame: 29 }] },
    { captions: [intro, { ...outro, startFrame: 44 }] },
    { captions: [{ ...intro, text: "   " }] },
    { captions: [{ ...intro, text: "🎬".repeat(captionLimit + 1) }] },
    { captions: [{ ...intro, position: "left" }] },
    { captions: [intro], caption: "Both modes" },
    { captions: [intro], captionPosition: "bottom" },
  ])("rejects invalid caption tracks without changing the draft (%j)", async (fields) => {
    const clip = (await importVideo())!;
    const snapshot = manifest(clip);
    const original = snapshot.textSync();
    if (!("caption" in fields || "captionPosition" in fields)) {
      expect(() => setSingleClipCaptions(clip, fields.captions as TimedCaption[])).toThrow();
      expect(snapshot.textSync()).toBe(original);
    }
    const invalid = JSON.stringify({ ...JSON.parse(original), ...fields });
    snapshot.writeSync(invalid);
    expect(() => loadSingleClipDraft()).toThrow();
    expect(snapshot.textSync()).toBe(invalid);
  });
});

describe("single-clip cuts", () => {
  it("distinguishes an extendible trim from identical output with a cut and validates the shorter bounds", async () => {
    const clip = (await importVideo())!;
    const session = createSingleClipDraftSession(clip.draftId);
    const selection = { startFrame: 30, endFrame: 120 };
    const trimmed = trimSingleClipDraft(clip, selection);
    const original = session.undo();
    const cut = cutSingleClipDraft(original, { startFrame: 120, endFrame: 150 });
    expect(cut.source).toBe(trimmed.source);
    expect(cut.selection).toEqual(selection);
    expect(() => setSingleClipVolume(trimmed, 40)).toThrow(/changed/);
    expect(() => trimSingleClipDraft(cut, clip.selection)).toThrow(/within the video/);
    expect(() => setSingleClipCaptions(cut, [{ ...clip.selection, text: "Long", position: "top" }])).toThrow(
      /within the video/,
    );
    expect(() => cutSingleClipDraft(cut, selection)).toThrow();
    expect(() => cutSingleClipDraft(cut, { startFrame: 29, endFrame: 33 })).toThrow();
    expect(loadSingleClipDraft()).toEqual(cut);
    expect(session.undo()).toEqual(clip);
    expect(session.redo()).toEqual(cut);
    const replacement = (await importVideo())!;
    expect(replacement).not.toHaveProperty("cuts");
    expect(session.undo()).toEqual(cut);
    session.close();
  });

  it("commits removal of a one-frame caption and its footage atomically", async () => {
    const range = { startFrame: 73, endFrame: 74 };
    const clip = setSingleClipCaptions((await importVideo())!, [{ ...range, text: "Flash", position: "top" }]);
    const session = createSingleClipDraftSession(clip.draftId);
    const before = new Map(storage.files);
    storage.interruptMove = true;
    expect(() => cutSingleClipDraft(clip, range)).toThrow("Interrupted write");
    expect(storage.files).toEqual(before);
    expect(session.undoLabel).toBeNull();
    storage.interruptMove = false;
    const cut = cutSingleClipDraft(clip, range);
    expect(cut).not.toHaveProperty("captions");
    expect(cut.cuts).toEqual([range]);
    expect(loadSingleClipDraft()).toEqual(cut);
    expect(session.undo()).toEqual(clip);
    session.close();
  });

  it.each([
    { cuts: null },
    { cuts: [{ startFrame: 29, endFrame: 30 }] },
    { cuts: [{ startFrame: 100, endFrame: 151 }] },
    { cuts: [{ startFrame: 35, endFrame: 45 }], selection: { startFrame: 60, endFrame: 141 } },
    {
      cuts: [{ startFrame: 35, endFrame: 45 }],
      captions: [{ startFrame: 140, endFrame: 141, text: "Hidden", position: "top" }],
    },
  ])("preserves an unreadable cut manifest for recovery (%j)", async (fields) => {
    const clip = trimSingleClipDraft((await importVideo())!, trimmed);
    const snapshot = manifest(clip);
    const invalid = JSON.stringify({ ...JSON.parse(snapshot.textSync()), ...fields });
    snapshot.writeSync(invalid);
    expect(() => loadSingleClipDraft()).toThrow();
    expect(snapshot.textSync()).toBe(invalid);
    expect(new File(clip.uri).exists).toBe(true);
  });
});

describe("single-clip draft storage", () => {
  it("remembers export resolution per project while keeping the editor preview at 720p", async () => {
    const id = createSingleClipDraftId();
    const otherId = createSingleClipDraftId();
    const clip = (await importVideo(external, () => true, id))!;
    const other = (await importVideo(external, () => true, otherId))!;
    const fullHD = setSingleClipExportResolution(clip, 1080);
    expect(fullHD).toEqual({ ...clip, exportResolution: 1080 });
    expect(loadSingleClipDraft(id)).toEqual(fullHD);
    expect(loadSingleClipDraft(otherId)?.exportResolution).toBe(720);
    expect(JSON.parse(createSingleClipSource(fullHD, fullHD.exportResolution)).plan.canvas).toMatchObject({
      width: 1080,
      height: 1920,
    });
    expect(JSON.parse(fullHD.source).plan.canvas).toMatchObject({ width: 720, height: 1280 });
    const before = new Map(storage.files);
    expect(setSingleClipExportResolution(fullHD, 1080)).toBe(fullHD);
    expect(() => setSingleClipCaption(clip, "stale edit")).toThrow(/changed/);
    expect(storage.files).toEqual(before);

    const replacement = (await importVideo(external, () => true, id))!;
    expect(replacement.exportResolution).toBe(1080);
    expect(setSingleClipExportResolution(replacement, 720).exportResolution).toBe(720);
    expect(loadSingleClipDraft(id)?.exportResolution).toBe(720);
    expect(loadSingleClipDraft(otherId)).toEqual(other);
  });

  it("preserves an unreadable resolution for recovery", async () => {
    const clip = (await importVideo())!;
    const snapshot = manifest(clip);
    const saved = { ...JSON.parse(snapshot.textSync()), exportResolution: 2160 };
    snapshot.writeSync(JSON.stringify(saved));
    const before = new Map(storage.files);
    expect(() => loadSingleClipDraft()).toThrow(/invalid format/);
    expect(storage.files).toEqual(before);
  });

  it("renders the saved caption above the whole cut, including a one-frame trim audition", async () => {
    const original = (await importVideo())!;
    const text = "Look at the drummer 👩🏽‍🎤";
    const captioned = setSingleClipCaption(original, text);
    const { plan, assets } = JSON.parse(captioned.source);
    const baseline = JSON.parse(original.source);
    expect(assets).toEqual(baseline.assets);
    expect(plan).toEqual({
      ...baseline.plan,
      layers: [
        baseline.plan.layers[0],
        expect.objectContaining({
          kind: "text",
          text,
          z: 1,
          startUs: 0,
          endUs: plan.durationUs,
          placement: expect.objectContaining({ anchor: "bottom", xPx: plan.canvas.width / 2 }),
        }),
      ],
    });
    const selection = { startFrame: 60, endFrame: 61 };
    const audition = createSingleClipSource({ ...captioned, selection });
    const cut = trimSingleClipDraft(captioned, selection);
    expect(cut.source).toBe(audition);
    const filled = setSingleClipFit(cut, "cover");
    const reframed = setSingleClipReframe(filled, { zoom: 2, x: 1, y: 0 });
    const muted = setSingleClipVolume(reframed, 0);
    for (const clip of [cut, filled, reframed, muted, loadSingleClipDraft()!]) {
      const edited: RenderPlan = JSON.parse(clip.source).plan;
      expect(clip.caption).toBe(text);
      expect(edited.durationUs).toBe(33_333);
      expect(edited.layers[1]).toEqual({ ...plan.layers[1], endUs: edited.durationUs });
    }
  });

  it("preserves the export for equivalent captions and changes the source when wording changes", async () => {
    const id = createSingleClipDraftId();
    const untouchedId = createSingleClipDraftId();
    const original = (await importVideo(external, () => true, id))!;
    const untouched = (await importVideo(external, () => true, untouchedId))!;
    const captioned = setSingleClipCaption(original, "My first cut");
    expect(loadSingleClipDraft(id)).toEqual(captioned);
    const before = new Map(storage.files);
    // publishSingleEdit retains the cached MP4 when an applied setting returns the current clip.
    expect(setSingleClipCaption(captioned, "  My\nfirst cut  ")).toBe(captioned);
    expect(() => setSingleClipCaption(original, "stale")).toThrow(/changed/);
    expect(storage.files).toEqual(before);
    const changed = setSingleClipCaption(captioned, "My second cut");
    expect(changed.source).not.toBe(captioned.source);
    const cleared = setSingleClipCaption(changed, " \n ");
    expect(cleared.source).toBe(original.source);
    expect(JSON.parse(manifest(cleared).textSync())).not.toHaveProperty("caption");
    expect(loadSingleClipDraft(id)).toEqual(original);
    expect(setSingleClipCaption(cleared, "")).toBe(cleared);
    expect(loadSingleClipDraft(untouchedId)).toEqual(untouched);
  });

  it("previews all placements without saving and scales the same placement for export", async () => {
    const clip = (await importVideo())!;
    const before = new Map(storage.files);
    for (const [position, height] of [
      ["top", 0.25],
      ["center", 0.5],
      ["bottom", 0.75],
    ] as const) {
      const proposed = { ...clip, caption: "Still on beat", captionPosition: position };
      for (const resolution of [720, 1080] as const) {
        const { plan } = JSON.parse(createSingleClipSource(proposed, resolution));
        expect(plan.layers[1]).toMatchObject({
          text: proposed.caption,
          placement: { anchor: position, xPx: plan.canvas.width / 2, yPx: plan.canvas.height * height, rotationDeg: 0 },
        });
      }
    }
    expect(storage.files).toEqual(before);
    expect(loadSingleClipDraft()).toEqual(clip);
  });

  it("moves a legacy caption with a single undo step and reuses its export only in its original place", async () => {
    const clip = (await importVideo())!;
    const legacy = setSingleClipCaption(clip, "Same words");
    expect(JSON.parse(manifest(legacy).textSync())).not.toHaveProperty("captionPosition");
    const session = createSingleClipDraftSession(clip.draftId);
    const native = new File(Paths.cache, "render.mp4");
    native.writeSync("export with the bottom caption");
    const key = { kind: "single", draftId: clip.draftId } as const;
    const retained = retainDraftExport(key, legacy.source, native.uri);
    const before = new Map(storage.files);
    expect(setSingleClipCaption(legacy, "Same  words", "bottom")).toBe(legacy);
    expect(() => setSingleClipCaption(legacy, "Same words", "left" as CaptionPosition)).toThrow(RangeError);
    expect(storage.files).toEqual(before);

    const preview = createSingleClipSource({ ...legacy, captionPosition: "top" });
    const moved = setSingleClipCaption(legacy, "Same words", "top");
    expect(moved.source).toBe(preview);
    expect(moved.source).not.toBe(legacy.source);
    expect(JSON.parse(manifest(moved).textSync()).captionPosition).toBe("top");
    expect(loadSingleClipDraft()).toEqual(moved);
    expect(restoreDraftExport(key, moved.source)).toBeNull();
    expect(() => setSingleClipCaption(legacy, "Stale words", "center")).toThrow(/changed/);
    expect(session.undoLabel).toBe("caption");
    expect(session.undo()).toEqual(legacy);
    expect(session.undoLabel).toBeNull();
    expect(restoreDraftExport(key, legacy.source)).toBe(retained);
    expect(session.redo()).toEqual(moved);

    const renamed = setSingleClipCaption(moved, "New words");
    expect(renamed.captionPosition).toBe("top");
    const cleared = setSingleClipCaption(renamed, "", "center");
    expect(cleared).toEqual(clip);
    expect(JSON.parse(manifest(cleared).textSync())).not.toHaveProperty("captionPosition");
    expect(setSingleClipCaption(cleared, "", "top")).toBe(cleared);
    session.close();
  });

  it("wraps pasted captions as one paragraph and counts astral emoji without splitting them", async () => {
    const clip = (await importVideo())!;
    const prefix = "🎬".repeat(captionLimit - 2);
    const captioned = setSingleClipCaption(clip, `${prefix}\n\r\u0085\u2028\u2029   🎉`);
    const text = `${prefix} 🎉`;
    expect(captioned.caption).toBe(text);
    expect(JSON.parse(captioned.source).plan.layers[1].text).toBe(text);
    expect(loadSingleClipDraft()).toEqual(captioned);
    const before = new Map(storage.files);
    expect(() => setSingleClipCaption(captioned, text + "🎉")).toThrow(/80 characters/);
    expect(storage.files).toEqual(before);
  });

  it("reopens the trim in a fresh module after the documents container moves", async () => {
    expect(loadSingleClipDraft()).toBeNull();
    const clip = (await importVideo())!;
    expect(clip.selection).toEqual({ startFrame: 30, endFrame: 150 });
    const edited = trimSingleClipDraft(clip, trimmed);
    expect(edited.source).toEqual(createTrimmedClipSource(clip.uri, media, trimmed));
    const saved = JSON.parse(manifest(edited).textSync());
    expect(saved).toEqual({
      version: 1,
      file: new File(clip.uri).name,
      bytes: "video contents".length,
      name: clip.name,
      media,
      selection: trimmed,
      fit: "contain",
      volumePercent: 100,
      exportResolution: 720,
    });
    expect(saved.file).toMatch(/^[\da-f-]+\.mp4$/);
    expect(manifest(edited).textSync()).not.toContain("file://");
    const oldDocument = storage.document;
    storage.document = "file:///NewContainer/Documents";
    const relocate = (uri: string) => uri.replace(oldDocument, storage.document);
    storage.files = new Map([...storage.files].map(([uri, data]) => [relocate(uri), data]));
    storage.directories = new Set([...storage.directories].map(relocate));
    vi.resetModules();
    const { loadSingleClipDraft: coldLoad } = await import("../src/single-clip-draft");
    const uri = relocate(clip.uri);
    expect(coldLoad()).toEqual({ ...edited, uri, source: createTrimmedClipSource(uri, media, trimmed) });
  });

  it("opens an older version 1 snapshot and writes its defaults on the next edit", async () => {
    const clip = (await importVideo())!;
    const snapshot = manifest(clip);
    const saved = JSON.parse(snapshot.textSync());
    delete saved.fit;
    delete saved.volumePercent;
    delete saved.exportResolution;
    snapshot.writeSync(JSON.stringify(saved));
    const before = new Map(storage.files);
    const legacy = loadSingleClipDraft()!;
    expect(legacy).toEqual(clip);
    expect(setSingleClipFit(legacy, "contain")).toBe(legacy);
    expect(setSingleClipVolume(legacy, 100)).toBe(legacy);
    expect(setSingleClipExportResolution(legacy, 720)).toBe(legacy);
    expect(storage.files).toEqual(before);
    const filled = setSingleClipFit(legacy, "cover");
    expect(JSON.parse(manifest(filled).textSync())).toEqual({
      ...saved,
      fit: "cover",
      volumePercent: 100,
      exportResolution: 720,
    });
    expect(loadSingleClipDraft()).toEqual(filled);
  });

  it("preserves the trim on a framing edit and preserves Fill on a later trim", async () => {
    const original = (await importVideo())!;
    const edited = trimSingleClipDraft(original, trimmed);
    const filled = setSingleClipFit(edited, "cover");
    expect(filled).toEqual({
      ...edited,
      fit: "cover",
      source: createTrimmedClipSource(edited.uri, media, trimmed, "cover"),
    });
    expect(loadSingleClipDraft()).toEqual(filled);
    expect(() => trimSingleClipDraft(edited, original.selection)).toThrow(/changed/);
    expect(() => setSingleClipFit(original, "cover")).toThrow(/changed/);

    const shortened = { ...trimmed, endFrame: 80 };
    const retrimmed = trimSingleClipDraft(filled, shortened);
    expect(retrimmed).toEqual({
      ...filled,
      selection: shortened,
      source: createTrimmedClipSource(filled.uri, media, shortened, "cover"),
    });
    expect(loadSingleClipDraft()).toEqual(retrimmed);
    expect(setSingleClipFit(retrimmed, "contain")).toMatchObject({ fit: "contain", selection: shortened });
  });

  it("remembers custom Fill across Fit, trimming, restart, and a failed edit, then resets to centered Fill", async () => {
    const initial = (await importVideo())!;
    const covered = setSingleClipFit(initial, "cover");
    const crop = { zoom: 3, x: 0, y: 1 };
    const reframed = setSingleClipReframe(covered, crop);
    expect(JSON.parse(manifest(reframed).textSync()).reframe).toEqual(crop);
    expect(reframed.source).toBe(createTrimmedClipSource(initial.uri, media, initial.selection, "cover", crop));

    const fitted = setSingleClipFit(reframed, "contain");
    expect(fitted.source).toBe(initial.source);
    expect(() => setSingleClipFit(initial, "cover")).toThrow(/changed/);
    expect(() => trimSingleClipDraft(initial, trimmed)).toThrow(/changed/);
    const oneFrame = { startFrame: 32, endFrame: 33 };
    const retrimmed = trimSingleClipDraft(fitted, oneFrame);
    vi.resetModules();
    const { loadSingleClipDraft: coldLoad } = await import("../src/single-clip-draft");
    const reopened = coldLoad()!;
    expect(reopened).toEqual(retrimmed);
    const restored = setSingleClipFit(reopened, "cover");
    expect(restored.source).toBe(createTrimmedClipSource(initial.uri, media, oneFrame, "cover", crop));

    const before = new Map(storage.files);
    storage.interruptMove = true;
    expect(() => setSingleClipReframe(restored, defaultClipReframe)).toThrow("Interrupted write");
    expect(storage.files).toEqual(before);
    expect(loadSingleClipDraft()).toEqual(restored);
    storage.interruptMove = false;
    const reset = setSingleClipReframe(restored, defaultClipReframe);
    expect(reset).not.toHaveProperty("reframe");
    expect(JSON.parse(manifest(reset).textSync())).not.toHaveProperty("reframe");
    expect(reset.source).toBe(createTrimmedClipSource(initial.uri, media, oneFrame, "cover"));
    expect(loadSingleClipDraft()).toEqual(reset);
  });

  it("preserves object identity and snapshot for equivalent crops on an axis with no travel", async () => {
    const clip = setSingleClipFit((await importVideo())!, "cover");
    const before = new Map(storage.files);
    expect(setSingleClipReframe(clip, { zoom: 1, x: 0.5, y: 0 })).toBe(clip);
    expect(storage.files).toEqual(before);
    const panned = setSingleClipReframe(clip, { zoom: 1, x: 1, y: 0 });
    expect(panned.reframe).toEqual({ zoom: 1, x: 1, y: 0.5 });
    const after = new Map(storage.files);
    expect(setSingleClipReframe(panned, { zoom: 1, x: 1, y: 1 })).toBe(panned);
    expect(() => setSingleClipReframe(panned, { zoom: NaN, x: 0, y: 0 })).toThrow();
    expect(storage.files).toEqual(after);
  });

  it.each([null, {}, [], { zoom: 4, x: 0, y: 0 }, { zoom: 1, x: -1, y: 0 }, { zoom: 1, x: "0", y: 0 }])(
    "preserves the recovery files for a Fit draft with a corrupt remembered crop %j",
    async (reframe) => {
      const clip = (await importVideo())!;
      const snapshot = manifest(clip);
      snapshot.writeSync(JSON.stringify({ ...JSON.parse(snapshot.textSync()), reframe }));
      const before = new Map(storage.files);
      expect(() => loadSingleClipDraft()).toThrow();
      await expect(importVideo()).rejects.toThrow();
      expect(storage.files).toEqual(before);
    },
  );

  it("auditions the saved trim and Fill crop, then commits the same plan and level on apply", async () => {
    const clip = (await importVideo())!;
    const filled = setSingleClipFit(trimSingleClipDraft(clip, trimmed), "cover");
    const reframed = setSingleClipReframe(filled, { zoom: 2, x: 1, y: 0 });
    const original: RenderPlan = JSON.parse(reframed.source).plan;
    const before = new Map(storage.files);
    const audition = createSingleClipSource({ ...reframed, volumePercent: 50 });
    const gainDb = 20 * Math.log10(0.5);
    expect(JSON.parse(audition).plan).toEqual({
      ...original,
      layers: [{ ...original.layers[0], gainDb }],
      audio: [{ ...original.audio[0], gainDb }],
    });
    expect(storage.files).toEqual(before);
    const applied = setSingleClipVolume(reframed, 50);
    expect(applied).toEqual({ ...reframed, volumePercent: 50, source: audition });
    expect(loadSingleClipDraft()).toEqual(applied);
    const after = new Map(storage.files);
    expect(setSingleClipVolume(applied, 50)).toBe(applied);
    expect(() => setSingleClipVolume(reframed, 100)).toThrow(/changed/);
    expect(storage.files).toEqual(after);
    expect(setSingleClipVolume(applied, 100).source).toBe(reframed.source);
  });

  it("keeps mute through trim, fit, reframe, and reload", async () => {
    const muted = setSingleClipVolume((await importVideo())!, 0);
    const retrimmed = trimSingleClipDraft(muted, trimmed);
    const filled = setSingleClipFit(retrimmed, "cover");
    const reframed = setSingleClipReframe(filled, { zoom: 2, x: 0, y: 1 });
    for (const clip of [muted, retrimmed, filled, reframed, loadSingleClipDraft()!]) {
      expect(clip.volumePercent).toBe(0);
      const plan: RenderPlan = JSON.parse(clip.source).plan;
      expect(plan.audio[0]?.gainDb).toBe(-60);
      expect(plan.layers[0]).toMatchObject({ gainDb: -60 });
    }
  });

  it("detects a stale edit even when two volume settings render at the same gain floor", async () => {
    const muted = setSingleClipVolume((await importVideo())!, 0);
    const quiet = setSingleClipVolume(muted, 0.01);
    expect(quiet.source).toBe(muted.source);
    expect(loadSingleClipDraft()).toEqual(quiet);
    expect(() => trimSingleClipDraft(muted, trimmed)).toThrow(/changed/);
    expect(() => setSingleClipVolume(muted, 0)).toThrow(/changed/);
  });

  it.each([null, false, "50", -1, 101])(
    "rejects stored volume %j and preserves recovery files",
    async (volumePercent) => {
      const clip = (await importVideo())!;
      const snapshot = manifest(clip);
      snapshot.writeSync(JSON.stringify({ ...JSON.parse(snapshot.textSync()), volumePercent }));
      const before = new Map(storage.files);
      expect(() => loadSingleClipDraft()).toThrow();
      await expect(importVideo()).rejects.toThrow();
      expect(storage.files).toEqual(before);
    },
  );

  it("starts a replacement video in Fit at full volume with its full trim range and no caption", async () => {
    const clip = (await importVideo())!;
    const previous = setSingleClipReframe(setSingleClipFit(trimSingleClipDraft(clip, trimmed), "cover"), {
      zoom: 2,
      x: 1,
      y: 0,
    });
    setSingleClipCaption(setSingleClipVolume(previous, 0), "Concert opener", "top");
    const next = (await importVideo())!;
    expect(next).toMatchObject({ fit: "contain", selection: clip.selection, volumePercent: 100 });
    expect(next).not.toHaveProperty("reframe");
    expect(next).not.toHaveProperty("caption");
    expect(next).not.toHaveProperty("captionPosition");
    expect(loadSingleClipDraft()).toEqual(next);
    expect(new File(previous.uri).exists).toBe(false);
  });

  it("returns the same object for unchanged edits and preserves the draft on invalid edits", async () => {
    const clip = (await importVideo())!;
    const before = new Map(storage.files);
    expect(trimSingleClipDraft(clip, { ...clip.selection })).toBe(clip);
    expect(setSingleClipFit(clip, "contain")).toBe(clip);
    expect(() => trimSingleClipDraft(clip, { startFrame: 20, endFrame: 900 })).toThrow();
    expect(() => setSingleClipFit(clip, "fill" as SingleClipFit)).toThrow(RangeError);
    for (const percent of [-1, 101, NaN, Infinity])
      expect(() => setSingleClipVolume(clip, percent)).toThrow(RangeError);
    expect(storage.files).toEqual(before);
  });

  it.each(["ImagePicker", "DocumentPicker"])(
    "moves %s cache media and replaces it only after committing the next draft",
    async (picker) => {
      const source = new File(Paths.cache, picker, "picker.mov");
      source.writeSync("picked video");
      const clip = (await importVideo(source.uri))!;
      expect(source.exists).toBe(false);
      expect(new File(clip.uri).textSync()).toBe("picked video");
      const next = (await importVideo())!;
      expect(loadSingleClipDraft()).toEqual(next);
      expect(new File(clip.uri).exists).toBe(false);
      expect(new File(external).textSync()).toBe("video contents");
      expect(() => trimSingleClipDraft(clip, trimmed)).toThrow(/changed/);
    },
  );

  it("copies picks outside picker-owned folders, including other cache files", async () => {
    const source = new File(Paths.cache, "video.mp4");
    source.writeSync("original");
    const clip = (await importVideo(source.uri))!;
    discardPickerCopy(source.uri);
    deleteSingleClipDraft();
    expect(new File(clip.uri).exists).toBe(false);
    expect(source.textSync()).toBe("original");
    expect(loadSingleClipDraft()).toBeNull();
  });

  it("cleans up the picker’s temporary copy when probing fails before import", () => {
    const copy = new File(Paths.cache, "DocumentPicker", "picked.mov");
    copy.writeSync("unreadable footage");
    discardPickerCopy(copy.uri);
    expect(copy.exists).toBe(false);
    discardPickerCopy(external);
    expect(new File(external).exists).toBe(true);
  });

  it("keeps the last commit after failed copies and manifest moves for edits and replacements", async () => {
    const clip = (await importVideo())!;
    const before = new Map(storage.files);
    await expect(importVideo("file:///Files/missing.mov")).rejects.toThrow();
    storage.interruptMove = true;
    await expect(importVideo()).rejects.toThrow("Interrupted write");
    expect(() => trimSingleClipDraft(clip, trimmed)).toThrow("Interrupted write");
    expect(() => setSingleClipFit(clip, "cover")).toThrow("Interrupted write");
    expect(() => setSingleClipVolume(clip, 50)).toThrow("Interrupted write");
    expect(storage.files).toEqual(before);
    expect(loadSingleClipDraft()).toEqual(clip);
  });

  it.each(["fill", "Cover", null, false, 0, {}])(
    "rejects a stored fit of %j and preserves the snapshot",
    async (fit) => {
      const clip = (await importVideo())!;
      const snapshot = manifest(clip);
      snapshot.writeSync(JSON.stringify({ ...JSON.parse(snapshot.textSync()), fit }));
      const before = new Map(storage.files);
      expect(() => loadSingleClipDraft()).toThrow(/invalid format/);
      await expect(importVideo()).rejects.toThrow(/invalid format/);
      expect(storage.files).toEqual(before);
    },
  );

  it("preserves in-flight media during discovery and drops a cancelled import", async () => {
    const previous = (await importVideo())!;
    const before = new Map(storage.files);
    let current = true;
    const copy = File.prototype.copy;
    vi.spyOn(File.prototype, "copy").mockImplementationOnce(async function (this: File, destination) {
      await copy.call(this, destination);
      expect(loadSingleClipDraft()).toEqual(previous);
      current = false;
    });
    expect(await importVideo(external, () => current)).toBeNull();
    expect(storage.files).toEqual(before);
  });

  it("prunes abandoned revisions, pending writes, and media on a successful cold load", async () => {
    const clip = (await importVideo())!;
    const directory = new File(clip.uri).parentDirectory;
    const before = new Map(storage.files);
    for (const name of ["draft-0.json", "pending.json", randomUUID() + ".mov"])
      new File(directory, name).writeSync("abandoned");
    expect(loadSingleClipDraft()).toEqual(clip);
    expect(storage.files).toEqual(before);
    manifest(clip).delete();
    expect(loadSingleClipDraft()).toBeNull();
    expect(new File(clip.uri).exists).toBe(false);
  });

  it.each([
    "missing video",
    "empty video",
    "truncated video",
    "unreadable video",
    "invalid JSON",
    "unreadable manifest",
    "unsupported version",
    "foreign media path",
    "bad metadata",
    "bad trim",
    "listing failure",
  ])("preserves all recovery files after %s and supports explicit deletion", async (damage) => {
    const clip = (await importVideo())!;
    const snapshot = manifest(clip);
    const file = new File(clip.uri);
    const directory = file.parentDirectory;
    new File(directory, randomUUID() + ".mov").writeSync("recovery");
    new File(directory, "draft-0.json").writeSync(snapshot.textSync());
    const saved = JSON.parse(snapshot.textSync());
    switch (damage) {
      case "missing video":
        file.delete();
        break;
      case "empty video":
        file.writeSync("");
        break;
      case "unreadable video":
        storage.blockedRead = clip.uri;
        break;
      case "truncated video":
        file.writeSync("vid");
        break;
      case "unreadable manifest":
        storage.blockedRead = snapshot.uri;
        break;
      case "invalid JSON":
        snapshot.writeSync("{");
        break;
      case "unsupported version":
        snapshot.writeSync(JSON.stringify({ ...saved, version: 2 }));
        break;
      case "foreign media path":
        snapshot.writeSync(JSON.stringify({ ...saved, file: "../../Files/from-outside.mov" }));
        break;
      case "bad metadata":
        snapshot.writeSync(JSON.stringify({ ...saved, media: { ...media, width: -1 } }));
        break;
      case "bad trim":
        snapshot.writeSync(JSON.stringify({ ...saved, selection: { startFrame: 29, endFrame: 150 } }));
        break;
      case "listing failure":
        storage.blockedListing = directory.uri;
        break;
    }
    const before = new Map(storage.files);
    const load = () => loadSingleClipDraft();
    if (["missing video", "empty video", "truncated video", "unreadable video"].includes(damage)) {
      expect(load).toThrow(MissingSingleClipVideoError);
    } else {
      expect(load).toThrow();
      expect(load).not.toThrow(MissingSingleClipVideoError);
    }
    await expect(importVideo()).rejects.toThrow();
    expect(storage.files).toEqual(before);
    storage.blockedListing = "";
    deleteSingleClipDraft();
    deleteSingleClipDraft();
    expect(loadSingleClipDraft()).toBeNull();
    expect([...storage.files.keys()]).toEqual([external]);
  });

  it("preserves unrelated files and retries media cleanup after deletion commits", async () => {
    const clip = (await importVideo())!;
    const directory = new File(clip.uri).parentDirectory;
    const other = new File(directory, "notes.txt");
    const subdirectory = new Directory(directory, "unrelated");
    subdirectory.create();
    other.writeSync("keep");
    const nested = new File(subdirectory, "draft-1.json");
    nested.writeSync("also keep");
    storage.blockedDeletion = clip.uri;
    deleteSingleClipDraft();
    expect(loadSingleClipDraft()).toBeNull();
    expect(new File(clip.uri).exists).toBe(true);
    storage.blockedDeletion = "";
    expect(loadSingleClipDraft()).toBeNull();
    expect(other.textSync()).toBe("keep");
    expect(nested.textSync()).toBe("also keep");
    expect(new File(clip.uri).exists).toBe(false);
  });

  it("recovers a file blocking the draft folder only on confirmed deletion", async () => {
    const clip = (await importVideo())!;
    const reserved = new File(new File(clip.uri).parentDirectory.uri);
    deleteSingleClipDraft();
    reserved.writeSync("preserve this");
    expect(() => loadSingleClipDraft()).toThrow(/folder is unreadable/);
    await expect(importVideo()).rejects.toThrow();
    expect(reserved.textSync()).toBe("preserve this");
    storage.interruptMove = true;
    expect(() => deleteSingleClipDraft()).toThrow();
    expect(reserved.textSync()).toBe("preserve this");
    storage.interruptMove = false;
    deleteSingleClipDraft();
    expect(loadSingleClipDraft()).toBeNull();
    const recovered = Paths.document.list().filter((entry) => entry instanceof File);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]!.textSync()).toBe("preserve this");
    expect(loadSingleClipDraft()).toBeNull();
    const next = await importVideo();
    expect(loadSingleClipDraft()).toEqual(next);
    expect(recovered[0]!.textSync()).toBe("preserve this");
  });

  it("retains the usable current draft if deleting its manifest fails", async () => {
    const clip = (await importVideo())!;
    const snapshot = manifest(clip);
    new File(snapshot.parentDirectory, "draft-0.json").writeSync(snapshot.textSync());
    storage.blockedDeletion = snapshot.uri;
    expect(() => deleteSingleClipDraft()).toThrow();
    expect(loadSingleClipDraft()).toEqual(clip);
    storage.blockedDeletion = "";
    deleteSingleClipDraft();
    expect(loadSingleClipDraft()).toBeNull();
    expect(new File(clip.uri).exists).toBe(false);
  });

  it("does not republish an in-flight import after explicit deletion", async () => {
    await importVideo();
    const pending = importVideo();
    deleteSingleClipDraft();
    expect(await pending).toBeNull();
    expect(loadSingleClipDraft()).toBeNull();
  });
});

describe("multiple single-clip projects", () => {
  it("keeps the legacy draft in place and reopens independent projects after restart", async () => {
    const legacy = (await importVideo())!;
    const directories = new Set(storage.directories);
    const firstId = createSingleClipDraftId();
    const secondId = createSingleClipDraftId();
    expect(firstId).not.toBe(secondId);
    expect(storage.directories).toEqual(directories);
    expect(listSingleClipDraftIds()).toEqual([legacySingleClipDraftId]);
    expect(loadSingleClipDraft(firstId)).toBeNull();
    expect(legacy.draftId).toBe(legacySingleClipDraftId);
    expect(new File(legacy.uri).parentDirectory.uri).toBe(`${storage.document}/StackReelSingleClip`);
    const legacySnapshot = manifest(legacy).textSync();

    const first = (await importVideo(external, () => true, firstId))!;
    const second = (await importVideo(external, () => true, secondId))!;
    expect(new File(first.uri).parentDirectory.name).toBe(firstId);
    expect(new File(second.uri).parentDirectory.name).toBe(secondId);
    const edited = setSingleClipVolume(setSingleClipFit(trimSingleClipDraft(first, trimmed), "cover"), 50);
    const reframed = setSingleClipReframe(edited, { zoom: 2, x: 0.25, y: 0.75 });
    const replacement = (await importVideo(external, () => true, secondId))!;
    expect(replacement).toMatchObject({ draftId: secondId, fit: "contain", volumePercent: 100 });
    expect(new File(second.uri).exists).toBe(false);
    expect(new File(first.uri).exists).toBe(true);
    expect(manifest(legacy).textSync()).toBe(legacySnapshot);

    vi.resetModules();
    const cold = await import("../src/single-clip-draft");
    expect(cold.listSingleClipDraftIds()).toEqual([legacySingleClipDraftId, ...[firstId, secondId].sort()]);
    expect(cold.loadSingleClipDraft()).toEqual(legacy);
    expect(cold.loadSingleClipDraft(firstId)).toEqual(reframed);
    expect(cold.loadSingleClipDraft(secondId)).toEqual(replacement);

    cold.deleteSingleClipDraft(firstId);
    expect(cold.listSingleClipDraftIds()).toEqual([legacySingleClipDraftId, secondId]);
    expect(cold.loadSingleClipDraft(firstId)).toBeNull();
    expect(cold.loadSingleClipDraft(secondId)).toEqual(replacement);
    expect(cold.loadSingleClipDraft()).toEqual(legacy);
    expect(new File(first.uri).exists).toBe(false);
    expect(new File(external).textSync()).toBe("video contents");
  });

  it("rejects invalid project paths before accessing the filesystem", async () => {
    const clip = (await importVideo())!;
    const files = new Map(storage.files);
    const directories = new Set(storage.directories);
    const uuid = createSingleClipDraftId();
    const list = vi.spyOn(Directory.prototype, "list");
    for (const invalidId of ["", ".", "..", "../StackReelSingleClip", `file:///${uuid}`, `${uuid}/`, `${uuid}\n`]) {
      expect(() => loadSingleClipDraft(invalidId)).toThrow(/invalid single-clip draft ID/i);
      expect(() => deleteSingleClipDraft(invalidId)).toThrow(/invalid single-clip draft ID/i);
      expect(() => trimSingleClipDraft({ ...clip, draftId: invalidId }, trimmed)).toThrow(
        /invalid single-clip draft ID/i,
      );
      await expect(importVideo(external, () => true, invalidId)).rejects.toThrow(/invalid single-clip draft ID/i);
    }
    expect(list).not.toHaveBeenCalled();
    expect(storage.files).toEqual(files);
    expect(storage.directories).toEqual(directories);
  });

  it("discovers unreadable projects and preserves their files until explicit deletion", async () => {
    const healthyId = createSingleClipDraftId();
    const unreadableId = createSingleClipDraftId();
    const healthy = (await importVideo(external, () => true, healthyId))!;
    const unreadable = (await importVideo(external, () => true, unreadableId))!;
    const directory = new File(unreadable.uri).parentDirectory;
    const recovery = new File(directory, randomUUID() + ".mov");
    recovery.writeSync("recovery media");
    storage.blockedListing = directory.uri;
    expect(listSingleClipDraftIds()).toEqual([healthyId, unreadableId].sort());
    expect(() => loadSingleClipDraft(unreadableId)).toThrow(/cannot list/i);
    expect(loadSingleClipDraft(healthyId)).toEqual(healthy);
    expect(recovery.textSync()).toBe("recovery media");

    storage.blockedListing = "";
    manifest(unreadable).writeSync("{");
    const damaged = new Map(storage.files);
    expect(listSingleClipDraftIds()).toEqual([healthyId, unreadableId].sort());
    expect(() => loadSingleClipDraft(unreadableId)).toThrow();
    await expect(importVideo(external, () => true, unreadableId)).rejects.toThrow();
    expect(storage.files).toEqual(damaged);
    deleteSingleClipDraft(unreadableId);
    expect(recovery.exists).toBe(false);
    expect(listSingleClipDraftIds()).toEqual([healthyId]);
    expect(loadSingleClipDraft(healthyId)).toEqual(healthy);
  });

  it("recovers a file at a project path without disturbing its siblings", async () => {
    const healthyId = createSingleClipDraftId();
    const blockedId = createSingleClipDraftId();
    const healthy = (await importVideo(external, () => true, healthyId))!;
    const projects = new File(healthy.uri).parentDirectory.parentDirectory;
    const blocker = new File(projects, blockedId);
    blocker.writeSync("keep this file");
    expect(listSingleClipDraftIds()).toEqual([healthyId, blockedId].sort());
    expect(() => loadSingleClipDraft(blockedId)).toThrow(/folder is unreadable/);
    await expect(importVideo(external, () => true, blockedId)).rejects.toThrow();
    expect(blocker.textSync()).toBe("keep this file");
    deleteSingleClipDraft(blockedId);
    expect(new File(projects, blockedId).exists).toBe(false);
    expect(listSingleClipDraftIds()).toEqual([healthyId]);
    expect(loadSingleClipDraft(healthyId)).toEqual(healthy);
    const preserved = projects.list().find((entry) => entry instanceof File);
    expect(preserved).toBeInstanceOf(File);
    expect((preserved as File).textSync()).toBe("keep this file");
  });

  it("keeps first imports hidden and prunes abandoned project files without touching a saved sibling", async () => {
    const healthyId = createSingleClipDraftId();
    const pendingId = createSingleClipDraftId();
    const healthy = (await importVideo(external, () => true, healthyId))!;
    const healthyDirectory = new File(healthy.uri).parentDirectory;
    const healthyOrphan = new File(healthyDirectory, randomUUID() + ".mov");
    healthyOrphan.writeSync("prune on load");
    const projects = healthyDirectory.parentDirectory;
    const pendingDirectory = new Directory(projects, pendingId);
    const copy = File.prototype.copy;
    const copyVideo = vi.spyOn(File.prototype, "copy").mockImplementationOnce(async function (this: File, destination) {
      expect(listSingleClipDraftIds()).toEqual([healthyId]);
      await copy.call(this, destination);
      expect(listSingleClipDraftIds()).toEqual([healthyId]);
      expect(destination.exists).toBe(true);
      expect(loadSingleClipDraft(pendingId)).toBeNull();
      expect(destination.exists).toBe(true);
    });
    storage.interruptMove = true;
    await expect(importVideo(external, () => true, pendingId)).rejects.toThrow("Interrupted write");
    storage.interruptMove = false;
    expect(pendingDirectory.exists).toBe(false);

    let current = true;
    copyVideo.mockImplementationOnce(async function (this: File, destination) {
      await copy.call(this, destination);
      current = false;
    });
    await expect(importVideo(external, () => current, pendingId)).resolves.toBeNull();
    expect(pendingDirectory.exists).toBe(false);

    pendingDirectory.create();
    new File(pendingDirectory, "pending.json").writeSync("interrupted manifest");
    new File(pendingDirectory, randomUUID() + ".mov").writeSync("interrupted media");
    expect(listSingleClipDraftIds()).toEqual([healthyId]);
    expect(pendingDirectory.exists).toBe(false);
    expect(healthyOrphan.exists).toBe(true);
    expect(loadSingleClipDraft(healthyId)).toEqual(healthy);
    expect(healthyOrphan.exists).toBe(false);
  });

  it("cancels only the deleted project's imports, even when their copies finish later", async () => {
    const deletedId = createSingleClipDraftId();
    const siblingId = createSingleClipDraftId();
    const deleted = (await importVideo(external, () => true, deletedId))!;
    let resumeCopy!: () => void;
    const held = new Promise<void>((resolve) => {
      resumeCopy = resolve;
    });
    const copy = File.prototype.copy;
    vi.spyOn(File.prototype, "copy").mockImplementation(async function (this: File, destination) {
      await held;
      await copy.call(this, destination);
    });
    const pendingDeleted = importVideo(external, () => true, deletedId);
    const pendingSibling = importVideo(external, () => true, siblingId);
    deleteSingleClipDraft(deletedId);
    expect(listSingleClipDraftIds()).toEqual([]);
    expect(new File(deleted.uri).exists).toBe(false);
    resumeCopy();
    await expect(pendingDeleted).resolves.toBeNull();
    const sibling = await pendingSibling;
    expect(sibling?.draftId).toBe(siblingId);
    expect(loadSingleClipDraft(siblingId)).toEqual(sibling);
    expect(loadSingleClipDraft(deletedId)).toBeNull();
    expect(new File(deleted.uri).parentDirectory.exists).toBe(false);
    expect(listSingleClipDraftIds()).toEqual([siblingId]);
  });
});

describe("single-clip video relinking", () => {
  const replacement = { name: "another encoding.mp4", uri: external, draftFileName: "reencoded.mov" };

  function recoveryFor(clip: SingleClip) {
    try {
      loadSingleClipDraft(clip.draftId);
    } catch (error) {
      if (!(error instanceof MissingSingleClipVideoError)) throw error;
      expect(error.recovery).toMatchObject({ name: clip.name, draftId: clip.draftId });
      return error.recovery;
    }
    throw new Error("Expected a recoverable draft");
  }

  it("restores all edits and resets broken history after relinking an equivalent representation", async () => {
    const id = createSingleClipDraftId();
    const session = createSingleClipDraftSession(id);
    const original = (await importVideo(external, () => true, id))!;
    const cut = trimSingleClipDraft(original, trimmed);
    const cropped = setSingleClipReframe(setSingleClipFit(cut, "cover"), { zoom: 2, x: 0, y: 1 });
    const captioned = setSingleClipCaption(setSingleClipVolume(cropped, 35), "Hometown show", "center");
    const edited = setSingleClipExportResolution(captioned, 1080);
    setSingleClipCaption(edited, "Other caption");
    session.undo();
    const damaged = new File(edited.uri);
    damaged.writeSync("damaged");
    const recovery = recoveryFor(edited);
    const otherId = createSingleClipDraftId();
    const other = await importVideo(external, () => true, otherId);

    const reencoded = { ...media, startUs: media.startUs - 1, durationUs: media.durationUs + 10 };
    new File(external).writeSync("a different representation of the original video");
    const relinked = (await relinkSingleClipDraft(recovery, replacement, reencoded, () => true))!;
    expect(relinked.uri).not.toBe(edited.uri);
    expect(relinked.uri).toMatch(/\.mov$/);
    expect(relinked).toEqual({
      ...edited,
      media: reencoded,
      uri: relinked.uri,
      source: createSingleClipSource({ ...edited, uri: relinked.uri, media: reencoded }),
    });
    expect(JSON.parse(relinked.source).plan).toEqual(JSON.parse(edited.source).plan);
    expect(loadSingleClipDraft(id)).toEqual(relinked);
    expect(loadSingleClipDraft(otherId)).toEqual(other);
    expect(damaged.exists).toBe(false);
    expect(new File(relinked.uri).textSync()).toEqual(new File(external).textSync());
    expect(session.undoLabel).toBeNull();
    expect(session.redoLabel).toBeNull();
    setSingleClipCaption(relinked, "New cut");
    expect(session.undo()).toEqual(relinked);
    session.close();
  });

  it("relinks a cut draft against the entire original file and retains its shortened timeline", async () => {
    const captioned = setSingleClipCaption((await importVideo())!, "Concert", "center");
    const cut = cutSingleClipDraft(captioned, trimmed);
    new File(cut.uri).delete();
    const recovery = recoveryFor(cut);
    const shorter = { ...media, durationUs: 2_200_000 };
    await expect(relinkSingleClipDraft(recovery, replacement, shorter, () => true)).rejects.toThrow(/frame range/);
    const relinked = (await relinkSingleClipDraft(recovery, replacement, media, () => true))!;
    expect(relinked.cuts).toEqual([trimmed]);
    expect(JSON.parse(relinked.source).plan).toEqual(JSON.parse(cut.source).plan);
    expect(loadSingleClipDraft()).toEqual(relinked);
  });

  it("reopens a relinked legacy snapshot with the historical defaults after a cold launch", async () => {
    const clip = (await importVideo())!;
    const snapshot = manifest(clip);
    const saved = JSON.parse(snapshot.textSync());
    delete saved.fit;
    delete saved.volumePercent;
    delete saved.exportResolution;
    snapshot.writeSync(JSON.stringify(saved));
    storage.blockedRead = clip.uri;
    const picked = new File(Paths.cache, "ImagePicker", "recovered.mov");
    picked.writeSync("new encoding");
    const result = (await relinkSingleClipDraft(
      recoveryFor(clip),
      { ...replacement, uri: picked.uri },
      media,
      () => true,
    ))!;
    expect(result).toMatchObject({
      draftId: legacySingleClipDraftId,
      name: clip.name,
      selection: clip.selection,
      fit: "contain",
      volumePercent: 100,
      exportResolution: 720,
    });
    expect(picked.exists).toBe(false);
    vi.resetModules();
    const cold = await import("../src/single-clip-draft");
    expect(cold.loadSingleClipDraft()).toEqual(result);
  });

  it.each([
    { selection: { startFrame: 0, endFrame: 4 } },
    { media: { ...media, durationUs: 0 } },
    { volumePercent: -1 },
    { caption: 42 },
    { captionPosition: "left" },
    { reframe: { zoom: 2, x: 4, y: 0 } },
    { exportResolution: null },
    { fit: null },
    { bytes: 0 },
    { file: "../foreign.mov" },
  ])("rejects a malformed manifest with missing media (%j) as ordinary corruption", async (fields) => {
    const clip = (await importVideo())!;
    const snapshot = manifest(clip);
    snapshot.writeSync(JSON.stringify({ ...JSON.parse(snapshot.textSync()), ...fields }));
    new File(clip.uri).delete();
    const load = () => loadSingleClipDraft(clip.draftId);
    expect(load).toThrow();
    expect(load).not.toThrow(MissingSingleClipVideoError);
  });

  it.each([
    [{ ...media, width: media.height, height: media.width }, /select the original.*1920 × 1080/i],
    [{ ...media, startUs: 0 }, /select the original.*frame range/i],
    [{ ...media, durationUs: media.durationUs + 50_000 }, /select the original.*frame range/i],
  ] as const)(
    "requires matching dimensions and both source frame bounds before copying",
    async (candidate, message) => {
      const clip = trimSingleClipDraft((await importVideo())!, trimmed);
      new File(clip.uri).delete();
      const recovery = recoveryFor(clip);
      const before = new Map(storage.files);
      const copy = vi.spyOn(File.prototype, "copy");
      await expect(relinkSingleClipDraft(recovery, replacement, candidate, () => true)).rejects.toThrow(message);
      expect(copy).not.toHaveBeenCalled();
      expect(storage.files).toEqual(before);
    },
  );

  it("cleans staged files on partial copies, short copies, failed commits and cancellation", async () => {
    const clip = (await importVideo())!;
    const session = createSingleClipDraftSession(clip.draftId);
    const cut = trimSingleClipDraft(clip, trimmed);
    new File(cut.uri).delete();
    const recovery = recoveryFor(cut);
    const before = new Map(storage.files);
    const relink = (isCurrent = () => true) => relinkSingleClipDraft(recovery, replacement, media, isCurrent);
    const copy = vi.spyOn(File.prototype, "copy");
    await expect(relink(() => false)).resolves.toBeNull();
    expect(copy).not.toHaveBeenCalled();
    copy.mockImplementationOnce(async (destination) => {
      (destination as File).writeSync("partial");
      throw new Error("Copy interrupted");
    });
    await expect(relink()).rejects.toThrow("Copy interrupted");
    expect(storage.files).toEqual(before);
    copy.mockImplementationOnce(async (destination) => {
      (destination as File).writeSync("short");
    });
    await expect(relink()).rejects.toThrow(/incomplete/);
    expect(storage.files).toEqual(before);
    storage.interruptMove = true;
    await expect(relink()).rejects.toThrow("Interrupted write");
    storage.interruptMove = false;
    expect(storage.files).toEqual(before);
    let current = true;
    const pending = relink(() => current);
    current = false;
    await expect(pending).resolves.toBeNull();
    expect(storage.files).toEqual(before);
    expect(recoveryFor(cut)).toEqual(recovery);
    expect(session.undoLabel).toBe("trim");
    session.close();
  });

  it("keeps the first committed relink when two selections race", async () => {
    const clip = (await importVideo())!;
    new File(clip.uri).delete();
    const recovery = recoveryFor(clip);
    const first = relinkSingleClipDraft(recovery, replacement, media, () => true);
    const second = relinkSingleClipDraft(recovery, replacement, media, () => true);
    const result = (await first)!;
    await expect(second).rejects.toThrow(/changed/);
    await expect(relinkSingleClipDraft(recovery, replacement, media, () => true)).rejects.toThrow(/changed/);
    expect(loadSingleClipDraft()).toEqual(result);
    expect([...storage.files.keys()].sort()).toEqual([external, manifest(result).uri, result.uri].sort());
  });

  it("rejects a superseded revision even while the original media is still missing", async () => {
    const clip = (await importVideo())!;
    new File(clip.uri).delete();
    const recovery = recoveryFor(clip);
    const snapshot = manifest(clip);
    const later = new File(snapshot.parentDirectory, "draft-2.json");
    const updated = JSON.stringify({ ...JSON.parse(snapshot.textSync()), caption: "Newer edit" });
    const before = new Map(storage.files).set(later.uri, updated);
    const pending = relinkSingleClipDraft(recovery, replacement, media, () => true);
    later.writeSync(updated);
    await expect(pending).rejects.toThrow(/changed/);
    expect(storage.files).toEqual(before);
    expect(recoveryFor(clip).revision).not.toBe(recovery.revision);
  });

  it("keeps an externally restored video and rejects a recreated draft at the same revision", async () => {
    const clip = (await importVideo())!;
    const damaged = new File(clip.uri);
    damaged.delete();
    const recovery = recoveryFor(clip);
    const pending = relinkSingleClipDraft(recovery, replacement, media, () => true);
    damaged.writeSync(new File(external).textSync());
    await expect(pending).rejects.toThrow(/changed/);
    expect(loadSingleClipDraft()).toEqual(clip);

    damaged.delete();
    const deleted = relinkSingleClipDraft(recovery, replacement, media, () => true);
    deleteSingleClipDraft();
    await expect(deleted).resolves.toBeNull();
    expect(loadSingleClipDraft()).toBeNull();
    const recreated = (await importVideo())!;
    new File(recreated.uri).delete();
    const before = new Map(storage.files);
    await expect(relinkSingleClipDraft(recovery, replacement, media, () => true)).rejects.toThrow(/changed/);
    expect(storage.files).toEqual(before);
    expect(recoveryFor(recreated).revision).not.toBe(recovery.revision);
  });
});

describe("single-clip edit history", () => {
  it("starts at the first import and persists undo and redo for every kind of edit", async () => {
    const id = createSingleClipDraftId();
    const session = createSingleClipDraftSession(id);
    expect(listSingleClipDraftIds()).toEqual([]);
    const original = (await importVideo(external, () => true, id))!;
    expect(session.undoLabel).toBeNull();
    expect(session.redoLabel).toBeNull();
    const cut = trimSingleClipDraft(original, trimmed);
    const filled = setSingleClipFit(cut, "cover");
    const crop = setSingleClipReframe(filled, { zoom: 2, x: 1, y: 0 });
    const muted = setSingleClipVolume(crop, 0);
    const captioned = setSingleClipCaption(muted, "Doors open", "top");
    const hd = setSingleClipExportResolution(captioned, 1080);
    const replaced = (await importVideo(external, () => true, id))!;
    const edits = [
      ["trim", original, cut],
      ["framing", cut, filled],
      ["reframe", filled, crop],
      ["volume", crop, muted],
      ["caption", muted, captioned],
      ["export resolution", captioned, hd],
      ["replace video", hd, replaced],
    ] as const;
    for (const [label, before] of [...edits].reverse()) {
      expect(session.undoLabel).toBe(label);
      expect(session.undo()).toEqual(before);
      expect(loadSingleClipDraft(id)).toEqual(before);
    }
    expect(session.undoLabel).toBeNull();
    for (const [label, , after] of edits) {
      expect(session.redoLabel).toBe(label);
      expect(session.redo()).toEqual(after);
      expect(loadSingleClipDraft(id)).toEqual(after);
    }
    expect(session.redoLabel).toBeNull();
    expect(new File(original.uri).exists).toBe(true);
    session.close();
    expect(new File(original.uri).exists).toBe(false);
    const reopened = createSingleClipDraftSession(id);
    expect(reopened.undoLabel).toBeNull();
    expect(reopened.redoLabel).toBeNull();
    expect(loadSingleClipDraft(id)).toEqual(replaced);
    reopened.close();
  });

  it("preserves redo through no-ops, cancellation and failed writes, then removes discarded replacement media", async () => {
    const original = (await importVideo())!;
    const session = createSingleClipDraftSession(original.draftId);
    const cut = trimSingleClipDraft(original, trimmed);
    const replacement = (await importVideo())!;
    expect(session.undo()).toEqual(cut);
    const before = new Map(storage.files);
    expect(trimSingleClipDraft(cut, { ...trimmed })).toBe(cut);
    await expect(importVideo(external, () => false)).resolves.toBeNull();
    expect(() => setSingleClipVolume(original, 50)).toThrow(/changed/);
    storage.interruptMove = true;
    expect(() => setSingleClipCaption(cut, "Draft")).toThrow("Interrupted write");
    await expect(importVideo()).rejects.toThrow("Interrupted write");
    expect(() => session.undo()).toThrow("Interrupted write");
    expect(() => session.redo()).toThrow("Interrupted write");
    expect(storage.files).toEqual(before);
    expect(session.undoLabel).toBe("trim");
    expect(session.redoLabel).toBe("replace video");
    storage.interruptMove = false;
    const captioned = setSingleClipCaption(cut, "Draft");
    expect(session.redoLabel).toBeNull();
    expect(new File(replacement.uri).exists).toBe(false);
    expect(loadSingleClipDraft()).toEqual(captioned);
    session.close();
  });

  it("keeps twenty edits and releases replaced media when its last history entry expires", async () => {
    const original = (await importVideo())!;
    const session = createSingleClipDraftSession(original.draftId);
    const replacement = (await importVideo())!;
    let clip = replacement;
    for (let index = 1; index <= 19; index++) clip = setSingleClipCaption(clip, String(index));
    expect(new File(original.uri).exists).toBe(true);
    setSingleClipVolume(clip, 0);
    expect(new File(original.uri).exists).toBe(false);
    for (let index = 0; index < 20; index++) clip = session.undo();
    expect(clip).toEqual(replacement);
    expect(session.undoLabel).toBeNull();
    session.close();
  });

  it("keeps the last applied legacy cut and reclaims redo media after a cold relaunch", async () => {
    const original = (await importVideo())!;
    const legacySnapshot = manifest(original);
    const saved = JSON.parse(legacySnapshot.textSync());
    delete saved.fit;
    delete saved.volumePercent;
    delete saved.exportResolution;
    legacySnapshot.writeSync(JSON.stringify(saved));
    const session = createSingleClipDraftSession(legacySingleClipDraftId);
    const cut = trimSingleClipDraft(original, trimmed);
    const replacement = (await importVideo())!;
    expect(session.undo()).toEqual(cut);
    expect(session.undo()).toEqual(original);
    expect(session.redo()).toEqual(cut);
    expect(new File(replacement.uri).exists).toBe(true);

    vi.resetModules();
    const cold = await import("../src/single-clip-draft");
    expect(cold.loadSingleClipDraft()).toEqual(cut);
    expect(new File(replacement.uri).exists).toBe(false);
    const reopened = cold.createSingleClipDraftSession(legacySingleClipDraftId);
    expect(reopened.undoLabel).toBeNull();
    expect(reopened.redoLabel).toBeNull();
    reopened.close();
    session.close();
  });

  it("preserves the current revision if a replacement's historical media becomes unreadable", async () => {
    const original = (await importVideo())!;
    const session = createSingleClipDraftSession(original.draftId);
    const replacement = (await importVideo())!;
    storage.blockedRead = original.uri;
    const before = new Map(storage.files);
    expect(() => session.undo()).toThrow(/cannot open/i);
    expect(storage.files).toEqual(before);
    expect(loadSingleClipDraft()).toEqual(replacement);
    expect(session.undoLabel).toBe("replace video");
    storage.blockedRead = "";
    expect(session.undo()).toEqual(original);
    session.close();
    expect(new File(replacement.uri).exists).toBe(false);
  });

  it("rejects stale history after an external revision and cancels imports when the session ends", async () => {
    const original = (await importVideo())!;
    const session = createSingleClipDraftSession(original.draftId);
    const cut = trimSingleClipDraft(original, trimmed);
    const snapshot = manifest(cut);
    new File(snapshot.parentDirectory, "draft-9.json").writeSync(snapshot.textSync());
    const before = new Map(storage.files);
    expect(() => session.undo()).toThrow(/changed/);
    expect(() => setSingleClipCaption(cut, "Late")).toThrow(/changed/);
    expect(storage.files).toEqual(before);

    const next = createSingleClipDraftSession(original.draftId);
    expect(() => session.undo()).toThrow(/ended/);
    const importing = importVideo();
    session.close();
    const fitted = setSingleClipFit(cut, "cover");
    await expect(importing).rejects.toThrow(/changed/);
    const cancelled = importVideo();
    next.close();
    expect(await cancelled).toBeNull();
    expect(loadSingleClipDraft()).toEqual(fitted);
  });

  it("isolates active histories by project and clears only the deleted project's history", async () => {
    const firstId = createSingleClipDraftId();
    const secondId = createSingleClipDraftId();
    const first = createSingleClipDraftSession(firstId);
    const second = createSingleClipDraftSession(secondId);
    const firstClip = (await importVideo(external, () => true, firstId))!;
    const secondClip = (await importVideo(external, () => true, secondId))!;
    const firstReplacement = (await importVideo(external, () => true, firstId))!;
    const secondReplacement = (await importVideo(external, () => true, secondId))!;
    storage.blockedDeletion = manifest(firstReplacement).uri;
    expect(() => deleteSingleClipDraft(firstId)).toThrow(/delete/);
    expect(first.undoLabel).toBe("replace video");
    storage.blockedDeletion = "";
    deleteSingleClipDraft(firstId);
    expect(first.undoLabel).toBeNull();
    expect(() => first.undo()).toThrow(/ended/);
    expect(new File(firstClip.uri).exists).toBe(false);
    expect(new File(firstReplacement.uri).exists).toBe(false);
    expect(listSingleClipDraftIds()).toEqual([secondId]);
    expect(second.undo()).toEqual(secondClip);
    second.close();
    expect(new File(secondReplacement.uri).exists).toBe(false);
    expect(new File(external).exists).toBe(true);
  });
});
