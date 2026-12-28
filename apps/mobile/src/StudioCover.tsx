import { useEvent, useEventListener } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import { useState } from "react";
import { StyleSheet } from "react-native";
import type { ProjectSummary } from "./project-library";
import { holdCoverFrame, prepareStudioCover } from "./studio-cover";

// Only the large recent-project card needs a full-resolution frame. Leave the
// thumbnail underneath until a paused picture is available, or if decoding fails.
export function StudioCover({ uri, timeUs }: NonNullable<ProjectSummary["cover"]>) {
  const player = useVideoPlayer(uri, (video) => prepareStudioCover(video, timeUs));
  const [rendered, setRendered] = useState(false);
  const { status } = useEvent(player, "statusChange", { status: player.status });

  // Android can dispatch headset commands even when native controls are hidden.
  useEventListener(player, "playingChange", ({ isPlaying }) => {
    if (isPlaying) holdCoverFrame(player, timeUs);
  });

  return (
    <VideoView
      player={player}
      nativeControls={false}
      allowsVideoFrameAnalysis={false}
      contentFit="cover"
      surfaceType="textureView"
      onFirstFrameRender={() => setRendered(true)}
      style={[StyleSheet.absoluteFill, { opacity: rendered && status !== "error" ? 1 : 0 }]}
    />
  );
}
