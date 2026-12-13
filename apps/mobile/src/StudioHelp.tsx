import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { expo } from "../app.json";
import { Action, Screen, textStyles } from "./Screen";
import notices from "./notices.json";
import { supportLinks } from "./support-links";

export function StudioHelp({ disabled }: { disabled: boolean }) {
  const [page, setPage] = useState<"help" | "notices" | null>(null);
  const [failedLink, setFailedLink] = useState<string | null>(null);
  const back = () => {
    setFailedLink(null);
    setPage(page === "notices" ? "help" : null);
  };

  async function openLink(url: string) {
    setFailedLink(null);
    try {
      await Linking.openURL(url);
    } catch {
      setFailedLink(url);
    }
  }

  return (
    <>
      <Pressable
        testID="studio-help"
        accessibilityRole="button"
        accessibilityLabel="Help and feedback"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setPage("help")}
        style={({ pressed }) => [styles.help, pressed && styles.dim]}
      >
        <Text style={styles.label}>Help</Text>
      </Pressable>
      {page && (
        <Modal animationType="slide" onRequestClose={back}>
          <Screen
            page={page}
            title={page === "notices" ? "Third-party notices" : "Help and feedback"}
            header={
              <View style={styles.bar} onAccessibilityEscape={back}>
                <Action label={page === "notices" ? "Back" : "Done"} testID="help-back" onPress={back} />
              </View>
            }
          >
            {page === "notices" ? (
              notices.map(({ title, text }) => <Notice key={title} title={title} text={text} />)
            ) : (
              <>
                <View style={styles.panel}>
                  <Text accessibilityRole="header" style={styles.heading}>
                    Share feedback
                  </Text>
                  <Text style={textStyles.body}>
                    Open a draft on GitHub. Issues are public once posted. Leave out private details, media and logs.
                  </Text>
                  <Text style={textStyles.muted}>
                    Stack Reel adds no project or device information. You choose whether to post.
                  </Text>
                  <Action
                    primary
                    label="Draft a GitHub issue"
                    testID="help-feedback"
                    onPress={() => openLink(supportLinks.feedback)}
                  />
                </View>
                <Text accessibilityRole="header" style={styles.heading}>
                  Your privacy
                </Text>
                <Text style={textStyles.body}>
                  Editing and export happen on this device. Drafts include copies of your selected media. Cloud
                  providers and device backups may sync files according to your settings.
                </Text>
                <Action
                  label="Privacy policy on GitHub"
                  testID="help-privacy"
                  onPress={() => openLink(supportLinks.privacy)}
                />
                {failedLink && (
                  <Text accessibilityRole="alert" selectable style={textStyles.error}>
                    Couldn’t open GitHub. Try again or copy this link into your browser.{"\n"}
                    {failedLink}
                  </Text>
                )}
                <Action label="Third-party notices" testID="help-notices" onPress={() => setPage("notices")} />
                <Text style={textStyles.muted}>Stack Reel {expo.version}</Text>
              </>
            )}
          </Screen>
        </Modal>
      )}
    </>
  );
}

function Notice({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const names = title.split(", ");
  const label = names.length > 1 ? `${names[0]} and ${names.length - 1} more` : title;
  return (
    <View style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.row}
      >
        <Text style={[styles.label, styles.name]}>{label}</Text>
        <Text style={styles.label}>{open ? "−" : "+"}</Text>
      </Pressable>
      {open && (
        <>
          {names.length > 1 && (
            <Text selectable style={textStyles.muted}>
              {names.join("\n")}
            </Text>
          )}
          <Text selectable style={textStyles.body}>
            {text}
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  help: { minHeight: MIN_HIT_TARGET, minWidth: MIN_HIT_TARGET, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.7 },
  label: { color: darkColors.accent, fontSize: fontSize.md, fontWeight: "600" },
  bar: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space[5], paddingVertical: space[2] },
  panel: { gap: space[3], padding: space[4], backgroundColor: darkColors.surface, borderRadius: radius.lg },
  heading: { color: darkColors.text, fontSize: fontSize.xl, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: space[2], minHeight: MIN_HIT_TARGET },
  name: { flex: 1, color: darkColors.text },
});
