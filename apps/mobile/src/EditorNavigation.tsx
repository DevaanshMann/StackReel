import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Action } from "./Screen";

export function EditorNavigation({
  destination,
  editorKind,
  history,
  busy,
  canExport,
  onBack,
  onHistory,
  onExport,
}: {
  destination: "Projects" | "Templates";
  editorKind: "single" | "template";
  history: { undoLabel: string | null; redoLabel: string | null } | null;
  busy: boolean;
  canExport: boolean;
  onBack: () => void;
  onHistory: (direction: "undo" | "redo") => void;
  onExport: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 360 || fontScale > 1.2;

  return (
    <View style={styles.bar}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Back to ${destination.toLowerCase()}`}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onBack}
          style={({ pressed }) => [styles.back, (pressed || busy) && styles.dimmed]}
        >
          <View style={styles.chevron} />
          {!compact && <Text style={styles.backLabel}>{destination}</Text>}
        </Pressable>
        {history && (
          <View role="toolbar" accessibilityLabel="Edit history" style={styles.history}>
            {(["undo", "redo"] as const).map((direction) => {
              const undo = direction === "undo";
              const action = undo ? "Undo" : "Redo";
              const edit = undo ? history.undoLabel : history.redoLabel;
              const disabled = busy || !edit;
              return (
                <Pressable
                  key={direction}
                  testID={`${editorKind}-${direction}`}
                  accessibilityRole="button"
                  accessibilityLabel={edit ? `${action} ${edit}` : action}
                  accessibilityState={{ disabled }}
                  disabled={disabled}
                  onPress={() => onHistory(direction)}
                  style={({ pressed }) => [styles.historyButton, (pressed || disabled) && styles.dimmed]}
                >
                  <Text allowFontScaling={false} style={styles.historyIcon}>
                    {undo ? "↶" : "↷"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <View style={styles.exportAction}>
          <Action
            label="Export"
            testID="editor-export-open"
            disabled={busy || !canExport}
            primary={canExport}
            onPress={onExport}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: "center",
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    borderBottomColor: darkColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    backgroundColor: darkColors.bg,
  },
  row: { width: "100%", maxWidth: 440, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[1] },
  exportAction: { maxWidth: "100%", marginLeft: "auto" },
  back: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: space[2],
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    paddingLeft: space[2],
    flexGrow: 1,
  },
  chevron: {
    width: 11,
    height: 11,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    borderColor: darkColors.text,
    transform: [{ rotate: "45deg" }],
  },
  backLabel: { color: darkColors.text, fontSize: fontSize.sm, fontWeight: "600" },
  history: { flexDirection: "row", borderRadius: radius.lg, backgroundColor: darkColors.surface },
  historyButton: {
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  historyIcon: { fontSize: 26, color: darkColors.text },
  dimmed: { opacity: 0.5 },
});
