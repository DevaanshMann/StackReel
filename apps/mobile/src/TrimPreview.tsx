import { US_PER_SECOND } from "@stackreel/core";
import type { Size } from "@stackreel/core";
import { StackReelPreviewView } from "@stackreel/engine";
import type { StackReelPreviewViewRef } from "@stackreel/engine";
import { darkColors, fontSize, space } from "@stackreel/ui";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { ClipPreview, errorMessage, PreviewFrame } from "./ClipPreview";
import type { ClipPreviewRef } from "./ClipPreview";
import { textStyles } from "./Screen";
import type { ClipFrameRange } from "./clip-source";
import { createPreviewSeeker } from "./preview-seek";
import type { trimOutAudition } from "./trim-filmstrip";
import { trimMonitorTimeUs, trimTimecode } from "./trim-filmstrip";

function SourceMonitor({
  source,
  timeUs,
  canvas,
  maxWidth,
  children,
}: {
  source: string;
  timeUs: number | null;
  canvas: Size;
  maxWidth: number;
  children: ReactNode;
}) {
  const player = useRef<StackReelPreviewViewRef>(null);
  const [ready, setReady] = useState<{ durationSeconds: number } | null>(null);
  const [hasPicture, setHasPicture] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seeker] = useState(() =>
    createPreviewSeeker({
      seek(seconds) {
        if (!player.current) throw new Error("The trim preview is unavailable.");
        return player.current.seekTo(seconds);
      },
      onTarget: () => setError(null),
      onReached: () => setHasPicture(true),
      onError: (cause) => setError(errorMessage("Couldn’t show this trim frame.", cause)),
    }),
  );

  useLayoutEffect(() => () => seeker.cancel(), [seeker]);
  useLayoutEffect(() => {
    if (timeUs === null) seeker.cancel();
    else if (ready) seeker.jump(timeUs / US_PER_SECOND, ready.durationSeconds);
  }, [ready, seeker, timeUs]);

  return (
    <>
      {/* Keep the native player attached while revealing it over the previously prepared cut. */}
      <View collapsable={false} style={(!hasPicture || !!error) && styles.hidden}>
        <PreviewFrame canvas={canvas} maxWidth={maxWidth}>
          <StackReelPreviewView
            ref={player}
            source={source}
            playing={false}
            style={StyleSheet.absoluteFill}
            onReady={({ nativeEvent }) => {
              setHasPicture(false);
              setError(null);
              setReady(nativeEvent);
            }}
            onError={({ nativeEvent }) => {
              seeker.cancel();
              setHasPicture(false);
              if (!nativeEvent.recoverable) setReady(null);
              setError(errorMessage("Couldn’t load the trim preview.", nativeEvent.message));
            }}
          />
        </PreviewFrame>
      </View>
      {children && (
        <View style={styles.readout}>
          {error ? (
            <Text accessibilityRole="alert" style={textStyles.error}>
              {error}
            </Text>
          ) : !hasPicture ? (
            <Text style={textStyles.muted}>Loading source frame…</Text>
          ) : (
            children
          )}
        </View>
      )}
    </>
  );
}

export function TrimPreview({
  canvas,
  source,
  playbackRevision,
  previewRef,
  monitorSource,
  monitorOffsetUs = 0,
  standbyFrame,
  sourceStartFrame,
  drag,
  trimOut,
  initialPositionUs,
  testID,
}: {
  canvas: Size & { fps: number };
  source: string;
  /** Replay a deliberate release at the same boundary even when the cut source is unchanged. */
  playbackRevision: number;
  previewRef?: Ref<ClipPreviewRef>;
  monitorSource: string | null;
  monitorOffsetUs?: number;
  standbyFrame?: number;
  sourceStartFrame: number;
  drag: { boundary: keyof ClipFrameRange; frame: number; label?: string } | null;
  trimOut?: ReturnType<typeof trimOutAudition> | undefined;
  initialPositionUs?: number | undefined;
  testID: string;
}) {
  const { height } = useWindowDimensions();
  const maxWidth = Math.min(180, (height * 0.41 * canvas.width) / canvas.height);
  const monitoring = monitorSource !== null && drag !== null;
  const monitorTimeUs = trimMonitorTimeUs(sourceStartFrame, canvas.fps, monitorOffsetUs, drag, standbyFrame);
  const standby = standbyFrame !== undefined;
  const isOut = drag?.boundary === "endFrame";
  return (
    <View>
      {standby && (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.monitor}
        >
          <PreviewFrame canvas={canvas} maxWidth={maxWidth}>
            <Text style={textStyles.muted}>Preparing preview…</Text>
          </PreviewFrame>
        </View>
      )}
      <View
        collapsable={false}
        accessibilityElementsHidden={monitoring}
        importantForAccessibility={monitoring ? "no-hide-descendants" : "auto"}
        style={[standby && styles.foreground, standby && monitoring && styles.hidden]}
      >
        <ClipPreview
          {...(previewRef !== undefined && { ref: previewRef })}
          key={`${playbackRevision}/${source}`}
          canvas={canvas}
          source={source}
          suspended={monitoring}
          {...(initialPositionUs !== undefined && { initialPositionUs })}
          trimOut={trimOut}
          viewport={{ maxWidth, props: { testID }, videoStyle: StyleSheet.absoluteFill, waitForCue: standby }}
        />
      </View>
      {/* Keep the paused full-source player ready across gestures and cut changes. Both frames share the same bounds. */}
      {monitorSource !== null && (
        <View
          collapsable={false}
          pointerEvents="none"
          accessibilityElementsHidden={!monitoring}
          importantForAccessibility={monitoring ? "auto" : "no-hide-descendants"}
          style={[styles.monitor, !monitoring && !standby && styles.hidden]}
        >
          <SourceMonitor
            key={monitorSource}
            source={monitorSource}
            timeUs={monitorTimeUs}
            canvas={canvas}
            maxWidth={maxWidth}
          >
            {drag && (
              <>
                <Text style={styles.label}>{drag.label ?? (isOut ? "Last frame" : "First frame")}</Text>
                <Text style={styles.timecode}>{trimTimecode(drag.frame - (isOut ? 1 : 0), canvas.fps)}</Text>
              </>
            )}
          </SourceMonitor>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  foreground: { zIndex: 1 },
  monitor: { ...StyleSheet.absoluteFill },
  readout: {
    backgroundColor: darkColors.bg,
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignContent: "center",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space[2],
  },
  label: { color: darkColors.textMuted, fontSize: fontSize.sm, fontWeight: "600" },
  timecode: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "600", fontVariant: ["tabular-nums"] },
  hidden: { opacity: 0 },
});
