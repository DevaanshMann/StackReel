import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { ScreenShell, textStyles } from "./Screen";

/** Keep the reel attached to its window while a tool previews unsaved edits. */
export function EditorInspector({
  title,
  subject,
  preview,
  children,
  onApply,
  onCancel,
  onShow,
  applyTestID,
  cancelTestID,
  applyLabel = "Apply",
  applyDisabled = false,
  scrollEnabled = true,
  keyboard = false,
  error,
}: {
  title: string;
  subject?: string | undefined;
  preview: ReactNode;
  children: ReactNode;
  onApply: () => void;
  onCancel: () => void;
  onShow?: () => void;
  applyTestID: string;
  cancelTestID: string;
  applyLabel?: string;
  applyDisabled?: boolean;
  scrollEnabled?: boolean;
  keyboard?: boolean;
  error?: string | null | undefined;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const showTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(showTimer.current), []);
  const twoLineBar = width / fontScale < 235;
  const pinPreview = keyboard && height >= 560 && fontScale <= 1.5;
  const stage = <View style={[styles.stage, pinPreview && styles.pinnedStage]}>{preview}</View>;

  const heading = (
    <View style={styles.heading}>
      <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>
        {title}
      </Text>
      {!!subject && (
        <Text numberOfLines={1} style={styles.subject}>
          {subject}
        </Text>
      )}
    </View>
  );

  return (
    <Modal
      animationType="fade"
      presentationStyle="overFullScreen"
      onRequestClose={onCancel}
      onShow={() => {
        // Android sends onShow before its dialog can accept a soft keyboard request.
        if (Platform.OS === "android" && onShow) showTimer.current = setTimeout(onShow, 180);
        else onShow?.();
      }}
    >
      <ScreenShell>
        <KeyboardAvoidingView style={styles.screen} behavior={keyboard ? "padding" : undefined}>
          {twoLineBar && <View style={styles.stackedHeading}>{heading}</View>}
          <View style={styles.bar} onAccessibilityEscape={onCancel}>
            <Pressable
              testID={cancelTestID}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              onPress={onCancel}
              style={({ pressed }) => [styles.action, pressed && styles.dim]}
            >
              <Text style={styles.cancelLabel}>Cancel</Text>
            </Pressable>
            {!twoLineBar && heading}
            <Pressable
              testID={applyTestID}
              accessibilityRole="button"
              accessibilityLabel={applyLabel}
              accessibilityState={{ disabled: applyDisabled }}
              disabled={applyDisabled}
              onPress={onApply}
              style={({ pressed }) => [styles.action, styles.primary, (pressed || applyDisabled) && styles.dim]}
            >
              <Text style={styles.applyLabel}>Apply</Text>
            </Pressable>
          </View>
          {pinPreview && stage}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[styles.content, pinPreview && styles.pinnedContent]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={keyboard ? "interactive" : "none"}
            scrollEnabled={scrollEnabled}
            alwaysBounceVertical={false}
            onAccessibilityEscape={onCancel}
          >
            {!pinPreview && stage}
            <View style={styles.panel}>
              <View style={styles.controls}>
                {children}
                {!!error && (
                  <Text accessibilityRole="alert" style={textStyles.error}>
                    {error}
                  </Text>
                )}
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </ScreenShell>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: darkColors.bg },
  scroll: { flex: 1 },
  content: { flexGrow: 1 },
  pinnedContent: { backgroundColor: darkColors.surface },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    columnGap: space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: darkColors.border,
  },
  heading: { flexGrow: 1, flexShrink: 1, alignItems: "center" },
  stackedHeading: { paddingHorizontal: space[3], paddingTop: space[1] },
  title: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "700", textAlign: "center" },
  subject: { color: darkColors.textMuted, fontSize: fontSize.sm },
  action: {
    minHeight: MIN_HIT_TARGET,
    minWidth: MIN_HIT_TARGET,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: space[3],
  },
  primary: { backgroundColor: darkColors.accent, borderRadius: radius.full },
  cancelLabel: { color: darkColors.textMuted, fontSize: fontSize.md, fontWeight: "600" },
  applyLabel: { color: darkColors.onAccent, fontSize: fontSize.md, fontWeight: "700" },
  dim: { opacity: 0.5 },
  stage: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
  pinnedStage: { flexGrow: 0 },
  panel: {
    backgroundColor: darkColors.surface,
    borderTopColor: darkColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: space[4],
  },
  controls: { width: "100%", maxWidth: 520, alignSelf: "center", gap: space[2] },
});
