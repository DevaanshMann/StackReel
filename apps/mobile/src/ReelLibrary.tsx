import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { FootageProgress } from "./footage-import";
import samplePoster from "../assets/samples/balcony-after.jpg";
import { StudioHelp } from "./StudioHelp";
import { CoverFrame } from "./ProjectCard";
import { StudioCover } from "./StudioCover";
import type { RecentProject } from "./recent-project";
import { getVideoSlots, mobileTemplates } from "./template-editor";
import type { MobileTemplate, TemplateVideoSlot } from "./template-editor";
import { templatePosters, templatePreviews } from "./template-previews";

const examples = mobileTemplates.map((template) => ({ template, slots: getVideoSlots(template) }));
const sample = examples.find(({ template }) => template.id === "before-after")!;

type Props = {
  recentProject: RecentProject | undefined;
  onOpenRecent: () => void;
  busy: boolean;
  preparingSample: boolean;
  importing?: (FootageProgress & { cancel: () => void }) | undefined;
  sampleError: string | undefined;
  onEditSample: (template: MobileTemplate, slots: TemplateVideoSlot[]) => void;
  onWatchExample: (template: MobileTemplate, source: number) => void;
  onNewDraft: (template: MobileTemplate, slots: TemplateVideoSlot[]) => void;
  onStartWithFootage: () => void;
};

export function FootageImportProgress({ importing }: { importing: NonNullable<Props["importing"]> }) {
  const progress = importing.kind === "importing" ? importing : undefined;
  const progressLabel = progress ? `Importing clip ${progress.number} of ${progress.total}` : "Preparing footage";
  return (
    <View style={styles.importRow}>
      <View
        style={styles.featureCopy}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={progress ? `${progressLabel}, ${progress.filename}` : progressLabel}
        accessibilityLiveRegion="polite"
        accessibilityValue={progress ? { min: 0, max: progress.total, now: progress.number - 1 } : undefined}
      >
        <Text style={styles.importTitle}>{progressLabel}</Text>
        {progress && (
          <Text numberOfLines={2} style={styles.importName}>
            {progress.filename}
          </Text>
        )}
      </View>
      <Pressable
        testID="cancel-footage-import"
        accessibilityRole="button"
        accessibilityLabel="Cancel footage import"
        onPress={importing.cancel}
        style={styles.importCancel}
      >
        <Text style={styles.importTitle}>Cancel</Text>
      </Pressable>
    </View>
  );
}

export function ReelLibrary({
  recentProject,
  onOpenRecent,
  busy,
  preparingSample,
  importing,
  sampleError,
  onEditSample,
  onWatchExample,
  onNewDraft,
  onStartWithFootage,
}: Props) {
  const { width, fontScale } = useWindowDimensions();
  const largeType = fontScale > 1.35 || width < 350;
  const openSample = () => onEditSample(sample.template, sample.slots);
  const cover = recentProject?.summary.cover;
  const featureTitle = recentProject?.label ?? "Balcony in bloom";
  const featureMeta = recentProject
    ? [
        recentProject.kindLabel,
        recentProject.summary.detail,
        recentProject.summary.tone === "warning" && recentProject.summary.status,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Sample reel · 8 sec · 2 shots";

  return (
    <>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.wordmark}>
          Stack Reel
        </Text>
        <View style={styles.headingActions}>
          <StudioHelp disabled={busy} />
          <Pressable
            testID="start-with-footage"
            accessibilityRole="button"
            accessibilityLabel="Start a new reel from footage"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={onStartWithFootage}
            style={({ pressed }) => [styles.create, pressed && styles.dim]}
          >
            <Text accessible={false} allowFontScaling={false} style={styles.plus}>
              ＋
            </Text>
            <Text style={styles.createText}>New reel</Text>
          </Pressable>
        </View>
      </View>
      {importing && <FootageImportProgress importing={importing} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${recentProject ? "Continue editing" : "Edit sample reel"}, ${featureTitle}, ${featureMeta}`}
        accessibilityState={{ disabled: busy, busy: preparingSample }}
        testID={recentProject ? "continue-recent-project" : "edit-sample-before-after"}
        onPress={recentProject ? onOpenRecent : openSample}
        disabled={busy}
        style={({ pressed }) => [styles.feature, pressed && styles.dim]}
      >
        <View style={styles.featureFrame}>
          {recentProject ? (
            cover ? (
              <View
                key={JSON.stringify(cover)}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <CoverFrame {...cover} />
                {!busy && <StudioCover {...cover} />}
              </View>
            ) : (
              <Text style={styles.noCover}>{recentProject.summary.status}</Text>
            )
          ) : (
            <Image source={samplePoster} accessible={false} style={styles.image} />
          )}
        </View>
        <View style={styles.featureCaption}>
          <View style={styles.featureCopy}>
            <Text style={styles.eyebrow}>
              {recentProject ? "Continue editing" : preparingSample ? "Opening sample…" : "Edit sample reel"}
            </Text>
            <Text style={styles.featureTitle}>{featureTitle}</Text>
            <Text style={styles.meta}>{featureMeta}</Text>
          </View>
          <View accessible={false} style={styles.chevron} />
        </View>
      </Pressable>
      {sampleError && (
        <Text accessibilityRole="alert" style={styles.error}>
          {sampleError}
        </Text>
      )}
      <Text accessibilityRole="header" style={styles.section}>
        Templates
      </Text>
      <View style={styles.grid}>
        {examples.map(({ template, slots }) => {
          const details = `${template.durationUs / 1_000_000} sec · ${slots.length} shots`;
          const source = templatePreviews[template.id];
          return (
            <View key={template.id} style={[styles.card, largeType && styles.fullCard]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Use ${template.name} template, ${details}`}
                accessibilityState={{ disabled: busy }}
                testID={`use-template-${template.id}`}
                onPress={() => onNewDraft(template, slots)}
                disabled={busy}
                style={({ pressed }) => pressed && styles.dim}
              >
                <Image source={templatePosters[template.id]} accessible={false} style={styles.poster} />
                <View style={styles.cardCopy}>
                  <Text style={styles.cardTitle}>{template.name}</Text>
                  <Text style={styles.meta}>{details}</Text>
                </View>
              </Pressable>
              {source !== undefined && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Watch ${template.name} example`}
                  accessibilityState={{ disabled: busy }}
                  testID={`watch-example-${template.id}`}
                  disabled={busy}
                  onPress={() => onWatchExample(template, source)}
                  style={({ pressed }) => [styles.previewTarget, pressed && styles.dim]}
                >
                  <View style={styles.previewCircle}>
                    <View style={styles.play} />
                  </View>
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
      {recentProject && (
        <Pressable
          accessibilityRole="button"
          testID="edit-sample-before-after"
          disabled={busy}
          accessibilityState={{ disabled: busy }}
          onPress={openSample}
          style={({ pressed }) => [styles.sampleLink, pressed && styles.dim]}
        >
          <Text style={styles.linkText}>{preparingSample ? "Opening sample…" : "Edit Balcony in bloom sample"}</Text>
        </Pressable>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  importRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    padding: space[3],
    backgroundColor: darkColors.surface,
    borderRadius: radius.lg,
  },
  importTitle: { color: darkColors.text, fontWeight: "600", fontSize: fontSize.md },
  importName: { color: darkColors.textMuted, fontSize: fontSize.sm },
  importCancel: {
    minHeight: MIN_HIT_TARGET,
    minWidth: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space[2],
  },

  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space[2],
    flexWrap: "wrap",
  },
  wordmark: { color: darkColors.text, fontSize: fontSize["3xl"], fontWeight: "800", letterSpacing: -1.1 },
  headingActions: { flexDirection: "row", alignItems: "center", gap: space[2], flexWrap: "wrap" },
  create: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space[1],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    minHeight: MIN_HIT_TARGET,
    backgroundColor: darkColors.accent,
    borderRadius: radius.full,
  },
  plus: { color: darkColors.onAccent, fontWeight: "600", fontSize: fontSize.lg },
  createText: { color: darkColors.onAccent, fontSize: fontSize.md, fontWeight: "700" },
  feature: { backgroundColor: darkColors.surface, borderRadius: radius.xl, overflow: "hidden" },
  featureFrame: {
    aspectRatio: 2.15,
    backgroundColor: darkColors.elevated,
    alignItems: "center",
    justifyContent: "center",
  },
  image: { width: "100%", height: "100%", resizeMode: "cover" },
  noCover: { color: darkColors.textMuted, fontSize: fontSize.md },
  featureCaption: { flexDirection: "row", alignItems: "center", padding: space[4], gap: space[3] },
  featureCopy: { flex: 1, gap: space[1] },
  eyebrow: { color: darkColors.accent, fontWeight: "600", fontSize: fontSize.sm },
  featureTitle: { color: darkColors.text, fontSize: fontSize["2xl"], fontWeight: "700", letterSpacing: -0.6 },
  meta: { color: darkColors.textMuted, fontSize: fontSize.sm },
  chevron: {
    width: 11,
    height: 11,
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderColor: darkColors.accent,
    transform: [{ rotate: "45deg" }],
    marginRight: space[2],
  },
  section: { color: darkColors.text, fontSize: fontSize.xl, fontWeight: "700", marginTop: space[1] },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: space[3] },
  card: { width: "48.5%", backgroundColor: darkColors.surface, borderRadius: radius.lg, overflow: "hidden" },
  fullCard: { width: "100%" },
  poster: { width: "100%", height: undefined, aspectRatio: 1.65, resizeMode: "cover" },
  cardCopy: { padding: space[3], gap: space[1] },
  cardTitle: { color: darkColors.text, fontSize: fontSize.md, fontWeight: "700" },
  previewTarget: {
    position: "absolute",
    top: 0,
    right: 0,
    minWidth: MIN_HIT_TARGET,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  previewCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#101214D9",
    alignItems: "center",
    justifyContent: "center",
  },
  play: {
    width: 0,
    height: 0,
    borderLeftWidth: 10,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderColor: "transparent",
    borderLeftColor: darkColors.text,
    marginLeft: 2,
  },
  sampleLink: { minHeight: MIN_HIT_TARGET, justifyContent: "center", alignItems: "center" },
  linkText: { color: darkColors.accent, fontSize: fontSize.md, fontWeight: "600" },
  dim: { opacity: 0.7 },
  error: { color: darkColors.danger, fontSize: fontSize.sm },
});
