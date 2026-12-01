import Slider from "@react-native-community/slider";
import { US_PER_SECOND } from "@stackreel/core";
import { StackReelPreviewView } from "@stackreel/engine";
import type { StackReelPreviewViewRef } from "@stackreel/engine";
import { MIN_HIT_TARGET, darkColors, fontSize, neutral, radius, space } from "@stackreel/ui";
import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import type { ViewProps, ViewStyle } from "react-native";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { ReelTimeline } from "./ReelTimeline";
import { SafeZoneOverlay } from "./SafeZoneOverlay";
import { Action, textStyles } from "./Screen";
import { createPreviewSeeker } from "./preview-seek";
import { fitPreviewCanvas } from "./template-safe-zones";
import type { SafeZoneGuide } from "./template-safe-zones";
import { getShotAtTime } from "./template-storyboard";
import type { RoughCutGap, ShotTimeRange } from "./template-storyboard";

type PreviewCanvas = { width: number; height: number };
export type ClipPreviewRef = { cueShot: (timeUs: number) => void; pause: () => void; positionUs: () => number };
const previewMaxWidth = 224;
const exportRequirement = "Fill all required shots to export.";

function describeGap(gap: RoughCutGap) {
  return `Shot ${gap.number} · ${gap.label} · ${gap.missing ? "Missing media" : "Empty shot"}`;
}

export function PreviewFrame({
  canvas,
  children,
  maxWidth = previewMaxWidth,
  expanded = false,
  testID,
}: {
  canvas: PreviewCanvas;
  children: ReactNode;
  maxWidth?: number;
  expanded?: boolean;
  testID?: string | undefined;
}) {
  const [available, setAvailable] = useState<PreviewCanvas>({ width: 0, height: 0 });
  const aspectRatio = canvas.width / canvas.height;
  // Yoga can calculate the height before clamping the width, so bound both dimensions.
  const inlineSize = { aspectRatio, maxWidth, maxHeight: maxWidth / aspectRatio };
  const { width, height } = fitPreviewCanvas(canvas, available);
  return (
    <View
      collapsable={false}
      style={expanded && styles.stage}
      onLayout={expanded ? ({ nativeEvent: { layout } }) => setAvailable(layout) : undefined}
    >
      <View testID={testID} style={[styles.frame, expanded ? [styles.fullFrame, { width, height }] : inlineSize]}>
        {children}
      </View>
    </View>
  );
}

export function ClipPreview({
  ref,
  canvas,
  source,
  suspended,
  viewport,
  shotTimeline,
  singleWorkspace = false,
  trimEndStillUs,
  initialPositionUs,
  roughCut,
  safeZoneGuide,
  fullScreen,
}: {
  ref?: Ref<ClipPreviewRef>;
  canvas: PreviewCanvas;
  source: string;
  suspended: boolean;
  shotTimeline?:
    | {
        ranges: readonly ShotTimeRange[];
        durationUs: number;
        selectedSlotId: string;
        controls: ReactNode;
        onReviewShot: (slotId: string) => void;
      }
    | undefined;
  singleWorkspace?: boolean;
  /** Cue the paused preview relative to this source and play from that position. */
  initialPositionUs?: number;
  /** Show the last retained frame after an Out edit, then play the cut from its beginning. */
  trimEndStillUs?: number | undefined;
  roughCut?: { gaps: readonly RoughCutGap[]; ready: number; total: number; durationUs: number } | undefined;
  viewport?: { maxWidth: number; props: ViewProps; videoStyle: ViewStyle; overlay?: ReactNode };
  safeZoneGuide?: SafeZoneGuide | null;
  fullScreen?: { active: boolean; disabled: boolean; onChange: (expanded: boolean) => void };
}) {
  const preview = useRef<StackReelPreviewViewRef>(null);
  const initialCueUs = trimEndStillUs ?? initialPositionUs;
  const cueBeforeReady = useRef<number | null>(initialCueUs === undefined ? null : initialCueUs / US_PER_SECOND);
  const replayFromStart = useRef(trimEndStillUs !== undefined);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [scrubPosition, setScrubPosition] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [seeker] = useState(() =>
    createPreviewSeeker({
      seek(seconds) {
        if (!preview.current) throw new Error("The preview is unavailable.");
        return preview.current.seekTo(seconds);
      },
      onTarget(seconds) {
        setScrubPosition(seconds);
        setError(null);
      },
      onReached({ seconds, held, playing: nextPlaying }) {
        setPosition(seconds);
        if (held) return;
        if (nextPlaying !== undefined) setPlaying(nextPlaying);
        if (nextPlaying) replayFromStart.current = false;
        setScrubPosition(null);
      },
      onError(cause, lastReachedSeconds) {
        if (lastReachedSeconds !== undefined) setPosition(lastReachedSeconds);
        setPlaying(false);
        setScrubPosition(null);
        setError(errorMessage("Couldn’t move the playhead.", cause));
      },
    }),
  );

  useLayoutEffect(() => () => seeker.cancel(), [seeker]);
  const visiblePosition = scrubPosition ?? position;
  const settleBeforeSheet = useEffectEvent(() => {
    if (shotTimeline) {
      // Keep the release seek queued when a tool opens before the native player catches up.
      if (seeker.dragging) seeker.jump(visiblePosition, duration);
    } else {
      seeker.cancel();
      setScrubPosition(null);
    }
  });
  useLayoutEffect(() => {
    if (suspended) settleBeforeSheet();
  }, [suspended]);

  const reviewedSlotId =
    shotTimeline && duration > 0
      ? getShotAtTime(
          shotTimeline.ranges,
          Math.round(visiblePosition * US_PER_SECOND),
          Math.round(duration * US_PER_SECOND),
        )
      : undefined;
  const followShot = useEffectEvent((id: string) => shotTimeline?.onReviewShot(id));
  useLayoutEffect(() => {
    if (!suspended && reviewedSlotId !== undefined) followShot(reviewedSlotId);
  }, [reviewedSlotId, suspended]);

  useImperativeHandle(ref, () => ({
    positionUs() {
      return Math.round((cueBeforeReady.current ?? seeker.targetSeconds ?? visiblePosition) * US_PER_SECOND);
    },
    pause() {
      setPlaying(false);
    },
    cueShot(timeUs) {
      replayFromStart.current = false;
      setPlaying(false);
      const seconds = timeUs / US_PER_SECOND;
      if (duration > 0 && !suspended) seeker.jump(seconds, duration, false);
      else cueBeforeReady.current = seconds;
    },
  }));

  useLayoutEffect(() => {
    // The native ready event and a card tap can arrive in the same render batch.
    if (!suspended && duration > 0 && cueBeforeReady.current !== null) {
      seeker.jump(cueBeforeReady.current, duration, false);
      cueBeforeReady.current = null;
    }
  }, [duration, seeker, suspended]);

  function scrub(phase: "start" | "change" | "complete", fraction: number) {
    if (!suspended && seeker.scrub(phase, fraction, duration)) replayFromStart.current = false;
  }

  function togglePlayback() {
    if (suspended || seeker.dragging || seeker.targetSeconds !== null) return;
    if (!playing && replayFromStart.current) {
      seeker.jump(0, duration, true);
      return;
    }
    setPlaying((wasPlaying) => !wasPlaying);
  }

  const expanded = fullScreen?.active ?? false;
  const windowFrame = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  // A ScrollView can offer its content the height of the entire inline editor.
  const fullHeight = Math.max(0, windowFrame.height - insets.top - insets.bottom);
  // Leave room for the project header, transport and tool dock on shorter phones.
  const workspaceWidth =
    fullHeight > 0 ? Math.min(300, fullHeight * 0.53 * (canvas.width / canvas.height)) : previewMaxWidth;
  const timelineWidth =
    fullHeight > 0 ? Math.min(260, fullHeight * 0.42 * (canvas.width / canvas.height)) : previewMaxWidth;
  const inlineWidth = singleWorkspace ? workspaceWidth : shotTimeline ? timelineWidth : previewMaxWidth;
  const seekDisabled = suspended || duration <= 0;
  const fraction = duration > 0 ? Math.max(0, Math.min(1, visiblePosition / duration)) : 0;
  // Gap ranges are half-open. A playhead parked at the end still shows the final frame.
  const playheadUs = roughCut ? Math.min(Math.round(visiblePosition * US_PER_SECOND), roughCut.durationUs - 1) : 0;
  const activeGap =
    duration > 0 ? roughCut?.gaps.find(({ startUs, endUs }) => startUs <= playheadUs && playheadUs < endUs) : undefined;
  const gapLabel = activeGap ? describeGap(activeGap) : "";
  const positionLabel = `${timeLabel(visiblePosition)} of ${timeLabel(duration)}`;
  const workspace = !!shotTimeline || singleWorkspace;
  const inlineWorkspace = workspace && !expanded;
  const fullScreenControl = fullScreen && (
    <Action
      testID={expanded ? "preview-fullscreen-close" : "preview-fullscreen-open"}
      label={expanded ? "Exit full screen" : "Full screen"}
      accessibilityLabel={expanded ? "Close full-screen preview" : "Open full-screen preview"}
      onPress={() => fullScreen.onChange(!expanded)}
      disabled={fullScreen.disabled}
    />
  );
  const safeZoneControl = safeZoneGuide && (
    <View style={styles.safeZoneControl}>
      <Text accessibilityElementsHidden style={[textStyles.body, styles.safeZoneLabel]}>
        Safe zones
      </Text>
      <Switch
        testID="template-safe-zones-toggle"
        accessibilityLabel="Safe zones"
        accessibilityRole="switch"
        accessibilityHint={
          safeZoneGuide.safe
            ? "Shows where platform controls may cover the video."
            : "Shows that platform controls may cover the entire video."
        }
        hitSlop={7}
        trackColor={{ true: darkColors.accent }}
        value={showSafeZones}
        onValueChange={setShowSafeZones}
      />
    </View>
  );
  const expandControl = inlineWorkspace && fullScreen && (
    <Pressable
      testID="preview-fullscreen-open"
      accessibilityRole="button"
      accessibilityLabel="Open full-screen preview"
      accessibilityState={{ disabled: fullScreen.disabled }}
      disabled={fullScreen.disabled}
      onPress={() => fullScreen.onChange(true)}
      style={({ pressed }) => [styles.expandButton, (pressed || fullScreen.disabled) && styles.dimmed]}
    >
      <View accessible={false} style={styles.expandIcon}>
        <View style={[styles.corner, styles.topLeft]} />
        <View style={[styles.corner, styles.topRight]} />
        <View style={[styles.corner, styles.bottomLeft]} />
        <View style={[styles.corner, styles.bottomRight]} />
      </View>
    </Pressable>
  );
  const playControl = (
    <Action
      label={playing ? "Pause" : "Play"}
      onPress={togglePlayback}
      disabled={seekDisabled || scrubPosition !== null}
    />
  );
  const onStart = (fraction: number) => scrub("start", fraction);
  const onChange = (fraction: number) => scrub("change", fraction);
  const onComplete = (fraction: number) => scrub("complete", fraction);
  const timesUnderTrack = !workspace || !!safeZoneGuide;
  const timeline = (
    <View
      style={workspace ? styles.workspaceTimeline : styles.timeline}
      testID="preview-position"
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Video position"
      accessibilityValue={{ text: gapLabel ? `${positionLabel}. ${gapLabel}` : positionLabel }}
      accessibilityState={{ disabled: seekDisabled }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (seekDisabled || seeker.dragging || (actionName !== "increment" && actionName !== "decrement")) return;
        const step = Math.min(5, duration / 10);
        const from = seeker.targetSeconds ?? position;
        replayFromStart.current = false;
        seeker.jump(from + (actionName === "increment" ? step : -step), duration);
      }}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {workspace ? (
          <ReelTimeline
            source={source}
            roughCut={roughCut}
            shotRanges={shotTimeline?.ranges}
            selectedSlotId={shotTimeline?.selectedSlotId}
            durationUs={shotTimeline?.durationUs}
            fraction={fraction}
            disabled={seekDisabled}
            onStart={onStart}
            onChange={onChange}
            onComplete={onComplete}
          />
        ) : (
          <Slider
            testID="preview-position-slider"
            accessible={false}
            disabled={seekDisabled}
            value={duration > 0 ? position / duration : 0}
            minimumTrackTintColor={darkColors.accent}
            maximumTrackTintColor={darkColors.border}
            thumbTintColor={darkColors.text}
            style={styles.slider}
            tapToSeek
            onSlidingStart={onStart}
            onValueChange={onChange}
            onSlidingComplete={onComplete}
          />
        )}
        {timesUnderTrack && (
          <View style={styles.timestamps}>
            <Text style={styles.time}>{timeLabel(visiblePosition)}</Text>
            <Text style={styles.time}>{timeLabel(duration)}</Text>
          </View>
        )}
      </View>
    </View>
  );

  const playbackControls = (
    <>
      {roughCut && (
        <View testID="rough-cut-header" style={styles.roughCutHeader}>
          <View style={styles.roughCutHeading}>
            <Text accessibilityRole="header" style={styles.roughCutTitle}>
              Rough cut
            </Text>
            <Text
              accessibilityLabel={`${roughCut.ready} of ${roughCut.total} shots ready`}
              accessibilityHint={exportRequirement}
              style={styles.roughCutCount}
            >
              {roughCut.ready} of {roughCut.total} ready
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text
              testID={activeGap ? "rough-cut-active-gap" : undefined}
              style={[styles.roughCutDetail, activeGap && styles.gapLabel, activeGap?.missing && styles.missingGap]}
            >
              {gapLabel || exportRequirement}
            </Text>
            {/* Measure every possible wrap in the same row so the scrubber stays under the finger. */}
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={styles.detailSizer}
            >
              <Text style={styles.roughCutDetail}>{exportRequirement}</Text>
              {roughCut.gaps.map((gap) => (
                <Text key={`${gap.slotId}/${gap.startUs}`} style={[styles.roughCutDetail, styles.gapLabel]}>
                  {describeGap(gap)}
                </Text>
              ))}
            </View>
          </View>
        </View>
      )}
      {workspace ? (
        <>
          {!shotTimeline && timeline}
          <View style={styles.workspaceTransport}>
            {playControl}
            {!timesUnderTrack && (
              <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.time}>
                {timeLabel(visiblePosition)} / {timeLabel(duration)}
              </Text>
            )}
            {safeZoneControl}
            {inlineWorkspace ? expandControl : fullScreenControl}
          </View>
          {shotTimeline && timeline}
          {!expanded && shotTimeline?.controls}
        </>
      ) : (
        <View style={styles.transport}>
          {playControl}
          {timeline}
        </View>
      )}
      {!workspace && safeZoneControl}
      {error && (
        <Text accessibilityRole="alert" style={textStyles.error}>
          {error}
        </Text>
      )}
    </>
  );
  return (
    <View
      collapsable={false}
      accessibilityViewIsModal={expanded}
      onAccessibilityEscape={expanded ? () => fullScreen?.onChange(false) : undefined}
      style={
        expanded ? [styles.fullPreview, { height: fullHeight }] : [styles.controls, workspace && styles.previewCard]
      }
    >
      {!workspace && fullScreenControl}
      <PreviewFrame
        canvas={canvas}
        maxWidth={viewport?.maxWidth ?? inlineWidth}
        expanded={expanded}
        testID={fullScreen ? "preview-frame" : undefined}
      >
        <View {...viewport?.props} style={[StyleSheet.absoluteFill, styles.viewport]}>
          <StackReelPreviewView
            ref={preview}
            style={viewport?.videoStyle ?? StyleSheet.absoluteFill}
            source={source}
            playing={playing && !suspended && scrubPosition === null}
            onReady={({ nativeEvent }) => setDuration(nativeEvent.durationSeconds)}
            onPositionChange={({ nativeEvent }) => {
              if (duration <= 0 || seeker.dragging || seeker.targetSeconds !== null) return;
              const seconds = nativeEvent.positionSeconds;
              setPosition(Math.min(seconds, duration));
              if (seconds >= duration) setPlaying(false);
            }}
            onError={({ nativeEvent }) => {
              seeker.cancel();
              cueBeforeReady.current = null;
              setScrubPosition(null);
              setPlaying(false);
              setDuration(0);
              setError(errorMessage("Couldn’t load the preview.", nativeEvent.message));
            }}
          />
          {viewport?.overlay}
          {showSafeZones && safeZoneGuide && <SafeZoneOverlay canvas={canvas} guide={safeZoneGuide} />}
          {duration === 0 && !error && <Text style={textStyles.muted}>Preparing preview…</Text>}
        </View>
      </PreviewFrame>
      {fullScreen ? (
        <ScrollView
          scrollEnabled={expanded}
          style={expanded && styles.fullTransport}
          contentContainerStyle={workspace ? styles.workspaceControls : styles.controls}
        >
          {playbackControls}
        </ScrollView>
      ) : (
        playbackControls
      )}
    </View>
  );
}

export function errorMessage(summary: string, cause: unknown) {
  const message = cause instanceof Error ? cause.message : cause;
  return typeof message === "string" && message ? `${summary} ${message}` : summary;
}

export function tryPreviewSource(createSource: () => string | null, summary: string) {
  try {
    return { source: createSource(), error: null };
  } catch (cause) {
    return { source: null, error: errorMessage(summary, cause) };
  }
}

export function timeLabel(seconds: number) {
  const tenths = Math.max(0, Math.floor(seconds * 10));
  const total = Math.floor(tenths / 10);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}.${tenths % 10}`;
}

const styles = StyleSheet.create({
  frame: {
    width: "100%",
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: neutral[900],
    borderColor: darkColors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.xl,
    overflow: "hidden",
  },
  stage: { flex: 1, justifyContent: "center" },
  fullFrame: { borderWidth: 0, borderRadius: 0 },
  fullPreview: { flexGrow: 0, flexShrink: 0, gap: space[2] },
  fullTransport: { flexGrow: 0, maxHeight: "45%", paddingHorizontal: space[3] },
  viewport: { alignItems: "center", justifyContent: "center" },
  controls: { gap: space[3] },
  previewCard: {
    backgroundColor: darkColors.surface,
    borderRadius: radius.xl,
    padding: space[3],
    gap: space[1],
  },
  workspaceControls: { gap: space[1] },
  roughCutHeader: { gap: 2, paddingVertical: space[1] },
  roughCutHeading: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: space[2],
  },
  roughCutTitle: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "700" },
  roughCutCount: { color: darkColors.accent, fontSize: fontSize.sm, fontWeight: "600", fontVariant: ["tabular-nums"] },
  detailRow: { flexDirection: "row", overflow: "hidden" },
  detailSizer: { flexDirection: "row", width: "100%", opacity: 0 },
  roughCutDetail: { width: "100%", flexShrink: 0, color: darkColors.textMuted, fontSize: fontSize.sm },
  gapLabel: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600" },
  missingGap: { color: darkColors.warning },
  workspaceTransport: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space[2],
  },
  transport: { flexDirection: "row", alignItems: "center", gap: space[3] },
  workspaceTimeline: { width: "100%" },
  expandButton: {
    width: MIN_HIT_TARGET,
    height: MIN_HIT_TARGET,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radius.lg,
    borderColor: darkColors.border,
    borderWidth: 1,
  },
  expandIcon: { width: 18, height: 18 },
  corner: { position: "absolute", width: 7, height: 7, borderColor: darkColors.text },
  topLeft: { top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2 },
  topRight: { top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2 },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2 },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2 },
  dimmed: { opacity: 0.55 },
  timeline: { flex: 1 },
  slider: { height: 44 },
  timestamps: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  time: { ...textStyles.muted, fontVariant: ["tabular-nums"] },
  safeZoneControl: {
    minHeight: MIN_HIT_TARGET,
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space[3],
  },
  safeZoneLabel: { flexShrink: 1 },
});
