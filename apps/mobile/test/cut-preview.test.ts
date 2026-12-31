import { frameToUs } from "@stackreel/core";
import { expect, it } from "vitest";
import { cutAudition, initialCutRange } from "../src/cut-preview";

const clip = { startFrame: 90, endFrame: 330 };

it("uses the playhead inside a trimmed or previously cut take", () => {
  const range = initialCutRange(clip, 3_000_000);
  expect(range).toEqual({ startFrame: 180, endFrame: 210 });
  expect(cutAudition(clip, range)).toEqual({ stillUs: 3_016_666, playFromUs: 2_000_000 });
  expect(initialCutRange(clip, frameToUs(91, 30) - 1)).toEqual(range);
});

it("previews the first remaining picture at the head and the last remaining picture at the tail", () => {
  expect(cutAudition(clip, initialCutRange(clip, 0))).toEqual({ stillUs: 16_666, playFromUs: 0 });
  const last = initialCutRange(clip, 8_000_000);
  expect(last).toEqual({ startFrame: 329, endFrame: 330 });
  expect(cutAudition(clip, last)).toEqual({ stillUs: 7_950_000, playFromUs: frameToUs(209, 30) });
});

it("leaves a frame for very short takes and cannot preview removing every frame", () => {
  const two = { startFrame: 37, endFrame: 39 };
  const first = initialCutRange(two, 0);
  expect(first).toEqual({ startFrame: 37, endFrame: 38 });
  expect(cutAudition(two, first)).toEqual({ stillUs: 16_666, playFromUs: 0 });
  expect(cutAudition(first, initialCutRange(first, 0))).toBeUndefined();
  expect(cutAudition(clip, clip)).toBeUndefined();
});
