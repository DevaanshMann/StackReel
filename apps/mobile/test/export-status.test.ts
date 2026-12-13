import { expect, it } from "vitest";
import { exportStatus } from "../src/export-status";

it("keeps the export active without a percentage until the encoder reports progress", () => {
  for (const progress of [0, -1, NaN, Infinity]) {
    expect(exportStatus(progress, false)).toEqual({ label: "Exporting MP4", value: { text: "In progress" } });
  }
});

it("reports measured progress without rounding a running export up to completion", () => {
  expect(exportStatus(0.004, false).value?.text).toBe("Less than 1%");
  expect(exportStatus(0.29, false).value).toEqual({ min: 0, max: 100, now: 29, text: "29%" });
  expect(exportStatus(0.999, false).value?.text).toBe("99%");
  expect(exportStatus(1, false)).toEqual({ label: "Finishing MP4", value: { text: "Finishing" } });
});

it("shows cancellation throughout startup, encoding and finishing", () => {
  for (const progress of [0, 0.5, 1]) {
    expect(exportStatus(progress, true)).toEqual({ label: "Cancelling export", value: { text: "Cancelling" } });
  }
});
