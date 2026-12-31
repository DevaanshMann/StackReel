import { frameToUs, usToFrame } from "@stackreel/core";
import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { ClipPreview, errorMessage, tryPreviewSource } from "./ClipPreview";
import { EditorInspector } from "./EditorInspector";
import { textStyles } from "./Screen";
import { exportCanvases } from "./clip-source";
import type { FootageShot } from "./footage-reel";
import { footageSpeeds, footageTimeline, remapPlaybackOffset } from "./footage-timing";
import type { FootageSpeed, FootageTransition } from "./footage-timing";
import { createFootagePlaybackPreview } from "./template-drafts";
import type { TemplateDraftEdits } from "./template-drafts";
import { trimBoundaryPreviewUs } from "./trim-filmstrip";

const transitions = ["cut", "crossfade", "slide"] as const;
const directions = ["left", "right", "up", "down"] as const;
const durations = [6, 12, 18, 30];

function titleCase(label: string) {
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function FootagePlaybackEditor({
  kind,
  draft,
  slotId,
  cueUs,
  onApply,
  onCancel,
}: {
  kind: "speed" | "transition";
  draft: TemplateDraftEdits;
  slotId: string;
  cueUs: number;
  onApply: (shots: FootageShot[]) => void;
  onCancel: () => void;
}) {
  const { height } = useWindowDimensions();
  const canvas = exportCanvases[draft.exportResolution ?? 720];
  const { fps } = canvas;
  const index = draft.footageShots?.findIndex((shot) => shot.id === slotId) ?? -1;
  const original = draft.footageShots?.[index];
  const [speed, setSpeed] = useState<FootageSpeed>(original?.speed ?? 1);
  const [type, setType] = useState<(typeof transitions)[number]>(original?.transition?.type ?? "cut");
  const [direction, setDirection] = useState<NonNullable<FootageTransition["direction"]>>(
    original?.transition?.direction ?? "left",
  );
  const [frames, setFrames] = useState(original?.transition?.frames ?? 12);
  const [error, setError] = useState<string | null>(null);
  const speedEdit = kind === "speed";
  const id = `footage-${kind}`;
  const shots = useMemo(
    () =>
      (draft.footageShots ?? []).map((shot) => {
        if (shot.id !== slotId) return shot;
        const next = { ...shot };
        if (speedEdit) {
          if (speed === 1) delete next.speed;
          else next.speed = speed;
        } else if (type === "cut") delete next.transition;
        else next.transition = type === "slide" ? { type, frames, direction } : { type, frames };
        return next;
      }),
    [draft.footageShots, slotId, speedEdit, speed, type, frames, direction],
  );
  const preview = useMemo(
    () => tryPreviewSource(() => createFootagePlaybackPreview(draft, shots), "Couldn’t preview the reel."),
    [draft, shots],
  );
  const before = footageTimeline(draft.footageShots ?? [])[index];
  const timeline = footageTimeline(shots);
  const span = timeline[index];
  const valid = before && span && (speedEdit || index > 0);
  const noOverlap = !speedEdit && type !== "cut" && !span?.transitionFrames;
  const clip = `Clip ${index + 1}`;
  const seconds = (length: number) => `${Number((length / fps).toFixed(2))} s`;

  function audition() {
    if (!before || !span) return;
    // Keep the source picture under the playhead when its playback time changes.
    const local = usToFrame(Math.max(0, cueUs), fps) - before.startFrame;
    const retimed = remapPlaybackOffset(before, span, local, 0);
    const still = speedEdit
      ? Math.min(span.visibleEndFrame - 1, span.startFrame + retimed)
      : span.startFrame + Math.floor(span.transitionFrames / 2);
    // Show the blend paused, but let Play start on the outgoing shot.
    const from = speedEdit
      ? Math.max(span.startFrame, still - fps / 2)
      : Math.max(timeline[index - 1]?.startFrame ?? 0, span.startFrame - fps / 2);
    return { stillUs: trimBoundaryPreviewUs(0, "startFrame", still, fps), playFromUs: frameToUs(from, fps) };
  }

  function apply() {
    if (!valid || !preview.source || noOverlap) return;
    try {
      onApply(shots);
    } catch (cause) {
      setError(errorMessage(`Couldn’t apply the ${kind}.`, cause));
    }
  }

  function option(key: string | number, label: string, selected: boolean, select: () => void, spoken = label) {
    return (
      <Pressable
        key={key}
        testID={`${id}-${key}`}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityState={{ selected }}
        onPress={() => {
          setError(null);
          select();
        }}
        style={({ pressed }) => [
          styles.option,
          speedEdit && styles.speedOption,
          selected && styles.selected,
          pressed && styles.pressed,
        ]}
      >
        <Text style={[styles.label, selected && styles.selectedLabel]}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <EditorInspector
      title={speedEdit ? "Speed" : "Transition"}
      subject={speedEdit ? clip : `Clip ${index} → ${clip}`}
      applyLabel={`Apply ${kind}`}
      applyTestID={`${id}-apply`}
      cancelTestID={`${id}-cancel`}
      onCancel={onCancel}
      onApply={apply}
      applyDisabled={!valid || !preview.source || noOverlap}
      error={!valid ? "This clip is unavailable." : (error ?? preview.error)}
      preview={
        valid && preview.source ? (
          <ClipPreview
            key={preview.source}
            source={preview.source}
            canvas={canvas}
            suspended={false}
            trimOut={audition()}
            viewport={{
              maxWidth: Math.min(240, (height * (speedEdit ? 0.43 : 0.36) * canvas.width) / canvas.height),
              props: { testID: `${id}-preview` },
              videoStyle: StyleSheet.absoluteFill,
              waitForCue: true,
            }}
          />
        ) : null
      }
    >
      {valid &&
        (speedEdit ? (
          <>
            <Text style={styles.summary} accessibilityLiveRegion="polite" testID={`${id}-summary`}>
              {clip} · {seconds(span.endFrame - span.startFrame)} at {speed}×
            </Text>
            <View style={styles.row}>
              {footageSpeeds.map((rate) =>
                option(
                  rate,
                  `${rate}×`,
                  speed === rate,
                  () => setSpeed(rate),
                  rate === 1 ? "Normal speed" : `${rate} times speed`,
                ),
              )}
            </View>
            <Text style={textStyles.muted}>1× restores normal speed. The clip’s audio changes speed with it.</Text>
          </>
        ) : (
          <>
            <View style={styles.row}>
              {transitions.map((effect) =>
                option(
                  effect,
                  titleCase(effect),
                  type === effect,
                  () => setType(effect),
                  effect === "cut" ? "Cut, no transition" : titleCase(effect),
                ),
              )}
            </View>
            {type === "slide" && (
              <>
                <Text style={styles.summary} accessibilityRole="header">
                  Direction
                </Text>
                <View style={styles.row}>
                  {directions.map((value) =>
                    option(value, titleCase(value), direction === value, () => setDirection(value), `Slide ${value}`),
                  )}
                </View>
              </>
            )}
            {type !== "cut" && (
              <>
                <Text style={styles.summary} accessibilityRole="header">
                  Duration
                </Text>
                <View style={styles.row}>
                  {durations.map((length) =>
                    option(
                      length,
                      seconds(length),
                      frames === length,
                      () => setFrames(length),
                      `${length} frames, ${seconds(length)}`,
                    ),
                  )}
                </View>
              </>
            )}
            <Text style={textStyles.muted} accessibilityLiveRegion="polite" testID={`${id}-summary`}>
              {type === "cut"
                ? `${clip} starts immediately, with no overlap.`
                : noOverlap
                  ? "These clips are too short to overlap. Choose Cut or lengthen the clips."
                  : span.transitionFrames < frames
                    ? `Limited to ${span.transitionFrames} ${span.transitionFrames === 1 ? "frame" : "frames"} (${seconds(span.transitionFrames)}) by the adjacent clips.`
                    : `${span.transitionFrames} frames of overlap · ${seconds(span.transitionFrames)}`}
            </Text>
          </>
        ))}
    </EditorInspector>
  );
}

const styles = StyleSheet.create({
  summary: { color: darkColors.text, fontSize: fontSize.md, fontWeight: "600", fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", gap: space[1], flexWrap: "wrap" },
  speedOption: { flexBasis: "28%" },
  option: {
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: space[2],
    paddingVertical: space[1],
    backgroundColor: darkColors.elevated,
    borderRadius: radius.md,
  },
  selected: { backgroundColor: darkColors.accent },
  label: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600", fontVariant: ["tabular-nums"] },
  selectedLabel: { color: darkColors.onAccent },
  pressed: { opacity: 0.65 },
});
