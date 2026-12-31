import { frameToUs, usToFrame, US_PER_SECOND } from "@stackreel/core";

type ScrubPhase = "start" | "change" | "complete";
type PreviewSeek = { seconds: number; held: boolean; playing?: boolean };

// TalkBack suppresses the next scroll action when an integer range reports an endpoint.
export function accessiblePlayheadPercent(fraction: number): number {
  if (fraction <= 0) return 0;
  if (fraction >= 1) return 100;
  return Math.max(1, Math.min(99, Math.round(fraction * 100)));
}

// Land on clock marks even after a drag or a seek to a fractional shot boundary.
export function accessiblePlayheadTarget(seconds: number, duration: number, action: "increment" | "decrement"): number {
  const ticksPerSecond = duration < 1 ? 10 : 1;
  const tick = seconds * ticksPerSecond;
  const next = action === "increment" ? Math.floor(tick) + 1 : Math.ceil(tick) - 1;
  return Math.max(0, Math.min(next / ticksPerSecond, duration));
}

export function stepPlayhead(seconds: number, duration: number, fps: number, direction: -1 | 1): number {
  // At the exclusive end the preview is already showing the last picture.
  const lastUs = Math.max(0, Math.round(duration * US_PER_SECOND) - 1);
  const displayedUs = Math.max(0, Math.min(Math.round(seconds * US_PER_SECOND), lastUs));
  const frame = usToFrame(displayedUs, fps);
  const next = Math.max(0, Math.min(frame + direction, usToFrame(lastUs, fps)));
  return frameToUs(next, fps) / US_PER_SECOND;
}

export function createPreviewSeeker({
  seek,
  onTarget,
  onReached,
  onError,
}: {
  seek: (seconds: number) => Promise<void>;
  onTarget: (seconds: number) => void;
  onReached: (result: PreviewSeek) => void;
  onError: (cause: unknown, lastReachedSeconds?: number) => void;
}) {
  let gesture: "idle" | "dragging" | "interrupted" = "idle";
  let latest: PreviewSeek | null = null;
  let running = false;
  let generation = 0;
  let unreportedSeconds: number | undefined;

  async function drain() {
    running = true;
    while (latest) {
      const request: PreviewSeek = latest;
      const requestGeneration = generation;
      const startedWhileHeld = request.held;
      try {
        await seek(request.seconds);
      } catch (cause) {
        if (latest === request) {
          // A release that adopted this failed live seek still needs its final frame.
          if (startedWhileHeld && !request.held) continue;
          latest = null;
          // A subsequent move or release can retry an interrupted intermediate seek.
          if (!request.held) {
            const lastReachedSeconds = unreportedSeconds;
            unreportedSeconds = undefined;
            onError(cause, lastReachedSeconds);
          }
        }
        continue;
      }
      if (latest === request) {
        latest = null;
        unreportedSeconds = undefined;
        onReached(request);
      } else if (generation === requestGeneration) {
        // The player reached this frame while a newer request was queued. Keep it in case the newer seek fails.
        unreportedSeconds = request.seconds;
      }
    }
    running = false;
  }

  function request(target: number, duration: number, held: boolean, playing?: boolean) {
    const seconds = Math.max(0, Math.min(target, duration));
    const playback = !held && seconds === duration ? false : playing;
    // A release at the in-flight position can use that exact seek's completion.
    if (latest?.seconds !== seconds) latest = { seconds, held };
    latest.held = held;
    if (playback === undefined) delete latest.playing;
    else latest.playing = playback;
    onTarget(seconds);
    if (!running) void drain();
  }

  return {
    get dragging() {
      return gesture === "dragging";
    },
    get targetSeconds() {
      return latest?.seconds ?? null;
    },
    scrub(phase: ScrubPhase, fraction: number, duration: number) {
      if (!Number.isFinite(fraction) || !Number.isFinite(duration) || duration <= 0) return false;
      if (phase === "start") gesture = "dragging";
      if (gesture === "interrupted") {
        if (phase === "complete") gesture = "idle";
        return false;
      }
      if (phase === "complete") gesture = "idle";
      request(Math.max(0, Math.min(1, fraction)) * duration, duration, gesture === "dragging");
      return true;
    },
    jump(seconds: number, duration: number, playing?: boolean) {
      if (!Number.isFinite(seconds) || !Number.isFinite(duration) || duration <= 0) return;
      if (gesture === "dragging") gesture = "interrupted";
      request(seconds, duration, false, playing);
    },
    cancel() {
      generation++;
      unreportedSeconds = undefined;
      latest = null;
      if (gesture === "dragging") gesture = "interrupted";
    },
  };
}
