import { File, Paths } from "expo-file-system";
import type { DraftExportKey } from "./draft-export";
import { footageFamily } from "./footage-reel";
import { getDraftProjects } from "./draft-names";
import { getSingleProjectSummary, getTemplateProjectSummary } from "./project-library";
import type { ProjectSummary, SingleProjectDraft, TemplateProjectDraft } from "./project-library";
import { singleDraftSaveTime } from "./single-clip-draft";
import { templateDraftSaveTime } from "./template-drafts";
import type { TemplateDraftEdits } from "./template-drafts";
import { getVideoSlots, mobileTemplates } from "./template-editor";
import type { MobileTemplate, TemplateVideoSlot } from "./template-editor";

export type RecentProject = {
  id: string;
  label: string;
  kindLabel: string;
  summary: ProjectSummary;
  target:
    | { kind: "single"; draftId: string }
    | { kind: "template"; template: MobileTemplate; slots: TemplateVideoSlot[]; draftId: string };
};

export function recentDraftKey(draft: DraftExportKey) {
  return draft.kind === "single" ? `single/${draft.draftId}` : `template/${draft.template.id}/${draft.draftId}`;
}

const recentFile = () => new File(Paths.document, "StackReelLastOpened.txt");

export function readLastOpened() {
  try {
    const file = recentFile();
    return file.exists ? file.textSync() : null;
  } catch {
    return null;
  }
}

export function rememberLastOpened(key: string) {
  try {
    recentFile().writeSync(key);
  } catch {
    // The project is still saved. An unavailable preference falls back to its last edit.
  }
}

type SavedTemplate = TemplateProjectDraft & TemplateDraftEdits;

export function canResumeTemplate(draft: SavedTemplate) {
  return (
    !draft.loadError &&
    !!(
      draft.footageShots?.length ||
      Object.keys(draft.clips).length ||
      draft.missingSlots.length ||
      draft.music ||
      draft.missingMusic ||
      Object.keys(draft.textOverrides).length
    )
  );
}

const choices = [...mobileTemplates, footageFamily].map((template) => ({ template, slots: getVideoSlots(template) }));

export function getRecentProject(
  lastOpened: string | null,
  drafts: Readonly<Record<string, Readonly<Record<string, SavedTemplate>>>>,
  singles: readonly { draftId: string; label: string; draft: SingleProjectDraft }[],
): RecentProject | undefined {
  const projects = [
    ...singles.filter(({ draft }) => draft.clip || draft.recovery),
    ...getDraftProjects(choices, drafts).filter(({ draft }) => canResumeTemplate(draft)),
  ];
  function key(project: (typeof projects)[number]) {
    return recentDraftKey("template" in project ? { ...project, kind: "template" } : { ...project, kind: "single" });
  }
  let recent = projects.find((project) => key(project) === lastOpened);
  if (!recent) {
    // Older installs have no last-open preference. Compare the committed manifests, not UUID or gallery order.
    let latest = -1;
    for (const project of projects) {
      const time =
        "template" in project
          ? templateDraftSaveTime(project.template, project.draftId)
          : singleDraftSaveTime(project.draftId);
      if (time > latest) {
        recent = project;
        latest = time;
      }
    }
  }
  if (!recent) return undefined;
  const { draftId, label } = recent;
  const id = key(recent);
  if ("template" in recent) {
    const { template, slots, draft } = recent;
    return {
      id,
      label,
      kindLabel: template.name,
      summary: getTemplateProjectSummary(slots, draft),
      target: { kind: "template", template, slots, draftId },
    };
  }
  return {
    id,
    label,
    kindLabel: "Single clip",
    summary: getSingleProjectSummary(recent.draft),
    target: { kind: "single", draftId },
  };
}
