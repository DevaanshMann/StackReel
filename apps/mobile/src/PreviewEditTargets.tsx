import type { Size } from "@stackreel/core";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { captionCharacters, captionTouchTargets } from "./preview-captions";
import type { CaptionBlock, captionsAtTime, PreviewCaption } from "./preview-captions";

const percent = (n: number): `${number}%` => `${n * 100}%`;

function MeasureCaption({
  layer,
  width,
  scale,
  onMeasure,
}: {
  layer: PreviewCaption;
  width: number;
  scale: number;
  onMeasure: (id: string, block: CaptionBlock) => void;
}) {
  const [block, setBlock] = useState<CaptionBlock>();
  const padding = layer.style.background?.paddingPx ?? 0;
  const typing = layer.animation.in === "typewriter" || layer.animation.out === "typewriter";
  const font = {
    fontSize: layer.style.sizePx * scale,
    fontWeight: /black/i.test(layer.style.font)
      ? ("900" as const)
      : /bold/i.test(layer.style.font)
        ? ("700" as const)
        : ("400" as const),
  };
  // Measure each prefix once for typewriter text. A narrow “i” and a wide “W” reveal different hit areas.
  const prefixes = useMemo(
    () =>
      block?.lines?.map((line) => {
        let prefix = "";
        return captionCharacters(line.text).map(
          (character) => (prefix += character.replace(/[\r\n\u2028\u2029]/gu, " ")),
        );
      }),
    [block],
  );
  return (
    <>
      <Text
        accessible={false}
        allowFontScaling={false}
        style={[font, { alignSelf: "flex-start", maxWidth: Math.max(1, width - 2 * padding * scale) }]}
        onTextLayout={({ nativeEvent: { lines } }) => {
          if (!lines.length) return;
          const longest = Math.max(...lines.map((line) => line.width)) / scale;
          const align = layer.style.align === "left" ? 0 : layer.style.align === "right" ? 1 : 0.5;
          const measured = lines.map((line) => ({
            x: padding + align * (longest - line.width / scale),
            y: padding + line.y / scale,
            width: line.width / scale,
            height: line.height / scale,
            text: line.text,
          }));
          const last = measured[measured.length - 1]!;
          const next = { width: longest + 2 * padding, height: last.y + last.height + padding, lines: measured };
          if (typing) setBlock(next);
          else onMeasure(layer.id, next);
        }}
      >
        {layer.text}
      </Text>
      {prefixes && block?.lines && (
        <Text
          accessible={false}
          allowFontScaling={false}
          style={[font, { position: "absolute", width: width * 2 }]}
          onTextLayout={({ nativeEvent: { lines } }) => {
            if (!block.lines || lines.length !== prefixes.flat().length) return;
            let offset = 0;
            const measured = block.lines.map((line, index) => {
              const advances = prefixes[index]!.map(() => Math.min(line.width, lines[offset++]!.width / scale));
              return { ...line, advances };
            });
            onMeasure(layer.id, { ...block, lines: measured });
          }}
        >
          {prefixes
            .flat()
            .map((prefix) => prefix + "\u200b")
            .join("\n")}
        </Text>
      )}
    </>
  );
}

export function PreviewEditTargets({
  canvas,
  layers,
  targets,
  onMeasureCaption,
  onEditCaption,
  onEditShot,
}: {
  canvas: Size;
  layers: readonly PreviewCaption[];
  targets: ReturnType<typeof captionsAtTime>;
  onMeasureCaption: (id: string, size: CaptionBlock) => void;
  onEditCaption?: ((id: string) => void) | undefined;
  onEditShot?: (() => void) | undefined;
}) {
  const [width, setWidth] = useState(0);
  const scale = width / canvas.width;
  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
    >
      {onEditShot && (
        <Pressable
          testID="preview-edit-shot"
          accessibilityRole="button"
          accessibilityLabel="Edit current shot"
          onPress={onEditShot}
          style={StyleSheet.absoluteFill}
        />
      )}
      {onEditCaption && scale > 0 && (
        <>
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[StyleSheet.absoluteFill, styles.measures]}
          >
            {layers.map((layer) => (
              <MeasureCaption key={layer.id} layer={layer} width={width} scale={scale} onMeasure={onMeasureCaption} />
            ))}
          </View>
          {captionTouchTargets(targets, scale).map(({ layer, target }) => {
            const height = target.height * scale;
            const width = target.width * scale;
            return (
              <View
                key={layer.id}
                testID={`preview-caption-${layer.id}`}
                pointerEvents="box-none"
                accessible
                accessibilityRole="button"
                accessibilityLabel={`Edit caption, ${layer.text}`}
                onAccessibilityTap={() => onEditCaption(layer.id)}
                accessibilityActions={[{ name: "activate" }]}
                onAccessibilityAction={({ nativeEvent }) => {
                  if (nativeEvent.actionName === "activate") onEditCaption(layer.id);
                }}
                style={{
                  position: "absolute",
                  left: target.x * scale,
                  top: target.y * scale,
                  width,
                  height,
                  transformOrigin: [percent(target.ax), percent(target.ay), 0],
                  transform: [{ rotate: `${target.rotationDeg}deg` }],
                }}
              >
                {target.regions.map((region, i) => (
                  <Pressable
                    key={i}
                    accessible={false}
                    onPress={() => onEditCaption(layer.id)}
                    style={{
                      position: "absolute",
                      left: region.x * scale,
                      top: region.y * scale,
                      width: region.width * scale,
                      height: region.height * scale,
                    }}
                  />
                ))}
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ measures: { opacity: 0 } });
