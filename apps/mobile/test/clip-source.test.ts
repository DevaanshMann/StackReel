import { checkPlanInvariants } from "@stackreel/core";
import type { RenderPlan } from "@stackreel/core";
import { describe, expect, it } from "vitest";
import { defaultClipReframe } from "../src/clip-reframe";
import {
  createClipSource,
  createTrimmedClipSource,
  getClipFrameRange,
  isSingleClipResolution,
} from "../src/clip-source";
import type { SingleClipFit, SingleClipResolution } from "../src/clip-source";
import type { TimedCaption } from "../src/single-clip-caption";

const uri = "file:///video%20clip.mov";
const landscapeVideo = { width: 1920, height: 1080, startUs: 0, durationUs: 2_014_000 };

function parseSource(source: string): { plan: RenderPlan; assets: Record<string, string> } {
  return JSON.parse(source);
}

describe("createClipSource", () => {
  it("fits the entire clip in a vertical canvas and maps its video and audio to the same local file", () => {
    const { plan, assets } = parseSource(createClipSource(uri, landscapeVideo));
    expect(plan.renderPlanVersion).toBe(1);
    expect(plan.canvas).toEqual({ width: 720, height: 1280, fps: 30, background: "#000000" });
    expect(plan.durationUs).toBe(2_000_000);
    expect(plan.layers).toHaveLength(1);
    expect(plan.audio).toHaveLength(1);
    const [video] = plan.layers;
    const [audio] = plan.audio;
    expect(video).toMatchObject({
      kind: "video",
      fit: "contain",
      startUs: 0,
      endUs: plan.durationUs,
      transform: [0.375, 0, 0, 0, 0.375, 437.5, 0, 0, 1],
    });
    expect(audio).toMatchObject({
      id: video?.id,
      kind: "video",
      startUs: 0,
      endUs: plan.durationUs,
      gainDb: 0,
      source: { assetUri: "clip", sourceStartUs: 0, sourceEndUs: plan.durationUs, rate: 1 },
    });
    expect(video).toMatchObject({ source: audio?.source });
    expect(assets).toEqual({ clip: uri });
  });

  it("uses a whole frame within a nonzero track start without adding a held tail", () => {
    const { plan } = parseSource(createClipSource(uri, { ...landscapeVideo, startUs: 20_000, durationUs: 55_000 }));
    expect(plan.durationUs).toBe(33_333);
    expect(plan.layers[0]).toMatchObject({
      source: { sourceStartUs: 33_333, sourceEndUs: 66_667, rate: 33_334 / 33_333, fitMode: "trim" },
    });
  });

  it("applies preview gain to the video and audio while preserving the default source", () => {
    const source = createClipSource(uri, landscapeVideo);
    expect(createClipSource(uri, landscapeVideo, undefined, undefined, 0)).toBe(source);
    for (const gainDb of [-60, -6.02, 4]) {
      const { plan } = parseSource(createClipSource(uri, landscapeVideo, undefined, undefined, gainDb));
      expect(plan.layers[0]).toMatchObject({ gainDb });
      expect(plan.audio[0]).toMatchObject({ gainDb });
    }
    expect(() => createClipSource(uri, landscapeVideo, undefined, undefined, NaN)).toThrow(RangeError);
  });

  it("can fill a preview canvas with the entire oriented source for the selected trim", () => {
    const orientedVideo = { width: 721, height: 1281, startUs: 66_667, durationUs: 1_000_000 };
    const previewCanvas = { width: 722, height: 1282, fps: 30, background: "#000000" };
    const { plan } = parseSource(createClipSource(uri, orientedVideo, previewCanvas, "fill"));
    const source = { sourceStartUs: 66_667, sourceEndUs: 1_066_667, rate: 1, fitMode: "trim" };
    expect(plan.canvas).toEqual(previewCanvas);
    expect(plan.durationUs).toBe(1_000_000);
    expect(plan.layers[0]).toMatchObject({
      fit: "fill",
      cropPx: { x: 0, y: 0, width: 721, height: 1281 },
      source,
      transform: [722 / 721, 0, 0, 0, 1282 / 1281, 0, 0, 0, 1],
    });
    expect(plan.audio[0]).toMatchObject({ source });
  });

  it("rejects inputs with no complete output frame or invalid metadata", () => {
    expect(() => createClipSource(uri, { ...landscapeVideo, startUs: 10_000, durationUs: 50_000 })).toThrow(
      "too short",
    );
    expect(() => createClipSource(uri, { ...landscapeVideo, height: 0 })).toThrow("invalid dimensions or timing");
  });
});

describe("single-clip trim", () => {
  it("defaults to Fit and center-crops landscape video with Fill without altering its trim or audio", () => {
    const selection = { startFrame: 2, endFrame: 4 };
    const fit = createTrimmedClipSource(uri, landscapeVideo, selection, "contain");
    expect(createTrimmedClipSource(uri, landscapeVideo, selection)).toBe(fit);
    const contained = parseSource(fit);
    const covered = parseSource(createTrimmedClipSource(uri, landscapeVideo, selection, "cover"));
    const scale = 1280 / landscapeVideo.height;
    const layer = {
      ...contained.plan.layers[0],
      fit: "cover",
      transform: [scale, 0, (720 - landscapeVideo.width * scale) / 2, 0, scale, 0, 0, 0, 1],
    };
    expect(covered).toEqual({ ...contained, plan: { ...contained.plan, layers: [layer] } });
  });

  it("retains the original Fit and centered Fill sources for equivalent crops", () => {
    const selection = getClipFrameRange(landscapeVideo);
    const source = (fit: SingleClipFit, reframe?: typeof defaultClipReframe) =>
      createTrimmedClipSource(uri, landscapeVideo, selection, fit, reframe);
    expect(source("contain", { zoom: 3, x: 1, y: 1 })).toBe(source("contain"));
    expect(source("cover", defaultClipReframe)).toBe(source("cover"));
    expect(source("cover", { zoom: 1, x: 0.5, y: 1 })).toBe(source("cover"));
  });

  it("changes only crop and transform for an off-center one-frame Fill edit", () => {
    const media = { width: 1440, height: 1280, startUs: 20_000, durationUs: 55_000 };
    const selection = getClipFrameRange(media);
    const original = parseSource(createTrimmedClipSource(uri, media, selection, "cover"));
    const reframed = parseSource(createTrimmedClipSource(uri, media, selection, "cover", { zoom: 2, x: 1, y: 1 }));
    expect(reframed).toEqual({
      ...original,
      plan: {
        ...original.plan,
        layers: [
          {
            ...original.plan.layers[0],
            cropPx: { x: 1080, y: 640, width: 360, height: 640 },
            transform: [2, 0, -2160, 0, 2, -1280, 0, 0, 1],
          },
        ],
      },
    });
    expect(reframed.plan.durationUs).toBe(33_333);
  });

  it("uses the same geometry for Fit and Fill with a 9:16 source", () => {
    const media = { ...landscapeVideo, width: 1080, height: 1920 };
    const selection = getClipFrameRange(media);
    const transform = [2 / 3, 0, 0, 0, 2 / 3, 0, 0, 0, 1];
    for (const fit of ["contain", "cover"] as const) {
      const { plan } = parseSource(createTrimmedClipSource(uri, media, selection, fit));
      expect(plan.layers[0]).toMatchObject({ fit, transform });
    }
  });

  it("rejects invalid framing, including stretch-to-fill", () => {
    const selection = getClipFrameRange(landscapeVideo);
    expect(() => createTrimmedClipSource(uri, landscapeVideo, selection, "fill" as SingleClipFit)).toThrow(RangeError);
  });

  it("keeps the full import and reset equivalent, including a track that starts before zero", () => {
    const media = { ...landscapeVideo, startUs: -40_000, durationUs: 149_000 };
    const bounds = getClipFrameRange(media);
    expect(bounds).toEqual({ startFrame: 0, endFrame: 3 });
    expect(createTrimmedClipSource(uri, media, bounds)).toBe(createClipSource(uri, media));
  });

  it("uses only complete frames from an offset track and accepts a one-frame selection", () => {
    const media = { ...landscapeVideo, startUs: 20_000, durationUs: 55_000 };
    const bounds = getClipFrameRange(media);
    expect(bounds).toEqual({ startFrame: 1, endFrame: 2 });
    const { plan } = parseSource(createTrimmedClipSource(uri, media, bounds));
    expect(plan.durationUs).toBe(33_333);
    expect(plan.audio[0]?.source).toMatchObject({
      sourceStartUs: 33_333,
      sourceEndUs: 66_667,
      rate: 33_334 / 33_333,
    });
    expect(plan.layers[0]).toMatchObject({ startUs: 0, endUs: plan.durationUs, source: plan.audio[0]?.source });
  });

  it("cuts both ends and rebases picture and sound to the same zero-based timeline", () => {
    const { plan, assets } = parseSource(createTrimmedClipSource(uri, landscapeVideo, { startFrame: 2, endFrame: 4 }));
    expect(assets).toEqual({ clip: uri });
    expect(plan.durationUs).toBe(66_667);
    const timing = {
      startUs: 0,
      endUs: plan.durationUs,
      source: { sourceStartUs: 66_667, sourceEndUs: 133_333, rate: 66_666 / 66_667 },
    };
    expect(plan.audio[0]).toMatchObject(timing);
    expect(plan.layers[0]).toMatchObject(timing);
  });

  it.each([
    [0, 2],
    [1, 4],
    [2, 2],
    [3, 1],
    [1.5, 3],
    [1, NaN],
  ])("rejects invalid source frame boundaries %s and %s", (startFrame, endFrame) => {
    const media = { ...landscapeVideo, startUs: 20_000, durationUs: 89_000 };
    expect(() => createTrimmedClipSource(uri, media, { startFrame, endFrame })).toThrow(RangeError);
  });
});

describe("single-clip cuts", () => {
  it("keeps one-frame ranges on a continuous clock and the same crop and caption across both cuts", () => {
    const selection = { startFrame: 1, endFrame: 4 };
    const cuts = [
      { startFrame: 2, endFrame: 4 },
      { startFrame: 5, endFrame: 7 },
    ];
    const reframe = { zoom: 2, x: 1, y: 0 };
    const { plan, assets } = parseSource(
      createTrimmedClipSource(
        uri,
        landscapeVideo,
        selection,
        "cover",
        reframe,
        -6,
        "Hold",
        1080,
        "top",
        undefined,
        cuts,
      ),
    );
    expect(assets).toEqual({ clip: uri });
    expect(checkPlanInvariants(plan)).toEqual([]);
    expect(plan.durationUs).toBe(100_000);
    expect(plan.layers.map((layer) => layer.id)).toEqual(["video/0", "caption/0", "video/1", "video/2"]);
    expect(plan.layers[1]).toMatchObject({ text: "Hold", startUs: 0, endUs: 100_000, placement: { anchor: "top" } });
    const videos = plan.layers.filter((layer) => layer.kind === "video");
    const times = [
      [0, 33_333, 33_333, 66_667],
      [33_333, 66_667, 133_333, 166_667],
      [66_667, 100_000, 233_333, 266_667],
    ] as const;
    expect(plan.audio).toHaveLength(times.length);
    times.forEach(([startUs, endUs, sourceStartUs, sourceEndUs], index) => {
      expect(plan.audio[index]).toMatchObject({
        id: `video/${index}`,
        startUs,
        endUs,
        gainDb: -6,
        source: {
          assetUri: "clip",
          sourceStartUs,
          sourceEndUs,
          rate: (sourceEndUs - sourceStartUs) / (endUs - startUs),
        },
      });
      expect(videos[index]).toMatchObject({
        ...plan.audio[index],
        fit: "cover",
        transform: videos[0]!.transform,
        cropPx: videos[0]!.cropPx,
      });
    });
  });

  it("maps a reframe preview through cuts before, inside and after its shortened interval", () => {
    const media = { ...landscapeVideo, startUs: 2_000_000, durationUs: 1_000_000 };
    const cuts = [
      { startFrame: 5, endFrame: 8 },
      { startFrame: 65, endFrame: 66 },
      { startFrame: 95, endFrame: 96 },
    ];
    const { plan } = parseSource(createClipSource(uri, media, undefined, "cover", 0, undefined, cuts));
    expect(plan.layers).toMatchObject([
      { startUs: 0, endUs: 66_667, source: { sourceStartUs: 2_100_000, sourceEndUs: 2_166_667 } },
      { startUs: 66_667, endUs: 1_000_000, source: { sourceStartUs: 2_200_000, sourceEndUs: 3_133_333 } },
    ]);
    expect(checkPlanInvariants(plan)).toEqual([]);
  });
});

describe("single-clip export resolution", () => {
  it.each([720, 1080] as const)("clips timed captions on the same frame grid at %ip", (resolution) => {
    const selection = { startFrame: 2, endFrame: 9 };
    const cues: TimedCaption[] = [
      { startFrame: 0, endFrame: 2, text: "Hidden", position: "bottom" },
      { startFrame: 2, endFrame: 3, text: "One frame", position: "top" },
      { startFrame: 3, endFrame: 5, text: "Next", position: "center" },
      { startFrame: 7, endFrame: 11, text: "Last", position: "bottom" },
      { startFrame: 11, endFrame: 12, text: "Later", position: "top" },
    ];
    const source = (captions?: TimedCaption[]) =>
      createTrimmedClipSource(
        uri,
        landscapeVideo,
        selection,
        "contain",
        undefined,
        0,
        undefined,
        resolution,
        undefined,
        captions,
      );
    const { plan } = parseSource(source(cues));
    expect(source(cues.slice(1, -1))).toBe(source(cues));
    const baseline = parseSource(source()).plan;
    expect(plan.audio).toEqual(baseline.audio);
    expect(plan.layers[0]).toEqual(baseline.layers[0]);
    expect(plan.layers.slice(1)).toMatchObject([
      {
        id: "caption/0",
        itemIndex: 0,
        text: "One frame",
        startUs: 0,
        endUs: 33_333,
        placement: { anchor: "top", yPx: plan.canvas.height / 4 },
      },
      {
        id: "caption/1",
        itemIndex: 1,
        text: "Next",
        startUs: 33_333,
        endUs: 100_000,
        placement: { anchor: "center", yPx: plan.canvas.height / 2 },
      },
      {
        id: "caption/2",
        itemIndex: 2,
        text: "Last",
        startUs: 166_667,
        endUs: plan.durationUs,
        placement: { anchor: "bottom", yPx: plan.canvas.height * 0.75 },
        style: { sizePx: resolution === 720 ? 38 : 57 },
      },
    ]);
  });

  it("fits the original footage at 1080p and scales the caption with the picture", () => {
    const media = { ...landscapeVideo, width: 3840, height: 2160 };
    const selection = { startFrame: 2, endFrame: 32 };
    const caption = "The boat passes the lighthouse and turns back toward the shore.";
    const source = (resolution?: SingleClipResolution) =>
      createTrimmedClipSource(uri, media, selection, "contain", undefined, -6, caption, resolution);
    expect(source(720)).toBe(source());
    const preview = parseSource(source());
    const hd = parseSource(source(1080));

    expect(hd.assets).toEqual({ clip: uri });
    expect(hd.plan.canvas).toEqual({ width: 1080, height: 1920, fps: 30, background: "#000000" });
    expect(hd.plan.durationUs).toBe(1_000_000);
    expect(hd.plan.audio).toEqual(preview.plan.audio);
    expect(hd.plan.layers[0]).toEqual({
      ...preview.plan.layers[0],
      sourceSize: { width: 3840, height: 2160 },
      cropPx: { x: 0, y: 0, width: 3840, height: 2160 },
      transform: [0.28125, 0, 0, 0, 0.28125, 656.25, 0, 0, 1],
    });
    expect(hd.plan.layers[1]).toMatchObject({
      kind: "text",
      text: caption,
      startUs: 0,
      endUs: hd.plan.durationUs,
      style: {
        sizePx: 57,
        background: { color: "#000000BF", paddingPx: 30, cornerRadiusPx: 24 },
      },
      placement: { anchor: "bottom", xPx: 540, yPx: 1440, rotationDeg: 0 },
    });
  });

  it("maps the same off-center Fill crop to the full 1080p frame", () => {
    const media = { width: 1440, height: 1280, startUs: 20_000, durationUs: 55_000 };
    const selection = getClipFrameRange(media);
    const reframe = { zoom: 2, x: 1, y: 1 };
    const preview = parseSource(createTrimmedClipSource(uri, media, selection, "cover", reframe));
    const hd = parseSource(createTrimmedClipSource(uri, media, selection, "cover", reframe, 0, undefined, 1080));
    expect(hd.plan.layers).toEqual([
      {
        ...preview.plan.layers[0],
        cropPx: { x: 1080, y: 640, width: 360, height: 640 },
        transform: [3, 0, -3240, 0, 3, -1920, 0, 0, 1],
      },
    ]);
    expect(hd.plan.durationUs).toBe(33_333);
    expect(hd.plan.audio).toEqual(preview.plan.audio);
  });

  it.each([540, 2160, "1080", null])("rejects unsupported resolution %s", (value) => {
    expect(isSingleClipResolution(value)).toBe(false);
    expect(() =>
      createTrimmedClipSource(
        uri,
        landscapeVideo,
        getClipFrameRange(landscapeVideo),
        "contain",
        undefined,
        0,
        undefined,
        value as SingleClipResolution,
      ),
    ).toThrow(RangeError);
  });
});
