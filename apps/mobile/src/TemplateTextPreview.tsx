import { US_PER_SECOND } from "@stackreel/core";
import type { Size } from "@stackreel/core";
import { StackReelPreviewView } from "@stackreel/engine";
import type { StackReelPreviewViewRef } from "@stackreel/engine";
import { darkColors, radius, space } from "@stackreel/ui";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Platform, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { errorMessage, PreviewFrame, timeLabel } from "./ClipPreview";
import { textStyles } from "./Screen";

function PausedFrame({ source, cueUs }: { source: string; cueUs: number }) {
  const player = useRef<StackReelPreviewViewRef>(null);
  const [loadCount, setLoadCount] = useState(0);
  const [shownCue, setShownCue] = useState<number | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!loadCount || !player.current) return;
    let current = true;
    setError(undefined);
    player.current.seekTo(cueUs / US_PER_SECOND).then(
      () => {
        if (current) setShownCue(cueUs);
      },
      (cause: unknown) => {
        if (current) setError(errorMessage("Couldn’t show this frame.", cause));
      },
    );
    return () => {
      current = false;
    };
  }, [loadCount, cueUs]);

  return (
    <>
      <StackReelPreviewView
        ref={player}
        source={source}
        playing={false}
        style={StyleSheet.absoluteFill}
        onReady={() => {
          setShownCue(null);
          setLoadCount((count) => count + 1);
        }}
        onError={({ nativeEvent }) => setError(errorMessage("Preview unavailable.", nativeEvent.message))}
      />
      {(error || shownCue !== cueUs) && (
        <View style={styles.status}>
          {error ? (
            <Text accessibilityRole="alert" style={textStyles.error}>
              {error}
            </Text>
          ) : (
            <ActivityIndicator accessibilityLabel="Loading preview frame" color={darkColors.textMuted} />
          )}
        </View>
      )}
    </>
  );
}

export function ReelTextPreview({
  canvas,
  source,
  cueUs,
  testID,
  showReelTimeLabel = false,
  excess = 0,
}: {
  canvas: Size;
  source: string | null;
  cueUs: number;
  testID: string;
  showReelTimeLabel?: boolean;
  excess?: number;
}) {
  const { width, height } = useWindowDimensions();
  const [keyboard, setKeyboard] = useState(() => Keyboard.metrics());
  useEffect(() => {
    const android = Platform.OS === "android";
    const change = Keyboard.addListener(android ? "keyboardDidShow" : "keyboardWillChangeFrame", ({ endCoordinates }) =>
      setKeyboard(endCoordinates),
    );
    const hide = Keyboard.addListener(android ? "keyboardDidHide" : "keyboardWillHide", () => setKeyboard(undefined));
    return () => {
      change.remove();
      hide.remove();
    };
  }, []);
  if (!source) {
    return (
      <View style={styles.empty}>
        <Text style={textStyles.muted}>Add a video to preview your text on the reel.</Text>
      </View>
    );
  }
  const time = timeLabel(cueUs / US_PER_SECOND);
  // Keep the top and bottom overlays in view alongside the focused field.
  // Android reports the visible display width in rounded dp. Only check for a floating keyboard on iOS.
  const frameHeight =
    keyboard && (Platform.OS === "android" || keyboard.width >= width) && keyboard.screenY < height
      ? Math.min(height * 0.36, keyboard.screenY * 0.3)
      : height * 0.36;
  return (
    <View testID={testID} style={styles.stage}>
      <PreviewFrame canvas={canvas} maxWidth={Math.min(225, (frameHeight * canvas.width) / canvas.height)}>
        <PausedFrame key={source} source={source} cueUs={cueUs} />
      </PreviewFrame>
      <View style={styles.footer}>
        {excess > 0 && (
          <Text style={[textStyles.error, styles.warning]}>
            Remove {excess} {excess === 1 ? "character" : "characters"}
          </Text>
        )}
        <Text accessibilityLabel={`Reel frame at ${time}`} style={styles.time}>
          {showReelTimeLabel ? `Reel time ${time}` : time}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.xl,
    paddingVertical: space[2],
  },
  empty: { backgroundColor: darkColors.surface, borderRadius: radius.lg, padding: space[3] },
  footer: { flexDirection: "row", alignItems: "center", gap: space[2], marginHorizontal: space[2] },
  warning: { flexShrink: 1 },
  time: {
    ...textStyles.muted,
    flexShrink: 1,
    marginLeft: "auto",
    fontVariant: ["tabular-nums"],
  },
  status: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: darkColors.surface,
    padding: space[2],
  },
});
