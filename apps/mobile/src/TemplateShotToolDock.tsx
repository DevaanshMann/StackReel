import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useEffect } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { textStyles } from "./Screen";
import { ClipToolIcon } from "./SingleClipToolDock";
import type { StoryboardShot } from "./template-storyboard";
import type { VideoPickerSource } from "./video-picker";

const editTools = [
  { kind: "trim", label: "Trim" },
  { kind: "reframe", label: "Reframe" },
  { kind: "volume", label: "Volume" },
] as const;
const sources = ["Photos", "Files"] as const;

export function TemplateShotToolDock({
  shot,
  recoverable,
  busy,
  error,
  importingFrom,
  onEdit,
  onText,
  onArrange,
  onPick,
}: {
  shot: StoryboardShot;
  recoverable: boolean;
  busy: boolean;
  error: string | undefined;
  importingFrom?: VideoPickerSource | undefined;
  onEdit: (kind: (typeof editTools)[number]["kind"]) => void;
  onText: (() => void) | undefined;
  onArrange: (() => void) | undefined;
  onPick: (source: VideoPickerSource) => void;
}) {
  const { height, fontScale } = useWindowDimensions();
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  const compact = height < 480;
  const ready = shot.status === "Ready";
  const shotLabel = `shot ${shot.number}, ${shot.slot.label}`;
  const pickAction = shot.status === "Empty" ? "Add video" : recoverable ? "Relink original" : "Replace video";
  const shotActions = ready
    ? editTools.map(({ kind, label }) => ({
        id: kind,
        label,
        accessibilityLabel: kind === "volume" ? `Volume for ${shotLabel}` : `${label} ${shotLabel}`,
        icon: <ClipToolIcon kind={kind} />,
        importing: false,
        onPress: () => onEdit(kind),
      }))
    : sources.map((source) => {
        const importing = importingFrom === source;
        return {
          id: source.toLowerCase(),
          label: source,
          accessibilityLabel: `${importing ? "Importing" : pickAction} from ${source} for ${shotLabel}`,
          icon: importing ? <ActivityIndicator accessible={false} size="small" color={darkColors.accent} /> : null,
          importing,
          onPress: () => onPick(source),
        };
      });
  const actions = onText
    ? [
        ...shotActions,
        {
          id: "text",
          label: "Text",
          accessibilityLabel: "Edit template text",
          icon: <ClipToolIcon kind="caption" />,
          importing: false,
          onPress: onText,
        },
      ]
    : shotActions;

  // Allow the longest label to grow with Dynamic Type. Short windows keep a single scrollable row.
  const buttonWidth = 56 * fontScale + (compact ? 40 : space[4]);
  const buttons = actions.map(({ id, label, accessibilityLabel, icon, importing, onPress }) => (
    <Pressable
      key={id === "text" ? id : `${shot.slot.id}/${id}`}
      testID={id === "text" ? "edit-template-text" : `template-shot-${id}-${shot.slot.id}`}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: busy, busy: importing }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { flexBasis: buttonWidth },
        (compact || !ready) && styles.inline,
        pressed && styles.pressed,
        busy && styles.disabled,
      ]}
    >
      {icon}
      <Text style={[styles.buttonLabel, !ready && id !== "text" && styles.sourceLabel]}>{label}</Text>
    </Pressable>
  ));

  return (
    <View
      role="toolbar"
      accessible={false}
      accessibilityLabel={`Tools for ${shotLabel}`}
      testID="template-shot-tool-dock"
      style={styles.dock}
    >
      <View style={styles.content}>
        <View style={styles.heading}>
          <View style={styles.shotInfo}>
            <Text accessibilityRole="header" style={styles.title}>
              Shot {shot.number} · {shot.slot.label}
            </Text>
            {!ready && <Text style={styles.context}>{pickAction}</Text>}
          </View>
          {onArrange && (
            <Pressable
              testID="template-arrange-clips"
              accessibilityRole="button"
              accessibilityLabel="Arrange clips"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={onArrange}
              style={({ pressed }) => [styles.arrange, (pressed || busy) && styles.disabled]}
            >
              <Text style={styles.arrangeLabel}>Arrange clips</Text>
            </Pressable>
          )}
        </View>
        {error && (
          <ScrollView style={[styles.scroll, { maxHeight: height * 0.18 }]} keyboardShouldPersistTaps="handled">
            <Text accessibilityRole="alert" testID="template-shot-error" style={textStyles.error}>
              {error}
            </Text>
          </ScrollView>
        )}
        {compact ? (
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            style={styles.scroll}
            contentContainerStyle={styles.compactRow}
          >
            {buttons}
          </ScrollView>
        ) : (
          <View style={styles.row}>{buttons}</View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    alignItems: "center",
    backgroundColor: darkColors.bg,
    borderTopColor: darkColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space[3],
    paddingVertical: space[1],
  },
  content: { width: "100%", maxWidth: 440, gap: space[1] },
  heading: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space[2],
  },
  shotInfo: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space[2], flexShrink: 1 },
  arrange: { minHeight: MIN_HIT_TARGET, justifyContent: "center", paddingHorizontal: space[2] },
  arrangeLabel: { color: darkColors.accent, fontSize: fontSize.sm, fontWeight: "600" },
  title: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600", flexShrink: 1 },
  context: { color: darkColors.textMuted, fontSize: fontSize.sm, flexShrink: 1 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space[1] },
  scroll: { flexGrow: 0 },
  compactRow: { flexGrow: 1, flexDirection: "row", gap: space[1] },
  button: {
    flexGrow: 1,
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    gap: space[1],
    paddingHorizontal: space[2],
    paddingVertical: space[1],
    borderRadius: radius.md,
    backgroundColor: darkColors.surface,
  },
  inline: { flexDirection: "row" },
  pressed: { backgroundColor: darkColors.elevated },
  disabled: { opacity: 0.55 },
  buttonLabel: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600", flexShrink: 1, textAlign: "center" },
  sourceLabel: { color: darkColors.accent },
});
