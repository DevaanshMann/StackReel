import { darkColors, fontSize, radius, space } from "@stackreel/ui";
import { useState } from "react";
import type { ReactNode } from "react";
import { FlatList, StyleSheet, Text, TextInput, View } from "react-native";
import { footageFamily } from "./footage-reel";
import { getDraftProjects } from "./draft-names";
import { ProjectCard } from "./ProjectCard";
import { getSingleProjectSummary, getTemplateProjectSummary } from "./project-library";
import type { SingleProjectDraft, TemplateProjectDraft } from "./project-library";
import { Action, textStyles } from "./Screen";
import type { StoryboardShot } from "./template-storyboard";
import { trimTimeLabel } from "./TemplateTrim";
import { VideoImportActions } from "./VideoImportActions";
import { getVideoSlots, mobileTemplates } from "./template-editor";
import type { MobileTemplate, TemplateVideoSlot } from "./template-editor";
import type { SlotImportError } from "./template-video-import";
import type { VideoPickerSource } from "./video-picker";

const choices = [...mobileTemplates, footageFamily].map((template) => ({ template, slots: getVideoSlots(template) }));
type ProjectDrafts = Readonly<Record<string, Readonly<Record<string, TemplateProjectDraft>>>>;

export function TemplateProjects({
  drafts,
  filter,
  singleProjects,
  onSelectSingleClip,
  duplicating,
  busy,
  notice,
  onShowAll,
  onOpenDraft,
  onDuplicateDraft,
  onRenameDraft,
  onDeleteDraft,
  onBrowseTemplates,
}: {
  drafts: ProjectDrafts;
  filter: MobileTemplate | "single" | undefined;
  singleProjects: readonly { draftId: string; label: string; draft: SingleProjectDraft }[];
  onSelectSingleClip: (draftId: string) => void;
  duplicating: { templateId: string; draftId: string } | null;
  busy: boolean;
  notice: ReactNode;
  onShowAll: () => void;
  onOpenDraft: (template: MobileTemplate, slots: TemplateVideoSlot[], draftId: string) => void;
  onDuplicateDraft: (template: MobileTemplate, draftId: string) => void;
  onRenameDraft: (template: MobileTemplate, draftId: string, name: string) => void;
  onDeleteDraft: (template: MobileTemplate, draftId: string, deleteTarget: string) => void;
  onBrowseTemplates: () => void;
}) {
  const projects = filter === "single" ? [] : getDraftProjects(choices, drafts, filter?.id);
  const singles = !filter || filter === "single" ? singleProjects : [];
  const rows = [...singles, ...projects];
  const title = filter === "single" ? "Single-clip drafts" : filter ? `${filter.name} drafts` : "Projects";

  const [expanded, setExpanded] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState<string | null>(null);

  function closeActions() {
    setExpanded(null);
    setNameInput(null);
  }

  return (
    <FlatList
      style={styles.projectList}
      contentContainerStyle={styles.projectContent}
      data={rows}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      initialNumToRender={5}
      maxToRenderPerBatch={4}
      windowSize={3}
      keyExtractor={(item) => `${"template" in item ? item.template.id : "single"}/${item.draftId}`}
      ListHeaderComponent={
        <View style={styles.projectHeader}>
          {notice}
          <View style={styles.projectHeading}>
            <Text accessibilityRole="header" style={styles.projectTitle}>
              {title}
            </Text>
            {rows.length > 0 && (
              <Text style={textStyles.muted}>
                {rows.length} {rows.length === 1 ? "draft" : "drafts"}
              </Text>
            )}
          </View>
          {filter && <Action label="Show all projects" onPress={onShowAll} disabled={busy} />}
        </View>
      }
      ListEmptyComponent={
        <View style={[styles.panel, styles.emptyProjects]}>
          <Text style={styles.cardTitle}>
            {filter === "single"
              ? "No saved single-clip drafts"
              : filter
                ? `No saved ${filter.name} drafts`
                : "No saved drafts yet"}
          </Text>
          <Text style={textStyles.muted}>
            {filter === "single"
              ? "Import a video in the single-clip editor to start a draft."
              : filter
                ? "Make an edit in a template to start a draft."
                : "Edit a template or import a single clip to start a draft."}
          </Text>
          <Action label="Browse templates" onPress={onBrowseTemplates} />
        </View>
      }
      renderItem={({ item }) => {
        if (!("template" in item)) {
          return (
            <ProjectCard
              id={`single-${item.draftId}`}
              label={item.label}
              kindLabel="Single clip"
              summary={getSingleProjectSummary(item.draft)}
              disabled={busy}
              onOpen={() => onSelectSingleClip(item.draftId)}
            />
          );
        }
        const { template, slots, draftId, draft, label } = item;
        const key = `${template.id}/${draftId}`;
        const open = expanded === key;
        const rename = () => {
          const name = nameInput?.trim();
          if (!name || busy) return;
          closeActions();
          onRenameDraft(template, draftId, name);
        };
        return (
          <View style={styles.list}>
            <ProjectCard
              id={`${template.id}-${draftId}`}
              label={label}
              kindLabel={label === template.name ? "Template" : template.name}
              summary={getTemplateProjectSummary(slots, draft)}
              disabled={busy}
              copying={duplicating?.templateId === template.id && duplicating.draftId === draftId}
              actionsExpanded={open}
              onOpen={() => onOpenDraft(template, slots, draftId)}
              onShowActions={() => {
                setNameInput(null);
                setExpanded(open ? null : key);
              }}
            />
            {open &&
              (nameInput === null ? (
                <View style={styles.projectActions} onAccessibilityEscape={closeActions}>
                  {!draft.loadError && (
                    <>
                      <Action
                        label="Duplicate"
                        disabled={busy}
                        onPress={() => {
                          closeActions();
                          onDuplicateDraft(template, draftId);
                        }}
                      />
                      <Action
                        label="Rename"
                        disabled={busy}
                        onPress={() => setNameInput(draft.name ?? template.name)}
                      />
                    </>
                  )}
                  <Action
                    label="Delete"
                    disabled={busy}
                    onPress={() => {
                      closeActions();
                      onDeleteDraft(template, draftId, item.deleteTarget);
                    }}
                  />
                </View>
              ) : (
                <View style={styles.renameForm} onAccessibilityEscape={closeActions}>
                  <TextInput
                    autoFocus
                    selectTextOnFocus
                    accessibilityLabel="Draft name"
                    value={nameInput}
                    onChangeText={setNameInput}
                    onSubmitEditing={rename}
                    returnKeyType="done"
                    style={styles.nameInput}
                    selectionColor={darkColors.accent}
                  />
                  <View style={styles.projectActions}>
                    <Action label="Cancel" onPress={closeActions} />
                    <Action label="Save name" primary disabled={busy || !nameInput.trim()} onPress={rename} />
                  </View>
                </View>
              ))}
          </View>
        );
      }}
    />
  );
}

export type ImportRecovery = { error: SlotImportError; answer: (replace: boolean) => void };

export function TemplateVideoSlots({
  shots,
  selected,
  emptySlots,
  recoverableName,
  busy,
  importingSlotId,
  importingFrom,
  recovery,
  onSelect,
  onSelectOrdered,
  onClear,
  onRemoveClip,
}: {
  shots: readonly StoryboardShot[];
  selected: StoryboardShot;
  emptySlots: readonly TemplateVideoSlot[];
  recoverableName: string | undefined;
  busy: boolean;
  importingSlotId: string | undefined;
  importingFrom: VideoPickerSource | undefined;
  recovery: ImportRecovery | undefined;
  onSelect: (slot: TemplateVideoSlot, source: VideoPickerSource) => void;
  onSelectOrdered: (slots: readonly TemplateVideoSlot[]) => void;
  onClear: (slot: TemplateVideoSlot) => void;
  onRemoveClip?: ((slot: TemplateVideoSlot) => void) | undefined;
}) {
  const { slot, clip } = selected;
  const missing = selected.status === "Missing";
  const remove = slot.freeTrim && shots.length > 1 ? onRemoveClip : undefined;
  const replacement = !slot.freeTrim
    ? "Replace it or clear this slot."
    : remove
      ? "Replace it or remove this clip."
      : "Replace it to continue.";
  return (
    <View style={styles.list}>
      {emptySlots.length >= 2 && (
        <View style={[styles.panel, styles.slot]}>
          <Text accessibilityRole="header" style={styles.cardTitle}>
            Pick in this order
          </Text>
          <View style={styles.importList}>
            {emptySlots.map((target, index) => {
              const shotNumber = shots.findIndex(({ slot }) => slot.id === target.id) + 1;
              const pickNumber = index + 1;
              return (
                <View
                  key={target.id}
                  accessible
                  accessibilityLabel={`Pick ${pickNumber}, shot ${shotNumber}, ${target.label}, at least ${secondsLabel(target.minDurationUs, "long")}`}
                  style={styles.importRow}
                >
                  <Text style={styles.pickNumber}>{pickNumber}</Text>
                  <View style={styles.importDetails}>
                    <Text style={styles.importShot}>
                      {target.label}
                      {emptySlots.length < shots.length && (
                        <Text style={styles.shotReference}> · Shot {shotNumber}</Text>
                      )}
                    </Text>
                    <Text style={styles.importMinimum}>{secondsLabel(target.minDurationUs)} minimum</Text>
                  </View>
                </View>
              );
            })}
          </View>
          {recovery ? (
            <>
              <Text accessibilityRole="alert" style={textStyles.error}>
                {recovery.error.message}
              </Text>
              <Text style={textStyles.body}>Choose a replacement to keep your other picks in order.</Text>
              <Action
                label={`Replace ${recovery.error.slot.label} from Photos`}
                onPress={() => recovery.answer(true)}
                primary
              />
              <Action label="Cancel import" onPress={() => recovery.answer(false)} />
            </>
          ) : (
            <Action
              label={
                importingFrom === "Photos" && importingSlotId === undefined
                  ? "Importing from Photos…"
                  : "Choose videos from Photos"
              }
              onPress={() => onSelectOrdered(emptySlots)}
              disabled={busy}
              primary
            />
          )}
        </View>
      )}
      <View testID={`shot-inspector-${slot.id}`} style={[styles.panel, styles.slot]}>
        <View style={styles.slotCopy}>
          <Text accessibilityRole="header" style={styles.cardTitle}>
            Shot {selected.number} · {slot.label}
          </Text>
          {clip && (
            <>
              <Text selectable style={textStyles.body}>
                {clip.name}
              </Text>
              <Text style={textStyles.muted}>
                Source {trimTimeLabel(clip.trimInUs)} to {trimTimeLabel(clip.trimOutUs)}
                {!missing && ` · Original audio ${clip.volumePercent ?? 100}%`}
              </Text>
            </>
          )}
          {!slot.freeTrim && (
            <Text style={textStyles.muted}>
              At least {secondsLabel(slot.minDurationUs)}
              {slot.minDurationUs < slot.trimDurationUs &&
                `. Clips under ${secondsLabel(slot.trimDurationUs)} hold their final frame.`}
            </Text>
          )}
          {missing && (
            <Text accessibilityRole="alert" style={textStyles.error}>
              {recoverableName !== undefined
                ? `“${recoverableName}” is unavailable. Relink the original to keep your trim, framing, and audio level.`
                : `Saved video is missing. ${replacement}`}
            </Text>
          )}
        </View>
        {(selected.status === "Ready" || recoverableName !== undefined) && (
          <VideoImportActions
            action="Replace"
            importingFrom={importingSlotId === slot.id ? importingFrom : undefined}
            busy={busy}
            primary={false}
            slotLabel={slot.label}
            onSelect={(source) => onSelect(slot, source)}
          />
        )}
        {remove && (
          <View style={styles.slotAction}>
            <Action
              label="Remove clip"
              accessibilityLabel={`Remove ${slot.label}`}
              testID={`remove-clip-${slot.id}`}
              onPress={() => remove(slot)}
              disabled={busy}
            />
          </View>
        )}
        {!slot.freeTrim && (clip || missing) && (
          <View style={styles.slotAction}>
            <Action
              label="Clear video"
              accessibilityLabel={`Clear video for ${slot.label}`}
              testID={`clear-video-${slot.id}`}
              onPress={() => onClear(slot)}
              disabled={busy}
            />
          </View>
        )}
      </View>
    </View>
  );
}

function secondsLabel(microseconds: number, unit: "short" | "long" = "short") {
  const seconds = Number((microseconds / 1_000_000).toFixed(2));
  if (unit === "long") return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  return `${seconds} s`;
}

const styles = StyleSheet.create({
  list: { gap: space[2] },
  panel: {
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
  },
  projectActions: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  renameForm: { gap: space[2] },
  nameInput: {
    color: darkColors.text,
    backgroundColor: darkColors.surface,
    borderColor: darkColors.accent,
    borderWidth: 1,
    borderRadius: radius.md,
    minHeight: 46,
    padding: space[3],
    fontSize: fontSize.md,
  },
  projectList: { alignSelf: "center", width: "100%", maxWidth: 520 },
  projectContent: { padding: space[4], gap: space[2] },
  projectHeader: { gap: space[3], marginBottom: space[2] },
  projectHeading: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space[2],
  },
  projectTitle: { color: darkColors.text, fontSize: fontSize["3xl"], fontWeight: "700", flexShrink: 1 },
  emptyProjects: { padding: space[4], gap: space[3] },
  cardTitle: { color: darkColors.text, fontSize: fontSize.lg, fontWeight: "700" },
  slot: { padding: space[3], gap: space[2] },
  importList: { gap: space[1] },
  importRow: { flexDirection: "row", alignItems: "baseline", gap: space[2] },
  pickNumber: {
    minWidth: space[6],
    paddingHorizontal: space[1],
    paddingVertical: space[1],
    borderRadius: radius.sm,
    overflow: "hidden",
    backgroundColor: darkColors.elevated,
    color: darkColors.accent,
    fontSize: fontSize.sm,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
  importDetails: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: space[2],
  },
  importShot: { maxWidth: "100%", color: darkColors.text, fontSize: fontSize.md, fontWeight: "600" },
  shotReference: { color: darkColors.textMuted, fontSize: fontSize.sm, fontWeight: "400" },
  importMinimum: {
    maxWidth: "100%",
    color: darkColors.textMuted,
    fontSize: fontSize.sm,
    fontVariant: ["tabular-nums"],
  },
  slotCopy: { gap: space[1] },
  slotAction: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
});
