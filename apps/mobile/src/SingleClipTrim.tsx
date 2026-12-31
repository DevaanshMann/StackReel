import { frameToUs } from "@stackreel/core";
import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { ClipPreviewRef } from "./ClipPreview";
import { errorMessage } from "./ClipPreview";
import { EditorInspector } from "./EditorInspector";
import { textStyles } from "./Screen";
import { SingleClipFilmstrip } from "./SingleClipFilmstrip";
import { trimTimeLabel } from "./TemplateTrim";
import { TrimPreview } from "./TrimPreview";
import { cutBounds } from "./clip-cuts";
import { canvas, getClipFrameRange } from "./clip-source";
import type { ClipFrameRange } from "./clip-source";
import { createSingleClipSource } from "./single-clip-draft";
import type { SingleClip } from "./single-clip-draft";
import { remapTrimmedPlayhead, trimOutAudition } from "./trim-filmstrip";

const boundaries = ["startFrame", "endFrame"] as const;
type Boundary = (typeof boundaries)[number];

function timeAtFrame(frame: number) {
  return trimTimeLabel(frameToUs(frame, canvas.fps));
}

export function SingleClipTrim({
  clip,
  initialPositionUs,
  timelineStartUs = 0,
  createPreview,
  onApply,
  onCancel,
}: {
  clip: Omit<SingleClip, "source" | "draftId" | "exportResolution">;
  createPreview?: (selection: ClipFrameRange) => string;
  initialPositionUs?: number | undefined;
  timelineStartUs?: number;
  onApply: (selection: ClipFrameRange) => void;
  onCancel: () => void;
}) {
  const bounds = useMemo(() => cutBounds(getClipFrameRange(clip.media), clip.cuts), [clip.media, clip.cuts]);
  const [selection, setSelection] = useState(clip.selection);
  const current = useRef(clip.selection);
  const [drag, setDrag] = useState<{ boundary: Boundary; frame: number } | null>(null);
  const sliding = useRef(false);
  const preview = useRef<ClipPreviewRef>(null);
  const [cueUs, setCueUs] = useState(initialPositionUs ?? 0);
  const [previewEnd, setPreviewEnd] = useState(false);
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const { fontScale } = useWindowDimensions();
  const shown = drag ? { ...selection, [drag.boundary]: drag.frame } : selection;
  const hiddenCount = clip.captions?.filter(
    (cue) => cue.endFrame <= shown.startFrame || cue.startFrame >= shown.endFrame,
  ).length;
  const makeSource = useMemo(
    () => createPreview ?? ((range: ClipFrameRange) => createSingleClipSource({ ...clip, selection: range })),
    [clip, createPreview],
  );
  const previewSource = useMemo(() => makeSource(selection), [makeSource, selection]);
  const monitorSource = useMemo(
    () => (bounds.endFrame - bounds.startFrame > 1 ? makeSource(bounds) : null),
    [makeSource, bounds],
  );

  function select(next: ClipFrameRange, handle?: Boundary) {
    setCueUs(
      handle
        ? 0
        : remapTrimmedPlayhead(
            Math.max(0, (preview.current?.positionUs() ?? timelineStartUs + cueUs) - timelineStartUs),
            current.current,
            next,
            canvas.fps,
          ),
    );
    setPreviewEnd(handle === "endFrame");
    current.current = next;
    setSelection(next);
  }

  function limits(boundary: Boundary, range: ClipFrameRange) {
    return boundary === "startFrame"
      ? { min: bounds.startFrame, max: range.endFrame - 1 }
      : { min: range.startFrame + 1, max: bounds.endFrame };
  }

  function setBoundary(boundary: Boundary, frame: number, releasedHandle?: Boundary) {
    const range = current.current;
    const { min, max } = limits(boundary, range);
    const next = Math.max(min, Math.min(frame, max));
    if (next !== range[boundary]) select({ ...range, [boundary]: next }, releasedHandle);
  }

  const resetDisabled =
    drag !== null || (selection.startFrame === bounds.startFrame && selection.endFrame === bounds.endFrame);

  function apply() {
    if (sliding.current) return;
    try {
      onApply(current.current);
    } catch (cause) {
      setError(errorMessage("Couldn’t apply the trim.", cause));
    }
  }

  return (
    <EditorInspector
      title="Trim clip"
      subject={clip.name}
      applyLabel="Apply trim"
      applyTestID="single-trim-apply"
      cancelTestID="single-trim-cancel"
      onApply={apply}
      onCancel={onCancel}
      applyDisabled={drag !== null}
      scrollEnabled={drag === null}
      error={error}
      preview={
        <TrimPreview
          canvas={canvas}
          source={previewSource}
          playbackRevision={playbackRevision}
          previewRef={preview}
          initialPositionUs={timelineStartUs + cueUs}
          monitorOffsetUs={timelineStartUs}
          monitorSource={monitorSource}
          sourceStartFrame={bounds.startFrame}
          drag={drag}
          trimOut={previewEnd ? trimOutAudition(selection, canvas.fps, timelineStartUs) : undefined}
          testID="single-trim-preview"
        />
      }
    >
      <View style={styles.editor}>
        <View style={styles.summary}>
          <Text style={styles.duration} testID="single-trim-duration">
            Duration {timeAtFrame(shown.endFrame - shown.startFrame)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset trim"
            testID="single-trim-reset"
            disabled={resetDisabled}
            accessibilityState={{ disabled: resetDisabled }}
            onPress={() => select(bounds)}
            style={({ pressed }) => [styles.reset, (resetDisabled || pressed) && styles.dimmed]}
          >
            <Text style={styles.resetLabel}>Reset trim</Text>
          </Pressable>
        </View>
        {!!hiddenCount && (
          <Text style={textStyles.muted}>
            {hiddenCount} {hiddenCount === 1 ? "caption hidden" : "captions hidden"}. Extend the trim to bring{" "}
            {hiddenCount === 1 ? "it" : "them"} back.
          </Text>
        )}
        <SingleClipFilmstrip
          uri={clip.uri}
          cuts={clip.cuts}
          bounds={bounds}
          selection={shown}
          activeBoundary={drag?.boundary}
          onDrag={(boundary, frame) => {
            sliding.current = true;
            setDrag({ boundary, frame });
          }}
          onRelease={(boundary, frame) => {
            if (frame !== null) {
              if (frame === current.current[boundary]) {
                // Returning to the original cut should still park on the handle the editor released.
                setCueUs(0);
                setPreviewEnd(boundary === "endFrame");
                setPlaybackRevision((revision) => revision + 1);
              } else setBoundary(boundary, frame, boundary);
            }
            sliding.current = false;
            setDrag(null);
          }}
        />
        <View style={styles.precision}>
          {boundaries.map((boundary) => {
            const isStart = boundary === "startFrame";
            const id = isStart ? "start" : "end";
            const frame = shown[boundary];
            const { min, max } = limits(boundary, selection);
            const disabled = drag !== null || min === max;
            function nudge(delta: number) {
              if (!sliding.current) setBoundary(boundary, current.current[boundary] + delta);
            }
            return (
              <View
                key={boundary}
                style={[
                  styles.endpoint,
                  { flexBasis: 130 * Math.max(1, fontScale) },
                  drag?.boundary === boundary && styles.activeEndpoint,
                ]}
              >
                <View
                  accessible
                  testID={`single-trim-${id}-adjustable`}
                  accessibilityRole="adjustable"
                  accessibilityLabel={`Trim ${id}`}
                  accessibilityValue={{ min, max, now: frame, text: timeAtFrame(frame) }}
                  accessibilityState={{ disabled }}
                  accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                  onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                    if (disabled) return;
                    if (actionName === "increment") nudge(1);
                    if (actionName === "decrement") nudge(-1);
                  }}
                  style={styles.readout}
                >
                  <Text style={styles.boundary}>{isStart ? "In" : "Out"}</Text>
                  <Text style={styles.time} testID={`single-trim-${id}-time`}>
                    {timeAtFrame(frame)}
                  </Text>
                </View>
                <View style={styles.stepper}>
                  {([-1, 1] as const).map((delta) => {
                    const direction = delta < 0 ? "earlier" : "later";
                    const atLimit = delta < 0 ? frame <= min : frame >= max;
                    return (
                      <Pressable
                        key={direction}
                        accessibilityRole="button"
                        accessibilityLabel={`Move trim ${id} one frame ${direction}`}
                        accessibilityState={{ disabled: drag !== null || atLimit }}
                        testID={`single-trim-${id}-${direction}`}
                        disabled={drag !== null || atLimit}
                        onPress={() => nudge(delta)}
                        style={({ pressed }) => [styles.step, pressed && styles.pressed]}
                      >
                        <Text style={[styles.stepLabel, (drag !== null || atLimit) && styles.dimmed]}>
                          {delta < 0 ? "−1f" : "+1f"}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </EditorInspector>
  );
}

const styles = StyleSheet.create({
  editor: {
    gap: space[2],
  },
  summary: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space[2],
  },
  duration: { ...textStyles.body, fontWeight: "600", fontVariant: ["tabular-nums"] },
  reset: { minHeight: MIN_HIT_TARGET, justifyContent: "center", paddingHorizontal: space[1] },
  resetLabel: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600" },
  precision: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  endpoint: {
    flexGrow: 1,
    flexShrink: 1,
    maxWidth: "100%",
    borderColor: darkColors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  readout: {
    minHeight: MIN_HIT_TARGET,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space[1],
    paddingHorizontal: space[2],
  },
  activeEndpoint: { borderColor: darkColors.accent },
  boundary: textStyles.muted,
  time: { ...textStyles.body, fontWeight: "600", fontVariant: ["tabular-nums"] },
  stepper: { flexDirection: "row", gap: StyleSheet.hairlineWidth, backgroundColor: darkColors.border },
  step: {
    flex: 1,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: darkColors.elevated,
  },
  stepLabel: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600" },
  pressed: { backgroundColor: darkColors.border },
  dimmed: { opacity: 0.5 },
});
