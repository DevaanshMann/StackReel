import { US_PER_SECOND } from "@stackreel/core";
import { getVideoThumbnails } from "@stackreel/engine";
import { MIN_HIT_TARGET, darkColors, fontSize, radius, space } from "@stackreel/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  AccessibilityInfo,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { timeLabel } from "./ClipPreview";
import type { TemplateTextField } from "./template-editor";
import type { StoryboardShot } from "./template-storyboard";

export function ShotThumbnail({ uri, timeUs }: { uri: string; timeUs: number }) {
  const [image, setImage] = useState<string | null>();
  useEffect(() => {
    let active = true;
    async function extract() {
      try {
        const [frame] = await getVideoThumbnails(uri, [timeUs]);
        if (active) setImage(frame ?? null);
      } catch {
        if (active) setImage(null);
      }
    }
    void extract();
    return () => {
      active = false;
    };
  }, [uri, timeUs]);

  if (image === undefined) return null;
  if (!image) return <Text style={styles.fallback}>No preview</Text>;
  return (
    <Image
      accessible={false}
      source={{ uri: image }}
      resizeMode="cover"
      style={StyleSheet.absoluteFill}
      onError={() => setImage(null)}
    />
  );
}

export function ShotStoryboard({
  shots,
  selected,
  busy,
  compact = false,
  cueTimes,
  captions,
  onSelectCaption,
  onSelectSlot,
  onCueShot,
}: {
  shots: readonly StoryboardShot[];
  selected: StoryboardShot;
  busy: boolean;
  compact?: boolean;
  cueTimes: Readonly<Record<string, number>>;
  captions?: readonly Pick<TemplateTextField, "id" | "cueUs" | "label">[];
  onSelectCaption?: (id: string, cueUs: number) => void;
  onSelectSlot: (id: string) => void;
  onCueShot: (timeUs: number) => void;
}) {
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const buttons = useRef(new Map<string, ComponentRef<typeof Pressable>>());
  const scrolling = useRef(false);
  const [viewport, setViewport] = useState(0);
  const [focusedId, setFocusedId] = useState<string>();
  const [track, setTrack] = useState<"shots" | "captions">("shots");
  const canPickCaption = compact && !!captions?.length && !!onSelectCaption;
  const captionTrack = canPickCaption && track === "captions";
  const { fontScale } = useWindowDimensions();
  const inlineTrackPicker = compact && fontScale <= 1.5;
  const gap = compact ? space[1] : space[2];
  const minWidth = (compact ? 90 : 112) * Math.max(1, fontScale);
  const width = Math.min(
    viewport || minWidth,
    Math.max(minWidth, (viewport - gap * (shots.length - 1)) / shots.length),
  );
  const canScroll = width * shots.length + gap * (shots.length - 1) > viewport;
  // VoiceOver can jump to a named shot even if its button is outside the viewport.
  const jumpActions =
    compact && canScroll && !busy
      ? shots.map(({ slot, number, status }) => ({
          name: slot.id,
          label: `Go to shot ${number}, ${slot.label}, ${status}`,
        }))
      : undefined;
  const centerShot = useCallback(
    (number: number) => {
      if (viewport <= 0) return;
      const x = (number - 1) * (width + gap) - (viewport - width) / 2;
      strip.current?.scrollTo({ x: Math.max(0, x), animated: false });
    },
    [gap, viewport, width],
  );
  useEffect(() => {
    if (!captionTrack && !scrolling.current) centerShot(selected.number);
  }, [centerShot, selected.number, captionTrack]);

  function cueTime(id: string) {
    return Object.hasOwn(cueTimes, id) ? cueTimes[id] : undefined;
  }

  function selectShot(id: string) {
    if (busy) return;
    onSelectSlot(id);
    const cueUs = cueTime(id);
    if (cueUs !== undefined) onCueShot(cueUs);
  }

  return (
    <View style={styles.section}>
      {!compact && (
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>
            Storyboard
          </Text>
          <Text style={styles.progress}>
            {shots.filter(({ status }) => status === "Ready").length} of {shots.length} ready
          </Text>
        </View>
      )}
      <View style={inlineTrackPicker ? styles.layerRow : styles.section}>
        {canPickCaption && (
          <View accessibilityRole="tablist" accessibilityLabel="Timeline layers" style={styles.trackTabs}>
            {(["shots", "captions"] as const).map((kind) => (
              <Pressable
                key={kind}
                testID={`timeline-track-${kind}`}
                accessibilityRole="tab"
                accessibilityLabel={kind === "shots" ? "Shots" : "Captions"}
                accessibilityState={{ selected: kind === track, disabled: busy }}
                disabled={busy}
                onPress={() => setTrack(kind)}
                style={({ pressed }) => [
                  styles.trackTab,
                  kind === track && styles.activeTab,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.tabLabel, kind === track && styles.activeTabLabel]}>
                  {kind === "shots" ? "Shots" : "Captions"}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        <ScrollView
          ref={strip}
          key={captionTrack ? "captions" : "shots"}
          style={inlineTrackPicker && styles.layerStrip}
          showsHorizontalScrollIndicator={false}
          horizontal
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.strip, { gap }]}
          onScrollBeginDrag={() => {
            scrolling.current = true;
          }}
          onScrollEndDrag={() => {
            scrolling.current = false;
          }}
          onMomentumScrollBegin={() => {
            scrolling.current = true;
          }}
          onMomentumScrollEnd={() => {
            scrolling.current = false;
          }}
          onLayout={({ nativeEvent }) => setViewport(nativeEvent.layout.width)}
        >
          {captionTrack
            ? captions.map((caption) => (
                <Pressable
                  key={caption.id}
                  testID={`timeline-caption-${caption.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${caption.label}`}
                  accessibilityValue={{ text: timeLabel(caption.cueUs / US_PER_SECOND) }}
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={() => onSelectCaption(caption.id, caption.cueUs)}
                  style={({ pressed }) => [
                    styles.card,
                    styles.compactButton,
                    styles.textButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.label}>{caption.label}</Text>
                </Pressable>
              ))
            : shots.map(({ slot, number, clip, status, thumbnailTimeUs }) => {
                const chosen = selected.slot.id === slot.id;
                const cueUs = cueTime(slot.id);
                const cueLabel = cueUs === undefined ? undefined : timeLabel(cueUs / US_PER_SECOND);
                return (
                  <Pressable
                    key={slot.id}
                    ref={(button) => {
                      if (button) buttons.current.set(slot.id, button);
                      else buttons.current.delete(slot.id);
                    }}
                    testID={`storyboard-shot-${slot.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Shot ${number} of ${shots.length}, ${slot.label}, ${status}`}
                    accessibilityValue={cueLabel ? { text: `Preview at ${cueLabel}` } : undefined}
                    accessibilityState={{ selected: chosen, disabled: busy }}
                    accessibilityActions={jumpActions?.filter(({ name }) => name !== slot.id)}
                    onAccessibilityAction={
                      jumpActions
                        ? ({ nativeEvent: { actionName } }) => {
                            const destination = shots.find((shot) => shot.slot.id === actionName);
                            if (!destination) return;
                            selectShot(actionName);
                            centerShot(destination.number);
                            requestAnimationFrame(() => {
                              const target = buttons.current.get(actionName);
                              if (target) AccessibilityInfo.sendAccessibilityEvent(target, "focus");
                            });
                          }
                        : undefined
                    }
                    accessibilityHint={
                      cueLabel
                        ? "Pauses the preview here and shows controls for this shot."
                        : "Shows controls for this shot."
                    }
                    disabled={busy}
                    focusable={!busy}
                    onFocus={() => setFocusedId(slot.id)}
                    onBlur={() => setFocusedId(undefined)}
                    onPress={() => selectShot(slot.id)}
                    style={({ pressed }) => [
                      styles.card,
                      compact && styles.compactButton,
                      { width },
                      chosen && styles.selected,
                      focusedId === slot.id && styles.focused,
                      pressed && styles.pressed,
                    ]}
                  >
                    {compact ? (
                      <Text style={[styles.label, styles.compactLabel]}>
                        {slot.label}
                        {status !== "Ready" && (
                          <Text style={status === "Missing" ? styles.missing : styles.empty}>
                            {" "}
                            {status === "Missing" ? "!" : "+"}
                          </Text>
                        )}
                      </Text>
                    ) : (
                      <>
                        <View style={[styles.frame, cueLabel && styles.cueFrame]}>
                          {clip && thumbnailTimeUs !== undefined ? (
                            <ShotThumbnail
                              key={`${clip.uri}/${thumbnailTimeUs}`}
                              uri={clip.uri}
                              timeUs={thumbnailTimeUs}
                            />
                          ) : (
                            <Text style={[styles.placeholder, status === "Missing" && styles.missing]}>
                              {status === "Missing" ? "!" : "+"}
                            </Text>
                          )}
                          {cueLabel && (
                            <View style={styles.cueBadge}>
                              <Text style={styles.cueTime}>{cueLabel}</Text>
                            </View>
                          )}
                        </View>
                        <View style={styles.caption}>
                          <Text style={styles.label}>
                            {number}. {slot.label}
                          </Text>
                          <Text style={[styles.status, status === "Missing" && styles.missing]}>{status}</Text>
                        </View>
                      </>
                    )}
                  </Pressable>
                );
              })}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[2] },
  heading: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: space[2],
  },
  title: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "700" },
  progress: { color: darkColors.textMuted, fontSize: fontSize.sm, fontVariant: ["tabular-nums"] },
  strip: { flexGrow: 1 },
  layerRow: { flexDirection: "row", alignItems: "stretch", gap: space[2] },
  layerStrip: { flex: 1 },
  trackTabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignSelf: "flex-start",
    backgroundColor: darkColors.surface,
    borderRadius: radius.sm,
  },
  trackTab: {
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space[1],
    borderRadius: radius.sm,
  },
  activeTab: { backgroundColor: darkColors.elevated },
  tabLabel: { color: darkColors.textMuted, fontSize: fontSize.xs, fontWeight: "500" },
  activeTabLabel: { color: darkColors.text, fontWeight: "700" },
  textButton: { flexGrow: 1, alignItems: "center" },
  card: {
    overflow: "hidden",
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: darkColors.border,
    backgroundColor: darkColors.surface,
  },
  compactButton: {
    minHeight: MIN_HIT_TARGET,
    paddingHorizontal: space[2],
    paddingVertical: space[1],
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  compactLabel: { textAlign: "center" },
  empty: { color: darkColors.textMuted },
  selected: { borderColor: darkColors.accent, backgroundColor: darkColors.elevated },
  focused: { borderColor: darkColors.text },
  pressed: { opacity: 0.8 },
  frame: {
    minHeight: 56,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: darkColors.elevated,
    padding: space[1],
  },
  cueFrame: { justifyContent: "flex-end", gap: space[1] },
  cueBadge: {
    alignSelf: "flex-end",
    maxWidth: "100%",
    borderRadius: radius.sm,
    paddingHorizontal: space[1],
    paddingVertical: 2,
    backgroundColor: darkColors.bg,
  },
  cueTime: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600", fontVariant: ["tabular-nums"] },
  placeholder: { color: darkColors.textMuted, fontWeight: "500", fontSize: fontSize["2xl"] },
  fallback: { color: darkColors.textMuted, fontSize: fontSize.sm, textAlign: "center" },
  caption: { paddingVertical: space[1], paddingHorizontal: space[2], gap: 2 },
  label: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "700" },
  status: { color: darkColors.textMuted, fontSize: fontSize.xs, fontWeight: "600" },
  missing: { color: darkColors.warning },
});
