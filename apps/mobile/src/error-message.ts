// Preserve useful native errors but replace disk paths and low-level storage codes with a recovery step.
const noSpace =
  /\b(ENOSPC|no space left on device|disk (?:is )?full|is out of space|NSPOSIXErrorDomain Code=28|NSCocoaErrorDomain Code=640|AVFoundationErrorDomain Code=-11807)\b/i;

export function errorMessage(summary: string, cause: unknown) {
  const message = cause instanceof Error ? cause.message : cause;
  if (
    (typeof message === "string" && noSpace.test(message)) ||
    (cause instanceof Error && "code" in cause && cause.code === "ENOSPC")
  ) {
    return "Storage is full. Free up space on your device and try again.";
  }
  return typeof message === "string" && message ? `${summary} ${message}` : summary;
}

export const audioPauseNotice = "Playback paused. Tap Play when audio is available.";

export function previewMessage(event: { message: string; recoverable?: boolean }) {
  if (event.recoverable && event.message === "Playback paused because audio focus is unavailable.") {
    return audioPauseNotice;
  }
  return errorMessage("Couldn’t load the preview.", event.message);
}
