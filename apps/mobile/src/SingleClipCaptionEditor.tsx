import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import type { TextInput } from "react-native";
import { AccessibilityInfo, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { CaptionField } from "./CaptionField";
import { errorMessage, tryPreviewSource } from "./ClipPreview";
import { EditorInspector } from "./EditorInspector";
import { textStyles } from "./Screen";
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
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [value, setValue] = useState(clip.caption ?? "");
  const [previewText, setPreviewText] = useState(clip.caption ?? "");
  const [position, setPosition] = useState<CaptionPosition>(clip.captionPosition ?? "bottom");
  const [error, setError] = useState<string | null>(null);
  const { fontScale } = useWindowDimensions();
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

  const stage = preview.error ? (
    <Text accessibilityRole="alert" style={textStyles.error}>
      {preview.error}
    </Text>
  ) : (
    <ReelTextPreview
      canvas={canvas}
      source={preview.source}
      cueUs={cueUs}
      excess={count - captionLimit}
      testID="single-caption-preview"
    />
  );
  return (
    <EditorInspector
      title={clip.caption ? "Edit caption" : "Add caption"}
      preview={stage}
      applyLabel="Apply caption"
      applyTestID="single-caption-apply"
      cancelTestID="single-caption-cancel"
      onShow={() => input.current?.focus()}
      onApply={apply}
      onCancel={onCancel}
      applyDisabled={overLimit}
      keyboard
      error={error}
    >
      <CaptionField
        inputRef={input}
        focusOnOpen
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
      </View>
    </EditorInspector>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: MIN_HIT_TARGET, minWidth: MIN_HIT_TARGET, justifyContent: "center", paddingHorizontal: space[1] },
  linkLabel: { color: darkColors.accent, fontSize: fontSize.md, fontWeight: "600" },
  dimmed: { opacity: 0.55 },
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
