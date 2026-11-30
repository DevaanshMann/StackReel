import { accent, darkColors, fontSize, radius } from "@stackreel/ui";
import { useMemo, useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { GestureResponderEvent } from "react-native";
import { FootageThumbnails } from "./FilmstripThumbnails";
import { getReelFilmstrip } from "./reel-filmstrip";
import type { RoughCutGap, ShotTimeRange } from "./template-storyboard";
import { filmstripIntent } from "./trim-filmstrip";
import type { FilmstripIntent } from "./trim-filmstrip";

const inset = 5;

export function ReelTimeline({
  source,
  fraction,
  roughCut,
  shotRanges,
  selectedSlotId,
  durationUs = roughCut?.durationUs,
  disabled,
  onStart,
  onChange,
  onComplete,
}: {
  source: string;
  fraction: number;
  roughCut?: { gaps: readonly RoughCutGap[]; durationUs: number } | undefined;
  shotRanges?: readonly ShotTimeRange[] | undefined;
  selectedSlotId?: string | undefined;
  durationUs?: number | undefined;
  disabled: boolean;
  onStart: (fraction: number) => void;
  onChange: (fraction: number) => void;
  onComplete: (fraction: number) => void;
}) {
  const samples = useMemo(() => getReelFilmstrip(source), [source]);
  const cutTimesUs = useMemo(() => {
    const endpoints = new Set(shotRanges?.flatMap(({ startUs, endUs }) => [startUs, endUs]));
    return [...endpoints].filter((timeUs) => timeUs > 0 && timeUs < (durationUs ?? 0));
  }, [shotRanges, durationUs]);
  const width = useRef(0);
  const gesture = useRef<{
    id: GestureResponderEvent["nativeEvent"]["identifier"];
    x: number;
    pageX: number;
    pageY: number;
    width: number;
    intent: FilmstripIntent;
    lastFraction: number;
  } | null>(null);

  function interrupt() {
    const touch = gesture.current;
    gesture.current = null;
    if (touch?.intent === "drag") onComplete(touch.lastFraction);
  }

  function scrub({ nativeEvent }: GestureResponderEvent, released: boolean) {
    const touch = gesture.current;
    if (!touch) return;
    if (disabled || nativeEvent.identifier !== touch.id || nativeEvent.touches.length > 1) {
      interrupt();
      return;
    }
    const dx = nativeEvent.pageX - touch.pageX;
    const wasDragging = touch.intent === "drag";
    touch.intent = filmstripIntent(touch.intent, dx, nativeEvent.pageY - touch.pageY);
    if (released) gesture.current = null;
    if (touch.intent === "scroll" || (touch.intent === "pending" && !released)) return;

    const x = touch.x + (touch.intent === "drag" ? dx : 0);
    const next = Math.max(0, Math.min(1, (x - inset) / touch.width));
    touch.lastFraction = next;
    if (!wasDragging) onStart(next);
    if (released) onComplete(next);
    else if (wasDragging) onChange(next);
  }

  const position = `${Math.min(1, Math.max(0, fraction)) * 100}%` as const;
  return (
    <View
      testID="preview-position-slider"
      accessible={false}
      pointerEvents="box-only"
      style={[styles.touchSurface, disabled && styles.disabled]}
      onLayout={({ nativeEvent }) => {
        width.current = nativeEvent.layout.width - 2 * inset;
      }}
      onStartShouldSetResponder={({ nativeEvent }) =>
        !disabled && width.current > 0 && nativeEvent.touches.length === 1
      }
      onResponderGrant={({ nativeEvent }) => {
        gesture.current = {
          id: nativeEvent.identifier,
          x: nativeEvent.locationX,
          pageX: nativeEvent.pageX,
          pageY: nativeEvent.pageY,
          width: width.current,
          intent: "pending",
          lastFraction: fraction,
        };
      }}
      onTouchStart={({ nativeEvent }) => {
        if (nativeEvent.touches.length > 1) interrupt();
      }}
      onResponderMove={(event) => scrub(event, false)}
      onResponderRelease={(event) => scrub(event, true)}
      onResponderTerminationRequest={() => gesture.current?.intent !== "drag"}
      onResponderTerminate={interrupt}
    >
      <View style={styles.trackArea}>
        <View style={styles.frames}>
          <FootageThumbnails samples={samples} />
          {roughCut &&
            roughCut.durationUs > 0 &&
            roughCut.gaps.map((gap) => (
              <View
                key={`${gap.slotId}/${gap.startUs}`}
                style={[
                  styles.gap,
                  gap.missing && styles.missingGap,
                  {
                    left: `${(gap.startUs / roughCut.durationUs) * 100}%`,
                    width: `${((gap.endUs - gap.startUs) / roughCut.durationUs) * 100}%`,
                  },
                ]}
              >
                <Text allowFontScaling={false} style={[styles.gapSymbol, gap.missing && styles.missingSymbol]}>
                  {gap.missing ? "!" : "+"}
                </Text>
              </View>
            ))}
          {durationUs !== undefined && durationUs > 0 && (
            <>
              {cutTimesUs.map((timeUs) => (
                <View key={timeUs} style={[styles.cut, { left: `${(timeUs / durationUs) * 100}%` }]} />
              ))}
              {shotRanges
                ?.filter(({ slotId }) => slotId === selectedSlotId)
                .map(({ startUs, endUs }) => (
                  <View
                    key={`${startUs}/${endUs}`}
                    style={[
                      styles.selectedSpan,
                      { left: `${(startUs / durationUs) * 100}%`, width: `${((endUs - startUs) / durationUs) * 100}%` },
                    ]}
                  />
                ))}
            </>
          )}
          <View style={[styles.elapsed, { width: position }]} />
        </View>
        <View style={[styles.playhead, { left: position }]}>
          <View style={styles.stem} />
          <View style={styles.cap} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  touchSurface: { height: 50, direction: "ltr" },
  disabled: { opacity: 0.55 },
  trackArea: { ...StyleSheet.absoluteFill, left: inset, right: inset },
  frames: {
    ...StyleSheet.absoluteFill,
    top: 5,
    bottom: 4,
    overflow: "hidden",
    borderRadius: radius.sm,
    backgroundColor: darkColors.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: darkColors.border,
  },
  elapsed: { position: "absolute", left: 0, bottom: 0, height: 2, backgroundColor: darkColors.accent },
  cut: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 2,
    marginLeft: -1,
    borderLeftWidth: 1,
    borderColor: darkColors.bg,
    backgroundColor: darkColors.text,
  },
  selectedSpan: {
    position: "absolute",
    top: 2,
    bottom: 3,
    borderWidth: 2,
    borderRadius: radius.sm,
    borderColor: darkColors.accent,
    backgroundColor: `${darkColors.accent}12`,
  },
  gap: {
    position: "absolute",
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: `${accent[950]}E6`,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: accent[300],
  },
  missingGap: { backgroundColor: darkColors.elevated, borderColor: darkColors.warning },
  gapSymbol: { color: accent[300], fontSize: fontSize.lg, fontWeight: "600" },
  missingSymbol: { color: darkColors.warning },
  playhead: { position: "absolute", top: 1, bottom: 1, width: 10, marginLeft: -5, alignItems: "center" },
  stem: {
    position: "absolute",
    top: 2,
    bottom: 0,
    width: 4,
    borderRadius: 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: darkColors.bg,
    backgroundColor: darkColors.text,
  },
  cap: { width: 10, height: 7, borderRadius: 2, backgroundColor: darkColors.accent },
});
