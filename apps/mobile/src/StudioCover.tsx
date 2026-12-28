import { useEventListener } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import type { ProjectSummary } from "./project-library";
import { holdCoverFrame, prepareStudioCover } from "./studio-cover";

// Only the large recent-project card needs a full-resolution frame. Leave the
// thumbnail underneath until a paused picture is available, or if decoding fails.
export function StudioCover({ uri, timeUs }: NonNullable<ProjectSummary["cover"]>) {
  const player = useVideoPlayer(uri, (video) => prepareStudioCover(video, timeUs));
  const [rendered, setRendered] = useState(false);
  const [status, setStatus] = useState(player.status);

  useEffect(() => {
    const subscription = player.addListener("statusChange", (event) => setStatus(event.status));
    setStatus(player.status);
    return () => subscription.remove();
  }, [player]);

  // Android can dispatch headset commands even when native controls are hidden.
  useEventListener(player, "playingChange", ({ isPlaying }) => {
    if (isPlaying) holdCoverFrame(player, timeUs);
  });

  // Android can prepare the paused texture before the view receives its first-frame event.
  const visible = status !== "error" && (rendered || (Platform.OS === "android" && status === "readyToPlay"));
  return (
    <VideoView
      player={player}
      nativeControls={false}
      allowsVideoFrameAnalysis={false}
      contentFit="cover"
      surfaceType="textureView"
      onFirstFrameRender={() => setRendered(true)}
      style={[StyleSheet.absoluteFill, { opacity: visible ? 1 : 0 }]}
    />
  );
}
