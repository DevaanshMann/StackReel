import { darkColors, radius, space } from "@stackreel/ui";
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { GestureResponderEvent } from "react-native";
import { FilmstripThumbnails } from "./FilmstripThumbnails";
import { textStyles } from "./Screen";
import type { getTemplateTrimWindow } from "./template-editor";
import { filmstripGrabOffset, filmstripIntent, filmstripStartFrame, filmstripWindow } from "./trim-filmstrip";
import type { FilmstripIntent } from "./trim-filmstrip";

export function TrimFilmstrip({
  slotId,
  uri,
  bounds,
  selectedFrame,
  disabled,
  onDrag,
  onRelease,
}: {
  slotId: string;
  uri: string;
  bounds: ReturnType<typeof getTemplateTrimWindow>;
  selectedFrame: number;
  disabled: boolean;
  onDrag: (frame: number) => void;
  onRelease: (frame: number | null) => void;
}) {
  const { firstFrame, sourceEndFrame } = bounds;
  const [width, setWidth] = useState(0);
  const [thumbnailsUnavailable, setThumbnailsUnavailable] = useState(false);
  const gesture = useRef<{
    identifier: GestureResponderEvent["nativeEvent"]["identifier"];
    pageX: number;
    pageY: number;
    locationX: number;
    trackWidth: number;
    grabOffset: number;
    intent: FilmstripIntent;
  } | null>(null);
  const { left, right } = filmstripWindow(bounds, selectedFrame, width);
  // A short window on a long recording can be narrower than one display point.
  const outlineWidth = Math.max(1, right - left);

  function cancelGesture() {
    const touch = gesture.current;
    gesture.current = null;
    if (touch?.intent === "drag") onRelease(null);
  }

  function updateGesture({ nativeEvent }: GestureResponderEvent, release: boolean) {
    const touch = gesture.current;
    if (!touch) return;
    if (nativeEvent.identifier !== touch.identifier || nativeEvent.touches.length > 1) {
      cancelGesture();
      return;
    }
    if (release) gesture.current = null;
    const dx = nativeEvent.pageX - touch.pageX;
    touch.intent = filmstripIntent(touch.intent, dx, nativeEvent.pageY - touch.pageY);
    if (touch.intent === "scroll" || (touch.intent === "pending" && !release)) return;
    // Ignore finger jitter on a tap. A drag uses the original grab point even outside the strip.
    const x = touch.intent === "drag" ? touch.locationX + dx : touch.locationX;
    const frame = filmstripStartFrame(bounds, x, touch.trackWidth, touch.grabOffset);
    if (release) onRelease(frame);
    else onDrag(frame);
  }

  return (
    <>
      <View
        testID={`trim-filmstrip-${slotId}`}
        style={styles.strip}
        pointerEvents="box-only"
        accessible={false}
        onLayout={({ nativeEvent }) => {
          if (gesture.current && gesture.current.trackWidth !== nativeEvent.layout.width) cancelGesture();
          setWidth(nativeEvent.layout.width);
        }}
        onStartShouldSetResponder={({ nativeEvent }) =>
          !disabled && width > 0 && bounds.lastStartFrame > firstFrame && nativeEvent.touches.length === 1
        }
        onResponderGrant={({ nativeEvent: { identifier, locationX, pageX, pageY } }) => {
          gesture.current = {
            identifier,
            locationX,
            pageX,
            pageY,
            trackWidth: width,
            grabOffset: filmstripGrabOffset(bounds, selectedFrame, locationX, width),
            intent: "pending",
          };
        }}
        onTouchStart={({ nativeEvent }) => {
          if (nativeEvent.touches.length > 1) cancelGesture();
        }}
        onResponderMove={(event) => updateGesture(event, false)}
        onResponderRelease={(event) => updateGesture(event, true)}
        onResponderTerminationRequest={() => gesture.current?.intent !== "drag"}
        onResponderTerminate={cancelGesture}
      >
        <FilmstripThumbnails
          uri={uri}
          firstFrame={firstFrame}
          endFrame={sourceEndFrame}
          onUnavailableChange={setThumbnailsUnavailable}
        />
        {width > 0 && (
          <>
            <View style={[styles.dim, { left: 0, width: left }]} />
            <View style={[styles.dim, { left: right, right: 0 }]} />
            <View
              testID={`trim-window-${slotId}`}
              style={[
                styles.outline,
                { left: Math.min(left, width - outlineWidth), width: outlineWidth },
                outlineWidth < 4 && styles.marker,
              ]}
            >
              {bounds.lastStartFrame > firstFrame && outlineWidth >= 36 && (
                <View style={styles.grip}>
                  <View style={styles.ridge} />
                  <View style={styles.ridge} />
                  <View style={styles.ridge} />
                </View>
              )}
            </View>
          </>
        )}
      </View>
      {thumbnailsUnavailable && <Text style={textStyles.muted}>Thumbnails unavailable.</Text>}
    </>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    direction: "ltr",
    height: 60,
    overflow: "hidden",
    borderRadius: radius.md,
    backgroundColor: darkColors.elevated,
  },
  dim: { position: "absolute", top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.6)" },
  outline: {
    position: "absolute",
    top: 0,
    bottom: 0,
    borderWidth: 3,
    borderRadius: radius.sm,
    borderColor: darkColors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  marker: { borderWidth: 0, backgroundColor: darkColors.accent },
  grip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: darkColors.accent,
    paddingHorizontal: space[1],
    paddingVertical: space[1],
    borderRadius: radius.sm,
  },
  ridge: { width: 2, height: space[2], borderRadius: radius.full, backgroundColor: darkColors.onAccent },
});
