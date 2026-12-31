import { frameToUs, usToFrame } from "@stackreel/core";
import { addExportProgressListener, cancelExport, exportMP4, probeVideo } from "@stackreel/engine";
import { darkColors, fontSize, radius, space } from "@stackreel/ui";
import { randomUUID } from "expo-crypto";
import { File } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  AccessibilityInfo,
  ActionSheetIOS,
  Alert,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { ArrangeClipsSheet } from "./ArrangeClipsSheet";
import { ClipPreview, PreviewFrame, errorMessage, tryPreviewSource } from "./ClipPreview";
import type { ClipPreviewRef } from "./ClipPreview";
import { EditorNavigation } from "./EditorNavigation";
import { ExportSheet } from "./ExportSheet";
import { ReframeSheet } from "./ReframeSheet";
import { Action, Screen, ScreenShell, textStyles } from "./Screen";
import type { ScreenRef } from "./Screen";
import { ShotStoryboard } from "./ShotStoryboard";
import { FootageCaptionEditor, SingleClipCaptionEditor } from "./SingleClipCaptionEditor";
import { FootagePlaybackEditor } from "./FootagePlaybackEditor";
import { applyFootageCaptions, footageCaptionEdit } from "./footage-captions";
import { footageTimeline } from "./footage-timing";
import type { FootageSpan } from "./footage-timing";
import { SingleClipFramePanel } from "./SingleClipFramePanel";
import { SingleClipToolDock } from "./SingleClipToolDock";
import { SingleClipCut } from "./SingleClipCut";
import { remapCutPlayhead } from "./clip-cuts";
import { SingleClipTrim } from "./SingleClipTrim";
import { TemplateExample } from "./TemplateExample";
import { TemplateMusicControls } from "./TemplateMusicControls";
import { TemplateMusicStart } from "./TemplateMusicStart";
import { FootageImportProgress, ReelLibrary } from "./ReelLibrary";
import { TemplateProjects, TemplateVideoSlots } from "./TemplateSelection";
import type { ImportRecovery } from "./TemplateSelection";
import { TemplateShotToolDock } from "./TemplateShotToolDock";
import { TemplateTextEditor } from "./TemplateTextEditor";
import { TemplateTrim } from "./TemplateTrim";
import { TemplateVolume, VolumeSheet } from "./TemplateVolume";
import { VideoImportActions } from "./VideoImportActions";
import { canvas as singleClipCanvas, exportCanvases } from "./clip-source";
import type { ClipFrameRange, SingleClipFit, SingleClipResolution } from "./clip-source";
import { clearDraftExport, restoreDraftExport, retainDraftExport } from "./draft-export";
import { discardPickerCopy } from "./draft-files";
import { saveExportToFolder } from "./save-export-to-folder";
import { FootageTrim } from "./FootageTrim";
import type { FootageProgress } from "./footage-import";
import { addFootageClips, startFootageDraft } from "./footage-import";
import {
  arrangeFootage,
  duplicateFootageClip,
  footageFamily,
  footageTemplate,
  mapFootagePlayhead,
  replaceFootageMedia,
  splitFootageClip,
} from "./footage-reel";
import { getNamedDrafts, nextDraftName } from "./draft-names";
import {
  canResumeTemplate,
  getRecentProject,
  readLastOpened,
  recentDraftKey,
  rememberLastOpened,
} from "./recent-project";
import { getReframePreviewCueUs } from "./reframe-preview";
import {
  createSingleClipDraftId,
  createSingleClipDraftSession,
  createSingleClipSource,
  cutSingleClipDraft,
  deleteSingleClipDraft,
  importSingleClipDraft,
  legacySingleClipDraftId,
  listSingleClipDraftIds,
  loadSingleClipDraft,
  MissingSingleClipVideoError,
  relinkSingleClipDraft,
  setSingleClipCaption,
  setSingleClipCaptions,
  setSingleClipExportResolution,
  setSingleClipFit,
  setSingleClipReframe,
  setSingleClipVolume,
  trimSingleClipDraft,
} from "./single-clip-draft";
import type { SingleClip, SingleClipRecovery } from "./single-clip-draft";
import {
  clearTemplateMusic,
  clearTemplateVideoSlot,
  createTemplateDraftSession,
  createFootagePlaybackPreview,
  createDraftSource,
  deleteTemplateDraft,
  duplicateTemplateDraft,
  listTemplateDraftIds,
  loadTemplateDraft,
  removeFootageClip,
  renameTemplateDraft,
} from "./template-drafts";
import type { TemplateDraftEdits, TemplateDraftSession } from "./template-drafts";
import {
  createTemplatePreviewSource,
  getVideoSlots,
  getEmptyVideoSlots,
  getTemplateGainDb,
  getTemplateTextFields,
  mobileTemplates,
  reorderTemplateClips,
  setTemplateClipReframe,
  setTemplateClipTrim,
  setTemplateClipVolume,
  setTemplateMusicStart,
  setTemplateMusicVolume,
} from "./template-editor";
import type {
  MobileTemplate,
  TemplateClip,
  TemplateMusic,
  TemplateTextOverrides,
  TemplateVideoSlot,
} from "./template-editor";
import { importTemplateMusic } from "./template-music-import";
import type { MusicSource } from "./template-music-import";
import { getTemplateSafeZoneGuide } from "./template-safe-zones";
import { createBeforeAfterSample } from "./template-sample";
import {
  getRoughCutGaps,
  getSelectedShot,
  getShotAtTime,
  getShotTimeRanges,
  getStoryboardCueTimes,
  getStoryboardShots,
} from "./template-storyboard";
import { importTemplateVideos, removeCachedFile, SlotImportError } from "./template-video-import";
import { remapTrimmedPlayhead, trimOutPreviewUs } from "./trim-filmstrip";
import { pickVideo } from "./video-picker";
import type { VideoPickerSource } from "./video-picker";
import { getVolumeGainDb } from "./volume";

type SingleDraft = {
  clip: SingleClip | null;
  outputUri: string | null;
  loadError?: string;
  recovery?: SingleClipRecovery;
};
type SingleDrafts = Readonly<Record<string, SingleDraft>>;
type TemplateDraft = TemplateDraftEdits & {
  source: string | null;
  outputUri: string | null;
  missingSlots: readonly string[];
  recoverableSlots: Readonly<Record<string, string>>;
  missingMusic: boolean;
  loadError?: string;
};
type TemplateDrafts = Readonly<Record<string, Readonly<Record<string, TemplateDraft>>>>;
type HistoryLabels = Pick<TemplateDraftSession, "undoLabel" | "redoLabel">;
type HistoryDirection = "undo" | "redo";
type Home = { kind: "home"; tab: HomeTab; filter?: MobileTemplate | "single" };
type TemplateEditor = {
  kind: "template";
  template: MobileTemplate;
  draftId: string;
  slots: TemplateVideoSlot[];
  initialDraft?: TemplateDraft;
  home: Home;
};
type Editor = Home | { kind: "single"; draftId: string; home: Home } | TemplateEditor;
type ImportOperation = { kind: "import"; source: VideoPickerSource; slotId?: string; relink?: boolean };
type SlotEdit = {
  kind: "trim" | "volume" | "reframe";
  editor: TemplateEditor;
  slot: TemplateVideoSlot;
  clip: TemplateClip;
  cueUs: number;
  previewCueUs: number;
};
type SingleEdit = {
  kind: "single-cut" | "single-trim" | "single-volume" | "single-caption" | "single-reframe";
  clip: SingleClip;
  cueUs: number;
};
type MusicEdit = { kind: "music-volume" | "music-start"; editor: TemplateEditor; music: TemplateMusic; cueUs: number };
type TextEdit = {
  kind: "text";
  editor: TemplateEditor;
  textOverrides: TemplateTextOverrides;
  fieldId: string;
  showLayerPicker: boolean;
  cueUs: number;
  previewCueUs: number;
};
type ExportJob = { kind: "export"; id: string; cancelling: boolean };
type ExportSheetSession = { kind: "export-sheet" };
type Operation =
  | ImportOperation
  | { kind: "sample" | "split-clip" | "duplicate-clip" }
  | { kind: "footage"; importing?: FootageProgress & { cancel: () => void } }
  | { kind: "example"; template: MobileTemplate; source: number }
  | { kind: "fullscreen" }
  | ExportSheetSession
  | SlotEdit
  | SingleEdit
  | MusicEdit
  | { kind: "arrange"; cueUs: number }
  | { kind: "speed" | "transition"; slotId: string; cueUs: number }
  | { kind: "footage-caption"; span: FootageSpan; label: string; cueUs: number; localCueUs: number }
  | TextEdit
  | { kind: HistoryDirection }
  | { kind: "duplicate"; templateId: string; draftId: string }
  | { kind: "import-music"; source: MusicSource; relink: boolean }
  | { kind: "clear-video" | "remove-music" | "share" | "save" | "delete" }
  | ExportJob;
type Activity =
  | Exclude<Operation, ExportJob | ImportOperation>
  | (ImportOperation & { recovery?: ImportRecovery })
  | (ExportJob & { progress: number });
type Feedback = {
  kind: "error" | "status";
  message: string;
  slotId?: string;
  scope?: "music" | "history" | "framing" | "relink" | "export";
};

const homeTabs = [
  { id: "templates", label: "Studio" },
  { id: "projects", label: "Projects" },
] as const;
type HomeTab = (typeof homeTabs)[number]["id"];

const emptySingleDraft: SingleDraft = { clip: null, outputUri: null };
const emptyTemplateDraft: TemplateDraft = {
  clips: {},
  textOverrides: {},
  music: null,
  source: null,
  outputUri: null,
  missingSlots: [],
  recoverableSlots: {},
  missingMusic: false,
  recoverableMusic: null,
};

const firstScreen: Home = { kind: "home", tab: "templates" };
const emptyHistoryLabels: HistoryLabels = { undoLabel: null, redoLabel: null };
const slotEditLabels: Record<SlotEdit["kind"], string> = {
  trim: "trim",
  reframe: "reframe",
  volume: "clip volume",
};

function readSingleDraft(draftId: string): SingleDraft | null {
  try {
    const clip = loadSingleClipDraft(draftId);
    return clip ? { clip, outputUri: null } : null;
  } catch (cause) {
    if (cause instanceof MissingSingleClipVideoError) {
      return { ...emptySingleDraft, loadError: "Saved video unavailable. Relink to resume.", recovery: cause.recovery };
    }
    return { ...emptySingleDraft, loadError: "Couldn’t reopen the saved single-clip draft." };
  }
}

function singleExportSource(clip: SingleClip) {
  return clip.exportResolution === 720 ? clip.source : createSingleClipSource(clip, clip.exportResolution);
}

function restoreSingleOutput(draftId: string, draft: SingleDraft | null) {
  if (!draft?.clip || draft.outputUri) return draft;
  const uri = restoreDraftExport({ kind: "single", draftId }, singleExportSource(draft.clip));
  return uri ? { ...draft, outputUri: uri } : draft;
}

function getEditorDraft(drafts: TemplateDrafts | null, editor: Editor) {
  return editor.kind === "template"
    ? (drafts?.[editor.template.id]?.[editor.draftId] ?? editor.initialDraft ?? emptyTemplateDraft)
    : emptyTemplateDraft;
}

function openDraftSession(editor: Editor, drafts: TemplateDrafts | null, singles: SingleDrafts) {
  if (editor.kind === "single" && !singles[editor.draftId]?.loadError) {
    return { kind: editor.kind, history: createSingleClipDraftSession(editor.draftId) } as const;
  }
  if (editor.kind === "template" && !getEditorDraft(drafts, editor).loadError) {
    return { kind: editor.kind, history: createTemplateDraftSession(editor.template, editor.draftId) } as const;
  }
  return null;
}

function getSlotPreviewTemplateGainDb(template: MobileTemplate, slotId: string) {
  // An isolated preview uses the first authored occurrence of a slot.
  for (const track of template.tracks) {
    if (track.type !== "video") continue;
    const item = track.items.find((item) => item.slot === slotId);
    if (item) return item.gainDb;
  }
  return undefined;
}

function chooseFootageAction<T extends string>(
  title: string,
  options: readonly [T, T],
  message?: string,
): Promise<T | null> {
  return new Promise((resolve) => {
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title,
          ...(message && { message }),
          options: [...options, "Cancel"],
          cancelButtonIndex: 2,
          userInterfaceStyle: "dark",
        },
        (index) => resolve(options[index] ?? null),
      );
    } else {
      Alert.alert(
        title,
        message,
        [
          ...options.map((option) => ({ text: option, onPress: () => resolve(option) })),
          { text: "Cancel", style: "cancel", onPress: () => resolve(null) },
        ],
        { cancelable: true, onDismiss: () => resolve(null) },
      );
    }
  });
}

export default function App() {
  const mounted = useRef(false);
  const editorScreenRef = useRef<ScreenRef>(null);
  const reelPreviewRef = useRef<ClipPreviewRef>(null);
  const pendingEditCueUs = useRef<number | undefined>(undefined);
  const frameButtonRef = useRef<ComponentRef<typeof Pressable>>(null);
  const [frameOpen, setFrameOpen] = useState(false);
  const [mediaPanel, setMediaPanel] = useState<"media" | "music" | null>(null);
  const [workspaceHeight, setWorkspaceHeight] = useState(0);
  const activeOperation = useRef<Operation | null>(null);
  const pendingImportChoice = useRef<ImportRecovery["answer"] | null>(null);
  const currentEditor = useRef<Editor>(firstScreen);
  const currentTemplateDrafts = useRef<TemplateDrafts | null>(null);
  const currentDraftSession = useRef<ReturnType<typeof openDraftSession>>(null);
  const [discoveryErrors, setDiscoveryErrors] = useState<string[]>([]);
  const [lastOpened, setLastOpened] = useState(readLastOpened);
  const [route, setEditor] = useState<Editor>(firstScreen);
  const [selectedSlotId, setSelectedSlotId] = useState<string>();
  const [activity, setActivity] = useState<Activity | null>(null);
  const [singleDrafts, setSingleDrafts] = useState<SingleDrafts>({});
  const currentSingleDrafts = useRef(singleDrafts);
  const [templateDrafts, setTemplateDrafts] = useState<TemplateDrafts | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  useEffect(() => {
    if (feedback?.kind === "error" && feedback.slotId) AccessibilityInfo.announceForAccessibility(feedback.message);
  }, [feedback]);
  const [historyLabels, setHistoryLabels] = useState(emptyHistoryLabels);

  const templateDraft = getEditorDraft(templateDrafts, route);
  const footageShots = templateDraft.footageShots;
  const spans = useMemo(() => footageTimeline(footageShots ?? []), [footageShots]);
  const footageResolution = footageShots ? (templateDraft.exportResolution ?? 720) : undefined;
  const editor = useMemo<Editor>(() => {
    if (route.kind !== "template" || !footageShots) return route;
    const template = footageTemplate(footageShots, footageResolution);
    return { ...route, template, slots: getVideoSlots(template) };
  }, [route, footageShots, footageResolution]);
  const template = editor.kind === "template" ? editor.template : null;
  const cueTimes = useMemo(() => (template ? getStoryboardCueTimes(template) : {}), [template]);
  const textFields = useMemo(() => (template ? getTemplateTextFields(template) : []), [template]);
  const editableCaptionIds = useMemo(() => textFields.map(({ id }) => id), [textFields]);
  const shots = useMemo(
    () =>
      editor.kind === "template"
        ? getStoryboardShots(editor.slots, templateDraft.clips, templateDraft.missingSlots)
        : [],
    [editor, templateDraft.clips, templateDraft.missingSlots],
  );
  const readySlots = shots.filter((shot) => shot.status === "Ready").map((shot) => shot.slot);
  const shotRanges = useMemo(() => (template ? getShotTimeRanges(template, shots) : []), [template, shots]);
  const selectedShot = getSelectedShot(shots, selectedSlotId);
  const effectiveSlotId = selectedShot?.slot.id;
  const selectedSpan = spans.find((span) => span.id === effectiveSlotId);
  // Keep the initial selection when its footage arrives or its readiness changes.
  useEffect(() => {
    if (effectiveSlotId !== undefined && effectiveSlotId !== selectedSlotId) {
      setSelectedSlotId((current) => (current === selectedSlotId ? effectiveSlotId : current));
    }
  }, [effectiveSlotId, selectedSlotId]);
  const canRelinkShot =
    selectedShot?.status === "Missing" && Object.hasOwn(templateDraft.recoverableSlots, selectedShot.slot.id);
  const singleDraft = editor.kind === "single" ? (singleDrafts[editor.draftId] ?? emptySingleDraft) : emptySingleDraft;
  const activeSavedProject =
    (editor.kind === "template" && canResumeTemplate(templateDraft)) ||
    (editor.kind === "single" && (singleDraft.clip || singleDraft.recovery))
      ? recentDraftKey(editor)
      : null;
  useEffect(() => {
    if (activeSavedProject && activeSavedProject !== lastOpened) {
      rememberLastOpened(activeSavedProject);
      setLastOpened(activeSavedProject);
    }
  }, [activeSavedProject, lastOpened]);
  const singleProjects = useMemo(
    () => getNamedDrafts(singleDrafts, (draft) => draft.clip?.name ?? draft.recovery?.name ?? "Single-clip draft"),
    [singleDrafts],
  );
  const recentProject = useMemo(
    () => (templateDrafts ? getRecentProject(lastOpened, templateDrafts, singleProjects) : undefined),
    [lastOpened, templateDrafts, singleProjects],
  );
  const singleProjectLabel =
    editor.kind === "single" ? singleProjects.find((project) => project.draftId === editor.draftId)?.label : undefined;
  const readySource = template ? templateDraft.source : (singleDraft.clip?.source ?? null);
  // Only a complete source belongs in export history or the saved MP4 record.
  const preview = useMemo(() => {
    if (!template || readySource || templateDraft.loadError) return { source: readySource, error: null };
    return tryPreviewSource(
      () =>
        createTemplatePreviewSource(template, templateDraft.clips, templateDraft.textOverrides, templateDraft.music),
      "Couldn’t preview this rough cut.",
    );
  }, [template, readySource, templateDraft]);
  // A changed render plan mounts a new player. An unchanged edit resumes the existing one.
  useLayoutEffect(() => {
    if (activity !== null) return;
    const cueUs = pendingEditCueUs.current;
    pendingEditCueUs.current = undefined;
    if (cueUs === undefined) return;
    if (footageShots && template) {
      // Select immediately, including during undo before the new player has loaded.
      const slot = getShotAtTime(shotRanges, cueUs, template.durationUs);
      if (slot && slot !== effectiveSlotId) setSelectedSlotId(slot);
    }
    reelPreviewRef.current?.cueShot(cueUs);
  });
  const outputUri = template ? templateDraft.outputUri : singleDraft.outputUri;
  const canvas = template?.canvas ?? singleClipCanvas;
  const fullScreen = activity?.kind === "fullscreen";
  const busy = activity !== null && !fullScreen;

  useEffect(() => {
    const drafts: Record<string, Record<string, TemplateDraft>> = {};
    const failed: string[] = [];
    let singleIds: string[];
    try {
      singleIds = listSingleClipDraftIds();
    } catch {
      failed.push("Single-clip editor");
      singleIds = [legacySingleClipDraftId];
    }
    const singles: Record<string, SingleDraft> = {};
    for (const id of singleIds) {
      const draft = readSingleDraft(id);
      if (draft) singles[id] = draft;
    }
    storeSingleDrafts(singles);
    for (const template of [...mobileTemplates, footageFamily]) {
      const siblings: Record<string, TemplateDraft> = {};
      drafts[template.id] = siblings;
      let ids: string[];
      try {
        ids = listTemplateDraftIds(template);
      } catch {
        failed.push(template.name);
        // The original single-draft path can still be opened directly.
        ids = [template.id];
      }
      for (const draftId of ids) {
        try {
          const saved = loadTemplateDraft(template, draftId);
          if (saved) {
            const source = createDraftSource(template, saved);
            siblings[draftId] = { ...saved, source, outputUri: null };
          }
        } catch {
          const name = draftId === template.id ? template.name : `${template.name} (${draftId.slice(0, 8)})`;
          siblings[draftId] = { ...emptyTemplateDraft, name, loadError: "Couldn’t reopen the saved draft." };
        }
      }
    }
    setDiscoveryErrors(failed);
    storeTemplateDrafts(drafts);
  }, []);

  useEffect(() => {
    mounted.current = true;
    setActivity(null);
    resetDraftSession(currentEditor.current);
    const subscription = addExportProgressListener(({ exportId, progress }) => {
      const job = activeOperation.current;
      if (job?.kind !== "export" || job.id !== exportId || job.cancelling || !Number.isFinite(progress)) return;
      const fraction = Math.min(progress, 1);
      setActivity((current) =>
        current?.kind === "export" && current.id === exportId && fraction > current.progress
          ? { ...current, progress: fraction }
          : current,
      );
    });
    return () => {
      mounted.current = false;
      pendingImportChoice.current?.(false);
      subscription.remove();
      const job = activeOperation.current;
      activeOperation.current = null;
      if (job?.kind === "export" && !job.cancelling) void cancelExport(job.id).catch(() => undefined);
      currentDraftSession.current?.history.close();
      currentDraftSession.current = null;
    };
  }, []);

  function isCurrentScreen() {
    if (!mounted.current || currentEditor.current !== route) return false;
    // Ignore queued handlers from before a synchronous commit or a change to the Projects list.
    if (editor.kind === "home")
      return currentTemplateDrafts.current === templateDrafts && currentSingleDrafts.current === singleDrafts;
    if (editor.kind === "single") return currentSingleDrafts.current === singleDrafts;
    return getEditorDraft(currentTemplateDrafts.current, editor) === templateDraft;
  }

  function isCurrentOperation(operation: Operation) {
    return activeOperation.current === operation && isCurrentScreen();
  }

  function begin(operation: Operation, from: ExportSheetSession | null = null) {
    if (activeOperation.current !== from || !isCurrentScreen()) return false;
    activeOperation.current = operation;
    setActivity(operation.kind === "export" ? { ...operation, progress: 0 } : operation);
    if (operation.kind !== "fullscreen") {
      if (operation.kind !== "export-sheet" && from === null) setFrameOpen(false);
      setFeedback(null);
    }
    return true;
  }

  function finish(operation: Operation, returnTo: ExportSheetSession | null = null) {
    if (activeOperation.current !== operation) return;
    activeOperation.current = returnTo;
    setActivity(returnTo);
  }

  function resetDraftSession(next: Editor) {
    currentDraftSession.current?.history.close();
    currentDraftSession.current = openDraftSession(next, currentTemplateDrafts.current, currentSingleDrafts.current);
    setHistoryLabels(emptyHistoryLabels);
  }

  function navigate(next: Editor) {
    if (!mounted.current || activeOperation.current || currentEditor.current !== route) return;
    resetDraftSession(next);
    currentEditor.current = next;
    setSelectedSlotId(undefined);
    pendingEditCueUs.current = undefined;
    setMediaPanel(null);
    setFrameOpen(false);
    setFeedback(null);
    setEditor(next);
  }

  function selectHomeTab(tab: HomeTab) {
    navigate({ kind: "home", tab });
  }

  function storeTemplateDrafts(drafts: TemplateDrafts) {
    currentTemplateDrafts.current = drafts;
    setTemplateDrafts(drafts);
  }

  function storeTemplateDraft(
    { template, draftId }: Pick<TemplateEditor, "template" | "draftId">,
    draft: TemplateDraft,
  ) {
    const siblings = { ...currentTemplateDrafts.current?.[template.id], [draftId]: draft };
    storeTemplateDrafts({ ...currentTemplateDrafts.current, [template.id]: siblings });
  }

  function openDraft(template: MobileTemplate, slots: TemplateVideoSlot[], draftId: string) {
    const draft = templateDrafts?.[template.id]?.[draftId];
    if (editor.kind !== "home" || activeOperation.current || !isCurrentScreen() || !draft) return;
    const next: TemplateEditor = { kind: "template", template, slots, draftId, home: editor };
    if (!draft.loadError && !draft.outputUri) {
      const uri = restoreDraftExport(next, draft.source);
      if (uri) storeTemplateDraft(next, { ...draft, outputUri: uri });
    }
    navigate(next);
  }

  function createDraft(template: MobileTemplate, slots: TemplateVideoSlot[]) {
    if (editor.kind !== "home" || activeOperation.current || !isCurrentScreen()) return;
    const name = nextDraftName(template.name, templateDrafts?.[template.id] ?? {});
    navigate({
      kind: "template",
      template,
      slots,
      draftId: randomUUID(),
      initialDraft: { ...emptyTemplateDraft, name },
      home: editor,
    });
  }

  async function startWithFootage() {
    const operation = { kind: "footage" } as const;
    const initialClip = singleDraft.clip;
    if (editor.kind === "single" && !initialClip) return;
    if (editor.kind === "template" && !footageShots) return;
    if (!begin(operation)) return;
    reelPreviewRef.current?.pause();
    const isCurrent = () => isCurrentOperation(operation);
    const onProgress = (progress: FootageProgress) => {
      if (isCurrent()) setActivity({ ...operation, importing: { ...progress, cancel: () => finish(operation) } });
    };
    try {
      let afterId: string | undefined;
      if (footageShots && selectedShot && selectedShot.slot.id !== footageShots.at(-1)?.id) {
        const choice = await chooseFootageAction("Add clips", [`After ${selectedShot.slot.label}`, "At the end"]);
        if (!choice || !isCurrent()) return;
        if (choice !== "At the end") afterId = selectedShot.slot.id;
      }
      const source = await chooseFootageAction<VideoPickerSource>(
        initialClip ? "Add clips to a new reel" : footageShots ? "Add clips" : "New reel",
        ["Photos", "Files"],
        initialClip
          ? "Your draft stays saved, but its undo history ends. The new reel starts with your edit, split at cuts and caption changes."
          : undefined,
      );
      if (!source || !isCurrent()) return;
      if (editor.kind === "template" && footageShots) {
        await addFootageClips({
          draftId: editor.draftId,
          source,
          shots: footageShots,
          afterId,
          isCurrent,
          onProgress,
          commit: (added, firstId) => {
            const draft = {
              ...templateDraft,
              footageShots: added.footageShots,
              clips: { ...templateDraft.clips, ...added.clips },
            };
            const cues = getStoryboardCueTimes(footageTemplate(added.footageShots, footageResolution));
            commitDraftEdit(editor, draft, Object.keys(added.clips).length === 1 ? "add clip" : "add clips");
            pendingEditCueUs.current = cues[firstId];
            setSelectedSlotId(firstId);
          },
        });
        return;
      }
      const home = editor.kind === "home" ? editor : editor.home;
      const draftId = createSingleClipDraftId();
      const result = await startFootageDraft(
        draftId,
        source,
        isCurrent,
        templateDrafts?.[footageFamily.id],
        onProgress,
        initialClip ?? undefined,
      );
      if (!result || !isCurrentOperation(operation)) return;
      if (result.kind === "single") {
        storeSingleDraft(draftId, { clip: result.clip, outputUri: null });
        finish(operation);
        navigate({ kind: "single", draftId, home });
        return;
      }
      const draft = result.draft;
      const template = footageTemplate(draft.footageShots, draft.exportResolution);
      storeTemplateDraft({ template, draftId }, draft);
      finish(operation);
      navigate({ kind: "template", template, slots: getVideoSlots(template), draftId, home });
      if (initialClip) {
        const { startFrame, endFrame } = initialClip.selection;
        pendingEditCueUs.current = frameToUs(endFrame - startFrame, template.canvas.fps);
      }
    } catch (cause) {
      if (isCurrentOperation(operation))
        Alert.alert("Couldn’t import footage", errorMessage("Try selecting the clips again.", cause));
    } finally {
      finish(operation);
    }
  }

  async function editSampleReel(template: MobileTemplate, slots: TemplateVideoSlot[]) {
    const operation = { kind: "sample" } as const;
    if (editor.kind !== "home" || editor.tab !== "templates" || !begin(operation)) return;
    try {
      const base = "Balcony in bloom";
      const siblings = templateDrafts?.[template.id] ?? {};
      const name = Object.values(siblings).some((draft) => draft.name?.toLowerCase() === base.toLowerCase())
        ? nextDraftName(base, siblings)
        : base;
      const draftId = randomUUID();
      AccessibilityInfo.announceForAccessibility("Preparing sample reel.");
      const sample = await createBeforeAfterSample(template, draftId, name, () => isCurrentOperation(operation));
      if (!isCurrentOperation(operation)) return;
      if (!sample) throw new Error("The sample is unavailable.");
      storeTemplateDraft({ template, draftId }, { ...sample.draft, source: sample.source, outputUri: null });
      finish(operation);
      navigate({ kind: "template", template, slots, draftId, home: editor });
      AccessibilityInfo.announceForAccessibilityWithOptions(`Opened ${name}.`, { queue: true });
    } catch {
      if (isCurrentOperation(operation)) {
        const message = "Couldn’t prepare the sample reel. Tap Edit sample reel to try again.";
        setFeedback({ kind: "error", message });
        AccessibilityInfo.announceForAccessibility(message);
      }
    } finally {
      finish(operation);
    }
  }

  async function duplicateDraft(template: MobileTemplate, draftId: string) {
    const siblings = templateDrafts?.[template.id];
    const original = siblings?.[draftId];
    const operation = { kind: "duplicate", templateId: template.id, draftId } as const;
    if (!siblings || !original || original.loadError || !begin(operation)) return;

    try {
      const name = nextDraftName(template.name, siblings, original.name ?? template.name);
      const copy = await duplicateTemplateDraft(template, draftId, name);
      if (!isCurrentOperation(operation)) return;
      storeTemplateDraft({ template, draftId: copy.draftId }, { ...copy.draft, source: copy.source, outputUri: null });
      AccessibilityInfo.announceForAccessibilityWithOptions(`Created ${name}.`, { queue: true });
    } catch {
      if (isCurrentOperation(operation)) Alert.alert("Couldn’t duplicate the draft", "Try again from Projects.");
    } finally {
      finish(operation);
    }
  }

  function saveDraftName(template: MobileTemplate, draftId: string, name: string) {
    const draft = templateDrafts?.[template.id]?.[draftId];
    if (!draft || draft.loadError || busy || !isCurrentScreen() || name === (draft.name ?? template.name)) return;
    try {
      renameTemplateDraft(template, name, draftId);
      storeTemplateDraft({ template, draftId }, { ...draft, name });
      AccessibilityInfo.announceForAccessibilityWithOptions(`Renamed draft to ${name}.`, { queue: true });
    } catch {
      Alert.alert("Couldn’t rename the draft", "Try again from Projects.");
    }
  }

  function confirmDeleteDraft(template: MobileTemplate, draftId: string, deleteTarget: string) {
    const draft = templateDrafts?.[template.id]?.[draftId];
    const operation = { kind: "delete" } as const;
    if (!draft || !begin(operation)) return;

    Alert.alert(
      `Delete ${deleteTarget}?`,
      "Your edits and StackReel’s copies of the videos and music will be removed. Your original files will stay in place.",
      [
        { text: "Cancel", style: "cancel", onPress: () => finish(operation) },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            if (!isCurrentOperation(operation)) return;
            finish(operation);
            try {
              deleteTemplateDraft(template, draftId);
              clearDraftExport({ kind: "template", template, draftId });
              const siblings = { ...currentTemplateDrafts.current?.[template.id] };
              delete siblings[draftId];
              storeTemplateDrafts({ ...currentTemplateDrafts.current, [template.id]: siblings });
              removeCachedFile(draft.outputUri);
              AccessibilityInfo.announceForAccessibilityWithOptions(`Deleted ${deleteTarget}.`, {
                queue: true,
              });
            } catch {
              Alert.alert("Couldn’t delete the draft", "Try again from Projects.");
            }
          },
        },
      ],
    );
  }

  function publishDraftEdit(
    editor: TemplateEditor,
    draft: TemplateDraft,
    previousOutputUri: string | null,
    { undoLabel, redoLabel }: TemplateDraftSession,
  ) {
    storeTemplateDraft(editor, draft);
    setHistoryLabels({ undoLabel, redoLabel });
    if (draft.outputUri !== previousOutputUri) {
      clearDraftExport(editor);
      removeCachedFile(previousOutputUri);
    }
  }

  function commitDraftEdit(editor: TemplateEditor, draft: TemplateDraft, label: string) {
    const session = currentDraftSession.current;
    if (session?.kind !== "template" || draft.loadError)
      throw new Error(draft.loadError ?? "The draft editor is closed.");
    const edits = { ...draft, name: draft.name ?? editor.template.name };
    const saved = session.history.commit(edits, label);
    const updated = { ...edits, ...saved };
    publishDraftEdit(editor, updated, draft.outputUri, session.history);
    return updated;
  }

  function applyDraftHistory(direction: HistoryDirection) {
    const session = currentDraftSession.current;
    if (!session) return;
    const label = direction === "undo" ? session.history.undoLabel : session.history.redoLabel;
    const operation = { kind: direction };
    const cueUs = reelPreviewRef.current?.positionUs();
    if (!label || !begin(operation)) return;

    try {
      if (session.kind === "single") {
        const restored = session.history[direction]();
        publishSingleEdit(restored);
        if (singleDraft.clip?.uri === restored.uri && cueUs !== undefined) {
          pendingEditCueUs.current = remapCutPlayhead(cueUs, singleDraft.clip, restored, singleClipCanvas.fps);
        }
      } else if (editor.kind === "template") {
        const restored = session.history[direction]({ source: readySource, outputUri });
        if (!restored) return;
        publishDraftEdit(editor, restored, outputUri, session.history);
        pendingEditCueUs.current = cueUs === undefined ? undefined : mapFootagePlayhead(templateDraft, restored, cueUs);
      }
      AccessibilityInfo.announceForAccessibilityWithOptions(
        direction === "undo" ? "Undo complete." : "Redo complete.",
        {
          queue: true,
        },
      );
    } catch (cause) {
      setFeedback({ kind: "error", scope: "history", message: errorMessage(`Couldn’t ${direction} the edit.`, cause) });
    } finally {
      finish(operation);
    }
  }

  function confirmVideoRemoval(slot: TemplateVideoSlot) {
    if (editor.kind !== "template") return;
    if (footageShots) {
      if (footageShots.length < 2) return;
    } else if (!Object.hasOwn(templateDraft.clips, slot.id) && !templateDraft.missingSlots.includes(slot.id)) return;
    const operation = { kind: "clear-video" } as const;
    const cueUs = reelPreviewRef.current?.positionUs() ?? cueTimes[slot.id] ?? 0;
    if (!begin(operation)) return;
    reelPreviewRef.current?.pause();

    Alert.alert(
      footageShots ? `Remove ${slot.label}?` : `Clear video for ${slot.label}?`,
      footageShots
        ? "This removes the clip and its caption and closes the gap. You can undo this edit. Your original video stays in place."
        : "This empties the slot in this draft. Your original video stays in place.",
      [
        { text: "Cancel", style: "cancel", onPress: () => finish(operation) },
        {
          text: footageShots ? "Remove clip" : "Clear video",
          style: "destructive",
          onPress: () => {
            if (!isCurrentOperation(operation)) return;
            try {
              const changes = footageShots
                ? removeFootageClip(templateDraft, slot.id)
                : clearTemplateVideoSlot(templateDraft, slot.id);
              const updated = commitDraftEdit(
                editor,
                { ...templateDraft, ...changes },
                footageShots ? "remove clip" : "clear video",
              );
              if (footageShots) {
                const index = footageShots.findIndex((shot) => shot.id === slot.id);
                setSelectedSlotId((footageShots[index + 1] ?? footageShots[index - 1])?.id);
                AccessibilityInfo.announceForAccessibility("Clip removed. Undo is available.");
              }
              pendingEditCueUs.current = mapFootagePlayhead(templateDraft, updated, cueUs);
              setMediaPanel(null);
            } catch (cause) {
              setFeedback({
                kind: "error",
                slotId: slot.id,
                message: errorMessage(
                  footageShots ? `Couldn’t remove ${slot.label}.` : `Couldn’t clear the video for ${slot.label}.`,
                  cause,
                ),
              });
            } finally {
              finish(operation);
            }
          },
        },
      ],
    );
  }

  async function editFootageClip(kind: "split-clip" | "duplicate-clip") {
    if (editor.kind !== "template" || !footageShots || selectedShot?.status !== "Ready") return;
    const { id, label } = selectedShot.slot;
    const operation = { kind };
    if (!begin(operation)) return;
    reelPreviewRef.current?.pause();
    try {
      let withCaption = true;
      if (
        kind === "duplicate-clip" &&
        (templateDraft.textOverrides[`caption-${id}/0`] || selectedFootage?.captionTrack?.cues.length)
      ) {
        const choice = await chooseFootageAction(`Duplicate ${label}`, ["With caption", "Without caption"]);
        if (!choice || !isCurrentOperation(operation)) return;
        withCaption = choice === "With caption";
      }
      const { selectedId, cueUs, ...changes } =
        kind === "split-clip"
          ? splitFootageClip(templateDraft, id, reelPreviewRef.current?.positionUs() ?? 0)
          : duplicateFootageClip(templateDraft, id, withCaption);
      commitDraftEdit(
        editor,
        { ...templateDraft, ...changes },
        kind === "split-clip" ? "split clip" : "duplicate clip",
      );
      setSelectedSlotId(selectedId);
      pendingEditCueUs.current = cueUs;
    } catch (cause) {
      if (isCurrentOperation(operation)) {
        setFeedback({
          kind: "error",
          slotId: id,
          message: errorMessage(`Couldn’t ${kind === "split-clip" ? "split" : "duplicate"} ${label}.`, cause),
        });
      }
    } finally {
      finish(operation);
    }
  }

  function openSlotEdit(kind: SlotEdit["kind"], slot: TemplateVideoSlot) {
    const clip = templateDraft.clips[slot.id];
    if (!clip || editor.kind !== "template" || templateDraft.missingSlots.includes(slot.id)) return;
    const cueUs = reelPreviewRef.current?.positionUs() ?? cueTimes[slot.id] ?? 0;
    const operation: SlotEdit = {
      kind,
      editor,
      slot,
      clip,
      cueUs,
      previewCueUs: getReframePreviewCueUs(preview.source, slot.id, cueUs, clip.trimInUs),
    };
    if (begin(operation)) reelPreviewRef.current?.pause();
  }

  function openSingleEdit(kind: SingleEdit["kind"], clip: SingleClip) {
    const cueUs = reelPreviewRef.current?.positionUs() ?? 0;
    if (begin({ kind, clip, cueUs })) reelPreviewRef.current?.pause();
  }

  function finishPlayheadEdit(operation: Operation & { cueUs: number }, cueUs = operation.cueUs) {
    pendingEditCueUs.current = cueUs;
    setMediaPanel(null);
    finish(operation);
  }

  function cancelPlayheadEdit(operation: Operation & { cueUs: number }) {
    if (!isCurrentOperation(operation)) return;
    finishPlayheadEdit(operation);
  }

  function applySlotEdit(operation: SlotEdit, update: (clip: TemplateClip) => TemplateClip) {
    if (!isCurrentOperation(operation)) return;
    const { editor, slot, clip } = operation;
    const draft = getEditorDraft(currentTemplateDrafts.current, editor);
    if (draft.clips[slot.id] !== clip) {
      throw new Error("This slot changed. Close the editor and open it again.");
    }

    const updated = update(clip);
    let returnUs = operation.cueUs;
    if (updated !== clip) {
      const clips = { ...draft.clips, [slot.id]: updated };
      const saved = commitDraftEdit(editor, { ...draft, clips }, slotEditLabels[operation.kind]);
      returnUs = mapFootagePlayhead(draft, saved, returnUs);
    }
    finishPlayheadEdit(operation, returnUs);
  }

  function openArranger() {
    const cueUs = reelPreviewRef.current?.positionUs() ?? 0;
    if (begin({ kind: "arrange", cueUs })) reelPreviewRef.current?.pause();
  }

  function openPlaybackEdit(kind: "speed" | "transition") {
    if (!selectedSpan || selectedShot?.status !== "Ready") return;
    const cueUs = reelPreviewRef.current?.positionUs() ?? cueTimes[selectedSpan.id] ?? 0;
    if (begin({ kind, slotId: selectedSpan.id, cueUs })) reelPreviewRef.current?.pause();
  }

  function openTextEdit(fieldId?: string, previewCueUs?: number) {
    if (editor.kind !== "template" || !textFields.length) return;
    const cueUs = reelPreviewRef.current?.positionUs() ?? 0;
    if (footageShots) {
      const span = fieldId ? spans.find((s) => fieldId.startsWith(`caption-${s.id}/`)) : selectedSpan;
      const shot = shots.find((item) => item.slot.id === span?.id);
      if (!span || !shot) return;
      if (shot.status !== "Ready") {
        Alert.alert("Clip unavailable", "Add or relink the video before timing its captions.");
        return;
      }
      const reelFrame = usToFrame(previewCueUs ?? cueUs, editor.template.canvas.fps);
      const localFrame = Math.max(0, Math.min(span.visibleEndFrame - span.startFrame - 1, reelFrame - span.startFrame));
      if (
        begin({
          kind: "footage-caption",
          span,
          label: shot.slot.label,
          cueUs,
          localCueUs: frameToUs(localFrame, editor.template.canvas.fps),
        })
      )
        reelPreviewRef.current?.pause();
      return;
    }
    const targetId = fieldId ?? reelPreviewRef.current?.visibleCaptionId();
    const field = targetId
      ? textFields.find((item) => item.id === targetId)
      : textFields.reduce((best, next) => (Math.abs(next.cueUs - cueUs) < Math.abs(best.cueUs - cueUs) ? next : best));
    if (!field) return;
    if (
      begin({
        kind: "text",
        editor,
        textOverrides: templateDraft.textOverrides,
        fieldId: field.id,
        showLayerPicker: !fieldId,
        cueUs,
        previewCueUs: previewCueUs ?? (targetId ? cueUs : field.cueUs),
      })
    ) {
      reelPreviewRef.current?.pause();
    }
  }

  function applyTextEdit(operation: TextEdit, textOverrides: TemplateTextOverrides) {
    if (!isCurrentOperation(operation)) return;
    const { editor } = operation;
    const draft = getEditorDraft(currentTemplateDrafts.current, editor);
    if (draft.textOverrides !== operation.textOverrides) {
      throw new Error("This template text changed. Close the editor and open it again.");
    }

    if (textOverrides !== draft.textOverrides) {
      commitDraftEdit(editor, { ...draft, textOverrides }, "text edit");
    }
    finishPlayheadEdit(operation);
  }

  async function selectTemplateVideos(slots: readonly TemplateVideoSlot[], source: VideoPickerSource, relink = false) {
    if (editor.kind !== "template" || !slots.length) return;
    const session = currentDraftSession.current;
    if (session?.kind !== "template") return;
    const cueUs = reelPreviewRef.current?.positionUs();
    const operation: ImportOperation = {
      kind: "import",
      source,
      relink,
      ...(slots.length === 1 && { slotId: slots[0]!.id }),
    };
    if (!begin(operation)) return;
    try {
      await importTemplateVideos({
        template: editor.template,
        draftId: editor.draftId,
        slots,
        source,
        isCurrent: () => isCurrentOperation(operation),
        ...(relink && operation.slotId && { validateClip: session.history.prepareRelink(operation.slotId) }),
        onInvalidVideo: (error) =>
          new Promise<boolean>((resolve) => {
            if (!isCurrentOperation(operation)) return resolve(false);
            const answer = (replace: boolean) => {
              if (pendingImportChoice.current !== answer) return;
              pendingImportChoice.current = null;
              const current = isCurrentOperation(operation);
              if (current) setActivity(operation);
              resolve(current && replace);
            };
            pendingImportChoice.current = answer;
            setActivity({ ...operation, recovery: { error, answer } });
            AccessibilityInfo.announceForAccessibility(error.message);
          }),
        commit: (imported) => {
          if (relink && operation.slotId) {
            const restored = session.history.relink(operation.slotId, imported[operation.slotId]!, templateDraft);
            publishDraftEdit(editor, restored, templateDraft.outputUri, session.history);
            pendingEditCueUs.current = cueUs ?? cueTimes[operation.slotId];
            setMediaPanel(null);
            return;
          }
          const clips = { ...templateDraft.clips, ...imported };
          const missingSlots = templateDraft.missingSlots.filter((id) => !Object.hasOwn(imported, id));
          const ids = Object.keys(imported);
          const replaced = ids.some(
            (id) => Object.hasOwn(templateDraft.clips, id) || templateDraft.missingSlots.includes(id),
          );
          const label = ids.length > 1 ? "import videos" : replaced ? "replace video" : "add video";
          const recoverableSlots = Object.fromEntries(
            Object.entries(templateDraft.recoverableSlots).filter(([id]) => !Object.hasOwn(imported, id)),
          );
          const saved = commitDraftEdit(
            editor,
            {
              ...templateDraft,
              clips,
              missingSlots,
              recoverableSlots,
              ...(footageShots && { footageShots: replaceFootageMedia(footageShots, imported) }),
            },
            label,
          );
          pendingEditCueUs.current =
            cueUs !== undefined
              ? mapFootagePlayhead(templateDraft, saved, cueUs)
              : operation.slotId
                ? cueTimes[operation.slotId]
                : undefined;
          setMediaPanel(null);
        },
      });
    } catch (cause) {
      if (isCurrentOperation(operation)) {
        if (cause instanceof SlotImportError) {
          setSelectedSlotId(cause.slot.id);
          // Keep a failed ordered pick and its recovery actions in view when the picker closes.
          const cueUs = storyboardCues[cause.slot.id];
          if (cueUs !== undefined && selectedSlotId !== cause.slot.id) reelPreviewRef.current?.cueShot(cueUs);
          setFeedback({ kind: "error", slotId: cause.slot.id, message: cause.message });
        } else {
          const summary = relink
            ? "Couldn’t relink the video."
            : slots.length > 1
              ? "Couldn’t import the selected videos."
              : "Couldn’t import the video.";
          setFeedback({ ...operation, kind: "error", message: errorMessage(summary, cause) });
        }
      }
    } finally {
      finish(operation);
    }
  }

  function storeSingleDrafts(drafts: SingleDrafts) {
    currentSingleDrafts.current = drafts;
    setSingleDrafts(drafts);
  }

  function storeSingleDraft(draftId: string, draft: SingleDraft | null) {
    const drafts = { ...currentSingleDrafts.current };
    if (draft) drafts[draftId] = draft;
    else delete drafts[draftId];
    storeSingleDrafts(drafts);
  }

  function openSingleDraft(draftId: string) {
    const draft = singleDrafts[draftId];
    if (editor.kind !== "home" || activeOperation.current || !isCurrentScreen() || !draft) return;
    const saved = readSingleDraft(draftId);
    if (!saved) {
      storeSingleDraft(draftId, null);
      Alert.alert("Draft unavailable", "This draft is no longer in Projects.");
      return;
    }
    // Keep a live export (including a cache fallback) only while the source and export settings still match.
    if (
      saved.clip &&
      draft.clip?.source === saved.clip.source &&
      draft.clip.exportResolution === saved.clip.exportResolution
    ) {
      saved.outputUri = draft.outputUri;
    }
    storeSingleDraft(draftId, restoreSingleOutput(draftId, saved));
    navigate({ kind: "single", draftId, home: editor });
  }

  function confirmDeleteSingleDraft() {
    const operation = { kind: "delete" } as const;
    if (editor.kind !== "single" || !singleProjectLabel || !begin(operation)) return;
    Alert.alert(
      `Delete “${singleProjectLabel}”?`,
      "This removes this draft’s edits and StackReel’s copy of its video. Your original video stays in place.",
      [
        { text: "Cancel", style: "cancel", onPress: () => finish(operation) },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            if (!isCurrentOperation(operation)) return;
            try {
              deleteSingleClipDraft(editor.draftId);
              clearDraftExport(editor);
              storeSingleDraft(editor.draftId, null);
              resetDraftSession(editor);
              removeCachedFile(singleDraft.outputUri);
              setFeedback({ kind: "status", message: "Single-clip draft deleted." });
            } catch (cause) {
              setFeedback({ kind: "error", message: errorMessage("Couldn’t delete the draft.", cause) });
            } finally {
              finish(operation);
            }
          },
        },
      ],
    );
  }

  function applySingleTrim(operation: SingleEdit, selection: ClipFrameRange) {
    if (!isCurrentOperation(operation)) return;
    publishSingleEdit(trimSingleClipDraft(operation.clip, selection));
    finishPlayheadEdit(
      operation,
      remapTrimmedPlayhead(operation.cueUs, operation.clip.selection, selection, singleClipCanvas.fps),
    );
  }

  function publishSingleEdit(clip: SingleClip) {
    if (clip === singleDraft.clip) return;
    const session = currentDraftSession.current;
    if (session?.kind === "single") {
      setHistoryLabels({ undoLabel: session.history.undoLabel, redoLabel: session.history.redoLabel });
    }
    const sameOutput =
      singleDraft.outputUri && singleDraft.clip && singleExportSource(clip) === singleExportSource(singleDraft.clip);
    storeSingleDraft(clip.draftId, { clip, outputUri: sameOutput ? singleDraft.outputUri : null });
    if (sameOutput) return;
    clearDraftExport({ kind: "single", draftId: clip.draftId });
    removeCachedFile(singleDraft.outputUri);
  }

  function toggleFraming() {
    if (activeOperation.current || !isCurrentScreen()) return;
    reelPreviewRef.current?.pause();
    setFrameOpen((open) => !open);
  }

  const selectedFootage = footageShots?.find((shot) => shot.id === effectiveSlotId);
  function changeFraming(fit: SingleClipFit) {
    if (activeOperation.current || !isCurrentScreen()) return;
    try {
      const cueUs = reelPreviewRef.current?.positionUs();
      if (editor.kind === "template" && footageShots && selectedFootage) {
        if ((selectedFootage.fit ?? "cover") === fit || selectedShot?.status !== "Ready") return;
        const shots = footageShots.map((shot) => (shot.id === selectedFootage.id ? { ...shot, fit } : shot));
        commitDraftEdit(editor, { ...templateDraft, footageShots: shots }, "clip framing");
      } else if (singleDraft.clip && singleDraft.clip.fit !== fit) {
        publishSingleEdit(setSingleClipFit(singleDraft.clip, fit));
      } else return;
      pendingEditCueUs.current = cueUs;
      setFeedback(null);
    } catch (cause) {
      setFeedback({ kind: "error", scope: "framing", message: errorMessage("Couldn’t save the framing.", cause) });
    }
  }

  function changeExportResolution(resolution: SingleClipResolution) {
    const clip = singleDraft.clip;
    if (activity?.kind !== "export-sheet" || !isCurrentOperation(activity)) return;
    if ((clip?.exportResolution ?? footageResolution) === resolution) return;
    try {
      if (clip) {
        publishSingleEdit(setSingleClipExportResolution(clip, resolution));
      } else if (editor.kind === "template" && footageShots) {
        // Changing the footage canvas remounts the preview under the sheet.
        const cueUs = pendingEditCueUs.current ?? reelPreviewRef.current?.positionUs();
        commitDraftEdit(editor, { ...templateDraft, exportResolution: resolution }, "export resolution");
        pendingEditCueUs.current = cueUs;
      } else return;
      setFeedback(null);
    } catch (cause) {
      setFeedback({ kind: "error", message: errorMessage("Couldn’t save the export resolution.", cause) });
    }
  }

  async function selectSingleVideo(source: VideoPickerSource) {
    const operation: ImportOperation = { kind: "import", source };
    const recovery = singleDraft.recovery;
    if (editor.kind !== "single" || (singleDraft.loadError && !recovery) || !begin(operation)) return;
    let pickedUri: string | undefined;
    try {
      const asset = await pickVideo(source);
      if (!asset) return;
      pickedUri = asset.uri;
      if (!isCurrentOperation(operation)) return;
      const metadata = await probeVideo(pickedUri);
      if (!isCurrentOperation(operation)) return;
      const isCurrent = () => isCurrentOperation(operation);
      const clip = recovery
        ? await relinkSingleClipDraft(recovery, asset, metadata, isCurrent)
        : await importSingleClipDraft(asset, metadata, isCurrent, editor.draftId);
      if (!clip || !isCurrentOperation(operation)) return;
      publishSingleEdit(clip);
      setMediaPanel(null);
      if (recovery) {
        resetDraftSession(editor);
        setFeedback({ kind: "status", scope: "relink", message: "Video relinked. Your saved edits are ready." });
      }
    } catch (cause) {
      if (isCurrentOperation(operation)) {
        setFeedback(
          recovery
            ? { kind: "error", scope: "relink", message: errorMessage("Couldn’t relink the video.", cause) }
            : { kind: "error", message: errorMessage("Couldn’t import the video.", cause) },
        );
      }
    } finally {
      discardPickerCopy(pickedUri);
      finish(operation);
    }
  }

  async function selectMusic(source: MusicSource, relink = false) {
    if (editor.kind !== "template" || !editor.template.audio?.music) return;
    const session = currentDraftSession.current;
    if (session?.kind !== "template") return;
    const operation = { kind: "import-music", source, relink } as const;
    const cueUs = reelPreviewRef.current?.positionUs();
    if (!begin(operation)) return;
    try {
      await importTemplateMusic({
        template: editor.template,
        draftId: editor.draftId,
        source,
        currentMusic: templateDraft.music,
        isCurrent: () => isCurrentOperation(operation),
        ...(relink && { validateMusic: session.history.prepareMusicRelink() }),
        commit: (music) => {
          if (relink) {
            const restored = session.history.relinkMusic(music, templateDraft);
            publishDraftEdit(editor, restored, templateDraft.outputUri, session.history);
            pendingEditCueUs.current = cueUs;
            AccessibilityInfo.announceForAccessibilityWithOptions("Soundtrack restored with its saved edits.", {
              queue: true,
            });
            return;
          }
          commitDraftEdit(
            editor,
            { ...templateDraft, music, missingMusic: false, recoverableMusic: null },
            templateDraft.music || templateDraft.missingMusic ? "replace music" : "add music",
          );
          pendingEditCueUs.current = cueUs;
        },
      });
    } catch (cause) {
      if (isCurrentOperation(operation)) {
        const summary = relink ? "Couldn’t restore the soundtrack." : "Couldn’t import the music.";
        setFeedback({ kind: "error", scope: "music", message: errorMessage(summary, cause) });
      }
    } finally {
      finish(operation);
    }
  }

  function openMusicEdit(kind: MusicEdit["kind"]) {
    const { music, missingMusic } = templateDraft;
    if (editor.kind === "template" && music && !missingMusic) {
      const cueUs = reelPreviewRef.current?.positionUs() ?? 0;
      if (begin({ kind, editor, music, cueUs })) reelPreviewRef.current?.pause();
    }
  }

  function applyMusicEdit(operation: MusicEdit, updated: TemplateMusic) {
    if (!isCurrentOperation(operation)) return;
    const { editor, music } = operation;
    const draft = getEditorDraft(currentTemplateDrafts.current, editor);
    if (draft.music !== music || draft.missingMusic) {
      throw new Error("The soundtrack changed. Close the editor and open it again.");
    }
    if (updated !== music) {
      const label = operation.kind === "music-start" ? "music start" : "music volume";
      commitDraftEdit(editor, { ...draft, music: updated }, label);
    }
    finishPlayheadEdit(operation);
  }

  function removeMusic() {
    if (editor.kind !== "template") return;
    const operation = { kind: "remove-music" } as const;
    const cueUs = reelPreviewRef.current?.positionUs();
    if ((!templateDraft.music && !templateDraft.missingMusic) || !begin(operation)) return;
    try {
      commitDraftEdit(editor, clearTemplateMusic(templateDraft), "remove music");
      pendingEditCueUs.current = cueUs;
    } catch (cause) {
      setFeedback({ kind: "error", scope: "music", message: errorMessage("Couldn’t remove the music.", cause) });
    } finally {
      finish(operation);
    }
  }

  async function startExport() {
    if (editor.kind === "home" || !readySource || activity?.kind !== "export-sheet") return;
    const job: ExportJob = { kind: "export", id: randomUUID(), cancelling: false };
    if (!begin(job, activity)) return;
    try {
      const clip = singleDraft.clip;
      const exportSource = clip ? singleExportSource(clip) : readySource;
      const { uri } = await exportMP4(exportSource, job.id);
      if (isCurrentOperation(job)) {
        const retainedUri = retainDraftExport(editor, exportSource, uri, outputUri);
        if (editor.kind === "template") {
          storeTemplateDraft(editor, { ...templateDraft, outputUri: retainedUri });
        } else {
          storeSingleDraft(editor.draftId, { ...singleDraft, outputUri: retainedUri });
        }
      } else {
        removeCachedFile(uri);
      }
    } catch (cause) {
      if (isCurrentOperation(job)) {
        // Android may evict the earlier cached movie while a low-space retry runs.
        if (outputUri) hasExportFile(outputUri);
        if (job.cancelling) setFeedback({ kind: "status", scope: "export", message: "Export cancelled." });
        else setFeedback({ kind: "error", scope: "export", message: errorMessage("Couldn’t export the MP4.", cause) });
      }
    } finally {
      finish(job, activity);
    }
  }

  async function requestCancel(exportId: string) {
    const job = activeOperation.current;
    if (job?.kind !== "export" || job.id !== exportId || job.cancelling || !isCurrentScreen()) return;
    job.cancelling = true;
    setFeedback(null);
    setActivity((current) => (current?.kind === "export" ? { ...current, cancelling: true } : current));
    try {
      await cancelExport(job.id);
    } catch (cause) {
      if (isCurrentOperation(job)) {
        job.cancelling = false;
        setActivity((current) => (current?.kind === "export" ? { ...current, cancelling: false } : current));
        setFeedback({ kind: "error", message: errorMessage("Couldn’t cancel the export.", cause) });
      }
    }
  }

  function hasExportFile(uri: string) {
    try {
      const file = new File(uri);
      if (file.exists && file.size > 0) return true;
    } catch {
      // A cached movie may become inaccessible while its draft stays open.
    }
    if (editor.kind === "template") storeTemplateDraft(editor, { ...templateDraft, outputUri: null });
    if (editor.kind === "single") storeSingleDraft(editor.draftId, { ...singleDraft, outputUri: null });
    setFeedback({ kind: "error", message: "The cached MP4 is unavailable. Tap Export MP4 to make a new copy." });
    return false;
  }

  async function shareVideo() {
    const operation = { kind: "share" } as const;
    if (!outputUri || activity?.kind !== "export-sheet" || !begin(operation, activity)) return;
    try {
      if (!hasExportFile(outputUri)) return;
      if (!(await isAvailableAsync())) throw new Error("Sharing is unavailable on this device.");
      if (isCurrentOperation(operation)) await shareAsync(outputUri, { UTI: "public.mpeg-4", mimeType: "video/mp4" });
    } catch (cause) {
      if (isCurrentOperation(operation)) {
        setFeedback({ kind: "error", message: errorMessage("Couldn’t share the MP4.", cause) });
      }
    } finally {
      finish(operation, activity);
    }
  }

  const saveToFolder = Platform.OS === "android" && Platform.Version < 30;

  async function saveVideo() {
    const operation = { kind: "save" } as const;
    if (!outputUri || activity?.kind !== "export-sheet" || !begin(operation, activity)) return;

    function reportResult(kind: Feedback["kind"], message: string) {
      if (!isCurrentOperation(operation)) return;
      setFeedback({ kind, message });
      AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
    }

    try {
      if (!hasExportFile(outputUri)) return;
      if (saveToFolder) {
        if (await saveExportToFolder(outputUri, projectTitle, () => isCurrentOperation(operation))) {
          reportResult("status", "Saved to the selected folder.");
        }
        return;
      }
      const { granted, canAskAgain } = await requestPermissionsAsync(true);
      if (!isCurrentOperation(operation)) return;
      if (!granted) {
        reportResult(
          "error",
          canAskAgain
            ? "Allow Photos access to save the video, or use Share MP4."
            : "Allow StackReel to add to Photos in Settings, or use Share MP4.",
        );
        return;
      }
      await Asset.create(outputUri);
      reportResult("status", "Saved to Photos.");
    } catch (cause) {
      reportResult(
        "error",
        errorMessage(saveToFolder ? "Couldn’t save the MP4 to the folder." : "Couldn’t save the MP4 to Photos.", cause),
      );
    } finally {
      finish(operation, activity);
    }
  }

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const operation = activeOperation.current;
      if (operation?.kind === "fullscreen") {
        finish(operation);
      } else if (operation) {
        // Native pickers and modal inspectors handle their own Back request.
        return true;
      } else if (frameOpen) {
        setFrameOpen(false);
      } else if (mediaPanel) {
        setMediaPanel(null);
        editorScreenRef.current?.scrollToTop();
      } else if (editor.kind !== "home") {
        navigate(editor.home);
      } else if (editor.filter) {
        selectHomeTab("projects");
      } else if (editor.tab !== "templates") {
        selectHomeTab("templates");
      } else {
        return false;
      }
      return true;
    });
    return () => subscription.remove();
  });

  if (editor.kind === "home") {
    const homeTab = editor.tab;
    const footer = templateDrafts && <HomeTabBar activeTab={homeTab} disabled={busy} onSelect={selectHomeTab} />;
    const notice = discoveryErrors.length > 0 && (
      <Text accessibilityRole="alert" style={textStyles.error}>
        Couldn’t list all saved drafts for {discoveryErrors.join(", ")}. Reopen StackReel to try again.
      </Text>
    );
    if (templateDrafts && homeTab === "projects") {
      return (
        <ScreenShell>
          <TemplateProjects
            key={editor.filter === "single" ? "single" : (editor.filter?.id ?? "all")}
            drafts={templateDrafts}
            filter={editor.filter}
            singleProjects={singleProjects}
            onSelectSingleClip={openSingleDraft}
            duplicating={activity?.kind === "duplicate" ? activity : null}
            busy={busy}
            notice={notice}
            onShowAll={() => selectHomeTab("projects")}
            onOpenDraft={openDraft}
            onDuplicateDraft={duplicateDraft}
            onRenameDraft={saveDraftName}
            onDeleteDraft={confirmDeleteDraft}
            onBrowseTemplates={() => selectHomeTab("templates")}
          />
          {footer}
        </ScreenShell>
      );
    }
    return (
      <Screen page={homeTab} title={null} footer={footer}>
        {notice}
        {!templateDrafts ? (
          <Text style={textStyles.muted}>Opening saved drafts…</Text>
        ) : (
          <ReelLibrary
            recentProject={recentProject}
            onOpenRecent={() => {
              const target = recentProject?.target;
              if (target?.kind === "single") openSingleDraft(target.draftId);
              if (target?.kind === "template") openDraft(target.template, target.slots, target.draftId);
            }}
            busy={busy}
            preparingSample={activity?.kind === "sample"}
            importing={activity?.kind === "footage" ? activity.importing : undefined}
            sampleError={feedback?.kind === "error" ? feedback.message : undefined}
            onEditSample={editSampleReel}
            onWatchExample={(template, source) => begin({ kind: "example", template, source })}
            onNewDraft={createDraft}
            onStartWithFootage={startWithFootage}
          />
        )}
        {activity?.kind === "example" && (
          <TemplateExample template={activity.template} source={activity.source} onClose={() => finish(activity)} />
        )}
      </Screen>
    );
  }

  const fromProjects = editor.home.tab === "projects";
  const backLabel = fromProjects ? "Back to projects" : "Back to studio";
  if (editor.kind === "template" && templateDraft.loadError) {
    return (
      <Screen page={editor.draftId}>
        <Text accessibilityRole="header" style={textStyles.heading}>
          {templateDraft.name ?? editor.template.name}
        </Text>
        <Text accessibilityRole="alert" style={textStyles.error}>
          {templateDraft.loadError}
        </Text>
        <Text style={textStyles.body}>
          Choose a template in Studio to start a new draft. You can delete this draft from Projects.
        </Text>
        {!fromProjects && <Action label="Go to Projects" onPress={() => selectHomeTab("projects")} primary />}
        <Action label={backLabel} onPress={() => navigate({ ...editor.home })} />
      </Screen>
    );
  }

  const importing = activity?.kind === "import";
  const exporting = activity?.kind === "export";
  const trimming = activity?.kind === "trim";
  const reframing = activity?.kind === "reframe";
  const adjustingVolume = activity?.kind === "volume";
  const previewTemplateGainDb =
    trimming || reframing || adjustingVolume
      ? getSlotPreviewTemplateGainDb(activity.editor.template, activity.slot.id)
      : undefined;
  const editingText = activity?.kind === "text";
  const clip = singleDraft.clip;
  const exportOperation = exporting
    ? activity
    : activity?.kind === "save" || activity?.kind === "share"
      ? { kind: activity.kind }
      : null;
  const isExportSheetOpen = activity?.kind === "export-sheet" || exportOperation !== null;
  const exportCanvas = clip ? exportCanvases[clip.exportResolution] : canvas;
  const projectTitle = templateDraft.name ?? template?.name ?? singleProjectLabel ?? "Single-clip editor";
  const mediaOpen = mediaPanel !== null && !!preview.source;
  const onRemoveClip = footageShots && footageShots.length > 1 ? confirmVideoRemoval : undefined;
  function showMedia(panel: typeof mediaPanel) {
    if (activeOperation.current || !isCurrentScreen()) return;
    reelPreviewRef.current?.pause();
    setFrameOpen(false);
    setMediaPanel(panel);
    editorScreenRef.current?.scrollToTop();
  }
  const roughCut =
    template && !readySource && preview.source
      ? {
          gaps: getRoughCutGaps(template, shots, shotRanges),
          ready: shots.filter((shot) => shot.status === "Ready").length,
          total: shots.length,
          durationUs: template.durationUs,
        }
      : undefined;
  const storyboardCues: Record<string, number> = {};
  if (preview.source) {
    for (const shot of shots) {
      const cue =
        shot.status === "Ready"
          ? cueTimes[shot.slot.id]
          : roughCut?.gaps.find((gap) => gap.slotId === shot.slot.id)?.startUs;
      if (cue !== undefined) storyboardCues[shot.slot.id] = cue;
    }
  }
  function selectShot(slotId: string) {
    if (slotId !== effectiveSlotId) setFrameOpen(false);
    setSelectedSlotId(slotId);
  }
  const storyboard = selectedShot && (
    <ShotStoryboard
      compact={!!preview.source}
      shots={shots}
      selected={selectedShot}
      busy={busy}
      cueTimes={storyboardCues}
      captions={textFields}
      onSelectCaption={openTextEdit}
      onSelectSlot={selectShot}
      onCueShot={(timeUs) => {
        if (!activeOperation.current && isCurrentScreen()) reelPreviewRef.current?.cueShot(timeUs);
      }}
    />
  );
  const editorDetails = (
    <>
      {mediaOpen && selectedShot && feedback?.slotId === selectedShot.slot.id && (
        <Text accessibilityRole="alert" style={textStyles.error}>
          {feedback.message}
        </Text>
      )}
      {editor.kind === "template" && selectedShot && (
        <TemplateVideoSlots
          shots={shots}
          selected={selectedShot}
          emptySlots={getEmptyVideoSlots(editor.slots, templateDraft.clips, templateDraft.missingSlots)}
          recoverableName={canRelinkShot ? templateDraft.recoverableSlots[selectedShot.slot.id] : undefined}
          busy={busy}
          importingSlotId={importing ? activity.slotId : undefined}
          importingFrom={importing && !activity.relink ? activity.source : undefined}
          recovery={importing ? activity.recovery : undefined}
          onSelectOrdered={(slots) => selectTemplateVideos(slots, "Photos")}
          onSelect={(slot, source) => selectTemplateVideos([slot], source)}
          onClear={confirmVideoRemoval}
          onRemoveClip={onRemoveClip}
        />
      )}
      {mediaOpen && selectedShot && selectedShot.status !== "Ready" && (
        <VideoImportActions
          action={canRelinkShot ? "Relink" : selectedShot.status === "Empty" ? "Choose" : "Replace"}
          importingFrom={
            importing && activity.slotId === selectedShot.slot.id && !!activity.relink === canRelinkShot
              ? activity.source
              : undefined
          }
          busy={busy}
          primary
          slotLabel={selectedShot.slot.label}
          onSelect={(source) => selectTemplateVideos([selectedShot.slot], source, canRelinkShot)}
        />
      )}
      {singleDraft.recovery && (
        <Text accessibilityRole="alert" style={textStyles.body}>
          StackReel can’t read its saved copy of this video. Choose the original from Photos or Files to restore it with
          your edits.
        </Text>
      )}
      {feedback?.scope === "relink" && (
        <Text accessibilityRole="alert" style={feedback.kind === "error" ? textStyles.error : textStyles.muted}>
          {feedback.message}
        </Text>
      )}
      {editor.kind === "single" && (!singleDraft.loadError || singleDraft.recovery) && (
        <VideoImportActions
          action={singleDraft.recovery ? "Relink" : clip ? "Replace" : "Choose"}
          importingFrom={importing ? activity.source : undefined}
          busy={busy}
          primary={clip === null}
          onSelect={selectSingleVideo}
        />
      )}
      {editor.kind === "single" && (clip || singleDraft.loadError) && (
        <>
          {singleDraft.loadError && !singleDraft.recovery && (
            <Text accessibilityRole="alert" style={textStyles.error}>
              {singleDraft.loadError} Try again, or choose New reel in Studio.
            </Text>
          )}
          <View style={[styles.navigation, styles.actions]}>
            {!clip && (
              <Action
                label="Try again"
                onPress={() => {
                  if (activeOperation.current || !isCurrentScreen()) return;
                  setFeedback(null);
                  storeSingleDraft(
                    editor.draftId,
                    restoreSingleOutput(editor.draftId, readSingleDraft(editor.draftId)),
                  );
                  resetDraftSession(editor);
                }}
                disabled={busy}
              />
            )}
            <Action
              label="Delete draft"
              testID="single-draft-delete"
              onPress={confirmDeleteSingleDraft}
              disabled={busy}
            />
          </View>
        </>
      )}
    </>
  );
  const editorActions = (
    <>
      {editor.kind === "single" && !readySource && !singleDraft.loadError && (
        <PreviewFrame canvas={canvas}>
          <Text style={textStyles.muted}>Choose a video to preview.</Text>
        </PreviewFrame>
      )}
      {editor.kind === "template" &&
        !preview.source &&
        (preview.error ? (
          <Text accessibilityRole="alert" style={textStyles.error}>
            {preview.error}
          </Text>
        ) : (
          <Text style={textStyles.muted}>Add a video to preview your rough cut.</Text>
        ))}
    </>
  );
  const musicControls = editor.kind === "template" && editor.template.audio?.music && (
    <TemplateMusicControls
      music={templateDraft.music}
      missingMusic={templateDraft.missingMusic}
      recoverableMusic={templateDraft.recoverableMusic}
      busy={busy}
      importing={activity?.kind === "import-music" ? activity : null}
      error={feedback?.scope === "music" ? feedback.message : undefined}
      onVolume={() => openMusicEdit("music-volume")}
      onStart={() => openMusicEdit("music-start")}
      onSelect={selectMusic}
      onRemove={removeMusic}
    />
  );
  const framePanel = frameOpen && (clip || (selectedFootage && selectedShot?.status === "Ready")) && (
    <SingleClipFramePanel
      fit={clip?.fit ?? selectedFootage?.fit ?? "cover"}
      onChangeFit={changeFraming}
      onReframe={() => {
        if (clip) openSingleEdit("single-reframe", clip);
        else if (selectedShot) openSlotEdit("reframe", selectedShot.slot);
      }}
      onClose={() => {
        setFrameOpen(false);
        requestAnimationFrame(() => {
          if (frameButtonRef.current) AccessibilityInfo.sendAccessibilityEvent(frameButtonRef.current, "focus");
        });
      }}
      error={feedback?.scope === "framing" ? feedback.message : undefined}
    />
  );
  const editorScreen = (
    <Screen
      ref={editorScreenRef}
      page={editor.draftId}
      title={null}
      fullScreen={fullScreen}
      onViewportHeight={setWorkspaceHeight}
      header={
        !fullScreen && (
          <EditorNavigation
            destination={fromProjects ? "Projects" : "Studio"}
            projectTitle={projectTitle}
            mediaOpen={mediaOpen}
            onToggleMedia={preview.source ? () => showMedia(mediaOpen ? null : "media") : undefined}
            editorKind={editor.kind}
            history={template || clip ? historyLabels : null}
            busy={busy}
            canExport={!!readySource}
            onBack={() => navigate({ ...editor.home })}
            onHistory={applyDraftHistory}
            onExport={() => {
              if (!readySource || !begin({ kind: "export-sheet" })) return;
              if (outputUri) hasExportFile(outputUri);
            }}
          />
        )
      }
      footer={
        activity?.kind === "footage" && activity.importing ? (
          <FootageImportProgress importing={activity.importing} />
        ) : !fullScreen && !mediaOpen && selectedShot ? (
          <View>
            {framePanel}
            <TemplateShotToolDock
              shot={selectedShot}
              frameExpanded={frameOpen}
              frameButtonRef={frameButtonRef}
              onAddClips={footageShots ? startWithFootage : undefined}
              speed={selectedFootage?.speed}
              transition={selectedSpan?.transitionFrames ? selectedFootage?.transition : undefined}
              onSpeed={selectedFootage && preview.source ? () => openPlaybackEdit("speed") : undefined}
              onTransition={
                selectedFootage && preview.source && shots[selectedShot.number - 2]?.status === "Ready"
                  ? () => openPlaybackEdit("transition")
                  : undefined
              }
              onSplit={
                selectedFootage &&
                selectedFootage.frames > 1 &&
                selectedSpan &&
                selectedSpan.visibleEndFrame - selectedSpan.startFrame > 1 &&
                selectedShot.status === "Ready" &&
                preview.source
                  ? () => editFootageClip("split-clip")
                  : undefined
              }
              onDuplicate={
                footageShots && selectedShot.status === "Ready" ? () => editFootageClip("duplicate-clip") : undefined
              }
              onRemoveClip={preview.source ? onRemoveClip : undefined}
              recoverable={canRelinkShot}
              onArrange={readySlots.length >= 2 ? openArranger : undefined}
              onMusic={
                editor.kind === "template" && editor.template.audio?.music && preview.source
                  ? () => showMedia("music")
                  : undefined
              }
              error={
                feedback?.kind === "error" && feedback.slotId === selectedShot.slot.id ? feedback.message : undefined
              }
              importingFrom={
                importing && activity.slotId === selectedShot.slot.id && !!activity.relink === canRelinkShot
                  ? activity.source
                  : undefined
              }
              busy={busy}
              onEdit={(kind) =>
                kind === "reframe" && selectedFootage ? toggleFraming() : openSlotEdit(kind, selectedShot.slot)
              }
              onText={textFields.length > 0 ? () => openTextEdit() : undefined}
              onPick={(picker) => selectTemplateVideos([selectedShot.slot], picker, canRelinkShot)}
            />
          </View>
        ) : (
          !fullScreen &&
          !mediaOpen &&
          clip && (
            <View>
              {framePanel}
              <SingleClipToolDock
                onAddClips={startWithFootage}
                disabled={busy}
                frameExpanded={frameOpen}
                frameButtonRef={frameButtonRef}
                hasCaption={!!clip.caption || !!clip.captions?.length}
                onTrim={() => openSingleEdit("single-trim", clip)}
                onCut={
                  clip.selection.endFrame - clip.selection.startFrame > 1
                    ? () => openSingleEdit("single-cut", clip)
                    : undefined
                }
                onFrame={toggleFraming}
                onVolume={() => openSingleEdit("single-volume", clip)}
                onCaption={() => openSingleEdit("single-caption", clip)}
              />
            </View>
          )
        )
      }
    >
      {activity?.kind === "single-reframe" && (
        <ReframeSheet
          id="single"
          title="Reframe clip"
          canvas={singleClipCanvas}
          initialPositionUs={Math.min(activity.cueUs, trimOutPreviewUs(activity.clip.selection, singleClipCanvas.fps))}
          previewGainDb={getVolumeGainDb(activity.clip.volumePercent)}
          clip={{
            uri: activity.clip.uri,
            width: activity.clip.media.width,
            height: activity.clip.media.height,
            trimInUs: frameToUs(activity.clip.selection.startFrame, singleClipCanvas.fps),
            trimOutUs: frameToUs(activity.clip.selection.endFrame, singleClipCanvas.fps),
            cuts: activity.clip.cuts,
            reframe: activity.clip.reframe,
          }}
          onApply={(reframe) => {
            if (!isCurrentOperation(activity)) return;
            publishSingleEdit(setSingleClipReframe(activity.clip, reframe));
            finishPlayheadEdit(activity);
          }}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "single-volume" && (
        <VolumeSheet
          id="single"
          title="Clip volume"
          filename={activity.clip.name}
          levelLabel="Original audio"
          accessibilitySubject="original audio"
          sliderLabel="Original audio volume"
          initialVolume={activity.clip.volumePercent}
          initialPositionUs={activity.cueUs}
          canvas={singleClipCanvas}
          createPreview={(volumePercent) => createSingleClipSource({ ...activity.clip, volumePercent })}
          onApply={(volumePercent) => {
            if (!isCurrentOperation(activity)) return;
            publishSingleEdit(setSingleClipVolume(activity.clip, volumePercent));
            finishPlayheadEdit(activity);
          }}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "single-cut" && (
        <SingleClipCut
          clip={activity.clip}
          initialPositionUs={activity.cueUs}
          onApply={(range) => {
            if (!isCurrentOperation(activity)) return;
            const updated = cutSingleClipDraft(activity.clip, range);
            publishSingleEdit(updated);
            const join = Math.min(range.startFrame, updated.selection.endFrame - 1);
            finishPlayheadEdit(activity, frameToUs(join - updated.selection.startFrame, singleClipCanvas.fps));
          }}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "single-trim" && (
        <SingleClipTrim
          clip={activity.clip}
          initialPositionUs={activity.cueUs}
          onApply={(selection) => applySingleTrim(activity, selection)}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {trimming && activity.slot.freeTrim && (
        <FootageTrim
          slotId={activity.slot.id}
          clip={activity.clip}
          draft={templateDraft}
          initialPositionUs={activity.cueUs}
          onApply={({ startFrame, endFrame }) =>
            applySlotEdit(activity, (clip) => ({
              ...clip,
              trimInUs: frameToUs(startFrame, 30),
              trimOutUs: frameToUs(endFrame, 30),
            }))
          }
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {trimming && !activity.slot.freeTrim && (
        <TemplateTrim
          template={activity.editor.template}
          slot={activity.slot}
          clip={activity.clip}
          previewGainDb={getTemplateGainDb(activity.clip.volumePercent, previewTemplateGainDb)}
          initialPositionUs={activity.previewCueUs}
          reelCueUs={activity.cueUs}
          createPreview={(startFrame) =>
            createTemplatePreviewSource(
              activity.editor.template,
              {
                ...templateDraft.clips,
                [activity.slot.id]: setTemplateClipTrim(activity.slot, activity.clip, startFrame),
              },
              templateDraft.textOverrides,
              templateDraft.music,
            )
          }
          onApply={(startFrame) =>
            applySlotEdit(activity, (clip) => setTemplateClipTrim(activity.slot, clip, startFrame))
          }
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {reframing && (
        <ReframeSheet
          id={activity.slot.id}
          title={`Reframe ${activity.slot.label}`}
          clip={activity.clip}
          initialPositionUs={activity.previewCueUs}
          canvas={activity.editor.template.canvas}
          previewGainDb={getTemplateGainDb(activity.clip.volumePercent, previewTemplateGainDb)}
          onApply={(reframe) =>
            applySlotEdit(activity, (clip) => setTemplateClipReframe(clip, activity.editor.template.canvas, reframe))
          }
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {adjustingVolume && (
        <TemplateVolume
          template={activity.editor.template}
          slot={activity.slot}
          clip={activity.clip}
          canvas={activity.editor.template.canvas}
          templateGainDb={previewTemplateGainDb}
          initialPositionUs={activity.previewCueUs}
          reelCueUs={activity.cueUs}
          createPreview={(percent) =>
            createTemplatePreviewSource(
              activity.editor.template,
              { ...templateDraft.clips, [activity.slot.id]: setTemplateClipVolume(activity.clip, percent) },
              templateDraft.textOverrides,
              templateDraft.music,
            )
          }
          onApply={(percent) => applySlotEdit(activity, (clip) => setTemplateClipVolume(clip, percent))}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "music-volume" && (
        <VolumeSheet
          id="music"
          title="Music volume"
          filename={activity.music.name}
          levelLabel="Background music"
          accessibilitySubject="background music"
          sliderLabel="Background music volume"
          initialVolume={activity.music.volumePercent ?? 100}
          initialPositionUs={activity.cueUs}
          canvas={activity.editor.template.canvas}
          createPreview={(percent) =>
            createTemplatePreviewSource(
              activity.editor.template,
              templateDraft.clips,
              templateDraft.textOverrides,
              setTemplateMusicVolume(activity.music, percent),
            )
          }
          onApply={(percent) => applyMusicEdit(activity, setTemplateMusicVolume(activity.music, percent))}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "music-start" && (
        <TemplateMusicStart
          music={activity.music}
          initialPositionUs={activity.cueUs}
          reelDurationUs={activity.editor.template.durationUs}
          canvas={activity.editor.template.canvas}
          createPreview={(startFrame) =>
            createTemplatePreviewSource(
              activity.editor.template,
              templateDraft.clips,
              templateDraft.textOverrides,
              setTemplateMusicStart(activity.music, startFrame, activity.editor.template.durationUs),
            )
          }
          onApply={(startFrame) =>
            applyMusicEdit(
              activity,
              setTemplateMusicStart(activity.music, startFrame, activity.editor.template.durationUs),
            )
          }
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {!fullScreen && feedback?.scope === "history" && (
        <Text accessibilityRole="alert" style={textStyles.error}>
          {feedback.message}
        </Text>
      )}
      {preview.source && (
        <View
          style={mediaOpen ? styles.hidden : undefined}
          accessibilityElementsHidden={mediaOpen}
          importantForAccessibility={mediaOpen ? "no-hide-descendants" : "auto"}
        >
          <ClipPreview
            key={preview.source}
            ref={reelPreviewRef}
            shotTimeline={
              template && selectedShot
                ? {
                    ranges: shotRanges,
                    durationUs: template.durationUs,
                    selectedSlotId: selectedShot.slot.id,
                    controls: storyboard,
                    onReviewShot: (slotId) => {
                      if (
                        !isCurrentScreen() ||
                        (activeOperation.current && activeOperation.current.kind !== "fullscreen")
                      )
                        return;
                      selectShot(slotId);
                    },
                  }
                : undefined
            }
            singleWorkspace={!!clip}
            workspaceHeight={workspaceHeight > 0 ? workspaceHeight - space[1] * 2 : undefined}
            editableCaptionIds={template ? editableCaptionIds : undefined}
            onEditCaption={
              template
                ? (fieldId) => openTextEdit(fieldId)
                : clip
                  ? () => openSingleEdit("single-caption", clip)
                  : undefined
            }
            onEditShot={
              selectedShot?.status === "Ready"
                ? () => openSlotEdit("trim", selectedShot.slot)
                : clip
                  ? () => openSingleEdit("single-trim", clip)
                  : undefined
            }
            canvas={canvas}
            source={preview.source}
            roughCut={roughCut}
            suspended={busy || mediaOpen}
            fullScreen={{
              active: fullScreen,
              disabled: busy,
              onChange: (expanded) => {
                if (expanded) {
                  if (begin({ kind: "fullscreen" })) editorScreenRef.current?.saveScrollPosition();
                } else if (fullScreen) {
                  finish(activity);
                }
              },
            }}
            safeZoneGuide={template ? getTemplateSafeZoneGuide(template) : null}
          />
        </View>
      )}
      {!fullScreen && !preview.source && storyboard}
      {!fullScreen && !preview.source && editorActions}
      {!fullScreen && (mediaOpen || !preview.source) && (
        <>
          {mediaOpen && (
            <View style={styles.details}>
              <Text accessibilityRole="header" style={textStyles.heading}>
                {projectTitle}
              </Text>
              <Text style={textStyles.muted}>
                {canvas.width} × {canvas.height} · {canvas.fps} fps
                {clip && ` · Original audio ${clip.volumePercent}%`}
              </Text>
            </View>
          )}
          {mediaPanel === "music" && musicControls}
          {editorDetails}
          {mediaPanel !== "music" && musicControls}
        </>
      )}
      {!fullScreen &&
        !isExportSheetOpen &&
        feedback &&
        feedback.slotId === undefined &&
        feedback.scope === undefined && (
          <Text accessibilityRole="alert" style={feedback.kind === "error" ? textStyles.error : textStyles.muted}>
            {feedback.message}
          </Text>
        )}
    </Screen>
  );

  return (
    <>
      {editorScreen}
      {isExportSheetOpen && (
        <ExportSheet
          title={projectTitle}
          width={exportCanvas.width}
          height={exportCanvas.height}
          fps={exportCanvas.fps}
          resolution={clip?.exportResolution ?? footageResolution}
          resolutionScope={footageShots ? "footage" : "single"}
          outputUri={outputUri}
          operation={exportOperation}
          feedback={feedback}
          onClose={() => {
            if (activity?.kind !== "export-sheet" || !isCurrentOperation(activity)) return;
            setFeedback(null);
            finish(activity);
          }}
          onResolution={changeExportResolution}
          onExport={startExport}
          onCancelExport={() => {
            if (exporting) void requestCancel(activity.id);
          }}
          saveToFolder={saveToFolder}
          onSave={saveVideo}
          onShare={shareVideo}
        />
      )}
      {(activity?.kind === "speed" || activity?.kind === "transition") && editor.kind === "template" && (
        <FootagePlaybackEditor
          kind={activity.kind}
          draft={templateDraft}
          slotId={activity.slotId}
          cueUs={activity.cueUs}
          onApply={(shots) => {
            if (!isCurrentOperation(activity)) return;
            const saved = commitDraftEdit(
              editor,
              { ...templateDraft, footageShots: shots },
              activity.kind === "speed" ? "clip speed" : "transition",
            );
            finishPlayheadEdit(activity, mapFootagePlayhead(templateDraft, saved, activity.cueUs));
          }}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "footage-caption" && editor.kind === "template" && footageShots && (
        <FootageCaptionEditor
          initialEdit={footageCaptionEdit(
            footageShots.find((shot) => shot.id === activity.span.id)!,
            activity.span,
            templateDraft.textOverrides,
          )}
          frameCount={activity.span.visibleEndFrame - activity.span.startFrame}
          cueUs={activity.localCueUs}
          timelineStartUs={frameToUs(activity.span.startFrame, canvas.fps)}
          canvas={canvas}
          label={activity.label}
          createPreview={(edit) => {
            const changes = applyFootageCaptions(templateDraft, activity.span, edit);
            return createFootagePlaybackPreview({ ...templateDraft, ...changes }, changes.footageShots);
          }}
          onApply={(edit, localUs) => {
            if (!isCurrentOperation(activity)) return;
            const changes = applyFootageCaptions(templateDraft, activity.span, edit);
            commitDraftEdit(editor, { ...templateDraft, ...changes }, "captions");
            const frame = activity.span.startFrame + usToFrame(localUs, canvas.fps);
            finishPlayheadEdit(activity, frameToUs(Math.min(frame, activity.span.visibleEndFrame - 1), canvas.fps));
          }}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "single-caption" && (
        <SingleClipCaptionEditor
          clip={activity.clip}
          cueUs={Math.min(activity.cueUs, trimOutPreviewUs(activity.clip.selection, singleClipCanvas.fps))}
          onApply={(edit, cueUs) => {
            if (!isCurrentOperation(activity)) return;
            publishSingleEdit(
              "captions" in edit
                ? setSingleClipCaptions(activity.clip, edit.captions)
                : setSingleClipCaption(activity.clip, edit.text, edit.position),
            );
            finishPlayheadEdit(activity, cueUs);
          }}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {activity?.kind === "arrange" && editor.kind === "template" && (
        <ArrangeClipsSheet
          shots={shots}
          onApply={(order) => {
            if (!isCurrentOperation(activity)) return;
            let returnUs = activity.cueUs;
            if (templateDraft.footageShots) {
              const footageShots = arrangeFootage(
                templateDraft.footageShots,
                readySlots.map(({ id }) => id),
                order,
              );
              const saved = commitDraftEdit(editor, { ...templateDraft, footageShots }, "clip order");
              returnUs = mapFootagePlayhead(templateDraft, saved, returnUs);
            } else {
              const clips = reorderTemplateClips(templateDraft.clips, readySlots, order);
              if (clips !== templateDraft.clips) commitDraftEdit(editor, { ...templateDraft, clips }, "clip order");
            }
            finishPlayheadEdit(activity, returnUs);
          }}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
      {editingText && (
        <TemplateTextEditor
          canvas={activity.editor.template.canvas}
          initialSource={preview.source}
          createPreview={(overrides) =>
            createTemplatePreviewSource(activity.editor.template, templateDraft.clips, overrides, templateDraft.music)
          }
          fields={textFields}
          initialFieldId={activity.fieldId}
          showLayerPicker={activity.showLayerPicker}
          initialPositionUs={activity.previewCueUs}
          overrides={activity.textOverrides}
          onApply={(overrides) => applyTextEdit(activity, overrides)}
          onCancel={() => cancelPlayheadEdit(activity)}
        />
      )}
    </>
  );
}

function HomeTabBar({
  activeTab,
  disabled,
  onSelect,
}: {
  activeTab: HomeTab;
  disabled: boolean;
  onSelect: (tab: HomeTab) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stackTabs = width / fontScale < 210;
  return (
    <View style={styles.tabBar}>
      <View accessibilityRole="tablist" style={[styles.tabRow, stackTabs && styles.stackedTabs]}>
        {homeTabs.map(({ id, label }) => {
          const selected = id === activeTab;
          return (
            <Pressable
              key={id}
              testID={`home-tab-${id}`}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => onSelect(id)}
              style={({ pressed }) => [
                styles.tab,
                stackTabs && styles.stackedTab,
                (selected || pressed) && styles.activeTab,
                disabled && styles.disabled,
              ]}
            >
              <View
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                style={[styles.tabIcon, selected && styles.activeIcon]}
              >
                {id === "templates" ? (
                  <View style={[styles.studioPlay, selected && styles.activePlay]} />
                ) : (
                  <View style={[styles.libraryLine, selected && styles.activeIcon]} />
                )}
              </View>
              <Text style={[styles.tabLabel, selected && styles.activeTabLabel]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    alignItems: "center",
    paddingHorizontal: space[5],
    paddingTop: space[2],
    borderTopColor: darkColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tabRow: { flexDirection: "row", width: "100%", maxWidth: 440, gap: space[2] },
  stackedTabs: { flexDirection: "column", gap: 0 },
  stackedTab: { flex: 0, paddingVertical: space[1] },
  tab: {
    flex: 1,
    flexDirection: "row",
    gap: space[2],
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.lg,
    padding: space[2],
  },
  tabIcon: {
    width: 20,
    height: 16,
    borderWidth: 1.5,
    borderColor: darkColors.textMuted,
    borderRadius: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  activeIcon: { borderColor: darkColors.accent },
  studioPlay: {
    width: 0,
    height: 0,
    borderColor: "transparent",
    borderLeftColor: darkColors.textMuted,
    borderLeftWidth: 6,
    borderTopWidth: 4,
    borderBottomWidth: 4,
    marginLeft: 2,
  },
  activePlay: { borderLeftColor: darkColors.accent },
  libraryLine: { width: 10, height: 5, borderTopWidth: 1.5, borderBottomWidth: 1.5, borderColor: darkColors.textMuted },
  activeTab: { backgroundColor: darkColors.elevated },
  disabled: { opacity: 0.55 },
  tabLabel: { color: darkColors.textMuted, fontSize: fontSize.md, fontWeight: "600", textAlign: "center" },
  activeTabLabel: { color: darkColors.accent },
  navigation: { alignSelf: "flex-start" },
  details: { gap: space[1] },
  actions: { gap: space[2] },
  hidden: { display: "none" },
});
