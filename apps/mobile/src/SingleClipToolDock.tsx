import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import type { ComponentRef, Ref } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

export function SingleClipToolDock({
  disabled,
  frameExpanded,
  frameButtonRef,
  hasCaption,
  onTrim,
  onCut,
  onFrame,
  onVolume,
  onCaption,
  onAddClips,
}: {
  disabled: boolean;
  frameExpanded: boolean;
  frameButtonRef?: Ref<ComponentRef<typeof Pressable>>;
  hasCaption: boolean;
  onTrim: () => void;
  onCut: (() => void) | undefined;
  onFrame: () => void;
  onVolume: () => void;
  onCaption: () => void;
  onAddClips: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const availableWidth = Math.min(width - space[3] * 2, 440);
  const tools = [
    {
      name: "Trim",
      label: "Trim clip",
      hint: "Adjusts the start and end of the clip.",
      onPress: onTrim,
      icon: "trim",
    },
    {
      name: "Cut",
      label: "Cut out a section",
      hint: "Choose a section to remove and close the gap.",
      onPress: onCut,
      icon: "cut",
    },
    {
      name: "Frame",
      label: "Frame clip",
      hint: "Choose how the clip fits the reel or adjust its crop.",
      onPress: onFrame,
      icon: "reframe",
    },
    {
      name: "Volume",
      label: "Original audio volume",
      hint: "Adjusts or mutes the clip’s sound.",
      onPress: onVolume,
      icon: "volume",
    },
    {
      name: "Captions",
      label: hasCaption ? "Edit captions" : "Add caption",
      hint: "Set caption text, position and timing at the playhead.",
      onPress: onCaption,
      icon: "caption",
    },
    {
      name: "Add clips",
      label: "Add clips",
      hint: "Creates a new reel with this edit and more videos. Keeps the original draft.",
      onPress: onAddClips,
      icon: "add-clips",
    },
  ] as const;
  // In a single row the shorter labels leave room for Captions and Add clips.
  const singleRow = availableWidth / tools.length >= 56 * Math.max(1, fontScale);
  const columns = fontScale > 1.5 ? 1 : availableWidth / 3 >= 40 + 64 * fontScale ? 3 : 2;

  return (
    <View role="toolbar" accessibilityLabel="Clip editing tools" testID="single-tool-dock" style={styles.dock}>
      <View style={[styles.row, !singleRow && styles.wrap]}>
        {tools.map(({ name, label, hint, onPress, icon }) => (
          <Pressable
            key={name}
            ref={name === "Frame" ? frameButtonRef : undefined}
            testID={`single-${icon === "reframe" ? "frame" : icon}-open`}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={hint}
            accessibilityState={
              name === "Frame" ? { disabled, expanded: frameExpanded } : { disabled: disabled || !onPress }
            }
            disabled={disabled || !onPress}
            onPress={onPress}
            style={({ pressed }) => [
              styles.tool,
              singleRow ? styles.compact : [styles.inline, { width: `${100 / columns}%` }],
              name === "Frame" && frameExpanded && styles.activeFrame,
              pressed && styles.pressed,
              (disabled || !onPress) && styles.disabled,
            ]}
          >
            <ClipToolIcon kind={icon} />
            <Text style={styles.label}>{name}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    alignItems: "center",
    backgroundColor: darkColors.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: darkColors.border,
    paddingHorizontal: space[3],
    paddingVertical: space[1],
  },
  row: { width: "100%", maxWidth: 440, flexDirection: "row" },
  wrap: { flexWrap: "wrap" },
  tool: {
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    gap: space[1],
    padding: space[2],
    borderRadius: radius.lg,
  },
  inline: { flexDirection: "row", paddingHorizontal: space[1] },
  compact: { flexGrow: 1, flexShrink: 1, minWidth: MIN_HIT_TARGET, paddingHorizontal: 2 },
  pressed: { backgroundColor: darkColors.elevated },
  activeFrame: { backgroundColor: darkColors.surface, borderColor: darkColors.accent, borderWidth: 1 },
  disabled: { opacity: 0.55 },
  label: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600", textAlign: "center", flexShrink: 1 },
  icon: { width: 28, height: 24, alignItems: "center", justifyContent: "center" },
  cut: { width: 24, height: 16, flexDirection: "row", justifyContent: "space-between" },
  cutSide: { width: 8, borderRadius: 2, backgroundColor: darkColors.accent },
  scissors: { fontSize: 24, lineHeight: 26, color: darkColors.accent },
  frameIcon: {
    width: 20,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderRadius: radius.sm,
    borderColor: darkColors.accent,
  },
  innerFrame: { width: 7, height: 11, borderWidth: 1, borderColor: darkColors.accent },
  waveform: { flexDirection: "row", alignItems: "center", gap: 2 },
  bar: { width: 3, borderRadius: radius.full, backgroundColor: darkColors.accent },
  captionIcon: { fontSize: 20, fontWeight: "600", color: darkColors.accent, letterSpacing: -1 },
  addIcon: { fontSize: 28, lineHeight: 28, fontWeight: "500", color: darkColors.accent },
});

const glyphs = {
  cut: (
    <View style={styles.cut}>
      <View style={styles.cutSide} />
      <View style={styles.cutSide} />
    </View>
  ),
  trim: (
    <Text allowFontScaling={false} style={styles.scissors}>
      ✂︎
    </Text>
  ),
  reframe: (
    <View style={styles.frameIcon}>
      <View style={styles.innerFrame} />
    </View>
  ),
  volume: (
    <View style={styles.waveform}>
      {[8, 16, 22, 12, 6].map((height) => (
        <View key={height} style={[styles.bar, { height }]} />
      ))}
    </View>
  ),
  caption: (
    <Text allowFontScaling={false} style={styles.captionIcon}>
      Aa
    </Text>
  ),
  "add-clips": (
    <Text allowFontScaling={false} style={styles.addIcon}>
      +
    </Text>
  ),
};

export function ClipToolIcon({ kind }: { kind: keyof typeof glyphs }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.icon}>
      {glyphs[kind]}
    </View>
  );
}
