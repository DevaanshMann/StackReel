import type { VideoPlayer } from "expo-video";

type CoverPlayer = Pick<
  VideoPlayer,
  "muted" | "audioMixingMode" | "allowsExternalPlayback" | "bufferOptions" | "currentTime" | "pause"
>;

export function holdCoverFrame(player: Pick<VideoPlayer, "pause" | "currentTime">, timeUs: number) {
  player.pause();
  // Android truncates seconds to whole milliseconds. Avoid rounding to just
  // before the chosen frame, even when the conversion back loses precision.
  const ms = Math.ceil(timeUs / 1000);
  const seconds = ms / 1000;
  player.currentTime = seconds * 1000 < ms ? seconds + 0.000001 : seconds;
}

export function prepareStudioCover(player: CoverPlayer, timeUs?: number) {
  player.muted = true;
  player.audioMixingMode = "mixWithOthers";
  player.allowsExternalPlayback = false;
  player.bufferOptions = { preferredForwardBufferDuration: 1 };
  if (timeUs === undefined) player.pause();
  else holdCoverFrame(player, timeUs);
}
