import { describe, expect, it } from "vitest";
import { getSingleProjectSummary, getTemplateProjectSummary } from "../src/project-library";
import type { TemplateProjectDraft } from "../src/project-library";
import type { TemplateClip } from "../src/template-editor";

const slots = ["intro", "reveal"].map((id) => ({
  id,
  label: id,
  minDurationUs: 500_000,
  trimDurationUs: 2_000_000,
}));
const empty: TemplateProjectDraft = { clips: {}, missingSlots: [], missingMusic: false };
const clip: TemplateClip = {
  uri: "file:///intro.mov",
  name: "intro.mov",
  sourceStartUs: 80_000,
  sourceEndUs: 12_080_000,
  trimInUs: 3_200_000,
  trimOutUs: 5_200_000,
  width: 1080,
  height: 1920,
};

describe("template project cards", () => {
  it("counts ready shots and uses the first one in storyboard order, within its saved trim", () => {
    const reveal = { ...clip, uri: "file:///reveal.mov" };
    const complete = { ...empty, clips: { reveal, intro: clip } };
    expect(getTemplateProjectSummary(slots, complete)).toEqual({
      status: "Ready to edit",
      tone: "ready",
      detail: "2 of 2 shots",
      cover: { uri: clip.uri, timeUs: 4_200_000 },
    });
    expect(getTemplateProjectSummary(slots, { ...empty, clips: { reveal, unused: clip } })).toEqual({
      status: "In progress",
      tone: "neutral",
      detail: "1 of 2 shots",
      cover: { uri: reveal.uri, timeUs: 4_200_000 },
    });
    expect(getTemplateProjectSummary(slots, { ...complete, missingSlots: ["intro"] })).toEqual({
      status: "Missing media",
      tone: "warning",
      detail: "1 of 2 shots",
      cover: { uri: reveal.uri, timeUs: 4_200_000 },
    });
  });

  it("keeps the available cover when only music is missing", () => {
    expect(
      getTemplateProjectSummary(slots.slice(0, 1), { ...empty, clips: { intro: clip }, missingMusic: true }),
    ).toEqual({
      status: "Missing media",
      tone: "warning",
      detail: "1 of 1 shot",
      cover: { uri: clip.uri, timeUs: 4_200_000 },
    });
  });

  it("has no cover for an empty or unreadable project", () => {
    expect(getTemplateProjectSummary(slots, empty)).toEqual({
      status: "Needs footage",
      tone: "neutral",
      detail: "0 of 2 shots",
      cover: null,
    });
    expect(
      getTemplateProjectSummary(slots, {
        ...empty,
        clips: { intro: clip },
        missingMusic: true,
        loadError: "Couldn’t reopen the saved draft.",
      }),
    ).toEqual({
      status: "Unavailable",
      tone: "warning",
      detail: "Couldn’t reopen the saved draft.",
      cover: null,
    });
  });
});

describe("single-clip project cards", () => {
  it("shows the midpoint of the retained footage after cutting out a pause", () => {
    const selection = { startFrame: 30, endFrame: 90 };
    const cuts = [{ startFrame: 60, endFrame: 150 }];
    expect(getSingleProjectSummary({ clip: { uri: clip.uri, selection, cuts } })).toMatchObject({
      detail: "2 s",
      cover: { uri: clip.uri, timeUs: 5_000_000 },
    });
  });

  it.each([
    { startFrame: 60, endFrame: 105, timeUs: 2_733_333, detail: "1.5 s" },
    { startFrame: 120, endFrame: 121, timeUs: 4_000_000, detail: "0.03 s" },
  ])(
    "uses the absolute source midpoint and selected duration for frames $startFrame–$endFrame",
    ({ startFrame, endFrame, timeUs, detail }) => {
      expect(getSingleProjectSummary({ clip: { uri: clip.uri, selection: { startFrame, endFrame } } })).toEqual({
        status: "Ready to edit",
        tone: "ready",
        detail,
        cover: { uri: clip.uri, timeUs },
      });
    },
  );

  it("distinguishes a recoverable video, an unreadable draft, and an empty draft", () => {
    const loadError = "Couldn’t reopen the saved single-clip draft.";
    expect(
      getSingleProjectSummary({
        clip: null,
        loadError,
        recovery: { draftId: "legacy", name: "intro.mov", revision: "revision" },
      }),
    ).toEqual({
      status: "Missing media",
      tone: "warning",
      detail: "Relink the original video.",
      cover: null,
    });
    expect(getSingleProjectSummary({ clip: null, loadError })).toEqual({
      status: "Unavailable",
      tone: "warning",
      detail: loadError,
      cover: null,
    });
    expect(getSingleProjectSummary({ clip: null })).toEqual({
      status: "Empty draft",
      tone: "neutral",
      detail: "No video added",
      cover: null,
    });
  });
});
