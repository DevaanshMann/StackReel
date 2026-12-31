import { getVideoThumbnails } from "@stackreel/engine";
import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { File } from "expo-file-system";
import { useKeepAwake } from "expo-keep-awake";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Action, Screen, textStyles } from "./Screen";
import type { SingleClipResolution } from "./clip-source";
import { exportStatus } from "./export-status";

type ExportSheetProps = {
  title: string;
  width: number;
  height: number;
  fps: number;
  resolution?: SingleClipResolution | undefined;
  resolutionScope: "single" | "footage";
  outputUri: string | null;
  operation: { kind: "export"; progress: number; cancelling: boolean } | { kind: "share" | "save" } | null;
  feedback: { kind: "status" | "error"; message: string; scope?: string } | null;
  onClose: () => void;
  onResolution: (resolution: SingleClipResolution) => void;
  onExport: () => void;
  onCancelExport: () => void;
  saveToFolder: boolean;
  onSave: () => void;
  onShare: () => void;
};

export function ExportSheet({
  title,
  width,
  height,
  fps,
  resolution,
  resolutionScope,
  outputUri,
  operation,
  feedback,
  onClose,
  onResolution,
  onExport,
  onCancelExport,
  saveToFolder,
  onSave,
  onShare,
}: ExportSheetProps) {
  const busy = operation !== null;
  const saveDestination = saveToFolder ? "folder" : "Photos";
  const rendering = operation?.kind === "export";
  const previous = feedback?.scope === "export";
  const posterUri = rendering ? null : outputUri;
  const longestSide = Math.max(width, height);
  const wasRendering = useRef(rendering);

  useEffect(() => {
    if (wasRendering.current && !rendering) {
      const message = feedback?.message ?? (outputUri ? "MP4 ready." : null);
      if (message) AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
    }
    wasRendering.current = rendering;
  }, [rendering, feedback, outputUri]);

  function close() {
    if (!busy) onClose();
  }

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal={!busy} onRequestClose={close}>
      <Screen title={null}>
        <View style={styles.content} onAccessibilityEscape={close} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={textStyles.heading}>
              Export
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              testID="export-sheet-close"
              disabled={busy}
              onPress={close}
              style={({ pressed }) => [styles.done, (pressed || busy) && styles.dimmed]}
            >
              <Text style={styles.doneLabel}>Done</Text>
            </Pressable>
          </View>

          <View style={styles.project}>
            <Text accessibilityRole="header" style={styles.projectName}>
              {title}
            </Text>
            <View
              accessible
              accessibilityLabel={`${width} by ${height} pixels, ${fps} frames per second, MP4`}
              style={styles.spec}
            >
              <View
                style={[
                  styles.frameTile,
                  posterUri && { width: (96 * width) / longestSide, height: (96 * height) / longestSide },
                ]}
              >
                <View
                  style={[
                    styles.frame,
                    { width: (space[8] * width) / longestSide, height: (space[8] * height) / longestSide },
                  ]}
                />
                {posterUri && <ExportPoster key={posterUri} uri={posterUri} />}
              </View>
              <View style={styles.specText}>
                <Text style={styles.dimensions}>
                  {width} × {height}
                </Text>
                <Text style={textStyles.muted}>{fps} fps · MP4</Text>
              </View>
            </View>
          </View>

          {resolution !== undefined && (
            <View style={styles.controls}>
              <Text accessibilityRole="header" style={styles.label}>
                Export resolution
              </Text>
              <View style={styles.segments}>
                {([720, 1080] as const).map((option) => {
                  const selected = option === resolution;
                  return (
                    <Pressable
                      key={option}
                      testID={`${resolutionScope}-export-${option}p`}
                      accessibilityRole="button"
                      accessibilityLabel={`${option}p export resolution`}
                      accessibilityState={{ selected, disabled: busy }}
                      disabled={busy}
                      onPress={() => onResolution(option)}
                      style={({ pressed }) => [
                        styles.segment,
                        selected && styles.selected,
                        (pressed || busy) && styles.dimmed,
                      ]}
                    >
                      <Text style={[styles.segmentLabel, selected && styles.selectedLabel]}>
                        {selected ? "✓ " : ""}
                        {option}p
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {feedback && (
            <Text accessibilityRole="alert" style={feedback.kind === "error" ? textStyles.error : textStyles.body}>
              {feedback.message}
            </Text>
          )}
          {rendering ? (
            <View style={styles.controls}>
              <ExportProgress progress={operation.progress} cancelling={operation.cancelling} />
              <Action label="Cancel export" disabled={operation.cancelling} onPress={onCancelExport} />
            </View>
          ) : (
            <View style={styles.controls}>
              {outputUri !== null && (
                <>
                  <Text accessibilityRole="header" style={previous ? styles.label : styles.ready}>
                    {previous ? "Previous MP4" : "MP4 ready"}
                  </Text>
                  <Action
                    testID="export-sheet-share"
                    label={operation?.kind === "share" ? "Sharing…" : "Share MP4"}
                    disabled={busy}
                    onPress={onShare}
                    primary={!previous}
                  />
                  <Action
                    testID="export-sheet-save"
                    label={operation?.kind === "save" ? `Saving to ${saveDestination}…` : `Save to ${saveDestination}`}
                    disabled={busy}
                    onPress={onSave}
                  />
                </>
              )}
              <Action
                testID="export-sheet-start"
                label={outputUri ? "Export again" : "Export MP4"}
                onPress={onExport}
                disabled={busy}
                primary={!outputUri || previous}
              />
            </View>
          )}
        </View>
      </Screen>
    </Modal>
  );
}

// Draft edits can reuse a cache path. Match the file version before reusing its first frame.
let lastPoster: { uri: string; modified: number; image: string } | null = null;

function ExportPoster({ uri }: { uri: string }) {
  const [image, setImage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const modified = new File(uri).modificationTime;
        if (lastPoster?.uri === uri && lastPoster.modified === modified) {
          setImage(lastPoster.image);
          return;
        }
        const [frame] = await getVideoThumbnails(uri, [0]);
        if (active && frame) {
          if (modified !== null) lastPoster = { uri, modified, image: frame };
          setImage(frame);
        }
      } catch {
        // The format tile stays visible if the cached movie cannot be sampled.
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [uri]);

  return image ? (
    <Image
      accessible={false}
      source={{ uri: image }}
      resizeMode="contain"
      style={StyleSheet.absoluteFill}
      onError={() => {
        if (lastPoster?.image === image) lastPoster = null;
        setImage(null);
      }}
    />
  ) : null;
}

function ExportProgress({ progress, cancelling }: { progress: number; cancelling: boolean }) {
  useKeepAwake();
  const { label, value } = exportStatus(progress, cancelling);
  const measured = value.now !== undefined;

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="MP4 export"
      accessibilityValue={value}
      accessibilityLiveRegion={measured ? "none" : "polite"}
      style={styles.controls}
    >
      <View style={styles.header} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text style={styles.label}>{label}</Text>
        {measured ? (
          <Text style={styles.percentage}>{value.text}</Text>
        ) : (
          <ActivityIndicator accessible={false} size="small" color={darkColors.accent} />
        )}
      </View>
      {measured && (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${value.now}%` }]} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: space[6] },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space[2],
  },
  done: {
    minHeight: MIN_HIT_TARGET,
    minWidth: MIN_HIT_TARGET,
    paddingHorizontal: space[2],
    alignItems: "center",
    justifyContent: "center",
  },
  doneLabel: { color: darkColors.accent, fontSize: fontSize.md, fontWeight: "600" },
  dimmed: { opacity: 0.55 },
  project: { backgroundColor: darkColors.surface, borderRadius: radius.xl, padding: space[5], gap: space[4] },
  projectName: { color: darkColors.text, fontSize: fontSize["2xl"], fontWeight: "700" },
  spec: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space[3],
    borderTopColor: darkColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: space[4],
  },
  frameTile: {
    width: space[12],
    height: space[12],
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: darkColors.elevated,
    overflow: "hidden",
  },
  frame: { borderColor: darkColors.accent, borderWidth: 2, borderRadius: radius.sm },
  specText: { flexGrow: 1, maxWidth: "100%" },
  dimensions: { color: darkColors.text, fontVariant: ["tabular-nums"], fontSize: fontSize.lg, fontWeight: "600" },
  controls: { gap: space[3] },
  label: { color: darkColors.text, fontSize: fontSize.md, fontWeight: "600" },
  segments: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space[1],
    padding: space[1],
    borderRadius: radius.lg,
    backgroundColor: darkColors.surface,
  },
  segment: {
    minHeight: MIN_HIT_TARGET,
    flexGrow: 1,
    maxWidth: "100%",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  selected: { backgroundColor: darkColors.elevated },
  segmentLabel: { color: darkColors.textMuted, fontSize: fontSize.md, fontWeight: "600", textAlign: "center" },
  selectedLabel: { color: darkColors.accent },
  ready: { color: darkColors.success, fontSize: fontSize.lg, fontWeight: "600" },
  percentage: { color: darkColors.accent, fontSize: fontSize.md, fontVariant: ["tabular-nums"], fontWeight: "600" },
  track: { height: space[2], borderRadius: radius.full, backgroundColor: darkColors.elevated, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: darkColors.accent, borderRadius: radius.full },
});
