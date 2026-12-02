import type { Size } from "@stackreel/core";
import { MIN_HIT_TARGET } from "@stackreel/ui";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { captionsAtTime, PreviewCaption } from "./preview-captions";

const percent = (n: number): `${number}%` => `${n * 100}%`;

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
  onMeasureCaption: (id: string, size: Size) => void;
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
              <Text
                key={layer.id}
                accessible={false}
                allowFontScaling={false}
                style={{
                  alignSelf: "flex-start",
                  maxWidth: width,
                  fontSize: layer.style.sizePx * scale,
                  padding: (layer.style.background?.paddingPx ?? 0) * scale,
                  fontWeight: /black/i.test(layer.style.font) ? "900" : /bold/i.test(layer.style.font) ? "700" : "400",
                }}
                onLayout={({ nativeEvent: { layout } }) => {
                  onMeasureCaption(layer.id, { width: layout.width / scale, height: layout.height / scale });
                }}
              >
                {layer.text}
              </Text>
            ))}
          </View>
          {targets.map(({ layer, target }) => {
            const height = target.height * scale;
            const width = target.width * scale;
            const vertical = Math.max(2, (MIN_HIT_TARGET - height) / 2);
            const horizontal = Math.max(2, (MIN_HIT_TARGET - width) / 2);
            return (
              <Pressable
                key={layer.id}
                testID={`preview-caption-${layer.id}`}
                accessibilityRole="button"
                accessibilityLabel={`Edit caption, ${layer.text}`}
                onPress={() => onEditCaption(layer.id)}
                hitSlop={{ top: vertical, bottom: vertical, left: horizontal, right: horizontal }}
                style={{
                  position: "absolute",
                  left: target.x * scale,
                  top: target.y * scale,
                  width,
                  height,
                  transformOrigin: [percent(target.ax), percent(target.ay), 0],
                  transform: [{ rotate: `${target.rotationDeg}deg` }],
                }}
              />
            );
          })}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ measures: { opacity: 0 } });
