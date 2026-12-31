import { frameToUs } from "@stackreel/core";
import { getVideoThumbnails } from "@stackreel/engine";
import { darkColors } from "@stackreel/ui";
import { memo, useEffect, useMemo, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import type { ClipFrameRange } from "./clip-source";
import { sourceFrameFor } from "./clip-cuts";
import { canvas } from "./clip-source";
import type { ReelFilmstripSample } from "./reel-filmstrip";
import { filmstripSamples } from "./trim-filmstrip";

export const FilmstripThumbnails = memo(function FilmstripThumbnails({
  uri,
  cuts,
  firstFrame,
  endFrame,
  onUnavailableChange,
}: {
  uri: string;
  cuts?: readonly ClipFrameRange[] | undefined;
  firstFrame: number;
  endFrame: number;
  onUnavailableChange?: (unavailable: boolean) => void;
}) {
  const samples = useMemo(
    () =>
      filmstripSamples(firstFrame, endFrame).map((frame) => ({
        uri,
        timeUs: frameToUs(sourceFrameFor(frame, cuts), canvas.fps),
      })),
    [uri, firstFrame, endFrame, cuts],
  );
  return <FootageThumbnails samples={samples} onUnavailableChange={onUnavailableChange} />;
});

export const FootageThumbnails = memo(function FootageThumbnails({
  samples,
  onUnavailableChange,
}: {
  samples: readonly ReelFilmstripSample[];
  onUnavailableChange?: ((unavailable: boolean) => void) | undefined;
}) {
  const [result, setResult] = useState<{ samples: typeof samples; frames: (string | null)[] } | null>(null);
  const frames = result?.samples === samples ? result.frames : null;
  const unavailable = frames !== null && !frames.some(Boolean);

  useEffect(() => {
    let active = true;
    async function load() {
      const groups = new Map<string, { index: number; timeUs: number }[]>();
      samples.forEach((sample, index) => {
        if (!sample) return;
        const group = groups.get(sample.uri) ?? [];
        group.push({ index, timeUs: sample.timeUs });
        groups.set(sample.uri, group);
      });
      const frames = Array<string | null>(samples.length).fill(null);
      await Promise.all(
        Array.from(groups, async ([uri, group]) => {
          const times = [...new Set(group.map(({ timeUs }) => timeUs))];
          try {
            const thumbnails = await getVideoThumbnails(uri, times);
            for (const { index, timeUs } of group) frames[index] = thumbnails[times.indexOf(timeUs)] ?? null;
          } catch {
            // A missing source leaves only its own tiles empty.
          }
        }),
      );
      if (active) setResult({ samples, frames });
    }
    void load();
    return () => {
      active = false;
    };
  }, [samples]);

  useEffect(() => {
    onUnavailableChange?.(unavailable);
  }, [onUnavailableChange, unavailable]);

  function markUnavailable(index: number) {
    setResult((previous) => {
      if (previous?.samples !== samples || !previous.frames[index]) return previous;
      const frames = [...previous.frames];
      frames[index] = null;
      return { samples, frames };
    });
  }

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.track}
    >
      {samples.map((_, index) => {
        const frame = frames?.[index];
        return (
          <View key={index} style={styles.tile}>
            {frame && (
              <Image
                accessible={false}
                resizeMode="cover"
                source={{ uri: frame }}
                style={StyleSheet.absoluteFill}
                onError={() => markUnavailable(index)}
              />
            )}
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  track: {
    ...StyleSheet.absoluteFill,
    flexDirection: "row",
    direction: "ltr",
    backgroundColor: darkColors.elevated,
  },
  tile: { flex: 1, borderRightWidth: StyleSheet.hairlineWidth, borderColor: darkColors.border },
});
