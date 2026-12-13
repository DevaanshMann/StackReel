import Slider from "@react-native-community/slider";
import { frameToUs, US_PER_SECOND } from "@stackreel/core";
import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useMemo, useRef, useState } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { errorMessage, tryPreviewSource } from "./ClipPreview";
import type { ClipPreviewRef } from "./ClipPreview";
import { getReframePreviewCueUs } from "./reframe-preview";
import { EditorInspector } from "./EditorInspector";
import { Action, textStyles } from "./Screen";
import { TrimFilmstrip } from "./TrimFilmstrip";
import { TrimPreview } from "./TrimPreview";
import { createShotMonitor, trimPlayheadFrame } from "./template-shot-preview";
import { getTemplateTrimWindow } from "./template-editor";
import type { MobileTemplate, TemplateClip, TemplateVideoSlot } from "./template-editor";

export function trimTimeLabel(microseconds: number) {
  return `${(microseconds / US_PER_SECOND).toFixed(2)} s`;
}

export function TemplateTrim({
  slot,
  template,
  clip,
  previewGainDb,
  initialPositionUs,
  reelCueUs,
  createPreview,
  onApply,
  onCancel,
}: {
  slot: TemplateVideoSlot;
  template: MobileTemplate;
  clip: TemplateClip;
  previewGainDb: number;
  initialPositionUs?: number | undefined;
  reelCueUs?: number | undefined;
  createPreview?: (startFrame: number) => string | null;
  onApply: (startFrame: number) => void;
  onCancel: () => void;
}) {
  const { canvas } = template;
  const window = useMemo(() => getTemplateTrimWindow(slot, clip), [slot, clip]);
  const [startFrame, setStartFrame] = useState(window.startFrame);
  const [dragFrame, setDragFrame] = useState<number | null>(null);
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inspected = useRef<ClipPreviewRef>(null);
  const [inspectedTimeUs, setInspectedTimeUs] = useState<number>();
  const sliding = useRef<"strip" | "slider" | null>(null);
  const { fontScale, width } = useWindowDimensions();
  const lastOffset = window.lastStartFrame - window.firstFrame;
  const canAdjust = lastOffset > 0;
  const selectedFrame = dragFrame ?? startFrame;
  const startTime = trimTimeLabel(frameToUs(selectedFrame, canvas.fps));
  const endTime = trimTimeLabel(frameToUs(selectedFrame + window.durationFrames, canvas.fps));
  const duration = trimTimeLabel(frameToUs(window.durationFrames, canvas.fps));

  const media = useMemo(
    () => ({
      width: clip.width,
      height: clip.height,
      startUs: clip.sourceStartUs,
      durationUs: clip.sourceEndUs - clip.sourceStartUs,
    }),
    [clip],
  );
  const reel = useMemo(
    () => tryPreviewSource(() => createPreview?.(startFrame) ?? null, "Couldn’t preview this trim on the reel."),
    [createPreview, startFrame],
  );
  const inspectedCueUs = inspectedTimeUs ?? (reel.source ? reelCueUs : initialPositionUs) ?? 0;
  const sourceCueUs = useMemo(
    () =>
      reel.source
        ? getReframePreviewCueUs(reel.source, slot.id, inspectedCueUs, frameToUs(startFrame, canvas.fps))
        : inspectedCueUs,
    [reel.source, slot.id, inspectedCueUs, startFrame, canvas.fps],
  );
  const monitorSource = useMemo(
    () =>
      canAdjust ? createShotMonitor(template, slot.id, clip, media, previewGainDb, reel.source, inspectedCueUs) : null,
    [canAdjust, template, slot.id, clip, media, previewGainDb, reel.source, inspectedCueUs],
  );
  const previewSource = useMemo(() => {
    if (reel.source) return reel.source;
    const startUs = frameToUs(startFrame, canvas.fps);
    const endUs = frameToUs(startFrame + window.durationFrames, canvas.fps);
    return createShotMonitor(
      template,
      slot.id,
      clip,
      { ...media, startUs, durationUs: endUs - startUs },
      previewGainDb,
      null,
      reelCueUs ?? 0,
    );
  }, [
    reel.source,
    template,
    slot.id,
    clip,
    startFrame,
    window.durationFrames,
    canvas.fps,
    media,
    previewGainDb,
    reelCueUs,
  ]);
  const playheadFrame = trimPlayheadFrame(selectedFrame, window.durationFrames, sourceCueUs, canvas.fps);
  const drag =
    dragFrame === null
      ? null
      : {
          boundary: "startFrame" as const,
          frame: playheadFrame,
          label: "Playhead frame",
        };

  function captureInspectedTime() {
    if (sliding.current || !inspected.current) return;
    setInspectedTimeUs(inspected.current.positionUs());
    inspected.current.pause();
  }

  function nudge(frame: number) {
    captureInspectedTime();
    setStartFrame(frame);
  }

  function frameForOffset(offset: number) {
    return window.firstFrame + Math.min(lastOffset, Math.max(0, Math.round(offset)));
  }

  function finishDrag(frame: number | null) {
    sliding.current = null;
    if (frame === startFrame) setPlaybackRevision((revision) => revision + 1);
    else if (frame !== null) setStartFrame(frame);
    setDragFrame(null);
  }

  function apply() {
    if (sliding.current) return;
    try {
      onApply(startFrame);
    } catch (cause) {
      setError(errorMessage("Couldn’t apply the trim.", cause));
    }
  }

  const stackedControls = width < 280 * fontScale;
  const readoutWidth = 100 * Math.max(1, fontScale);

  return (
    <EditorInspector
      title={`Trim · ${slot.label}`}
      subject={clip.name}
      applyTestID={`trim-apply-${slot.id}`}
      cancelTestID={`trim-cancel-${slot.id}`}
      applyLabel="Apply trim"
      onApply={apply}
      onCancel={onCancel}
      applyDisabled={dragFrame !== null}
      scrollEnabled={dragFrame === null}
      error={error ?? reel.error}
      preview={
        <TrimPreview
          canvas={canvas}
          source={previewSource}
          initialPositionUs={inspectedCueUs}
          previewRef={inspected}
          playbackRevision={playbackRevision}
          monitorSource={monitorSource}
          standbyFrame={playheadFrame}
          sourceStartFrame={window.firstFrame}
          drag={drag}
          testID={`trim-preview-${slot.id}`}
        />
      }
    >
      <View style={styles.adjustment}>
        <View style={styles.summary}>
          <Text style={styles.sectionTitle}>Fixed window</Text>
          <Text style={styles.duration}>{duration}</Text>
        </View>
        <TrimFilmstrip
          key={JSON.stringify([clip.uri, window.firstFrame, window.sourceEndFrame])}
          slotId={slot.id}
          uri={clip.uri}
          bounds={window}
          selectedFrame={selectedFrame}
          disabled={sliding.current === "slider"}
          onDrag={(frame) => {
            captureInspectedTime();
            sliding.current = "strip";
            setDragFrame(frame);
          }}
          onRelease={finishDrag}
        />
        <View style={styles.times}>
          <View
            accessible
            accessibilityLabel={`In, ${startTime}`}
            style={[styles.readout, { flexBasis: readoutWidth }]}
          >
            <Text style={textStyles.muted}>In</Text>
            <Text style={styles.time}>{startTime}</Text>
          </View>
          <View accessible accessibilityLabel={`Out, ${endTime}`} style={[styles.readout, { flexBasis: readoutWidth }]}>
            <Text style={textStyles.muted}>Out</Text>
            <Text style={styles.time}>{endTime}</Text>
          </View>
        </View>
        <View style={[styles.controls, stackedControls && styles.stacked]}>
          <Action
            label="−1f"
            accessibilityLabel="Move trim one frame earlier"
            testID={`trim-earlier-${slot.id}`}
            disabled={dragFrame !== null || startFrame <= window.firstFrame}
            onPress={() => nudge(Math.max(window.firstFrame, startFrame - 1))}
          />
          <Slider
            testID={`trim-start-${slot.id}`}
            accessibilityRole="adjustable"
            accessibilityLabel={`Trim start for ${slot.label}`}
            accessibilityValue={{ text: `In ${startTime}, out ${endTime}` }}
            disabled={!canAdjust || sliding.current === "strip"}
            maximumValue={Math.max(1, lastOffset)}
            value={(sliding.current === "strip" ? selectedFrame : startFrame) - window.firstFrame}
            // The slider allocates one marker per step even with markers hidden.
            // On long clips, snap its continuous values in frameForOffset instead.
            step={lastOffset > 1000 ? 0 : 1}
            minimumTrackTintColor={darkColors.accent}
            maximumTrackTintColor={darkColors.border}
            thumbTintColor={darkColors.text}
            style={[styles.slider, stackedControls && styles.stackedSlider]}
            tapToSeek={canAdjust}
            onSlidingStart={(offset) => {
              captureInspectedTime();
              sliding.current = "slider";
              setDragFrame(frameForOffset(offset));
            }}
            onValueChange={(offset) => {
              const frame = frameForOffset(offset);
              if (sliding.current === "slider") setDragFrame(frame);
              else if (sliding.current === null) nudge(frame);
            }}
            onSlidingComplete={(offset) => finishDrag(frameForOffset(offset))}
          />
          <Action
            label="+1f"
            accessibilityLabel="Move trim one frame later"
            testID={`trim-later-${slot.id}`}
            disabled={dragFrame !== null || startFrame >= window.lastStartFrame}
            onPress={() => nudge(Math.min(window.lastStartFrame, startFrame + 1))}
          />
        </View>
        {!canAdjust && <Text style={textStyles.muted}>This video has no room to move the trim window.</Text>}
      </View>
    </EditorInspector>
  );
}

const styles = StyleSheet.create({
  adjustment: { gap: space[2] },
  summary: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "baseline",
    columnGap: space[2],
  },
  sectionTitle: { ...textStyles.body, fontWeight: "600" },
  duration: { ...textStyles.body, fontVariant: ["tabular-nums"] },
  times: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  readout: {
    flexGrow: 1,
    flexShrink: 1,
    maxWidth: "100%",
    backgroundColor: darkColors.elevated,
    borderRadius: radius.md,
    paddingHorizontal: space[2],
    paddingVertical: space[1],
  },
  time: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "600", fontVariant: ["tabular-nums"] },
  controls: { flexDirection: "row", alignItems: "center", gap: space[2] },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  slider: { flex: 1, height: MIN_HIT_TARGET },
  stackedSlider: { flex: 0 },
});
