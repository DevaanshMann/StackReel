import { useMemo } from "react";
import type { ClipFrameRange } from "./clip-source";
import { footageSelection } from "./footage-reel";
import { SingleClipTrim } from "./SingleClipTrim";
import { createFootageTrimPreview } from "./template-drafts";
import type { TemplateDraftEdits } from "./template-drafts";
import type { TemplateClip } from "./template-editor";

export function FootageTrim({
  slotId,
  clip,
  draft,
  timelineStartUs,
  initialPositionUs,
  onApply,
  onCancel,
}: {
  slotId: string;
  clip: TemplateClip;
  draft: TemplateDraftEdits;
  timelineStartUs: number;
  initialPositionUs: number;
  onApply: (selection: ClipFrameRange) => void;
  onCancel: () => void;
}) {
  const input = useMemo(
    () => ({
      name: clip.name,
      uri: clip.uri,
      fit: draft.footageShots?.find(({ id }) => id === slotId)?.fit ?? "cover",
      media: {
        width: clip.width,
        height: clip.height,
        startUs: clip.sourceStartUs,
        durationUs: clip.sourceEndUs - clip.sourceStartUs,
      },
      selection: footageSelection(clip),
      volumePercent: clip.volumePercent ?? 100,
      reframe: clip.reframe,
    }),
    [clip, draft.footageShots, slotId],
  );
  const createPreview = useMemo(
    () => (range: ClipFrameRange) => createFootageTrimPreview(draft, slotId, range),
    [draft, slotId],
  );
  return (
    <SingleClipTrim
      clip={input}
      timelineStartUs={timelineStartUs}
      initialPositionUs={initialPositionUs}
      createPreview={createPreview}
      onApply={onApply}
      onCancel={onCancel}
    />
  );
}
