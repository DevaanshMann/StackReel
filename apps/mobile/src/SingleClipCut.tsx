import { frameToUs } from "@stackreel/core";
import { darkColors, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useMemo, useState } from "react";
import { AccessibilityInfo, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { errorMessage, tryPreviewSource } from "./ClipPreview";
import { EditorInspector } from "./EditorInspector";
import { Action, textStyles } from "./Screen";
import { SingleClipFilmstrip } from "./SingleClipFilmstrip";
import { trimTimeLabel } from "./TemplateTrim";
import { TrimPreview } from "./TrimPreview";
import { cutClipEdits } from "./clip-cuts";
import { canvas } from "./clip-source";
import type { ClipFrameRange } from "./clip-source";
import { cutAudition, initialCutRange } from "./cut-preview";
import { createSingleClipSource } from "./single-clip-draft";
import type { SingleClip } from "./single-clip-draft";

type Boundary = keyof ClipFrameRange;

function time(frames: number) {
  return trimTimeLabel(frameToUs(frames, canvas.fps));
}

export function SingleClipCut({
  clip,
  initialPositionUs,
  onApply,
  onCancel,
}: {
  clip: SingleClip;
  initialPositionUs: number;
  onApply: (range: ClipFrameRange) => void;
  onCancel: () => void;
}) {
  const bounds = clip.selection;
  const [range, setRange] = useState(() => initialCutRange(bounds, initialPositionUs));
  const [drag, setDrag] = useState<{ boundary: Boundary; frame: number } | null>(null);
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const { fontScale } = useWindowDimensions();
  const shown = drag ? { ...range, [drag.boundary]: drag.frame } : range;
  const removed = shown.endFrame - shown.startFrame;
  const remaining = bounds.endFrame - bounds.startFrame - removed;
  const audition = useMemo(() => cutAudition(bounds, range), [bounds, range]);
  const preview = useMemo(
    () =>
      tryPreviewSource(
        () => (audition ? createSingleClipSource({ ...clip, ...cutClipEdits(clip, range) }) : null),
        "Couldn’t preview this cut.",
      ),
    [clip, range, audition],
  );

  function change(boundary: Boundary, frame: number) {
    setError(null);
    setRange({ ...range, [boundary]: frame });
  }

  function apply() {
    if (drag || !preview.source) return;
    try {
      onApply(range);
    } catch (cause) {
      const message = errorMessage("Couldn’t cut out this section.", cause);
      setError(message);
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  return (
    <EditorInspector
      title="Cut out"
      subject={drag || !preview.source ? "Before cut" : "After cut"}
      applyLabel={`Remove ${time(removed)}`}
      applyTestID="single-cut-apply"
      cancelTestID="single-cut-cancel"
      onApply={apply}
      onCancel={onCancel}
      applyDisabled={!!drag || !preview.source}
      scrollEnabled={!drag}
      error={error ?? preview.error}
      preview={
        <TrimPreview
          canvas={canvas}
          source={preview.source ?? clip.source}
          playbackRevision={playbackRevision}
          trimOut={preview.source ? audition : undefined}
          monitorSource={clip.source}
          sourceStartFrame={0}
          drag={
            drag && {
              boundary: drag.boundary,
              frame: drag.frame - bounds.startFrame,
              label: drag.boundary === "startFrame" ? "First removed frame" : "Last removed frame",
            }
          }
          testID="single-cut-preview"
        />
      }
    >
      <View style={styles.row}>
        <Text style={styles.amount} testID="single-cut-duration">
          Remove {time(removed)}
        </Text>
        <Text style={textStyles.body}>Keep {time(remaining)}</Text>
      </View>
      <Text style={textStyles.muted}>Drag the handles around the section to remove. Play to check the cut.</Text>
      <SingleClipFilmstrip
        removal
        uri={clip.uri}
        cuts={clip.cuts}
        bounds={bounds}
        selection={shown}
        activeBoundary={drag?.boundary}
        onDrag={(boundary, frame) => setDrag({ boundary, frame })}
        onRelease={(boundary, frame) => {
          if (frame === range[boundary]) setPlaybackRevision((revision) => revision + 1);
          else if (frame !== null) change(boundary, frame);
          setDrag(null);
        }}
      />
      {!remaining && (
        <Text style={textStyles.error} accessibilityRole="alert">
          Keep at least one frame in the clip.
        </Text>
      )}
      <View style={styles.row}>
        {(["startFrame", "endFrame"] as const).map((boundary) => {
          const start = boundary === "startFrame";
          const label = start ? "Start" : "End";
          const id = `single-cut-${label.toLowerCase()}`;
          const frame = shown[boundary];
          const min = start ? bounds.startFrame : shown.startFrame + 1;
          const max = start ? shown.endFrame - 1 : bounds.endFrame;
          const stamp = time(frame - bounds.startFrame);
          return (
            <View key={boundary} style={[styles.endpoint, { flexBasis: 140 * fontScale }]}>
              <View
                accessible
                testID={`${id}-adjustable`}
                accessibilityRole="adjustable"
                accessibilityLabel={`Removal ${label.toLowerCase()}`}
                accessibilityHint="Adjust by one second or use the frame buttons."
                accessibilityValue={{
                  min: min - bounds.startFrame,
                  max: max - bounds.startFrame,
                  now: frame - bounds.startFrame,
                  text: stamp,
                }}
                accessibilityState={{ disabled: !!drag || min === max }}
                accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                  if (drag || min === max) return;
                  if (actionName === "increment") change(boundary, Math.min(max, frame + canvas.fps));
                  if (actionName === "decrement") change(boundary, Math.max(min, frame - canvas.fps));
                }}
                style={styles.readout}
              >
                <Text style={textStyles.muted}>{label}</Text>
                <Text style={styles.time} testID={`${id}-time`}>
                  {stamp}
                </Text>
              </View>
              <View style={styles.row}>
                {[-1, 1].map((step) => {
                  const direction = step < 0 ? "earlier" : "later";
                  return (
                    <Action
                      key={direction}
                      testID={`${id}-${direction}`}
                      label={step < 0 ? "−1f" : "+1f"}
                      accessibilityLabel={`Move removal ${label.toLowerCase()} one frame ${direction}`}
                      onPress={() => change(boundary, frame + step)}
                      disabled={!!drag || frame + step < min || frame + step > max}
                    />
                  );
                })}
              </View>
            </View>
          );
        })}
      </View>
    </EditorInspector>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space[2] },
  amount: { ...textStyles.body, color: darkColors.danger, fontWeight: "700", fontVariant: ["tabular-nums"] },
  endpoint: {
    flexGrow: 1,
    flexShrink: 1,
    maxWidth: "100%",
    padding: space[1],
    borderRadius: radius.lg,
    backgroundColor: darkColors.bg,
  },
  readout: {
    minHeight: MIN_HIT_TARGET,
    paddingHorizontal: space[2],
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space[1],
  },
  time: { ...textStyles.body, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
