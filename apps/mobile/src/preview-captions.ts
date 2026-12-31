import {
  anchorPoint,
  multiply,
  placementMatrix,
  rangeContains,
  rotation,
  transformPoint,
  translation,
} from "@stackreel/core";
import type { Matrix3, Rect, RenderPlan, Size, TextLayer } from "@stackreel/core";
import { MIN_HIT_TARGET } from "@stackreel/ui";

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
export function getPreviewCaptionLayers(source: string, editableIds?: readonly string[]): PreviewCaption[] {
  try {
    const { plan }: { plan: RenderPlan } = JSON.parse(source);
    return plan.layers
      .filter(
        (layer): layer is TextLayer =>
          layer.kind === "text" &&
          layer.opacity > 0 &&
          !!layer.text.trim() &&
          (editableIds ? editableIds.includes(layer.id) : layer.trackId === "caption"),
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

function paintIntersectsCanvas(region: Rect, matrix: Matrix3, canvas: Size) {
  if (region.width <= 0 || region.height <= 0) return false;
  const [cx, cy] = transformPoint(matrix, region.x + region.width / 2, region.y + region.height / 2);
  const dx = cx - canvas.width / 2;
  const dy = cy - canvas.height / 2;
  // Two rectangles overlap only if their projections overlap on both rectangles' axes.
  function overlapsAxis(x: number, y: number) {
    const canvasSpan = canvas.width * Math.abs(x) + canvas.height * Math.abs(y);
    const paintSpan =
      region.width * Math.abs(x * matrix[0] + y * matrix[3]) + region.height * Math.abs(x * matrix[1] + y * matrix[4]);
    return 2 * Math.abs(dx * x + dy * y) < canvasSpan + paintSpan;
  }
  return (
    overlapsAxis(1, 0) && overlapsAxis(0, 1) && overlapsAxis(matrix[0], matrix[3]) && overlapsAxis(matrix[1], matrix[4])
  );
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
  const visibleRegions = regions.filter((region) => paintIntersectsCanvas(region, matrix, canvas));
  // Leave unrevealed characters, transparent insets and partially offscreen lines alone.
  const canPad =
    frame.characters === layer.characterCount &&
    (!block.lines || solidPill || (!layer.style.background?.paddingPx && visibleRegions.length === block.lines.length));
  return visibleRegions.length
    ? {
        x: x - ax * size.width,
        y: y - ay * size.height,
        ...size,
        ax,
        ay,
        rotationDeg,
        matrix,
        canPad,
        regions: visibleRegions,
      }
    : null;
}

export function captionsAtTime(layers: readonly PreviewCaption[], timeUs: number, bounds: CaptionBounds, canvas: Size) {
  return layers.flatMap((layer) => {
    const size = bounds[layer.id];
    const target = size && captionTarget(layer, timeUs, size, canvas);
    return target ? [{ layer, target }] : [];
  });
}

/** Pad the touch surface in screen points without moving the painted caption. */
export function captionTouchTargets(targets: ReturnType<typeof captionsAtTime>, scale: number) {
  const minimum = MIN_HIT_TARGET / scale;
  return targets.map((entry) => {
    const { target } = entry;
    if (!target.canPad) return entry;
    const wrapped = target.regions.length > 1;
    const width = wrapped ? target.width : Math.max(minimum, target.width);
    const height = Math.max(minimum, target.height);
    if (width === target.width && height === target.height) return entry;

    const [cx, cy] = transformPoint(target.matrix, target.width / 2, target.height / 2);
    const x = cx - width / 2;
    const y = cy - height / 2;
    // Compare other captions in the expanded box's own coordinate system, including rotation.
    const local = multiply(
      translation(width / 2, height / 2),
      multiply(rotation(-target.rotationDeg), translation(-cx, -cy)),
    );
    for (const { target: other } of targets) {
      if (target === other) continue;
      const matrix = multiply(local, other.matrix);
      if (other.regions.some((paint) => paintIntersectsCanvas(paint, matrix, { width, height }))) return entry;
    }
    // Only extend the outer edges. Keep each line's width and the boundary between lines.
    const padding = (height - target.height) / 2;
    const regions = wrapped
      ? target.regions.map((line, i, lines) => ({
          ...line,
          y: line.y + (i === 0 ? 0 : padding),
          height: line.height + (i === 0 || i === lines.length - 1 ? padding : 0),
        }))
      : [{ x: 0, y: 0, width, height }];
    return {
      layer: entry.layer,
      target: { x, y, width, height, ax: 0.5, ay: 0.5, rotationDeg: target.rotationDeg, regions },
    };
  });
}
