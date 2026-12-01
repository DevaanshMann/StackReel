import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useEffect, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  AccessibilityInfo,
  Animated,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { errorMessage } from "./ClipPreview";
import { Action, ScreenShell, textStyles } from "./Screen";
import { ShotThumbnail } from "./ShotStoryboard";
import type { StoryboardShot } from "./template-storyboard";

type Drag = {
  id: string;
  startY: number;
  pointerY: number;
  startOffset: number;
  center: number;
  destination: number;
};

export function ArrangeClipsSheet({
  shots,
  onApply,
  onCancel,
}: {
  shots: readonly StoryboardShot[];
  onApply: (order: readonly string[]) => void;
  onCancel: () => void;
}) {
  // This sheet proposes edits to the arrangement the creator opened.
  const [originalShots] = useState(shots);
  const ready = originalShots.filter((shot) => shot.status === "Ready");
  const [order, setOrder] = useState(() => ready.map((shot) => shot.slot.id));
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState<string>();
  const [dropIndex, setDropIndex] = useState<number>();
  const drag = useRef<Drag | null>(null);
  const translation = useRef(new Animated.Value(0)).current;
  const centers = useRef(new Map<string, number>());
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offset = useRef(0);
  const viewportHeight = useRef(0);
  const contentHeight = useRef(0);
  const autoScroll = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const { fontScale } = useWindowDimensions();

  useEffect(() => () => clearInterval(autoScroll.current), []);

  function move(id: string, to: number) {
    const from = order.indexOf(id);
    const dest = ready[to];
    if (from < 0 || from === to || !dest) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, id);
    setOrder(next);
    setError(undefined);
    const name = ready.find((shot) => shot.slot.id === id)?.clip?.name ?? "Clip";
    AccessibilityInfo.announceForAccessibilityWithOptions(`${name} moved to shot ${dest.number}, ${dest.slot.label}.`, {
      queue: true,
    });
  }

  function updateDrag(session: Drag) {
    const distance = session.pointerY - session.startY + offset.current - session.startOffset;
    translation.setValue(distance);
    const pointer = session.center + distance;
    let nearest = session.destination;
    let nearestDistance = Infinity;
    for (const [index, id] of order.entries()) {
      const center = centers.current.get(id);
      if (center === undefined) continue;
      const gap = Math.abs(pointer - center);
      if (gap < nearestDistance) {
        nearestDistance = gap;
        nearest = index;
      }
    }
    if (session.destination !== nearest) {
      session.destination = nearest;
      setDropIndex(nearest);
    }
  }

  function startDrag(id: string, index: number, pageY: number) {
    const center = centers.current.get(id);
    if (center === undefined || drag.current) return;
    const session = { id, startY: pageY, pointerY: pageY, startOffset: offset.current, center, destination: index };
    drag.current = session;
    setDragging(id);
    setDropIndex(index);
    translation.setValue(0);
    // A held handle keeps scrolling at the edge, even when the finger stops moving.
    autoScroll.current = setInterval(() => {
      const finger = center - session.startOffset + session.pointerY - session.startY;
      const edge = Math.min(48, viewportHeight.current / 4);
      const pastEdge = finger < edge ? finger - edge : Math.max(0, finger - (viewportHeight.current - edge));
      if (!pastEdge) return;
      const step = Math.max(-14, Math.min(14, pastEdge / 3));
      const maxOffset = Math.max(0, contentHeight.current - viewportHeight.current);
      const y = Math.min(maxOffset, Math.max(0, offset.current + step));
      if (y === offset.current) return;
      offset.current = y;
      scroll.current?.scrollTo({ y, animated: false });
      updateDrag(session);
    }, 32);
  }

  function trackDrag(pageY: number) {
    const session = drag.current;
    if (!session) return;
    session.pointerY = pageY;
    updateDrag(session);
  }

  function finishDrag(apply: boolean) {
    clearInterval(autoScroll.current);
    const session = drag.current;
    drag.current = null;
    translation.setValue(0);
    setDragging(undefined);
    setDropIndex(undefined);
    if (session && apply) move(session.id, session.destination);
  }

  function applyOrder() {
    try {
      onApply(order);
    } catch (cause) {
      const message = errorMessage("Couldn’t arrange clips.", cause);
      setError(message);
      scroll.current?.scrollTo({ y: 0, animated: false });
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <ScreenShell>
        <View style={styles.sheet} onAccessibilityEscape={onCancel} accessibilityViewIsModal>
          <ScrollView
            ref={scroll}
            testID="arrange-list"
            contentContainerStyle={styles.list}
            scrollEnabled={!dragging}
            removeClippedSubviews={false}
            bounces={false}
            scrollEventThrottle={16}
            onScroll={({ nativeEvent }) => {
              offset.current = nativeEvent.contentOffset.y;
            }}
            onLayout={({ nativeEvent }) => {
              viewportHeight.current = nativeEvent.layout.height;
            }}
            onContentSizeChange={(_, height) => {
              contentHeight.current = height;
            }}
          >
            <View style={styles.intro}>
              <Text accessibilityRole="header" style={textStyles.heading}>
                Arrange clips
              </Text>
              <Text style={textStyles.muted}>
                Drag a clip by its handle or use the arrows to move it to another shot.
              </Text>
              {error && (
                <Text accessibilityRole="alert" testID="arrange-error" style={textStyles.error}>
                  {error}
                </Text>
              )}
            </View>
            {originalShots.map((destination) => {
              const index = ready.indexOf(destination);
              const id = index < 0 ? destination.slot.id : order[index]!;
              const source = index < 0 ? destination : ready.find((shot) => shot.slot.id === id)!;
              const clip = source.clip;
              const movable = source.status === "Ready" && !!clip;
              const lifted = dragging === id;
              const target = !!dragging && !lifted && dropIndex === index;
              return (
                <View
                  key={id}
                  testID={`arrange-shot-${destination.slot.id}`}
                  style={[styles.shot, lifted && styles.front]}
                  onLayout={({ nativeEvent: { layout } }) => centers.current.set(id, layout.y + layout.height / 2)}
                >
                  <Text accessibilityRole="header" style={[styles.destination, target && styles.highlight]}>
                    <Text style={styles.number}>{destination.number} </Text>
                    {destination.slot.label}
                  </Text>
                  {target && (
                    <View style={[styles.insertion, index > order.indexOf(dragging!) ? styles.after : styles.before]} />
                  )}
                  <Animated.View
                    style={[
                      styles.card,
                      !movable && styles.fixedCard,
                      lifted && [styles.lifted, { transform: [{ translateY: translation }] }],
                    ]}
                  >
                    {movable ? (
                      <>
                        <View style={[styles.frame, fontScale > 1.6 && styles.smallFrame]} accessibilityElementsHidden>
                          {source.thumbnailTimeUs !== undefined && (
                            <ShotThumbnail uri={clip.uri} timeUs={source.thumbnailTimeUs} />
                          )}
                        </View>
                        <View style={styles.clipInfo}>
                          <Text style={styles.filename}>{clip.name}</Text>
                          <View style={styles.moves}>
                            {(["earlier", "later"] as const).map((direction) => {
                              const to = index + (direction === "earlier" ? -1 : 1);
                              const disabled = !!dragging || !ready[to];
                              return (
                                <Pressable
                                  key={direction}
                                  testID={`arrange-${direction}-${id}`}
                                  accessibilityRole="button"
                                  accessibilityLabel={`Move ${clip.name} ${direction}`}
                                  accessibilityHint={
                                    ready[to] && `Move to shot ${ready[to].number}, ${ready[to].slot.label}.`
                                  }
                                  accessibilityState={{ disabled }}
                                  disabled={disabled}
                                  onPress={() => move(id, to)}
                                  style={({ pressed }) => [
                                    styles.arrow,
                                    disabled && styles.disabled,
                                    pressed && styles.pressed,
                                  ]}
                                >
                                  <Text allowFontScaling={false} style={styles.arrowLabel}>
                                    {direction === "earlier" ? "↑" : "↓"}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>
                        <View
                          testID={`arrange-handle-${id}`}
                          accessible={false}
                          style={styles.handle}
                          onStartShouldSetResponder={() => true}
                          onResponderGrant={(event) => startDrag(id, index, event.nativeEvent.pageY)}
                          onResponderMove={(event) => trackDrag(event.nativeEvent.pageY)}
                          onResponderRelease={(event) => {
                            trackDrag(event.nativeEvent.pageY);
                            finishDrag(true);
                          }}
                          onResponderTerminationRequest={() => false}
                          onResponderTerminate={() => finishDrag(false)}
                        >
                          <View style={styles.grip} />
                          <View style={styles.grip} />
                          <View style={styles.grip} />
                        </View>
                      </>
                    ) : (
                      <Text style={[styles.status, source.status === "Missing" && styles.missing]}>
                        {source.status === "Missing" ? "Video missing" : "Empty shot"}
                      </Text>
                    )}
                  </Animated.View>
                </View>
              );
            })}
          </ScrollView>
          <View style={styles.footer}>
            <View style={styles.footerContent}>
              <View style={styles.footerAction}>
                <Action label="Cancel" testID="arrange-cancel" onPress={onCancel} />
              </View>
              <View style={styles.footerAction}>
                <Action
                  label="Apply"
                  accessibilityLabel="Apply clip order"
                  testID="arrange-apply"
                  primary
                  disabled={!!dragging}
                  onPress={applyOrder}
                />
              </View>
            </View>
          </View>
        </View>
      </ScreenShell>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  list: { padding: space[4], width: "100%", maxWidth: 480, alignSelf: "center", gap: space[4] },
  intro: { gap: space[1], marginBottom: space[1] },
  shot: { gap: space[1] },
  front: { zIndex: 2 },
  destination: { color: darkColors.text, fontSize: fontSize.md, fontWeight: "600" },
  number: { color: darkColors.textMuted, fontVariant: ["tabular-nums"] },
  highlight: { color: darkColors.accent },
  insertion: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: darkColors.accent,
    borderRadius: 2,
  },
  before: { top: -5 },
  after: { bottom: -5 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    padding: space[2],
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
  },
  lifted: { backgroundColor: darkColors.elevated, borderColor: darkColors.accent, opacity: 0.93 },
  frame: {
    width: 74,
    minHeight: 74,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: darkColors.elevated,
  },
  smallFrame: { width: 52 },
  clipInfo: { flex: 1, gap: space[1] },
  filename: { color: darkColors.text, fontSize: fontSize.md, fontWeight: "600" },
  moves: { flexDirection: "row", flexWrap: "wrap", gap: space[1] },
  arrow: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    borderRadius: radius.md,
    backgroundColor: darkColors.elevated,
  },
  arrowLabel: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "600" },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.65 },
  handle: {
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  grip: { width: 19, height: 2, borderRadius: 1, backgroundColor: darkColors.textMuted },
  fixedCard: { borderStyle: "dashed", backgroundColor: darkColors.bg, minHeight: 54, paddingHorizontal: space[3] },
  status: { color: darkColors.textMuted, fontSize: fontSize.sm },
  missing: { color: darkColors.warning },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: darkColors.border },
  footerContent: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    flexDirection: "row",
    gap: space[2],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
  },
  footerAction: { flex: 1 },
});
