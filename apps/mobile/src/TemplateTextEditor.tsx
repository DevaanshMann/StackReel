import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import type { TextInput } from "react-native";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { CaptionField } from "./CaptionField";
import { errorMessage } from "./ClipPreview";
import { EditorInspector } from "./EditorInspector";
import { Action, textStyles } from "./Screen";
import { ReelTextPreview } from "./TemplateTextPreview";
import { applyTemplateTextEdits } from "./template-editor";
import type { TemplateTextField, TemplateTextOverrides } from "./template-editor";

export function TemplateTextEditor({
  fields,
  overrides,
  canvas,
  initialSource,
  initialFieldId,
  initialPositionUs,
  showLayerPicker = initialFieldId === undefined,
  createPreview,
  onApply,
  onCancel,
}: {
  fields: readonly TemplateTextField[];
  overrides: TemplateTextOverrides;
  canvas: { width: number; height: number };
  initialSource: string | null;
  initialFieldId?: string | undefined;
  initialPositionUs?: number | undefined;
  showLayerPicker?: boolean;
  createPreview: (overrides: TemplateTextOverrides) => string | null;
  onApply: (overrides: TemplateTextOverrides, cueUs: number) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(overrides);
  const [previewValues, setPreviewValues] = useState(overrides);
  const initialField = fields.find((field) => field.id === initialFieldId);
  const focusedField = showLayerPicker ? undefined : initialField;
  const [selectedId, setSelectedId] = useState(initialField?.id ?? fields[0]?.id);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [error, setError] = useState<string | null>(null);
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const tabOffsets = useRef(new Map<string, number>());
  const { width } = useWindowDimensions();
  const inputs = fields.map((field) => {
    const value = values[field.id] ?? field.defaultText;
    const count = [...value].length;
    return { field, value, count, overLimit: field.maxChars !== undefined && count > field.maxChars };
  });
  const selected = inputs.find(({ field }) => field.id === selectedId) ?? inputs[0];
  const invalid = inputs.find(({ overLimit }) => overLimit);
  const invalidId = invalid?.field.id;
  const cueUs =
    initialPositionUs !== undefined && selected?.field.id === initialField?.id
      ? initialPositionUs
      : (selected?.field.cueUs ?? 0);

  // Keep typing local. Only build a new render source after the valid wording settles.
  useEffect(() => {
    if (invalidId !== undefined || values === previewValues) return;
    const timer = setTimeout(() => setPreviewValues(values), 250);
    return () => clearTimeout(timer);
  }, [invalidId, previewValues, values]);

  const preview = useMemo(() => {
    if (invalidId !== undefined) return { source: null, error: null };
    if (previewValues === overrides) return { source: initialSource, error: null };
    try {
      const edited = applyTemplateTextEdits(fields, overrides, previewValues);
      const source = edited === overrides ? initialSource : createPreview(edited);
      return { source, error: !source && initialSource ? "Couldn’t preview these edits." : null };
    } catch (cause) {
      return { source: null, error: errorMessage("Couldn’t preview these edits.", cause) };
    }
  }, [createPreview, fields, initialSource, invalidId, overrides, previewValues]);

  function selectLayer(id: string) {
    setSelectedId(id);
    const x = tabOffsets.current.get(id);
    if (x !== undefined) strip.current?.scrollTo({ x, animated: false });
  }

  function edit(value: string) {
    if (!selected) return;
    setError(null);
    setValues((current) => ({ ...current, [selected.field.id]: value }));
  }

  function apply() {
    if (!selected || invalid) return;
    try {
      onApply(applyTemplateTextEdits(fields, overrides, values), cueUs);
    } catch (cause) {
      const message = errorMessage("Couldn’t apply the text.", cause);
      setError(message);
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  const stage =
    selected &&
    (invalid || preview.error ? (
      <View style={styles.previewNotice}>
        <Text accessibilityRole="alert" style={invalid ? textStyles.error : textStyles.body}>
          {invalid ? `Shorten ${invalid.field.label} to preview and apply.` : preview.error}
        </Text>
        {invalid && invalid.field.id !== selected.field.id && (
          <Action label={`Edit ${invalid.field.label}`} onPress={() => selectLayer(invalid.field.id)} />
        )}
      </View>
    ) : (
      <ReelTextPreview canvas={canvas} source={preview.source} cueUs={cueUs} testID="template-text-preview" />
    ));
  return (
    <EditorInspector
      title={focusedField ? "Edit caption" : "Edit text"}
      preview={stage}
      keyboard
      applyTestID="template-text-apply"
      cancelTestID="template-text-cancel"
      applyLabel={focusedField ? "Apply caption" : "Apply text"}
      onApply={apply}
      onCancel={onCancel}
      onShow={() => {
        if (focusedField) input.current?.focus();
      }}
      applyDisabled={!selected || !!invalid}
      error={error}
    >
      {selected && (
        <>
          {!focusedField && inputs.length > 1 && (
            <View style={styles.layers}>
              <View style={styles.layerHeading}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>
                  Text layers
                </Text>
                <Text style={styles.count}>
                  {inputs.indexOf(selected) + 1} of {inputs.length}
                </Text>
              </View>
              <ScrollView
                ref={strip}
                horizontal
                accessibilityRole="tablist"
                accessibilityLabel="Text layers"
                contentContainerStyle={styles.tabs}
                keyboardShouldPersistTaps="always"
              >
                {inputs.map(({ field, overLimit }) => {
                  const active = field.id === selected.field.id;
                  return (
                    <Pressable
                      key={field.id}
                      testID={`template-text-layer-${field.id}`}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={overLimit ? `${field.label}, over character limit` : field.label}
                      onLayout={({ nativeEvent }) => tabOffsets.current.set(field.id, nativeEvent.layout.x)}
                      onPress={() => selectLayer(field.id)}
                      style={({ pressed }) => [
                        styles.tab,
                        { maxWidth: Math.min(440, width - space[5] * 2) },
                        active && styles.activeTab,
                        overLimit && styles.invalidTab,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.tabLabel, active && styles.activeLabel, overLimit && styles.invalidLabel]}>
                        {field.label}
                        {overLimit && " · Over limit"}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}
          <CaptionField
            inputRef={input}
            key={selected.field.id}
            testID={`template-text-${selected.field.id}`}
            label={selected.field.label}
            labelAction={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Clear ${selected.field.label}`}
                accessibilityHint="Hides this text on the video."
                accessibilityState={{ disabled: !selected.value }}
                disabled={!selected.value}
                testID="template-text-clear"
                style={({ pressed }) => [styles.link, (pressed || !selected.value) && styles.pressed]}
                onPress={() => edit("")}
              >
                <Text style={styles.linkLabel}>Clear text</Text>
              </Pressable>
            }
            {...(!focusedField && { defaultText: selected.field.defaultText })}
            maxChars={selected.field.maxChars}
            value={selected.value}
            count={selected.count}
            overLimit={selected.overLimit}
            onChange={edit}
          />
        </>
      )}
      <View style={styles.reset}>
        <Action
          label={focusedField ? "Restore default text" : "Reset all to defaults"}
          testID="template-text-reset"
          disabled={focusedField ? selected?.value === focusedField.defaultText : Object.keys(values).length === 0}
          onPress={() => {
            if (focusedField) edit(focusedField.defaultText);
            else setValues({});
            setError(null);
          }}
        />
      </View>
    </EditorInspector>
  );
}

const styles = StyleSheet.create({
  link: { minWidth: MIN_HIT_TARGET, minHeight: MIN_HIT_TARGET, justifyContent: "center", paddingHorizontal: space[1] },
  linkLabel: { color: darkColors.accent, fontSize: fontSize.md, fontWeight: "600" },
  previewNotice: {
    minHeight: 156,
    alignItems: "center",
    justifyContent: "center",
    gap: space[2],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: darkColors.surface,
  },
  layers: { gap: space[2] },
  layerHeading: {
    flexDirection: "row",
    justifyContent: "space-between",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: space[2],
  },
  sectionTitle: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "700" },
  count: { ...textStyles.muted, fontVariant: ["tabular-nums"] },
  tabs: { gap: space[2], paddingBottom: space[1] },
  tab: {
    minHeight: MIN_HIT_TARGET,
    justifyContent: "center",
    paddingHorizontal: space[3],
    paddingVertical: space[2],
    borderWidth: 1,
    borderRadius: radius.lg,
    borderColor: darkColors.border,
    backgroundColor: darkColors.surface,
  },
  activeTab: { borderColor: darkColors.accent, backgroundColor: darkColors.elevated },
  tabLabel: { color: darkColors.textMuted, fontSize: fontSize.sm, fontWeight: "600" },
  activeLabel: { color: darkColors.accent },
  invalidTab: { borderColor: darkColors.danger },
  invalidLabel: { color: darkColors.danger },
  pressed: { opacity: 0.55 },
  reset: {
    alignItems: "flex-start",
    paddingTop: space[2],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: darkColors.border,
  },
});
