import { useMemo } from "react";
import type { ClipFrameRange } from "./clip-source";
import { footageSelection } from "./footage-reel";
import { createFootageTrim } from "./footage-trim";
import { SingleClipTrim } from "./SingleClipTrim";
import type { TemplateDraftEdits } from "./template-drafts";
import type { TemplateClip } from "./template-editor";

export function FootageTrim({
  slotId,
  clip,
  draft,
  initialPositionUs,
  onApply,
  onCancel,
}: {
  slotId: string;
  clip: TemplateClip;
  draft: TemplateDraftEdits;
  initialPositionUs: number;
  onApply: (selection: ClipFrameRange) => void;
  onCancel: () => void;
}) {
  const footage = useMemo(() => createFootageTrim(draft, slotId), [draft, slotId]);
  const input = useMemo(
    () => ({
      name: clip.name,
      uri: clip.uri,
      fit: footage.shot.fit ?? "cover",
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
    [clip, footage],
  );
  return (
    <SingleClipTrim
      clip={input}
      initialPositionUs={initialPositionUs}
      footage={footage}
      onApply={onApply}
      onCancel={onCancel}
    />
  );
}
