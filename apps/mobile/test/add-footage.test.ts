import { probeVideo } from "@stackreel/engine";
import { File } from "expo-file-system";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { addFootageClips, startFootageDraft } from "../src/footage-import";
import type { FootageProgress } from "../src/footage-import";
import { footageFamily } from "../src/footage-reel";
import {
  cutSingleClipDraft,
  loadSingleClipDraft,
  setSingleClipCaption,
  setSingleClipExportResolution,
} from "../src/single-clip-draft";
import {
  createTemplateDraftSession,
  listTemplateDraftIds,
  loadTemplateDraft,
  renameTemplateDraft,
} from "../src/template-drafts";
import { pickOrderedVideos } from "../src/video-picker";
import { storage } from "./draft-filesystem-fixture";

vi.mock("@stackreel/engine", () => ({ probeVideo: vi.fn() }));
vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("../src/video-picker", () => ({ pickOrderedVideos: vi.fn() }));
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${String(++storage.nextMedia).padStart(12, "0")}`,
}));

const draftId = "11111111-1111-4111-8111-111111111111";
const singleId = "22222222-2222-4222-8222-222222222222";
const metadata = { startUs: 0, durationUs: 3_000_000, width: 1080, height: 1920 };
const render = { source: null, outputUri: null };
const load = () => loadTemplateDraft(footageFamily, draftId)!;

beforeEach(() => {
  storage.files.clear();
  storage.directories = new Set([storage.document, "file:///Caches", "file:///Caches/ImagePicker"]);
  storage.interruptMove = false;
  vi.mocked(probeVideo).mockResolvedValue(metadata);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function pick(...names: string[]) {
  const videos = names.map((name) => {
    const uri = `file:///Caches/ImagePicker/${name}`;
    storage.files.set(uri, name);
    return { uri, name, draftFileName: "video.mp4" };
  });
  vi.mocked(pickOrderedVideos).mockResolvedValueOnce(videos);
}

type AddOptions = Parameters<typeof addFootageClips>[0];

async function openReel(missing = false) {
  pick("A.mp4", "B.mp4");
  const started = await startFootageDraft(draftId, "Photos", () => true);
  if (started?.kind !== "template") throw new Error("Expected a footage draft.");
  if (missing) new File(started.draft.clips["shot-2"]!.uri).delete();
  const original = load();
  const session = createTemplateDraftSession(footageFamily, draftId);
  onTestFinished(() => session.close());
  const onProgress = vi.fn<(progress: FootageProgress) => void>();
  const commit = vi.fn<AddOptions["commit"]>((added) => {
    session.commit({ ...original, ...render, ...added, clips: { ...original.clips, ...added.clips } }, "add clips");
  });
  const add = (options: Partial<AddOptions> = {}) =>
    addFootageClips({
      draftId,
      source: "Files",
      shots: original.footageShots!,
      isCurrent: () => true,
      onProgress,
      commit,
      ...options,
    });
  return { session, original, add, commit, onProgress };
}

it("inserts in picker order after a selected shot with one history entry, including duplicate picker URIs", async () => {
  const { session, original, add, commit, onProgress } = await openReel();
  pick("C.mp4", "D.mp4", "C.mp4");
  await add({ afterId: "shot-1" });
  expect(pickOrderedVideos).toHaveBeenLastCalledWith(0, "Files");
  expect(onProgress.mock.calls.map(([event]) => event)).toEqual([
    { kind: "preparing" },
    { kind: "importing", number: 1, total: 3, filename: "C.mp4" },
    { kind: "importing", number: 2, total: 3, filename: "D.mp4" },
    { kind: "importing", number: 3, total: 3, filename: "C.mp4" },
  ]);
  expect(commit).toHaveBeenCalledOnce();
  const [added, first] = commit.mock.calls[0]!;
  expect(first).toBe("shot-3");
  expect(Object.keys(added.clips)).toEqual(["shot-3", "shot-4", "shot-5"]);
  const saved = load();
  expect(saved.footageShots?.map(({ id }) => id)).toEqual(["shot-1", "shot-3", "shot-4", "shot-5", "shot-2"]);
  const files = Object.values(added.clips).map(({ uri }) => new File(uri));
  expect(files.map((file) => file.textSync())).toEqual(["C.mp4", "D.mp4", "C.mp4"]);
  expect([...storage.files.keys()].some((uri) => uri.includes("ImagePicker"))).toBe(false);
  const undone = session.undo(render)!;
  expect(load()).toEqual(original);
  expect(session.undoLabel).toBeNull();
  expect(files.every((file) => file.exists)).toBe(true);
  session.redo(undone);
  expect(load()).toEqual(saved);
  session.undo(render);
  session.commit({ ...original, ...render, name: "New branch" }, "rename");
  expect(files.some((file) => file.exists)).toBe(false);
});

it("appends one selection while retaining a missing shot and its relink settings", async () => {
  const { original, add, commit } = await openReel(true);
  pick("C.mp4");
  await add({ source: "Photos" });
  expect(commit.mock.calls[0]?.[1]).toBe("shot-3");
  expect(load()).toMatchObject({
    footageShots: [...original.footageShots!, { id: "shot-3", frames: 90 }],
    clips: { ...original.clips, "shot-3": { name: "C.mp4" } },
    missingSlots: ["shot-2"],
    recoverableSlots: { "shot-2": "B.mp4" },
  });
});

it.each(["cancel", "bad video", "truncated copy", "failed save"] as const)(
  "rolls back staged files and leaves the previous revision intact after %s",
  async (failure) => {
    const { add, session, commit } = await openReel();
    const before = new Map(storage.files);
    pick("C.mp4", "D.mp4");
    if (failure === "bad video")
      vi.mocked(probeVideo).mockResolvedValueOnce(metadata).mockRejectedValueOnce(new Error("unreadable"));
    if (failure === "truncated copy") {
      vi.spyOn(File.prototype, "move").mockImplementationOnce(async (destination) => {
        new File(destination.uri).writeSync("x");
      });
    }
    let current = true;
    const attempt = add({
      isCurrent: () => current,
      commit: (added, firstId) => {
        // Fail the manifest rename only after both picker files have been staged.
        if (failure === "failed save") storage.interruptMove = true;
        commit(added, firstId);
      },
      onProgress: (progress) => {
        if (failure === "cancel" && progress.kind === "importing" && progress.number === 2) current = false;
      },
    });
    if (failure === "cancel") await attempt;
    else if (failure === "bad video") await expect(attempt).rejects.toThrow("Clip 2 of 2, “D.mp4”: unreadable");
    else if (failure === "failed save") await expect(attempt).rejects.toThrow("Interrupted write");
    else await expect(attempt).rejects.toThrow();
    expect(commit).toHaveBeenCalledTimes(failure === "failed save" ? 1 : 0);
    expect(storage.files).toEqual(before);
    expect(session.undoLabel).toBeNull();
  },
);

it.each(["before picker", "during import"] as const)("protects an intervening draft edit %s", async (when) => {
  const { add, session, original } = await openReel();
  if (when === "before picker") renameTemplateDraft(footageFamily, "Keep", draftId);
  pick("C.mp4");
  await expect(
    add({
      onProgress: (progress) => {
        if (when === "during import" && progress.kind === "importing")
          session.commit({ ...original, ...render, name: "Keep" }, "rename");
      },
    }),
  ).rejects.toThrow(/changed/);
  expect(load()).toEqual({ ...original, name: "Keep" });
  expect(storage.files.size).toBe(3);
});

it("protects a previously visible reel if the revision is unavailable when opening the editor", async () => {
  const { original, session } = await openReel();
  session.close();
  storage.blockedListing = new File(original.clips["shot-1"]!.uri).parentDirectory.uri;
  try {
    const reopened = createTemplateDraftSession(footageFamily, draftId);
    onTestFinished(() => reopened.close());
    storage.blockedListing = "";
    expect(() => reopened.commit({ ...original, ...render, name: "Do not save" }, "rename")).toThrow(/verify/);
    expect(load()).toEqual(original);
  } finally {
    storage.blockedListing = "";
  }
});

it.each([true, false])("retains published files if a subsequent UI update fails (closed: %s)", async (closed) => {
  const { add, commit, session } = await openReel();
  pick("C.mp4");
  await expect(
    add({
      commit: (added, first) => {
        commit(added, first);
        if (closed) session.close();
        throw new Error("UI update failed");
      },
    }),
  ).rejects.toThrow("UI update failed");
  expect(load().clips["shot-3"]?.name).toBe("C.mp4");
});

async function openSingle() {
  pick("Original.mov");
  const result = await startFootageDraft(singleId, "Photos", () => true);
  if (result?.kind !== "single") throw new Error("Expected a single video.");
  const cut = cutSingleClipDraft(result.clip, { startFrame: 30, endFrame: 60 });
  return setSingleClipExportResolution(setSingleClipCaption(cut, "Pour", "top"), 1080);
}

it("copies a single draft once for all its cuts and captions, with the original resolution and a unique name", async () => {
  const single = await openSingle();
  const copy = vi.spyOn(File.prototype, "copy");
  pick("New.mp4");
  const siblings = { earlier: { name: "original" } };
  const result = await startFootageDraft(draftId, "Files", () => true, siblings, undefined, single);
  if (result?.kind !== "template") throw new Error("Expected a converted footage draft.");
  expect(copy).toHaveBeenCalledOnce();
  const saved = load();
  expect(saved).toMatchObject({
    name: "Original 2",
    exportResolution: 1080,
    footageShots: [
      { id: "shot-1", frames: 30, fit: "contain", captionPosition: "top" },
      { id: "shot-2", frames: 30, fit: "contain", captionPosition: "top" },
      { id: "shot-3", frames: 90 },
    ],
    textOverrides: { "caption-shot-1/0": "Pour", "caption-shot-2/0": "Pour" },
    clips: { "shot-3": { name: "New.mp4" } },
  });
  const copyUri = saved.clips["shot-1"]!.uri;
  expect(copyUri).toBe(saved.clips["shot-2"]!.uri);
  expect(copyUri).not.toBe(single.uri);
  expect(new File(copyUri).textSync()).toBe("Original.mov");
  expect(loadSingleClipDraft(singleId)).toEqual(single);
});

it.each(["cancel", "copy failure", "probe failure"] as const)(
  "preserves the original after conversion %s",
  async (failure) => {
    const single = await openSingle();
    const before = new Map(storage.files);
    pick("New.mp4");
    let current = true;
    if (failure === "cancel") {
      vi.spyOn(File.prototype, "copy").mockImplementationOnce(async (destination) => {
        new File(destination.uri).writeSync("Original.mov");
        current = false;
      });
    }
    if (failure === "copy failure") vi.spyOn(File.prototype, "copy").mockRejectedValueOnce(new Error("no space"));
    if (failure === "probe failure") vi.mocked(probeVideo).mockRejectedValueOnce(new Error("bad video"));
    const result = startFootageDraft(draftId, "Files", () => current, {}, undefined, single);
    if (failure === "cancel") await expect(result).resolves.toBeNull();
    else await expect(result).rejects.toThrow();
    expect(storage.files).toEqual(before);
    expect(listTemplateDraftIds(footageFamily)).toEqual([]);
    expect(loadSingleClipDraft(singleId)).toEqual(single);
  },
);
