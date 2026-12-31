import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import type { ComponentRef, RefObject } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { textStyles } from "./Screen";
import { ClipToolIcon } from "./SingleClipToolDock";
import type { TemplateVideoSlot } from "./template-editor";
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
  frameExpanded = false,
  frameButtonRef,
  onEdit,
  onText,
  onArrange,
  onMusic,
  onAddClips,
  onSplit,
  onDuplicate,
  onRemoveClip,
  onPick,
}: {
  shot: StoryboardShot;
  recoverable: boolean;
  busy: boolean;
  error: string | undefined;
  importingFrom?: VideoPickerSource | undefined;
  frameExpanded?: boolean | undefined;
  frameButtonRef?: RefObject<ComponentRef<typeof Pressable> | null> | undefined;
  onEdit: (kind: (typeof editTools)[number]["kind"]) => void;
  onText: (() => void) | undefined;
  onArrange: (() => void) | undefined;
  onMusic?: (() => void) | undefined;
  onAddClips?: (() => void) | undefined;
  onSplit?: (() => void) | undefined;
  onDuplicate?: (() => void) | undefined;
  onRemoveClip?: ((slot: TemplateVideoSlot) => void) | undefined;
  onPick: (source: VideoPickerSource) => void;
}) {
  const { height, width, fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.5;
  const inlineTools = height < 480;
  const ready = shot.status === "Ready";
  const footage = shot.slot.freeTrim;
  const shotLabel = footage ? shot.slot.label : `shot ${shot.number}, ${shot.slot.label}`;
  const pickAction = shot.status === "Empty" ? "Add video" : recoverable ? "Relink original" : "Replace video";
  const shotActions = ready
    ? editTools.map(({ kind, label: toolLabel }) => {
        const label = footage && kind === "reframe" ? "Frame" : toolLabel;
        return {
          id: kind,
          label,
          accessibilityLabel: kind === "volume" ? `Volume for ${shotLabel}` : `${label} ${shotLabel}`,
          icon: <ClipToolIcon kind={kind} />,
          importing: false,
          onPress: () => onEdit(kind),
        };
      })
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
          label: footage ? "Captions" : "Text",
          accessibilityLabel: footage ? `Edit caption for ${shotLabel}` : "Edit template text",
          icon: <ClipToolIcon kind="caption" />,
          importing: false,
          onPress: onText,
        },
      ]
    : shotActions;
  const clipActions = [
    {
      id: "split",
      label: "Split",
      hint: "Divides the clip at the playhead and keeps both parts.",
      onPress: ready ? onSplit : undefined,
    },
    {
      id: "duplicate",
      label: "Duplicate",
      hint: "Adds a copy after this clip.",
      onPress: ready ? onDuplicate : undefined,
    },
    {
      id: "remove",
      label: "Remove",
      hint: "Asks to remove this clip and its caption and close the gap.",
      onPress: onRemoveClip && (() => onRemoveClip(shot.slot)),
    },
  ].filter((action) => action.onPress);

  // At accessibility sizes the tools join the editor's vertical reading order.
  const availableWidth = Math.min(width - 2 * space[3], 440);
  const labelWidth = footage ? 62 : 54;
  const padding = footage ? space[2] : space[4];
  const buttonWidth = Math.max(
    MIN_HIT_TARGET,
    labelWidth * fontScale + (inlineTools || (footage && !ready) ? 44 : padding),
  );
  const scrollTools = actions.length * buttonWidth + (actions.length - 1) * space[1] > availableWidth;
  const buttons = actions.map(({ id, label, accessibilityLabel, icon, importing, onPress }) => {
    const isFrameButton = footage && id === "reframe";
    return (
      <Pressable
        key={id === "text" ? id : `${shot.slot.id}/${id}`}
        ref={isFrameButton ? frameButtonRef : undefined}
        testID={id === "text" ? "edit-template-text" : `template-shot-${id}-${shot.slot.id}`}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={isFrameButton ? "Choose Fit or Fill, or adjust the crop." : undefined}
        accessibilityState={{
          disabled: busy,
          busy: importing,
          ...(isFrameButton && { expanded: frameExpanded }),
        }}
        disabled={busy}
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          footage && styles.footageButton,
          largeText ? styles.fullWidthTool : { minWidth: buttonWidth },
          (largeText || inlineTools || !ready) && styles.inline,
          isFrameButton && frameExpanded && styles.activeFrame,
          pressed && styles.pressed,
          busy && styles.disabled,
        ]}
      >
        {icon}
        <Text style={[styles.buttonLabel, !ready && id !== "text" && styles.sourceLabel]}>{label}</Text>
      </Pressable>
    );
  });

  return (
    <View
      role="toolbar"
      accessible={false}
      accessibilityLabel={`Tools for ${shotLabel}`}
      testID="template-shot-tool-dock"
      style={styles.dock}
    >
      <View style={styles.content}>
        <View style={largeText ? styles.stackedHeading : styles.heading}>
          <View style={[!largeText && styles.shotInfo, footage && { minWidth: 68 * fontScale }]}>
            <Text accessibilityRole="header" style={styles.title}>
              {footage ? shot.slot.label : `Shot ${shot.number} · ${shot.slot.label}`}
            </Text>
            {!ready && <Text style={styles.context}>{pickAction}</Text>}
          </View>
          <View style={[styles.secondary, (largeText || footage) && styles.wrap]}>
            {onMusic && (
              <Pressable
                testID="template-music-open"
                accessibilityRole="button"
                accessibilityLabel="Edit soundtrack"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onMusic}
                style={({ pressed }) => [styles.arrange, (pressed || busy) && styles.disabled]}
              >
                <Text style={styles.arrangeLabel}>Music</Text>
              </Pressable>
            )}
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
                <Text style={styles.arrangeLabel}>Arrange</Text>
              </Pressable>
            )}
            {footage && onAddClips && (
              <Pressable
                testID="template-add-clips"
                accessibilityRole="button"
                accessibilityLabel="Add clips"
                accessibilityHint={`Insert videos after ${shotLabel} or add them to the end of the reel.`}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onAddClips}
                style={({ pressed }) => [styles.arrange, (pressed || busy) && styles.disabled]}
              >
                <Text style={[styles.arrangeLabel, styles.sourceLabel]}>+ Add clips</Text>
              </Pressable>
            )}
          </View>
        </View>
        {error && (
          <ScrollView style={[styles.scroll, { maxHeight: height * 0.18 }]} keyboardShouldPersistTaps="handled">
            <Text accessibilityRole="alert" testID="template-shot-error" style={textStyles.error}>
              {error}
            </Text>
          </ScrollView>
        )}
        {largeText ? (
          <View>{buttons}</View>
        ) : scrollTools ? (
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
        {footage && clipActions.length > 0 && (
          <View style={[styles.row, styles.wrap]}>
            {clipActions.map(({ id, label, hint, onPress }) => (
              <Pressable
                key={id}
                testID={`template-shot-${id}-${shot.slot.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${label} ${shotLabel}`}
                accessibilityHint={hint}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onPress}
                style={({ pressed }) => [
                  styles.arrange,
                  styles.clipAction,
                  largeText && styles.fullWidthTool,
                  pressed && styles.pressed,
                  busy && styles.disabled,
                ]}
              >
                <Text style={[styles.buttonLabel, id === "remove" && styles.removeLabel]}>{label}</Text>
              </Pressable>
            ))}
          </View>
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
  stackedHeading: { gap: space[1] },
  wrap: { flexWrap: "wrap" },
  fullWidthTool: { flex: 0, width: "100%" },
  heading: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space[2],
  },
  shotInfo: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space[2] },
  secondary: { flexDirection: "row", alignItems: "center" },
  arrange: { minHeight: MIN_HIT_TARGET, justifyContent: "center", paddingHorizontal: space[2] },
  clipAction: { flexGrow: 1, alignItems: "center", backgroundColor: darkColors.surface, borderRadius: radius.md },
  arrangeLabel: { color: darkColors.textMuted, fontSize: fontSize.sm, fontWeight: "600" },
  removeLabel: { color: darkColors.danger },
  title: { color: darkColors.text, fontSize: fontSize.md, fontWeight: "700", flexShrink: 1 },
  context: { color: darkColors.textMuted, fontSize: fontSize.sm, flexShrink: 1 },
  row: { flexDirection: "row", gap: space[1] },
  scroll: { flexGrow: 0 },
  compactRow: { flexGrow: 1, flexDirection: "row", gap: space[1] },
  button: {
    flex: 1,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    gap: space[1],
    paddingHorizontal: space[2],
    paddingVertical: space[1],
    borderRadius: radius.md,
  },
  inline: { flexDirection: "row" },
  footageButton: { paddingHorizontal: space[1] },
  activeFrame: { backgroundColor: darkColors.surface, borderColor: darkColors.accent, borderWidth: 1 },
  pressed: { backgroundColor: darkColors.elevated },
  disabled: { opacity: 0.55 },
  buttonLabel: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600", flexShrink: 1, textAlign: "center" },
  sourceLabel: { color: darkColors.accent },
});
