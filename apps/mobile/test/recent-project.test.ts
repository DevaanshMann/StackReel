import { beforeEach, describe, expect, it, vi } from "vitest";
import { File } from "expo-file-system";
import { storage } from "./draft-filesystem-fixture";
import { getRecentProject, readLastOpened, rememberLastOpened } from "../src/recent-project";
import { footageFamily } from "../src/footage-reel";
import { getVideoSlots, mobileTemplates } from "../src/template-editor";

vi.mock("expo-file-system", () => import("./draft-filesystem-fixture"));
vi.mock("expo-crypto", () => ({ randomUUID: vi.fn() }));

const template = mobileTemplates[0]!;
const id = "475895b4-c768-4dbc-8bea-90b6fcef36fa";
const templateKey = `template/${template.id}/${id}`;
const singleKey = `single/${id}`;
const single = {
  draftId: id,
  label: "Garden",
  draft: { clip: { uri: "file:///garden.mp4", selection: { startFrame: 10, endFrame: 80 } } },
};
const partial = {
  name: "Balcony",
  clips: {},
  music: null,
  missingSlots: ["after"],
  missingMusic: false,
  textOverrides: {},
};
const drafts = { [template.id]: { [id]: partial } };
const root = "file:///Documents";

beforeEach(() => {
  storage.files.clear();
  storage.modificationTimes.clear();
  storage.directories = new Set([root]);
  storage.blockedRead = "";
});

describe("resume a reel from home", () => {
  it("restores the last opened project across launches, even when draft IDs match across editor types", () => {
    rememberLastOpened(templateKey);
    const templateCard = getRecentProject(readLastOpened(), drafts, [single]);
    expect(templateCard).toMatchObject({ label: "Balcony", summary: { status: "Missing media" } });
    expect(templateCard?.target).toEqual({ kind: "template", template, slots: getVideoSlots(template), draftId: id });

    rememberLastOpened(singleKey);
    const singleCard = getRecentProject(readLastOpened(), drafts, [single]);
    expect(singleCard).toMatchObject({ label: "Garden", summary: { cover: { uri: "file:///garden.mp4" } } });
    expect(singleCard?.target).toEqual({ kind: "single", draftId: id });
  });

  it("compares actual committed manifest dates for older libraries and ignores deleted or corrupted pointers", () => {
    const templateDirectory = `${root}/StackReelDrafts/${template.id}`;
    const singleDirectory = `${root}/StackReelSingleClip`;
    storage.directories.add(templateDirectory);
    storage.directories.add(singleDirectory);
    const legacyDrafts = { [template.id]: { [template.id]: partial } };
    const singles = [{ ...single, draftId: "legacy" }];
    storage.modificationTimes = new Map([
      [`${templateDirectory}/draft-2.json`, 300],
      [`${singleDirectory}/draft-5.json`, 200],
      [`${singleDirectory}/pending.json`, 500],
    ]);
    for (const uri of storage.modificationTimes.keys()) new File(uri).writeSync("{}");
    expect(readLastOpened()).toBeNull();
    const home = () => getRecentProject(readLastOpened(), legacyDrafts, singles);
    expect(home()?.label).toBe("Balcony");
    rememberLastOpened("deleted or damaged");
    storage.modificationTimes.set(`${singleDirectory}/draft-5.json`, 400);
    expect(home()?.label).toBe("Garden");
  });

  it("continues a saved footage timeline after every video has been cleared", () => {
    const cleared = {
      ...partial,
      missingSlots: [],
      footageShots: [
        { id: "shot-1", frames: 180 },
        { id: "shot-2", frames: 105 },
      ],
    };
    const key = `template/${footageFamily.id}/${id}`;
    expect(getRecentProject(key, { [footageFamily.id]: { [id]: cleared } }, [single])).toMatchObject({
      id: key,
      label: "Balcony",
      summary: { status: "Needs footage", detail: "0 of 2 shots" },
      target: { kind: "template", draftId: id },
    });
  });

  it("keeps the last project when a fresh template or footage import has no saved edits", () => {
    const empty = { ...partial, missingSlots: [] };
    const singles = [{ ...single, draft: { clip: null } }];
    expect(getRecentProject(null, { [template.id]: { [id]: empty } }, singles)).toBeUndefined();
    expect(getRecentProject(templateKey, { [template.id]: { [id]: empty } }, [single])?.id).toBe(singleKey);
    expect(getRecentProject(singleKey, drafts, singles)?.id).toBe(templateKey);
  });
});
