import Slider from "@react-native-community/slider";
import { frameToUs, US_PER_SECOND } from "@stackreel/core";
import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useMemo, useRef, useState } from "react";
import { Modal, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { errorMessage } from "./ClipPreview";
import { Action, Screen, textStyles } from "./Screen";
import { TrimFilmstrip } from "./TrimFilmstrip";
import { TrimPreview } from "./TrimPreview";
import { canvas, createClipSource, createTrimmedClipSource } from "./clip-source";
import { getTemplateTrimWindow } from "./template-editor";
import type { TemplateClip, TemplateVideoSlot } from "./template-editor";
import { trimBoundaryPreviewUs } from "./trim-filmstrip";

export function trimTimeLabel(microseconds: number) {
  return `${(microseconds / US_PER_SECOND).toFixed(2)} s`;
}

export function TemplateTrim({
  slot,
  clip,
  previewGainDb,
  onApply,
  onCancel,
}: {
  slot: TemplateVideoSlot;
  clip: TemplateClip;
  previewGainDb: number;
  onApply: (startFrame: number) => void;
  onCancel: () => void;
}) {
  const window = useMemo(() => getTemplateTrimWindow(slot, clip), [slot, clip]);
  const [startFrame, setStartFrame] = useState(window.startFrame);
  const [dragFrame, setDragFrame] = useState<number | null>(null);
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const sliding = useRef<"strip" | "slider" | null>(null);
  const { fontScale, width, height } = useWindowDimensions();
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
  const previewSource = useMemo(
    () =>
      createTrimmedClipSource(
        clip.uri,
        media,
        { startFrame, endFrame: startFrame + window.durationFrames },
        "contain",
        undefined,
        previewGainDb,
      ),
    [clip.uri, media, startFrame, window.durationFrames, previewGainDb],
  );
  const monitorSource = useMemo(
    () => (canAdjust ? createClipSource(clip.uri, media, canvas, "contain", previewGainDb) : null),
    [canAdjust, clip.uri, media, previewGainDb],
  );
  const monitorTimeUs =
    dragFrame === null ? null : trimBoundaryPreviewUs(window.firstFrame, "startFrame", dragFrame, canvas.fps);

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

  const actions = (
    <View style={styles.actions}>
      <Action label="Cancel" testID={`trim-cancel-${slot.id}`} onPress={onCancel} />
      <Action
        label="Apply trim"
        testID={`trim-apply-${slot.id}`}
        onPress={apply}
        disabled={dragFrame !== null}
        primary
      />
    </View>
  );
  const scrollActions = height < 480 && fontScale > 1.5;
  const stackedControls = width < 280 * fontScale;
  const readoutWidth = 100 * Math.max(1, fontScale);

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <Screen title={null} scrollEnabled={dragFrame === null} footer={!scrollActions && actions}>
        <View>
          <Text accessibilityRole="header" style={textStyles.heading}>
            Trim {slot.label}
          </Text>
          <Text numberOfLines={2} style={textStyles.muted}>
            {clip.name}
          </Text>
        </View>
        <TrimPreview
          canvas={canvas}
          source={previewSource}
          playbackRevision={playbackRevision}
          monitorSource={monitorSource}
          monitorTimeUs={monitorTimeUs}
          testID={`trim-preview-${slot.id}`}
        />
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
            <View
              accessible
              accessibilityLabel={`Out, ${endTime}`}
              style={[styles.readout, { flexBasis: readoutWidth }]}
            >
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
              onPress={() => setStartFrame((frame) => Math.max(window.firstFrame, frame - 1))}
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
                sliding.current = "slider";
                setDragFrame(frameForOffset(offset));
              }}
              onValueChange={(offset) => {
                const frame = frameForOffset(offset);
                if (sliding.current === "slider") setDragFrame(frame);
                else if (sliding.current === null) setStartFrame(frame);
              }}
              onSlidingComplete={(offset) => finishDrag(frameForOffset(offset))}
            />
            <Action
              label="+1f"
              accessibilityLabel="Move trim one frame later"
              testID={`trim-later-${slot.id}`}
              disabled={dragFrame !== null || startFrame >= window.lastStartFrame}
              onPress={() => setStartFrame((frame) => Math.min(window.lastStartFrame, frame + 1))}
            />
          </View>
          {!canAdjust && <Text style={textStyles.muted}>This video has no room to move the trim window.</Text>}
        </View>
        {error && (
          <Text accessibilityRole="alert" style={textStyles.error}>
            {error}
          </Text>
        )}
        {scrollActions && actions}
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  adjustment: { gap: space[2], padding: space[3], backgroundColor: darkColors.surface, borderRadius: radius.xl },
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
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space[2],
    paddingHorizontal: space[5],
    paddingVertical: space[2],
  },
});
