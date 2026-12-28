import { darkColors, radius, space } from "@stackreel/ui";
import { useEffect, useState } from "react";
import type { ComponentRef, ReactNode, Ref } from "react";
import { AccessibilityInfo, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { textStyles } from "./Screen";

export function CaptionField({
  label,
  labelAction,
  testID,
  inputRef,
  selectOnOpen = false,
  showingPreview,
  defaultText,
  maxChars,
  value,
  count,
  overLimit,
  onChange,
}: {
  label: string;
  labelAction?: ReactNode;
  testID: string;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
  selectOnOpen?: boolean;
  showingPreview: boolean;
  defaultText?: string;
  maxChars?: number | undefined;
  value: string;
  count: number;
  overLimit: boolean;
  onChange: (value: string) => void;
}) {
  const [selectOnFocus, setSelectOnFocus] = useState(selectOnOpen && value.length > 0);
  useEffect(() => {
    if (overLimit) AccessibilityInfo.announceForAccessibility(`${label} has a limit of ${maxChars} characters.`);
  }, [label, maxChars, overLimit]);

  return (
    <View style={styles.field}>
      {labelAction ? (
        <View style={styles.heading}>
          <Text style={[styles.label, styles.flexLabel]}>{label}</Text>
          {labelAction}
        </View>
      ) : (
        <Text style={styles.label}>{label}</Text>
      )}
      <TextInput
        ref={inputRef}
        selectTextOnFocus={selectOnFocus}
        onFocus={() => {
          // Android can select everything again on the first line wrap.
          if (Platform.OS === "android") setSelectOnFocus(false);
        }}
        onBlur={() => setSelectOnFocus(false)}
        accessibilityLabel={label}
        accessibilityHint={maxChars === undefined ? undefined : `Up to ${maxChars} characters`}
        testID={testID}
        value={value}
        onChangeText={onChange}
        placeholder="Hidden"
        placeholderTextColor={darkColors.textMuted}
        keyboardAppearance="dark"
        multiline
        style={[styles.input, overLimit && styles.invalid]}
      />
      {maxChars !== undefined && (
        <Text style={overLimit ? textStyles.error : textStyles.muted}>
          {count} / {maxChars} characters
          {overLimit && (showingPreview ? " · Last valid text shown" : " · Limit exceeded")}
        </Text>
      )}
      {defaultText !== undefined && (
        <Text style={textStyles.muted}>{defaultText ? `Default “${defaultText}”` : "Default is blank"}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space[1] },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space[2] },
  flexLabel: { flex: 1 },
  label: { ...textStyles.body, fontWeight: "600" },
  input: {
    ...textStyles.body,
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    minHeight: 48,
    maxHeight: 120,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  invalid: { borderColor: darkColors.danger },
});
