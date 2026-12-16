import { expect, it } from "vitest";
import { errorMessage, previewMessage } from "../src/error-message";

it.each([
  Object.assign(new Error("Could not write"), { code: "ENOSPC" }),
  new Error("No space left on device."),
  new Error("Error Domain=NSCocoaErrorDomain Code=640"),
  "Error Domain=NSPOSIXErrorDomain Code=28",
  "You can’t save the file “clip.mp4” because the volume “New” is out of space.",
  "Error Domain=AVFoundationErrorDomain Code=-11807",
  "The disk is full.",
])("explains how to recover from a storage error", (cause) => {
  expect(errorMessage("Couldn’t export.", cause)).toContain("Free up space");
});

it("preserves other failures and falls back to the operation when the error has no detail", () => {
  expect(errorMessage("Couldn’t export.", new Error("Missing media."))).toBe("Couldn’t export. Missing media.");
  expect(errorMessage("Couldn’t export.", null)).toBe("Couldn’t export.");
});

it("explains how to resume interrupted audio without masking a real preview failure", () => {
  const message = "Playback paused because audio focus is unavailable.";
  expect(previewMessage({ message, recoverable: true })).toBe("Playback paused. Tap Play when audio is available.");
  expect(previewMessage({ message })).toBe(`Couldn’t load the preview. ${message}`);
  expect(previewMessage({ message: "Decoder failed.", recoverable: true })).toBe(
    "Couldn’t load the preview. Decoder failed.",
  );
  expect(previewMessage({ message: "ENOSPC", recoverable: true })).toContain("Free up space");
});
