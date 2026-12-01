import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useEffect, useMemo, useState } from "react";
import { AccessibilityInfo, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { CaptionField } from "./CaptionField";
import { errorMessage, tryPreviewSource } from "./ClipPreview";
import { Action, Screen, textStyles } from "./Screen";
import { ReelTextPreview } from "./TemplateTextPreview";
import { canvas } from "./clip-source";
import { captionLimit, captionParagraph } from "./single-clip-caption";
import type { CaptionPosition } from "./single-clip-caption";
import { createSingleClipSource } from "./single-clip-draft";
import type { SingleClip } from "./single-clip-draft";

const positions = [
  { value: "top", label: "Top" },
  { value: "center", label: "Center" },
  { value: "bottom", label: "Bottom" },
] as const;

export function SingleClipCaptionEditor({
  clip,
  cueUs,
  onApply,
  onCancel,
}: {
  clip: SingleClip;
  cueUs: number;
  onApply: (value: string, position: CaptionPosition) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(clip.caption ?? "");
  const [previewText, setPreviewText] = useState(clip.caption ?? "");
  const [position, setPosition] = useState<CaptionPosition>(clip.captionPosition ?? "bottom");
  const [error, setError] = useState<string | null>(null);
  const { height, fontScale } = useWindowDimensions();
  const text = captionParagraph(value);
  const count = [...text].length;
  const overLimit = count > captionLimit;

  useEffect(() => {
    if (overLimit || text === previewText) return;
    const timer = setTimeout(() => setPreviewText(text), 250);
    return () => clearTimeout(timer);
  }, [text, overLimit, previewText]);

  const preview = useMemo(
    () =>
      tryPreviewSource(
        () => createSingleClipSource({ ...clip, caption: previewText || undefined, captionPosition: position }),
        "Couldn’t preview this caption.",
      ),
    [clip, previewText, position],
  );

  function edit(text: string) {
    setValue(text);
    setError(null);
  }

  function apply() {
    if (overLimit) return;
    try {
      onApply(value, position);
    } catch (cause) {
      const message = errorMessage("Couldn’t save the caption.", cause);
      setError(message);
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  const header = (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        onPress={onCancel}
        testID="single-caption-cancel"
        style={({ pressed }) => [styles.link, pressed && styles.dimmed]}
      >
        <Text style={styles.linkLabel}>Cancel</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.title}>
        {clip.caption ? "Edit caption" : "Add caption"}
      </Text>
      <Action label="Apply caption" testID="single-caption-apply" disabled={overLimit} onPress={apply} primary />
    </View>
  );
  const stage = preview.error ? (
    <Text accessibilityRole="alert" style={textStyles.error}>
      {preview.error}
    </Text>
  ) : (
    <ReelTextPreview canvas={canvas} source={preview.source} cueUs={cueUs} testID="single-caption-preview" />
  );
  const scrollHeader = height < 560 || fontScale > 1.5;

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <Screen
        title={null}
        adjustForKeyboard
        header={
          !scrollHeader && (
            <>
              {header}
              <View style={styles.pinnedStage}>{stage}</View>
            </>
          )
        }
      >
        {scrollHeader && (
          <>
            {header}
            {stage}
          </>
        )}
        <CaptionField
          label="Caption"
          labelAction={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear caption"
              accessibilityState={{ disabled: !value }}
              testID="single-caption-clear"
              disabled={!value}
              onPress={() => edit("")}
              style={({ pressed }) => [styles.link, (pressed || !value) && styles.dimmed]}
            >
              <Text style={styles.linkLabel}>Clear caption</Text>
            </Pressable>
          }
          testID="single-caption-input"
          value={value}
          count={count}
          maxChars={captionLimit}
          overLimit={overLimit}
          onChange={edit}
        />
        {overLimit && <Text style={textStyles.muted}>Preview shows the last valid caption.</Text>}
        <View style={styles.placement}>
          <Text accessibilityRole="header" style={styles.label}>
            Position
          </Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Caption position" style={styles.segments}>
            {positions.map((option) => {
              const selected = position === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{ checked: selected, selected }}
                  testID={`single-caption-position-${option.value}`}
                  onPress={() => {
                    setPosition(option.value);
                    setError(null);
                  }}
                  style={({ pressed }) => [
                    styles.segment,
                    { minWidth: 72 * fontScale },
                    selected && styles.activeSegment,
                    pressed && styles.dimmed,
                  ]}
                >
                  <Text style={[styles.segmentLabel, selected && styles.activeLabel]}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={textStyles.muted}>The caption appears throughout your selected cut.</Text>
        </View>
        {error && (
          <Text accessibilityRole="alert" style={textStyles.error}>
            {error}
          </Text>
        )}
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space[2],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: darkColors.border,
  },
  title: { ...textStyles.heading, fontSize: fontSize.xl, textAlign: "center", flexShrink: 1 },
  link: { minHeight: MIN_HIT_TARGET, minWidth: MIN_HIT_TARGET, justifyContent: "center", paddingHorizontal: space[1] },
  linkLabel: { color: darkColors.accent, fontSize: fontSize.md, fontWeight: "600" },
  dimmed: { opacity: 0.55 },
  pinnedStage: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 440 + 2 * space[5],
    paddingHorizontal: space[5],
    paddingTop: space[3],
  },
  placement: { gap: space[2] },
  label: { ...textStyles.body, fontWeight: "600" },
  segments: {
    flexDirection: "row",
    flexWrap: "wrap",
    backgroundColor: darkColors.surface,
    padding: space[1],
    gap: space[1],
    borderRadius: radius.lg,
  },
  segment: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "transparent",
    paddingHorizontal: space[2],
    paddingVertical: space[1],
  },
  activeSegment: { borderColor: darkColors.accent, backgroundColor: darkColors.elevated },
  segmentLabel: { color: darkColors.textMuted, fontSize: fontSize.md, fontWeight: "600" },
  activeLabel: { color: darkColors.accent },
});
