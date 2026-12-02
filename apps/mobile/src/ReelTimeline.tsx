import { darkColors, fontSize, radius } from "@stackreel/ui";
import { memo, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { GestureResponderEvent } from "react-native";
import { FootageThumbnails } from "./FilmstripThumbnails";
import { getReelTimelineMedia } from "./reel-filmstrip";
import type { RoughCutGap, ShotTimeRange } from "./template-storyboard";
import { filmstripIntent } from "./trim-filmstrip";
import type { FilmstripIntent } from "./trim-filmstrip";

const inset = 5;

function rulerLabel(us: number) {
  const seconds = us / 1_000_000;
  if (seconds < 60) return `${Number(seconds.toFixed(seconds < 0.1 ? 2 : 1))}s`;
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

const TimelineRuler = memo(function TimelineRuler({ durationUs, width }: { durationUs: number; width: number }) {
  const { fontScale } = useWindowDimensions();
  if (durationUs <= 0 || width <= 0) return null;
  const labelWidth = 52 * fontScale;
  const idealStep = durationUs / Math.max(1, Math.floor(width / labelWidth));
  const base = 10 ** Math.floor(Math.log10(idealStep));
  const step = ([1, 2, 5, 10].find((factor) => factor * base >= idealStep) ?? 10) * base;
  const marks = [];
  // Leave room for the exact end time, even when the final interval is short.
  for (let us = 0; us < durationUs && width * (1 - us / durationUs) >= labelWidth; us += step) {
    marks.push(
      <View key={us} style={[styles.tick, { left: `${(us / durationUs) * 100}%` }]}>
        <Text style={styles.tickLabel}>{rulerLabel(us)}</Text>
        <View style={styles.tickMark} />
      </View>,
    );
  }
  return (
    <View style={{ height: Math.ceil(15 * fontScale) + 4 }}>
      {marks}
      <View style={[styles.tick, styles.endTick]}>
        <Text style={styles.tickLabel}>{rulerLabel(durationUs)}</Text>
        <View style={styles.tickMark} />
      </View>
    </View>
  );
});

export function ReelTimeline({
  source,
  fraction,
  roughCut,
  shotRanges,
  selectedSlotId,
  durationUs: suppliedDurationUs,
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
  const media = useMemo(() => getReelTimelineMedia(source), [source]);
  const durationUs = suppliedDurationUs ?? roughCut?.durationUs ?? media.durationUs;
  const cutTimesUs = useMemo(() => {
    const endpoints = new Set(shotRanges?.flatMap(({ startUs, endUs }) => [startUs, endUs]));
    return [...endpoints].filter((timeUs) => timeUs > 0 && timeUs < durationUs);
  }, [shotRanges, durationUs]);
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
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
        setWidth(Math.max(0, nativeEvent.layout.width - 2 * inset));
      }}
      onStartShouldSetResponder={({ nativeEvent }) => !disabled && width > 0 && nativeEvent.touches.length === 1}
      onResponderGrant={({ nativeEvent }) => {
        gesture.current = {
          id: nativeEvent.identifier,
          x: nativeEvent.locationX,
          pageX: nativeEvent.pageX,
          pageY: nativeEvent.pageY,
          width,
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
        <TimelineRuler durationUs={durationUs} width={width} />
        <View style={styles.tracks}>
          <View style={styles.frames}>
            <FootageThumbnails samples={media.samples} />
            {roughCut &&
              roughCut.durationUs > 0 &&
              roughCut.gaps.map((gap) => {
                const ratio = (gap.endUs - gap.startUs) / roughCut.durationUs;
                const showLabel = ratio * width >= 65 * fontScale;
                return (
                  <View
                    key={`${gap.slotId}/${gap.startUs}`}
                    style={[
                      styles.gap,
                      gap.missing && styles.missingGap,
                      {
                        left: `${(gap.startUs / roughCut.durationUs) * 100}%`,
                        width: `${ratio * 100}%`,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.gapSymbol, showLabel && styles.gapLabel, gap.missing && styles.missingSymbol]}
                    >
                      {showLabel ? (gap.missing ? "Missing" : "Empty") : gap.missing ? "!" : "+"}
                    </Text>
                  </View>
                );
              })}
            {durationUs > 0 && (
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
                        {
                          left: `${(startUs / durationUs) * 100}%`,
                          width: `${((endUs - startUs) / durationUs) * 100}%`,
                        },
                      ]}
                    />
                  ))}
              </>
            )}
          </View>
          {media.music && durationUs > 0 && (
            <View style={styles.musicTrack}>
              <View
                style={[
                  styles.musicSpan,
                  {
                    left: `${(media.music.startUs / durationUs) * 100}%`,
                    width: `${((media.music.endUs - media.music.startUs) / durationUs) * 100}%`,
                  },
                ]}
              >
                <Text numberOfLines={1} style={styles.musicText}>
                  {media.music.muted ? "♪  Music · muted" : "♪  Music"}
                </Text>
              </View>
            </View>
          )}
          <View style={[styles.playhead, { left: position }]}>
            <View style={styles.stem} />
            <View style={styles.cap} />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  touchSurface: { minHeight: 44, paddingHorizontal: inset, direction: "ltr" },
  disabled: { opacity: 0.55 },
  trackArea: { gap: 2 },
  tracks: { gap: 3 },
  tick: { position: "absolute", bottom: 0, alignItems: "flex-start" },
  endTick: { right: 0, alignItems: "flex-end" },
  tickLabel: { color: darkColors.textMuted, fontSize: 11, fontVariant: ["tabular-nums"] },
  tickMark: { height: 3, width: StyleSheet.hairlineWidth, backgroundColor: darkColors.textMuted },
  musicTrack: { minHeight: 17, backgroundColor: darkColors.surface, borderRadius: 2, overflow: "hidden" },
  musicSpan: {
    backgroundColor: darkColors.elevated,
    justifyContent: "center",
    minHeight: 17,
    paddingHorizontal: 5,
    borderLeftColor: darkColors.accent,
    borderLeftWidth: 2,
    overflow: "hidden",
  },
  musicText: { color: darkColors.text, fontSize: 11, fontWeight: "500" },
  frames: {
    height: 39,
    overflow: "hidden",
    borderRadius: radius.sm,
    backgroundColor: darkColors.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: darkColors.border,
  },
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
    top: 0,
    bottom: 0,
    borderWidth: 2,
    borderRadius: radius.sm,
    borderColor: darkColors.accent,
  },
  gap: {
    position: "absolute",
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: darkColors.surface,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: darkColors.textMuted,
  },
  missingGap: { backgroundColor: darkColors.elevated, borderColor: darkColors.warning },
  gapSymbol: { color: darkColors.textMuted, fontSize: fontSize.lg, fontWeight: "600" },
  gapLabel: { fontSize: fontSize.xs },
  missingSymbol: { color: darkColors.warning },
  playhead: { position: "absolute", top: -2, bottom: -1, width: 10, marginLeft: -5, alignItems: "center" },
  stem: {
    position: "absolute",
    top: 2,
    bottom: 0,
    width: 3,
    borderRadius: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: darkColors.bg,
    backgroundColor: darkColors.text,
  },
  cap: { width: 9, height: 5, borderRadius: 1, backgroundColor: darkColors.text },
});
