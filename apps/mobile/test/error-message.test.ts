import { expect, it } from "vitest";
import { errorMessage } from "../src/error-message";

it.each([
  Object.assign(new Error("Could not write"), { code: "ENOSPC" }),
  new Error("Error Domain=NSCocoaErrorDomain Code=640"),
  "Error Domain=AVFoundationErrorDomain Code=-11807",
  "The disk is full.",
])("explains how to recover from a storage error", (cause) => {
  expect(errorMessage("Couldn’t export.", cause)).toContain("Free up space");
});

it("preserves other failures and falls back to the operation when the error has no detail", () => {
  expect(errorMessage("Couldn’t export.", new Error("Missing media."))).toBe("Couldn’t export. Missing media.");
  expect(errorMessage("Couldn’t export.", null)).toBe("Couldn’t export.");
});
