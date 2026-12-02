import { getVideoThumbnails } from "@stackreel/engine";
import { darkColors, fontSize, MIN_HIT_TARGET, palette, radius, space } from "@stackreel/ui";
import { useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { ProjectSummary } from "./project-library";

type ProjectCardProps = {
  label: string;
  kindLabel: string;
  summary: ProjectSummary;
  disabled: boolean;
  copying?: boolean | undefined;
  onOpen: () => void;
  actionsExpanded?: boolean;
  onShowActions?: (() => void) | undefined;
  id: string;
};

export function CoverFrame({ uri, timeUs }: NonNullable<ProjectSummary["cover"]>) {
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [frame] = await getVideoThumbnails(uri, [timeUs]);
        if (active) setImage(frame ?? null);
      } catch {
        // Keep the poster underneath when the local media cannot be read.
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [uri, timeUs]);

  return image ? (
    <Image
      accessible={false}
      source={{ uri: image }}
      resizeMode="cover"
      style={StyleSheet.absoluteFill}
      onError={() => setImage(null)}
    />
  ) : null;
}

const toneColors = { neutral: darkColors.textMuted, ready: darkColors.success, warning: darkColors.warning };

export function ProjectCard({
  label,
  kindLabel,
  summary,
  disabled,
  copying,
  onOpen,
  actionsExpanded,
  onShowActions,
  id,
}: ProjectCardProps) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 350 || fontScale >= 1.5;
  const { cover, status, tone, detail } = summary;
  const metadata = [kindLabel === label ? "" : kindLabel, detail].filter(Boolean).join(" · ");
  const spokenLabel = [label, metadata, status, copying && "Duplicating"].filter(Boolean).join(", ");
  const inactive = disabled || !!copying;

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spokenLabel}
        accessibilityHint="Opens the project."
        accessibilityState={{ disabled: inactive, busy: !!copying }}
        testID={`project-open-${id}`}
        disabled={inactive}
        onPress={onOpen}
        style={({ pressed }) => [
          styles.open,
          stacked && styles.stacked,
          pressed && styles.pressed,
          disabled && !copying && styles.dimmed,
        ]}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.cover, stacked && styles.wideCover]}
        >
          <View style={styles.backFrame} />
          <View style={styles.frontFrame}>
            <View style={styles.playMark} />
          </View>
          {cover && <CoverFrame key={JSON.stringify([cover.uri, cover.timeUs])} {...cover} />}
        </View>
        <View style={[styles.caption, stacked && styles.stackedCaption]}>
          <Text style={styles.title}>{label}</Text>
          {!!metadata && <Text style={styles.metadata}>{metadata}</Text>}
          <View style={styles.status}>
            <View style={[styles.statusDot, { backgroundColor: copying ? darkColors.accent : toneColors[tone] }]} />
            <Text style={styles.statusLabel}>{copying ? "Duplicating…" : status}</Text>
          </View>
        </View>
      </Pressable>
      {onShowActions && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`More actions for ${label}${kindLabel && kindLabel !== label ? `, ${kindLabel}` : ""}`}
          accessibilityState={{ disabled: inactive, expanded: actionsExpanded }}
          testID={`project-actions-${id}`}
          disabled={inactive}
          onPress={onShowActions}
          style={({ pressed }) => [styles.more, pressed && styles.pressed, inactive && styles.dimmed]}
        >
          <View style={styles.ellipsis}>
            <View style={styles.dot} />
            <View style={styles.dot} />
            <View style={styles.dot} />
          </View>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.xl,
    overflow: "hidden",
  },
  open: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space[3], padding: space[3] },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  pressed: { backgroundColor: darkColors.elevated },
  dimmed: { opacity: 0.5 },
  cover: {
    width: 84,
    height: 104,
    borderRadius: radius.md,
    backgroundColor: palette.accent[950],
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  wideCover: { width: "100%" },
  backFrame: {
    position: "absolute",
    width: 28,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: palette.accent[800],
    transform: [{ translateX: -5 }, { translateY: -3 }, { rotate: "-12deg" }],
  },
  frontFrame: {
    width: 28,
    height: 36,
    marginStart: space[1],
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: palette.accent[400],
    backgroundColor: palette.accent[900],
  },
  playMark: {
    width: 0,
    height: 0,
    borderStartWidth: 7,
    borderTopWidth: 5,
    borderBottomWidth: 5,
    borderColor: "transparent",
    borderStartColor: palette.accent[200],
  },
  caption: { flex: 1, minWidth: 0, gap: space[1] },
  stackedCaption: { flex: 0 },
  title: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "700" },
  metadata: { color: darkColors.textMuted, fontSize: fontSize.sm },
  status: { flexDirection: "row", gap: space[2], alignItems: "center", marginTop: space[1] },
  statusDot: { width: 6, height: 6, borderRadius: radius.full },
  statusLabel: { flexShrink: 1, color: darkColors.text, fontSize: fontSize.xs, fontWeight: "600" },
  more: {
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    marginTop: space[1],
    marginEnd: space[1],
    alignSelf: "flex-start",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.full,
  },
  ellipsis: { flexDirection: "row", gap: 3, padding: space[2] },
  dot: { width: 4, height: 4, borderRadius: radius.full, backgroundColor: darkColors.textMuted },
});
