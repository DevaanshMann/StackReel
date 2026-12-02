import { anchorPoint, placementMatrix, rangeContains, transformPoint } from "@stackreel/core";
import type { Rect, RenderPlan, Size, TextLayer } from "@stackreel/core";

const singleCaptionIds = ["caption/0"];
const segmenter =
  typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

export type PreviewCaption = TextLayer & { characterCount: number };
type CaptionLine = Rect & { text: string; advances?: number[] };
export type CaptionBlock = Size & { lines?: readonly CaptionLine[] };

export function captionCharacters(text: string) {
  return segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : [...text];
}
export type CaptionBounds = Readonly<Record<string, CaptionBlock>>;

/** Read the editable words in paint order so taps and the Caption tool choose the same layer. */
export function getPreviewCaptionLayers(
  source: string,
  editableIds: readonly string[] = singleCaptionIds,
): PreviewCaption[] {
  try {
    const { plan }: { plan: RenderPlan } = JSON.parse(source);
    return plan.layers
      .filter(
        (layer): layer is TextLayer =>
          layer.kind === "text" && layer.opacity > 0 && !!layer.text.trim() && editableIds.includes(layer.id),
      )
      .sort((a, b) => a.z - b.z || a.itemIndex - b.itemIndex)
      .map((layer) => ({
        ...layer,
        characterCount: captionCharacters(layer.text).length,
      }));
  } catch {
    return [];
  }
}

function bounceScale(progress: number) {
  const t = progress * 2.75;
  if (t < 1) return t * t;
  if (t < 2) return (t - 1.5) ** 2 + 0.75;
  if (t < 2.5) return (t - 2.25) ** 2 + 0.9375;
  return (t - 2.625) ** 2 + 0.984375;
}

/** Match OverlayFrame in the compositor. Offsets use text-block dimensions and a top-left origin. */
export function captionFrame(layer: PreviewCaption, timeUs: number) {
  if (!rangeContains(layer, timeUs)) return null;
  const frame = { x: 0, y: 0, scale: 1, opacity: layer.opacity, characters: layer.characterCount };
  const { animation } = layer;
  const elapsed = timeUs - layer.startUs;
  const remaining = layer.endUs - timeUs;
  const entering = elapsed < animation.inDurationUs;
  if (!entering && remaining >= animation.outDurationUs) return frame;

  const name = entering ? animation.in : animation.out;
  const progress = entering ? elapsed / animation.inDurationUs : remaining / animation.outDurationUs;
  const travel = (entering ? -1 : 1) * (1 - progress);
  switch (name) {
    case "fade":
      frame.opacity *= progress;
      break;
    case "scale":
      frame.scale = progress;
      break;
    case "pop": {
      const t = progress - 1;
      frame.scale = 1 + 2.7 * t ** 3 + 1.7 * t ** 2;
      break;
    }
    case "bounce":
      frame.scale = bounceScale(progress);
      break;
    case "slide-left":
      frame.x = -travel;
      break;
    case "slide-right":
      frame.x = travel;
      break;
    case "slide-up":
      frame.y = -travel;
      break;
    case "slide-down":
      frame.y = travel;
      break;
    case "typewriter":
      // The native renderer progressively reveals whole characters on a stationary block.
      frame.characters = Math.floor(layer.characterCount * progress);
      if (!frame.characters) return null;
      break;
  }
  return frame.opacity > 0 && frame.scale > 0 ? frame : null;
}

export function captionTarget(layer: PreviewCaption, timeUs: number, block: CaptionBlock, canvas: Size) {
  const frame = captionFrame(layer, timeUs);
  if (!frame || block.width <= 0 || block.height <= 0) return null;
  const { anchor, rotationDeg, xPx, yPx } = layer.placement;
  const [ax, ay] = anchorPoint(anchor);
  const size = { width: frame.scale * block.width, height: frame.scale * block.height };
  const x = xPx + frame.x * block.width;
  const y = yPx + frame.y * block.height;
  const matrix = placementMatrix(size, { anchor, rotationDeg, xPx: x, yPx: y });
  const [centerX, centerY] = transformPoint(matrix, size.width / 2, size.height / 2);
  const halfW = (Math.abs(matrix[0]) * size.width + Math.abs(matrix[1]) * size.height) / 2;
  const halfH = (Math.abs(matrix[3]) * size.width + Math.abs(matrix[4]) * size.height) / 2;
  if (
    centerX + halfW <= 0 ||
    centerX - halfW >= canvas.width ||
    centerY + halfH <= 0 ||
    centerY - halfH >= canvas.height
  )
    return null;
  const background = layer.style.background?.color;
  const solidPill = background && (background.length !== 9 || !background.endsWith("00"));
  let remaining = frame.characters;
  const regions: Rect[] = [];
  if (!block.lines || (solidPill && remaining === layer.characterCount)) {
    regions.push({ x: 0, y: 0, ...size });
  } else {
    for (const line of block.lines) {
      const count = line.advances?.length ?? captionCharacters(line.text).length;
      if (remaining <= 0) break;
      if (count && line.text.trim()) {
        const width = remaining < count ? (line.advances?.[remaining - 1] ?? 0) : line.width;
        regions.push({
          x: line.x * frame.scale,
          y: line.y * frame.scale,
          width: width * frame.scale,
          height: line.height * frame.scale,
        });
      }
      remaining -= count;
    }
  }
  return regions.length
    ? { x: x - ax * size.width, y: y - ay * size.height, ...size, ax, ay, rotationDeg, regions }
    : null;
}

export function captionsAtTime(layers: readonly PreviewCaption[], timeUs: number, bounds: CaptionBounds, canvas: Size) {
  return layers.flatMap((layer) => {
    const size = bounds[layer.id];
    const target = size && captionTarget(layer, timeUs, size, canvas);
    return target ? [{ layer, target }] : [];
  });
}
