import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { CaptionField } from "./CaptionField";
import { errorMessage } from "./ClipPreview";
import { Action, Screen, textStyles } from "./Screen";
import { ReelTextPreview } from "./TemplateTextPreview";
import { applyTemplateTextEdits } from "./template-editor";
import type { TemplateTextField, TemplateTextOverrides } from "./template-editor";

export function TemplateTextEditor({
  fields,
  overrides,
  canvas,
  initialSource,
  createPreview,
  onApply,
  onCancel,
}: {
  fields: readonly TemplateTextField[];
  overrides: TemplateTextOverrides;
  canvas: { width: number; height: number };
  initialSource: string | null;
  createPreview: (overrides: TemplateTextOverrides) => string | null;
  onApply: (overrides: TemplateTextOverrides, cueUs: number) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(overrides);
  const [previewValues, setPreviewValues] = useState(overrides);
  const [selectedId, setSelectedId] = useState(fields[0]?.id);
  const [error, setError] = useState<string | null>(null);
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const tabOffsets = useRef(new Map<string, number>());
  const { width, height, fontScale } = useWindowDimensions();
  const inputs = fields.map((field) => {
    const value = values[field.id] ?? field.defaultText;
    const count = [...value].length;
    return { field, value, count, overLimit: field.maxChars !== undefined && count > field.maxChars };
  });
  const selected = inputs.find(({ field }) => field.id === selectedId) ?? inputs[0];
  const invalid = inputs.find(({ overLimit }) => overLimit);
  const invalidId = invalid?.field.id;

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
      onApply(applyTemplateTextEdits(fields, overrides, values), selected.field.cueUs);
    } catch (cause) {
      const message = errorMessage("Couldn’t apply the text.", cause);
      setError(message);
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  const header = (
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>
        Edit text
      </Text>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" testID="template-text-cancel" style={styles.link} onPress={onCancel}>
          <Text style={styles.linkLabel}>Cancel</Text>
        </Pressable>
        <Action
          label="Apply text"
          testID="template-text-apply"
          onPress={apply}
          disabled={!selected || !!invalid}
          primary
        />
      </View>
    </View>
  );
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
      <ReelTextPreview
        canvas={canvas}
        source={preview.source}
        cueUs={selected.field.cueUs}
        testID="template-text-preview"
      />
    ));
  // The keyboard scrolls the field into view. Keep the picture outside that scroll
  // area when there's room, and make the whole sheet scrollable on short windows.
  const scrollHeader = fontScale > 1.5 || height < 560;
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <Screen
        title={null}
        header={
          !scrollHeader && (
            <>
              {header}
              <View style={styles.pinnedStage}>{stage}</View>
            </>
          )
        }
        adjustForKeyboard
      >
        {scrollHeader && (
          <>
            {header}
            {stage}
          </>
        )}
        {selected && (
          <>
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
            <CaptionField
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
              defaultText={selected.field.defaultText}
              maxChars={selected.field.maxChars}
              value={selected.value}
              count={selected.count}
              overLimit={selected.overLimit}
              onChange={edit}
            />
          </>
        )}
        {error && (
          <Text accessibilityRole="alert" style={textStyles.error}>
            {error}
          </Text>
        )}
        <View style={styles.reset}>
          <Action
            label="Reset all to defaults"
            testID="template-text-reset"
            disabled={Object.keys(values).length === 0}
            onPress={() => {
              setValues({});
              setError(null);
            }}
          />
        </View>
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pinnedStage: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 440 + 2 * space[5],
    paddingHorizontal: space[5],
    paddingTop: space[3],
  },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space[2],
    paddingHorizontal: space[5],
    paddingVertical: space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: darkColors.border,
    backgroundColor: darkColors.bg,
  },
  title: { color: darkColors.text, fontSize: fontSize["2xl"], fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[2] },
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
