import Slider from "@react-native-community/slider";
import { frameToUs, usToFrame, US_PER_SECOND } from "@stackreel/core";
import { StackReelPreviewView } from "@stackreel/engine";
import type { StackReelPreviewViewRef } from "@stackreel/engine";
import { MIN_HIT_TARGET, darkColors, fontSize, radius, space } from "@stackreel/ui";
import { useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Switch, Text, useWindowDimensions, View } from "react-native";
import type { ViewProps, ViewStyle } from "react-native";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { PreviewEditTargets } from "./PreviewEditTargets";
import { audioPauseNotice, errorMessage, previewMessage } from "./error-message";
import type { trimOutAudition } from "./trim-filmstrip";
import { ReelTimeline } from "./ReelTimeline";
import { SafeZoneOverlay } from "./SafeZoneOverlay";
import { Action, textStyles } from "./Screen";
import type { CaptionBounds } from "./preview-captions";
import { captionsAtTime, getPreviewCaptionLayers } from "./preview-captions";
import { accessiblePlayheadPercent, accessiblePlayheadTarget, createPreviewSeeker, stepPlayhead } from "./preview-seek";
import { trimTimecode } from "./trim-filmstrip";
import { fitPreviewCanvas } from "./template-safe-zones";
import type { SafeZoneGuide } from "./template-safe-zones";
import { getShotAtTime } from "./template-storyboard";
import type { RoughCutGap, ShotTimeRange } from "./template-storyboard";

type PreviewCanvas = { width: number; height: number; fps?: number };
export type ClipPreviewRef = {
  cueShot: (timeUs: number) => void;
  pause: () => void;
  positionUs: () => number;
  visibleCaptionId: () => string | undefined;
};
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
  edgeToEdge = false,
  hidden = false,
  testID,
}: {
  canvas: PreviewCanvas;
  children: ReactNode;
  maxWidth?: number;
  expanded?: boolean;
  edgeToEdge?: boolean;
  hidden?: boolean;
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
      <View
        testID={testID}
        style={[
          styles.frame,
          hidden && styles.hidden,
          edgeToEdge && styles.fullFrame,
          expanded ? [styles.fullFrame, { width, height }] : inlineSize,
        ]}
      >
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
  workspaceHeight,
  onEditCaption,
  onEditShot,
  editableCaptionIds,
  trimOut,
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
  workspaceHeight?: number | undefined;
  onEditCaption?: ((layerId: string) => void) | undefined;
  onEditShot?: (() => void) | undefined;
  editableCaptionIds?: readonly string[] | undefined;
  /** Cue the paused preview relative to this source and play from that position. */
  initialPositionUs?: number;
  /** Show the last retained frame after an Out edit, then play the cut from its beginning. */
  trimOut?: ReturnType<typeof trimOutAudition> | undefined;
  roughCut?: { gaps: readonly RoughCutGap[]; ready: number; total: number; durationUs: number } | undefined;
  viewport?: {
    maxWidth: number;
    props: ViewProps;
    videoStyle: ViewStyle;
    overlay?: ReactNode;
    waitForCue?: boolean;
  };
  safeZoneGuide?: SafeZoneGuide | null;
  fullScreen?: { active: boolean; disabled: boolean; onChange: (expanded: boolean) => void };
}) {
  const preview = useRef<StackReelPreviewViewRef>(null);
  const initialCueUs = trimOut?.stillUs ?? initialPositionUs;
  // The new reel can display frame zero before the first seek. Keep the shot monitor visible until it lands.
  const [pendingCue, setPendingCue] = useState<number | null>(
    viewport?.waitForCue && initialCueUs !== undefined ? initialCueUs / US_PER_SECOND : null,
  );
  const waitingForCue = pendingCue !== null;
  const cueBeforeReady = useRef<number | null>(initialCueUs === undefined ? null : initialCueUs / US_PER_SECOND);
  const replayFromUs = useRef(trimOut?.playFromUs);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [scrubPosition, setScrubPosition] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [controlsHeight, setControlsHeight] = useState(0);
  const [captionBounds, setCaptionBounds] = useState<CaptionBounds>({});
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
        setPendingCue(null);
        setPosition(seconds);
        if (held) return;
        if (nextPlaying !== undefined) setPlaying(nextPlaying);
        if (nextPlaying) replayFromUs.current = undefined;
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
  const visiblePosition = scrubPosition ?? pendingCue ?? position;
  const playheadUs = Math.max(
    0,
    Math.min(Math.round(visiblePosition * US_PER_SECOND), Math.round(duration * US_PER_SECOND) - 1),
  );
  const workspace = !!shotTimeline || singleWorkspace;
  const captionLayers = useMemo(
    () => (workspace ? getPreviewCaptionLayers(source, editableCaptionIds) : []),
    [source, editableCaptionIds, workspace],
  );
  const currentFrame = canvas.fps ? usToFrame(playheadUs, canvas.fps) : 0;
  const frameUs = canvas.fps ? frameToUs(currentFrame, canvas.fps) : playheadUs;
  const seeking = waitingForCue || scrubPosition !== null || seeker.dragging || seeker.targetSeconds !== null;
  const visibleCaptions = seeking ? [] : captionsAtTime(captionLayers, frameUs, captionBounds, canvas);
  const settleBeforeSheet = useEffectEvent(() => {
    if (shotTimeline || singleWorkspace || waitingForCue) {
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
    visibleCaptionId() {
      return visibleCaptions.at(-1)?.layer.id;
    },
    positionUs() {
      return Math.round((cueBeforeReady.current ?? seeker.targetSeconds ?? visiblePosition) * US_PER_SECOND);
    },
    pause() {
      setPlaying(false);
    },
    cueShot(timeUs) {
      replayFromUs.current = undefined;
      setPlaying(false);
      const seconds = timeUs / US_PER_SECOND;
      if (duration > 0 && !suspended) seeker.jump(seconds, duration, false);
      else {
        cueBeforeReady.current = seconds;
        // Apply can mount a new editor player while the inspector is closing.
        if (duration === 0) setPendingCue(seconds);
      }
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
    if (!suspended && seeker.scrub(phase, fraction, duration)) replayFromUs.current = undefined;
  }

  function togglePlayback() {
    if (suspended || seeker.dragging || seeker.targetSeconds !== null) return;
    setError(null);
    if (!playing && replayFromUs.current !== undefined) {
      seeker.jump(replayFromUs.current / US_PER_SECOND, duration, true);
      return;
    }
    if (waitingForCue) {
      seeker.jump(visiblePosition, duration, true);
      return;
    }
    setPlaying((wasPlaying) => !wasPlaying);
  }

  const expanded = fullScreen?.active ?? false;
  const windowFrame = useSafeAreaFrame();
  const { fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // A ScrollView can offer its content the height of the entire inline editor.
  const fullHeight = Math.max(0, windowFrame.height - insets.top - insets.bottom);
  const inlineWorkspace = workspace && !expanded;
  // Measure the full transport including the shot picker and Dynamic Type wrapping.
  // Keep a usable picture on short windows, where the workspace can scroll.
  const availableHeight = workspaceHeight ?? Math.max(0, fullHeight - 144);
  const minimumPictureHeight = fontScale > 1.5 ? Math.max(132, fullHeight * 0.32) : 132;
  const stageHeight = Math.max(
    minimumPictureHeight,
    availableHeight - (controlsHeight || (shotTimeline ? 156 : 102)) - space[2],
  );
  const inlineWidth = workspace ? stageHeight * (canvas.width / canvas.height) : previewMaxWidth;
  const seekDisabled = suspended || duration <= 0;
  const fraction = duration > 0 ? Math.max(0, Math.min(1, visiblePosition / duration)) : 0;
  // Gap ranges are half-open. A playhead parked at the end still shows the final frame.
  const activeGap =
    duration > 0 ? roughCut?.gaps.find(({ startUs, endUs }) => startUs <= playheadUs && playheadUs < endUs) : undefined;
  const gapLabel = activeGap ? describeGap(activeGap) : "";
  // A fractional end can share its displayed tenth with the preceding clock mark.
  const stepFps = inlineWorkspace ? canvas.fps : undefined;
  const shortFrames =
    stepFps && duration > 0 && duration < 1 ? usToFrame(Math.round(duration * US_PER_SECOND), stepFps, "round") : 0;
  const totalLabel = shortFrames ? `${shortFrames} ${shortFrames === 1 ? "frame" : "frames"}` : timeLabel(duration);
  const positionLabel = stepFps
    ? `${Math.floor(currentFrame / stepFps)} seconds, frame ${currentFrame % stepFps} at ${stepFps} frames per second. Duration ${totalLabel}${fraction === 1 ? ". End of video" : ""}`
    : `${timeLabel(visiblePosition)} of ${timeLabel(duration)}${fraction === 1 ? ". End of video" : ""}`;
  const timeBelowControls =
    windowFrame.width - insets.left - insets.right - 2 * space[3] <
    (safeZoneGuide ? 5 : 4) * MIN_HIT_TARGET + space[2] * 2 + 96 * fontScale;
  const timecode = stepFps && (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.timecode, timeBelowControls && styles.timeRow]}
    >
      <Text style={styles.transportTime}>{trimTimecode(currentFrame, stepFps).replace(/^00:/, "")}</Text>
      <Text style={[styles.time, styles.totalTime]}>{totalLabel} total</Text>
    </View>
  );
  function frameButton(direction: -1 | 1) {
    if (!stepFps) return null;
    const previous = direction === -1;
    const atEdge = previous
      ? currentFrame === 0
      : frameToUs(currentFrame + 1, stepFps) >= Math.round(duration * US_PER_SECOND);
    const disabled = seekDisabled || seeker.dragging || atEdge;
    return (
      <Pressable
        testID={previous ? "preview-previous-frame" : "preview-next-frame"}
        accessibilityRole="button"
        accessibilityLabel={previous ? "Previous frame" : "Next frame"}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => {
          if (seeker.dragging) return;
          const from = seeker.targetSeconds ?? visiblePosition;
          replayFromUs.current = undefined;
          setPlaying(false);
          seeker.jump(stepPlayhead(from, duration, stepFps, direction), duration, false);
        }}
        style={({ pressed }) => [styles.iconButton, (disabled || pressed) && styles.dimmed]}
      >
        <View style={[styles.stepIcon, previous && styles.reversed]}>
          <View style={styles.stepArrow} />
          <View style={styles.stepBar} />
        </View>
      </Pressable>
    );
  }
  const fullScreenControl = fullScreen && (
    <Action
      testID={expanded ? "preview-fullscreen-close" : "preview-fullscreen-open"}
      label={expanded ? "Exit full screen" : "Full screen"}
      accessibilityLabel={expanded ? "Close full-screen preview" : "Open full-screen preview"}
      onPress={() => fullScreen.onChange(!expanded)}
      disabled={fullScreen.disabled}
    />
  );
  const safeZoneControl =
    inlineWorkspace && safeZoneGuide ? (
      <Pressable
        testID="template-safe-zones-toggle"
        accessibilityRole="switch"
        accessibilityLabel="Safe zones"
        accessibilityState={{ checked: showSafeZones }}
        onPress={() => setShowSafeZones((shown) => !shown)}
        style={({ pressed }) => [styles.iconButton, showSafeZones && styles.selectedIcon, pressed && styles.dimmed]}
      >
        <View accessible={false} style={styles.safeIcon}>
          <View style={styles.safeInset} />
        </View>
      </Pressable>
    ) : (
      safeZoneGuide && (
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
      )
    );
  const expandControl = inlineWorkspace && fullScreen && (
    <Pressable
      testID="preview-fullscreen-open"
      accessibilityRole="button"
      accessibilityLabel="Open full-screen preview"
      accessibilityState={{ disabled: fullScreen.disabled }}
      disabled={fullScreen.disabled}
      onPress={() => fullScreen.onChange(true)}
      style={({ pressed }) => [styles.iconButton, (pressed || fullScreen.disabled) && styles.dimmed]}
    >
      <View accessible={false} style={styles.expandIcon}>
        <View style={[styles.corner, styles.topLeft]} />
        <View style={[styles.corner, styles.topRight]} />
        <View style={[styles.corner, styles.bottomLeft]} />
        <View style={[styles.corner, styles.bottomRight]} />
      </View>
    </Pressable>
  );
  const playDisabled = seekDisabled || scrubPosition !== null;
  const playControl = workspace ? (
    <Pressable
      testID="preview-play-pause"
      accessibilityRole="button"
      accessibilityLabel={playing ? "Pause" : "Play"}
      accessibilityState={{ disabled: playDisabled }}
      disabled={playDisabled}
      onPress={togglePlayback}
      style={({ pressed }) => [styles.playButton, (pressed || playDisabled) && styles.dimmed]}
    >
      {playing ? (
        <View style={styles.pauseIcon}>
          <View style={styles.pauseBar} />
          <View style={styles.pauseBar} />
        </View>
      ) : (
        <View style={styles.playIcon} />
      )}
    </Pressable>
  ) : (
    <Action label={playing ? "Pause" : "Play"} onPress={togglePlayback} disabled={playDisabled} />
  );
  const onStart = (fraction: number) => scrub("start", fraction);
  const onChange = (fraction: number) => scrub("change", fraction);
  const onComplete = (fraction: number) => scrub("complete", fraction);
  const timeline = (
    <View
      style={workspace ? styles.workspaceTimeline : styles.timeline}
      testID="preview-position"
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Video position"
      accessibilityHint={
        duration < 1 ? "Adjusts by tenths of a second." : "Moves to the next or previous whole second."
      }
      accessibilityValue={{
        ...(Platform.OS === "android" && duration > 0
          ? { min: 0, max: 100, now: accessiblePlayheadPercent(fraction) }
          : {}),
        text: gapLabel ? `${positionLabel}. ${gapLabel}` : positionLabel,
      }}
      accessibilityState={{ disabled: seekDisabled }}
      accessibilityActions={Platform.OS === "ios" ? undefined : [{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (seekDisabled || seeker.dragging || (actionName !== "increment" && actionName !== "decrement")) return;
        const from = seeker.targetSeconds ?? visiblePosition;
        replayFromUs.current = undefined;
        seeker.jump(accessiblePlayheadTarget(from, duration, actionName), duration);
      }}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {workspace ? (
          <ReelTimeline
            source={source}
            roughCut={roughCut}
            shotRanges={shotTimeline?.ranges}
            selectedSlotId={shotTimeline?.selectedSlotId}
            durationUs={shotTimeline?.durationUs ?? (duration > 0 ? Math.round(duration * US_PER_SECOND) : undefined)}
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
        {!workspace && (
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
          <View style={styles.workspaceTransport}>
            <View style={styles.buttonGroup}>
              {frameButton(-1)}
              {playControl}
              {frameButton(1)}
            </View>
            {stepFps ? (
              !timeBelowControls && timecode
            ) : (
              <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.transportTime}>
                {timeLabel(visiblePosition)} <Text style={styles.time}>/ {timeLabel(duration)}</Text>
              </Text>
            )}
            {inlineWorkspace ? (
              <View style={styles.buttonGroup}>
                {safeZoneControl}
                {expandControl}
              </View>
            ) : (
              <>
                {safeZoneControl}
                {fullScreenControl}
              </>
            )}
            {timeBelowControls && timecode}
          </View>
          {timeline}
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
        <Text accessibilityRole="alert" style={error === audioPauseNotice ? textStyles.body : textStyles.error}>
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
        hidden={waitingForCue && !!viewport?.waitForCue}
        edgeToEdge={workspace}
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
              if (!nativeEvent.recoverable) setDuration(0);
              setError(previewMessage(nativeEvent));
            }}
          />
          {inlineWorkspace && !seekDisabled && (onEditShot || onEditCaption) && (
            <PreviewEditTargets
              canvas={canvas}
              layers={captionLayers}
              targets={visibleCaptions}
              onMeasureCaption={(id, size) =>
                setCaptionBounds((previous) => {
                  const current = previous[id];
                  if (current?.width === size.width && current.height === size.height) return previous;
                  return { ...previous, [id]: size };
                })
              }
              onEditCaption={onEditCaption}
              onEditShot={seeking ? undefined : onEditShot}
            />
          )}
          {viewport?.overlay}
          {showSafeZones && safeZoneGuide && <SafeZoneOverlay canvas={canvas} guide={safeZoneGuide} />}
          {waitingForCue ? (
            <View style={styles.preparing} pointerEvents="none">
              <Text style={textStyles.muted}>{error ? "Preview unavailable" : "Preparing preview…"}</Text>
            </View>
          ) : (
            duration === 0 && !error && <Text style={textStyles.muted}>Preparing preview…</Text>
          )}
        </View>
      </PreviewFrame>
      {inlineWorkspace ? (
        <View
          style={styles.workspaceControls}
          onLayout={({ nativeEvent }) => setControlsHeight(nativeEvent.layout.height)}
        >
          {playbackControls}
        </View>
      ) : expanded ? (
        <ScrollView
          style={styles.fullTransport}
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

export { errorMessage };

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
  preparing: {
    ...StyleSheet.absoluteFill,
    backgroundColor: darkColors.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  hidden: { opacity: 0 },
  frame: {
    width: "100%",
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: darkColors.bg,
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
    backgroundColor: darkColors.bg,
    gap: space[2],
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
  iconButton: {
    width: MIN_HIT_TARGET,
    height: MIN_HIT_TARGET,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radius.full,
  },
  buttonGroup: { flexDirection: "row", alignItems: "center" },
  timecode: { alignItems: "center", flexGrow: 1 },
  totalTime: { fontSize: fontSize.xs },
  timeRow: { width: "100%", flexDirection: "row", flexWrap: "wrap", gap: space[1] },
  stepIcon: { flexDirection: "row", alignItems: "center", gap: 2 },
  reversed: { transform: [{ rotate: "180deg" }] },
  stepArrow: {
    borderLeftWidth: 9,
    borderLeftColor: darkColors.text,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderTopColor: "transparent",
    borderBottomColor: "transparent",
  },
  stepBar: { width: 2, height: 14, backgroundColor: darkColors.text, borderRadius: 1 },
  selectedIcon: { backgroundColor: darkColors.elevated },
  safeIcon: {
    width: 15,
    height: 21,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: darkColors.text,
  },
  safeInset: { width: 8, height: 11, borderWidth: 1, borderStyle: "dashed", borderColor: darkColors.text },
  playButton: {
    width: MIN_HIT_TARGET,
    height: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  playIcon: {
    width: 0,
    height: 0,
    borderLeftWidth: 15,
    borderLeftColor: darkColors.text,
    borderTopWidth: 9,
    borderBottomWidth: 9,
    borderTopColor: "transparent",
    borderBottomColor: "transparent",
  },
  pauseIcon: { flexDirection: "row", gap: 4 },
  pauseBar: { width: 5, height: 18, borderRadius: 1, backgroundColor: darkColors.text },
  transportTime: {
    flexGrow: 1,
    color: darkColors.text,
    fontSize: fontSize.sm,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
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
