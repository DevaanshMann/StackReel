import { useEventListener } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import { useRef, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import type { ProjectSummary } from "./project-library";
import { holdCoverFrame, prepareStudioCover } from "./studio-cover";

// Only the large recent-project card needs a full-resolution frame. Leave the
// thumbnail underneath until a paused picture is available, or if decoding fails.
export function StudioCover({ uri, timeUs }: NonNullable<ProjectSummary["cover"]>) {
  // Seeking before Android decodes a frame can leave the paused player buffering
  // indefinitely. Keep its first frame hidden until the seek finishes.
  const seekAfterLoad = Platform.OS === "android" && timeUs > 0;
  const player = useVideoPlayer(uri, (video) => prepareStudioCover(video, seekAfterLoad ? undefined : timeUs));
  const seeking = useRef(false);
  const [visible, setVisible] = useState(false);

  useEventListener(player, "statusChange", ({ status }) => {
    if (status === "error") setVisible(false);
    if (seeking.current && status === "readyToPlay") {
      seeking.current = false;
      setVisible(true);
    }
  });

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
      onFirstFrameRender={() => {
        if (seekAfterLoad) {
          seeking.current = true;
          holdCoverFrame(player, timeUs);
        } else {
          setVisible(true);
        }
      }}
      style={[StyleSheet.absoluteFill, { opacity: visible ? 1 : 0 }]}
    />
  );
}
