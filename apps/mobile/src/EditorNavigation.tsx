import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Action } from "./Screen";

export function EditorNavigation({
  destination,
  projectTitle,
  mediaOpen,
  onToggleMedia,
  editorKind,
  history,
  busy,
  canExport,
  onBack,
  onHistory,
  onExport,
}: {
  destination: "Projects" | "Studio";
  projectTitle: string;
  mediaOpen: boolean;
  onToggleMedia: (() => void) | undefined;
  editorKind: "single" | "template";
  history: { undoLabel: string | null; redoLabel: string | null } | null;
  busy: boolean;
  canExport: boolean;
  onBack: () => void;
  onHistory: (direction: "undo" | "redo") => void;
  onExport: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 340 || fontScale > 1.45;
  return (
    <View style={styles.bar}>
      <View style={styles.row}>
        <View style={[styles.project, stacked && styles.fullRow]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mediaOpen ? "Back to editor" : `Back to ${destination.toLowerCase()}`}
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={mediaOpen ? onToggleMedia : onBack}
            style={({ pressed }) => [styles.iconButton, (pressed || busy) && styles.dimmed]}
          >
            <View style={styles.backChevron} />
          </Pressable>
          {onToggleMedia ? (
            <Pressable
              testID="editor-project-media"
              accessibilityRole="button"
              accessibilityLabel={mediaOpen ? `Return to ${projectTitle} editor` : `Project media for ${projectTitle}`}
              accessibilityHint={mediaOpen ? undefined : "Opens source media, replacement and project controls."}
              accessibilityState={{ expanded: mediaOpen, disabled: busy }}
              onPress={onToggleMedia}
              disabled={busy}
              style={({ pressed }) => [styles.projectTitle, (pressed || busy) && styles.dimmed]}
            >
              <Text numberOfLines={stacked ? 2 : 1} style={styles.title}>
                {mediaOpen ? "Project media" : projectTitle}
              </Text>
              <View style={[styles.disclosure, mediaOpen && styles.disclosureOpen]} />
            </Pressable>
          ) : (
            <Text numberOfLines={2} accessibilityRole="header" style={styles.title}>
              {projectTitle}
            </Text>
          )}
        </View>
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
                  style={({ pressed }) => [styles.iconButton, (pressed || disabled) && styles.dimmed]}
                >
                  <Text allowFontScaling={false} style={styles.historyIcon}>
                    {undo ? "↶" : "↷"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <Action
          label="Export"
          testID="editor-export-open"
          disabled={busy || !canExport}
          primary={canExport}
          onPress={onExport}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: "center",
    paddingHorizontal: space[2],
    paddingVertical: space[1],
    borderBottomColor: darkColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    backgroundColor: darkColors.bg,
  },
  row: { width: "100%", maxWidth: 540, flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  project: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" },
  fullRow: { flexBasis: "100%", flexGrow: 0 },
  projectTitle: {
    minHeight: MIN_HIT_TARGET,
    flex: 1,
    flexDirection: "row",
    gap: space[2],
    alignItems: "center",
    paddingRight: space[1],
  },
  title: { color: darkColors.text, fontSize: fontSize.md, fontWeight: "700", flexShrink: 1 },
  iconButton: { width: MIN_HIT_TARGET, height: MIN_HIT_TARGET, alignItems: "center", justifyContent: "center" },
  backChevron: {
    width: 11,
    height: 11,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    borderColor: darkColors.text,
    transform: [{ rotate: "45deg" }],
  },
  disclosure: {
    width: 7,
    height: 7,
    borderRightWidth: 1.5,
    borderBottomWidth: 1.5,
    borderColor: darkColors.textMuted,
    transform: [{ rotate: "45deg" }],
    marginBottom: 3,
  },
  disclosureOpen: { transform: [{ rotate: "225deg" }], marginBottom: 0 },
  history: { flexDirection: "row", borderRadius: radius.lg, marginLeft: "auto" },
  historyIcon: { fontSize: 24, color: darkColors.text },
  dimmed: { opacity: 0.45 },
});
