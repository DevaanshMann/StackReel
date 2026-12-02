import Slider from "@react-native-community/slider";
import { darkColors, space } from "@stackreel/ui";
import { useMemo, useRef, useState } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { ClipPreview, errorMessage, tryPreviewSource } from "./ClipPreview";
import type { ClipPreviewRef } from "./ClipPreview";
import { EditorInspector } from "./EditorInspector";
import { Action, textStyles } from "./Screen";
import { createShotMonitor } from "./template-shot-preview";
import { getTemplateGainDb } from "./template-editor";
import type { MobileTemplate, TemplateClip, TemplateVideoSlot } from "./template-editor";

export function TemplateVolume({
  slot,
  template,
  clip,
  canvas,
  templateGainDb,
  initialPositionUs,
  reelCueUs,
  createPreview,
  onApply,
  onCancel,
}: {
  slot: TemplateVideoSlot;
  template: MobileTemplate;
  clip: TemplateClip;
  canvas: MobileTemplate["canvas"];
  templateGainDb: number | undefined;
  initialPositionUs?: number | undefined;
  reelCueUs?: number | undefined;
  createPreview?: (percent: number) => string | null;
  onApply: (percent: number) => void;
  onCancel: () => void;
}) {
  function createClipPreview(volumePercent: number) {
    const { width, height, trimInUs, trimOutUs } = clip;
    return createShotMonitor(
      template,
      slot.id,
      clip,
      { width, height, startUs: trimInUs, durationUs: trimOutUs - trimInUs },
      getTemplateGainDb(volumePercent, templateGainDb),
      null,
      reelCueUs ?? 0,
    );
  }

  return (
    <VolumeSheet
      id={slot.id}
      title={`Volume · ${slot.label}`}
      filename={clip.name}
      levelLabel="Original audio"
      accessibilitySubject={`original audio for ${slot.label}`}
      sliderLabel={`Original audio volume for ${slot.label}`}
      initialVolume={clip.volumePercent ?? 100}
      canvas={canvas}
      createPreview={createClipPreview}
      createReelPreview={createPreview}
      initialPositionUs={initialPositionUs}
      reelCueUs={reelCueUs}
      onApply={onApply}
      onCancel={onCancel}
    />
  );
}

export function VolumeSheet({
  id,
  title,
  filename,
  levelLabel,
  accessibilitySubject,
  sliderLabel,
  initialVolume,
  canvas,
  createPreview,
  createReelPreview,
  initialPositionUs,
  reelCueUs,
  onApply,
  onCancel,
}: {
  id: string;
  title: string;
  filename: string;
  levelLabel: string;
  accessibilitySubject: string;
  sliderLabel: string;
  initialVolume: number;
  canvas: MobileTemplate["canvas"];
  createPreview: (percent: number) => string | null;
  createReelPreview?: ((percent: number) => string | null) | undefined;
  initialPositionUs?: number | undefined;
  reelCueUs?: number | undefined;
  onApply: (percent: number) => void;
  onCancel: () => void;
}) {
  const [volumePercent, setVolumePercent] = useState(initialVolume);
  const [dragPercent, setDragPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const player = useRef<ClipPreviewRef>(null);
  const [auditionPositionUs, setAuditionPositionUs] = useState<number>();
  const { height } = useWindowDimensions();
  const sliding = useRef(false);
  const currentVolumePercent = useRef(volumePercent);
  const lastAudiblePercent = useRef(volumePercent || 100);
  const visiblePercent = dragPercent ?? volumePercent;
  const muteLabel = visiblePercent === 0 ? "Unmute" : "Mute";

  const preview = useMemo(() => {
    const reel = tryPreviewSource(() => createReelPreview?.(volumePercent) ?? null, "Couldn’t preview the reel mix.");
    if (reel.source) return { ...reel, cueUs: reelCueUs };
    const clip = tryPreviewSource(() => createPreview(volumePercent), "Couldn’t preview the volume.");
    return { ...clip, cueUs: initialPositionUs, error: clip.error ?? reel.error };
  }, [createPreview, createReelPreview, initialPositionUs, reelCueUs, volumePercent]);

  function updateVolume(percent: number) {
    if (currentVolumePercent.current !== percent) setAuditionPositionUs(player.current?.positionUs());
    currentVolumePercent.current = percent;
    if (percent > 0) lastAudiblePercent.current = percent;
    setVolumePercent(percent);
  }

  function apply() {
    if (sliding.current) return;
    try {
      onApply(currentVolumePercent.current);
    } catch (cause) {
      setError(errorMessage("Couldn’t apply the volume.", cause));
    }
  }

  return (
    <EditorInspector
      title={title}
      subject={filename}
      applyTestID={`volume-apply-${id}`}
      cancelTestID={`volume-cancel-${id}`}
      applyLabel="Apply volume"
      onApply={apply}
      onCancel={onCancel}
      applyDisabled={dragPercent !== null}
      error={error ?? preview.error}
      preview={
        preview.source ? (
          <ClipPreview
            ref={player}
            key={preview.source}
            initialPositionUs={auditionPositionUs ?? preview.cueUs ?? 0}
            canvas={canvas}
            source={preview.source}
            suspended={dragPercent !== null}
            viewport={{
              maxWidth: Math.min(280, (height * 0.48 * canvas.width) / canvas.height),
              props: { testID: `volume-preview-${id}` },
              videoStyle: StyleSheet.absoluteFill,
            }}
          />
        ) : (
          <Text style={textStyles.muted}>Add a video to preview the mix.</Text>
        )
      }
    >
      <View style={styles.adjustment}>
        <View style={styles.level} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={textStyles.body}>{levelLabel}</Text>
          <Text style={styles.percent} testID={`volume-percent-${id}`}>
            {visiblePercent}%
          </Text>
        </View>
        <View style={styles.sliderRow}>
          <View
            testID={`volume-adjustable-${id}`}
            style={styles.sliderControl}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={sliderLabel}
            accessibilityValue={{ min: 0, max: 100, now: visiblePercent, text: `${visiblePercent}%` }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (sliding.current) return;
              const percent = currentVolumePercent.current;
              if (actionName === "increment") updateVolume(Math.min(100, percent + 5));
              if (actionName === "decrement") updateVolume(Math.max(0, percent - 5));
            }}
          >
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Slider
                testID={`volume-slider-${id}`}
                accessible={false}
                minimumValue={0}
                maximumValue={100}
                value={volumePercent}
                step={1}
                minimumTrackTintColor={darkColors.accent}
                maximumTrackTintColor={darkColors.border}
                thumbTintColor={darkColors.text}
                style={styles.slider}
                tapToSeek
                onSlidingStart={(percent) => {
                  sliding.current = true;
                  setDragPercent(percent);
                }}
                onValueChange={(percent) => {
                  if (sliding.current) setDragPercent(percent);
                  else updateVolume(percent);
                }}
                onSlidingComplete={(percent) => {
                  sliding.current = false;
                  updateVolume(percent);
                  setDragPercent(null);
                }}
              />
            </View>
          </View>
          <Action
            label={muteLabel}
            accessibilityLabel={`${muteLabel} ${accessibilitySubject}`}
            testID={`volume-mute-${id}`}
            onPress={() => updateVolume(volumePercent === 0 ? lastAudiblePercent.current : 0)}
            disabled={dragPercent !== null}
          />
        </View>
      </View>
    </EditorInspector>
  );
}

const styles = StyleSheet.create({
  adjustment: { gap: space[2] },
  level: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: space[2] },
  percent: { ...textStyles.body, fontVariant: ["tabular-nums"] },
  sliderRow: { flexDirection: "row", alignItems: "center", gap: space[3] },
  sliderControl: { flex: 1 },
  slider: { height: 44 },
});
