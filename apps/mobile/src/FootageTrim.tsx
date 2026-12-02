import { frameToUs } from "@stackreel/core";
import { useMemo } from "react";
import type { ClipFrameRange } from "./clip-source";
import { footageSelection, footageTemplate } from "./footage-reel";
import { SingleClipTrim } from "./SingleClipTrim";
import { createTemplateSource } from "./template-editor";
import type { TemplateClip } from "./template-editor";

export function FootageTrim({
  slotId,
  clip,
  caption,
  initialPositionUs,
  onApply,
  onCancel,
}: {
  slotId: string;
  clip: TemplateClip;
  caption: string | undefined;
  initialPositionUs: number;
  onApply: (selection: ClipFrameRange) => void;
  onCancel: () => void;
}) {
  const input = useMemo(
    () => ({
      name: clip.name,
      uri: clip.uri,
      fit: "cover" as const,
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
    [clip],
  );
  const createPreview = useMemo(
    () => (selection: ClipFrameRange) => {
      // Retain the shot's composited crop and caption while the handles inspect its source.
      const template = footageTemplate([{ id: slotId, frames: selection.endFrame - selection.startFrame }]);
      const selected = {
        ...clip,
        trimInUs: frameToUs(selection.startFrame, 30),
        trimOutUs: frameToUs(selection.endFrame, 30),
      };
      const source = createTemplateSource(
        template,
        { [slotId]: selected },
        caption ? { [`caption-${slotId}/0`]: caption } : {},
      );
      if (!source) throw new Error("The shot is unavailable.");
      return source;
    },
    [clip, slotId, caption],
  );
  return (
    <SingleClipTrim
      clip={input}
      initialPositionUs={initialPositionUs}
      createPreview={createPreview}
      onApply={onApply}
      onCancel={onCancel}
    />
  );
}
