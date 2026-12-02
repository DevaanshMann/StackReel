import { describe, expect, it } from "vitest";
import { createTrimmedClipSource } from "../src/clip-source";
import { getReelFilmstrip, getReelTimelineMedia } from "../src/reel-filmstrip";
import {
  createTemplateClip,
  createTemplateMusic,
  createTemplatePreviewSource,
  createTemplateSource,
  getVideoSlots,
  mobileTemplates,
  setTemplateMusicVolume,
} from "../src/template-editor";

const media = { width: 720, height: 1280, startUs: 0, durationUs: 12_000_000 };
const uri = "file:///draft.mov";

describe("reel preview filmstrip", () => {
  it("samples across the selected cut in absolute source time, including a one-frame cut", () => {
    const cut = createTrimmedClipSource(uri, media, { startFrame: 30, endFrame: 270 });
    const samples = getReelFilmstrip(cut);
    expect(samples).toHaveLength(8);
    expect(samples[0]).toEqual({ uri, timeUs: 1_516_666 });
    expect(samples[7]).toEqual({ uri, timeUs: 8_516_666 });
    expect(getReelFilmstrip(createTrimmedClipSource(uri, media, { startFrame: 30, endFrame: 31 }))).toEqual([
      { uri, timeUs: 1_016_666 },
    ]);
  });

  it("shows the outgoing held frame during the first half of the Before / After dissolve", () => {
    const template = mobileTemplates[0]!;
    const clips = Object.fromEntries(
      getVideoSlots(template).map((slot) => [
        slot.id,
        createTemplateClip(slot, `file:///${slot.id}.mov`, slot.label, {
          ...media,
          durationUs: slot.minDurationUs,
        }),
      ]),
    );
    const samples = getReelFilmstrip(createTemplateSource(template, clips)!);
    expect(samples.map((sample) => sample?.uri)).toEqual([
      ...Array(4).fill("file:///before.mov"),
      ...Array(4).fill("file:///after.mov"),
    ]);
    expect(samples[3]).toEqual({ uri: "file:///before.mov", timeUs: clips.before!.trimOutUs - 1 });
    expect(samples[4]).toEqual({ uri: "file:///after.mov", timeUs: 1_016_666 });
  });

  it("uses reel frame rate, visible layers and each occurrence’s source rate and trim", () => {
    const source = { assetUri: "shot", sourceStartUs: 100_000, sourceEndUs: 250_000, rate: 2, afterEnd: "loop" };
    const base = { kind: "video", id: "base", startUs: 0, endUs: 250_000, z: 0, opacity: 1, source };
    const overlay = {
      ...base,
      id: "overlay",
      z: 1,
      startUs: 125_000,
      source: { ...source, assetUri: "top", rate: 1 },
    };
    const samples = getReelFilmstrip(
      JSON.stringify({
        plan: {
          canvas: { fps: 8 },
          durationUs: 625_000,
          transitions: [],
          layers: [
            base,
            overlay,
            { ...base, id: "repeat", startUs: 375_000, endUs: 625_000 },
            { ...base, z: 2, id: "transparent", opacity: 0 },
          ],
        },
        assets: { shot: uri, top: "file:///overlay.mov" },
      }),
    );
    expect(samples).toEqual([
      { uri, timeUs: 225_000 },
      { uri: "file:///overlay.mov", timeUs: 162_500 },
      null,
      { uri, timeUs: 225_000 },
      { uri, timeUs: 175_000 },
    ]);
  });

  it("marks the placed soundtrack and distinguishes muted, missing and absent music", () => {
    const beforeAfter = mobileTemplates[0]!;
    const template = { ...beforeAfter, audio: { music: { slot: "music", startUs: 2_000_000 } } };
    const slot = getVideoSlots(template)[0]!;
    const clips = { [slot.id]: createTemplateClip(slot, uri, "First shot", media) };
    const track = createTemplateMusic("file:///song.m4a", "Song", { startUs: 0, durationUs: 3_000_000 });
    const preview = createTemplatePreviewSource(template, clips, {}, track)!;
    const cue = { startUs: 2_000_000, endUs: template.durationUs, muted: false };
    expect(getReelTimelineMedia(preview)).toMatchObject({ durationUs: template.durationUs, music: cue });
    const muted = createTemplatePreviewSource(template, clips, {}, setTemplateMusicVolume(track, 0))!;
    expect(getReelTimelineMedia(muted).music).toEqual({ ...cue, muted: true });
    const { plan, assets } = JSON.parse(preview);
    delete assets[plan.audio.find((entry: { kind: string }) => entry.kind === "music").source.assetUri];
    expect(getReelTimelineMedia(JSON.stringify({ plan, assets })).music).toBeUndefined();
    expect(getReelTimelineMedia(createTemplatePreviewSource(template, clips)!).music).toBeUndefined();
  });

  it("keeps the transport available when preview metadata or asset bindings are unavailable", () => {
    for (const invalid of ["", "null", "{}", JSON.stringify({ plan: { durationUs: -1, canvas: { fps: 0 } } })]) {
      expect(getReelFilmstrip(invalid)).toEqual([]);
    }
    const { plan } = JSON.parse(createTrimmedClipSource(uri, media, { startFrame: 2, endFrame: 4 }));
    expect(getReelFilmstrip(JSON.stringify({ plan, assets: {} }))).toEqual([null, null]);
  });
});
