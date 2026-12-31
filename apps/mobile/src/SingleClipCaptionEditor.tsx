import Slider from "@react-native-community/slider";
import { frameToUs, usToFrame } from "@stackreel/core";
import type { Size } from "@stackreel/core";
import { darkColors, fontSize, MIN_HIT_TARGET, radius, space } from "@stackreel/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import type { TextInput } from "react-native";
import { AccessibilityInfo, Keyboard, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { CaptionField } from "./CaptionField";
import { errorMessage, tryPreviewSource } from "./ClipPreview";
import { EditorInspector } from "./EditorInspector";
import { Action, textStyles } from "./Screen";
import { ReelTextPreview } from "./TemplateTextPreview";
import { trimTimeLabel } from "./TemplateTrim";
import {
  captionAt,
  captionBoundaries,
  captionSourceFrame,
  captionTrack,
  editCaptionAt,
  moveCaptionEdge,
} from "./caption-timing";
import type { CaptionEdit } from "./caption-timing";
import { canvas } from "./clip-source";
import type { ClipFrameRange } from "./clip-source";
import { footageCaptionLimit } from "./footage-captions";
import { accessiblePlayheadTarget } from "./preview-seek";
import { captionLimit, captionParagraph } from "./single-clip-caption";
import type { CaptionPosition } from "./single-clip-caption";
import { createSingleClipSource } from "./single-clip-draft";
import type { SingleClip } from "./single-clip-draft";
import { trimBoundaryPreviewUs, trimOutPreviewUs } from "./trim-filmstrip";

const positions = [
  { value: "top", label: "Top" },
  { value: "center", label: "Center" },
  { value: "bottom", label: "Bottom" },
] as const;

type Control = "playhead" | "startFrame" | "endFrame";
type Drag = { control: Control; frame: number };

function time(frame: number) {
  return trimTimeLabel(frameToUs(frame, canvas.fps));
}

function reelPreviewUs(startUs: number, localUs: number, fps: number) {
  // Adding separately rounded times can land one microsecond outside the intended frame.
  const frame = usToFrame(startUs, fps) + usToFrame(localUs, fps);
  return Math.max(frameToUs(frame, fps), Math.min(startUs + localUs, frameToUs(frame + 1, fps) - 1));
}

type CaptionActions = {
  cueUs: number;
  onApply: (edit: CaptionEdit, cueUs: number) => void;
  onCancel: () => void;
};

type FootagePreview = {
  timelineStartUs: number;
  canvas: Size & { fps: number };
  label: string;
  createPreview: (edit: CaptionEdit) => string;
};

export function SingleClipCaptionEditor({ clip, ...actions }: CaptionActions & { clip: SingleClip }) {
  const initialEdit: CaptionEdit = clip.caption
    ? { text: clip.caption, position: clip.captionPosition ?? "bottom" }
    : { captions: clip.captions ?? [] };
  return <CaptionEditor {...actions} cut={clip.selection} initialEdit={initialEdit} source={clip} />;
}

export function FootageCaptionEditor({
  frameCount,
  initialEdit,
  cueUs,
  onApply,
  onCancel,
  ...source
}: CaptionActions & FootagePreview & { initialEdit: CaptionEdit; frameCount: number }) {
  // This cut is in local playback frames. Only the preview seeks on the full reel.
  const cut = { startFrame: 0, endFrame: frameCount };
  return (
    <CaptionEditor
      cut={cut}
      initialEdit={initialEdit}
      cueUs={Math.max(0, Math.min(cueUs, trimOutPreviewUs(cut, source.canvas.fps)))}
      onApply={onApply}
      onCancel={onCancel}
      source={source}
    />
  );
}

function CaptionEditor({
  cut,
  initialEdit,
  cueUs,
  onApply,
  onCancel,
  source,
}: CaptionActions & { cut: ClipFrameRange; initialEdit: CaptionEdit; source: SingleClip | FootagePreview }) {
  const footage = "createPreview" in source ? source : undefined;
  const prefix = footage ? "footage-caption" : "single-caption";
  const maxChars = footage ? footageCaptionLimit : captionLimit;
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [playheadUs, setPlayheadUs] = useState(cueUs);
  const frame = captionSourceFrame(cut, playheadUs);
  const [draft, setDraft] = useState(initialEdit);
  const captions = useMemo(() => captionTrack(draft, cut), [draft, cut]);
  const active = captionAt(captions, frame);
  const [typing, setTyping] = useState(!captions.length || !!active);
  const [value, setValue] = useState(active?.text ?? "");
  const [previewText, setPreviewText] = useState(value);
  const [position, setPosition] = useState<CaptionPosition>(active?.position ?? "bottom");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { fontScale } = useWindowDimensions();
  // Reel text can include deliberate line breaks and spacing.
  const text = footage ? (value.trim() ? value : "") : captionParagraph(value);
  const count = [...(footage ? value : text)].length;
  const overLimit = count > maxChars;

  useEffect(() => {
    if (!typing || overLimit || text === previewText) return;
    const timer = setTimeout(() => setPreviewText(text), 250);
    return () => clearTimeout(timer);
  }, [typing, text, overLimit, previewText]);

  const withText = useCallback(
    (words: string): CaptionEdit => {
      if (!typing) return draft;
      if ("text" in draft && words) return { text: words, position };
      return { captions: editCaptionAt(captions, cut, frame, words, position) };
    },
    [typing, draft, position, captions, cut, frame],
  );

  const settled = useMemo(() => withText(previewText), [withText, previewText]);
  const edge = drag && drag.control !== "playhead" ? drag.control : undefined;
  const proposed = edge && drag ? moveCaptionEdge(draft, cut, frame, edge, drag.frame) : settled;
  const shownFrame = drag ? drag.frame - (drag.control === "endFrame" ? 1 : 0) : frame;
  const shownTrack = captionTrack(proposed, cut);
  const shown = captionAt(shownTrack, shownFrame);
  // This inspector displays one paused frame. Keep the player mounted while dragging within the same text.
  const shownText = shown?.text;
  const shownPosition = shown?.position;
  const boundaries = active && captionBoundaries(captions, cut, active);
  // While dragging an edge we always inspect a frame inside that cue. Render its
  // allowed extension once so the native reel doesn't reload for each slider tick.
  const extension = edge === "startFrame" ? boundaries?.startFrame.min : boundaries?.endFrame.max;
  const preview = useMemo(
    () =>
      tryPreviewSource(() => {
        if ("createPreview" in source) {
          return source.createPreview(
            edge && extension !== undefined ? moveCaptionEdge(settled, cut, frame, edge, extension) : settled,
          );
        }
        return createSingleClipSource({
          ...source,
          captions: undefined,
          caption: shownText,
          captionPosition: shownPosition,
        });
      }, "Couldn’t preview this caption."),
    [source, cut, frame, edge, extension, settled, shownText, shownPosition],
  );

  function edit(text: string) {
    setValue(text);
    setError(null);
  }

  function openTiming() {
    Keyboard.dismiss();
    setError(null);
    setDraft(withText(text));
    setTyping(false);
  }

  function openText(mode: "current" | "whole" | "after" = "current") {
    if (mode === "whole" && active) setDraft({ text: active.text, position: active.position });
    if (mode === "after" && active) setPlayheadUs(seekUs("playhead", active.endFrame));
    const words = mode === "after" ? "" : (active?.text ?? "");
    edit(words);
    setPreviewText(words);
    setPosition(active?.position ?? "bottom");
    setTyping(true);
    requestAnimationFrame(() => input.current?.focus());
  }

  function seekUs(control: Control, target: number) {
    return trimBoundaryPreviewUs(
      cut.startFrame,
      control === "endFrame" ? "endFrame" : "startFrame",
      target,
      canvas.fps,
    );
  }

  function move(control: Control, target: number) {
    setError(null);
    setDrag(null);
    setPlayheadUs(seekUs(control, target));
    if (control !== "playhead") setDraft(moveCaptionEdge(draft, cut, frame, control, target));
  }

  function apply() {
    if (overLimit || drag) return;
    try {
      onApply(withText(text), playheadUs);
    } catch (cause) {
      const message = errorMessage("Couldn’t save the caption.", cause);
      setError(message);
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  const localUs = drag ? seekUs(drag.control, drag.frame) : playheadUs;
  const stage = preview.error ? (
    <Text accessibilityRole="alert" style={textStyles.error}>
      {preview.error}
    </Text>
  ) : (
    <ReelTextPreview
      canvas={footage?.canvas ?? canvas}
      source={preview.source}
      cueUs={footage ? reelPreviewUs(footage.timelineStartUs, localUs, footage.canvas.fps) : localUs}
      showReelTimeLabel={!!footage}
      excess={count - maxChars}
      testID={`${prefix}-preview`}
    />
  );
  const duration = cut.endFrame - cut.startFrame;
  const hidden = captions.filter((cue) => cue.endFrame <= cut.startFrame || cue.startFrame >= cut.endFrame).length;
  const stripWidth = useRef(0);
  const timingProps = { prefix, origin: cut.startFrame, drag, onDrag: setDrag, onMove: move };
  return (
    <EditorInspector
      title={!typing ? "Caption timing" : active ? "Edit caption" : "Add caption"}
      subject={footage?.label}
      preview={stage}
      applyLabel="Apply caption"
      applyTestID={`${prefix}-apply`}
      cancelTestID={`${prefix}-cancel`}
      onShow={() => input.current?.focus()}
      onApply={apply}
      onCancel={onCancel}
      applyDisabled={overLimit || !!drag}
      scrollEnabled={!drag}
      keyboard
      error={error}
    >
      {!typing ? (
        <>
          <Pressable
            testID={`${prefix}-track`}
            accessible={false}
            pointerEvents="box-only"
            style={styles.strip}
            onLayout={({ nativeEvent }) => {
              stripWidth.current = nativeEvent.layout.width;
            }}
            disabled={!!drag}
            onPress={({ nativeEvent }) => {
              if (stripWidth.current <= 0) return;
              const target = Math.floor((nativeEvent.locationX / stripWidth.current) * duration);
              move("playhead", cut.startFrame + Math.min(duration - 1, Math.max(0, target)));
            }}
          >
            {shownTrack.map((cue) => {
              const left = Math.max(cue.startFrame, cut.startFrame);
              const right = Math.min(cue.endFrame, cut.endFrame);
              if (left >= right) return null;
              const selected = cue === shown;
              return (
                <View
                  key={cue.startFrame}
                  style={[
                    styles.cue,
                    selected && styles.selectedCue,
                    {
                      left: `${(100 * (left - cut.startFrame)) / duration}%`,
                      width: `${(100 * (right - left)) / duration}%`,
                    },
                  ]}
                >
                  <Text numberOfLines={1} style={[styles.cueText, selected && styles.selectedText]}>
                    {cue.text}
                  </Text>
                </View>
              );
            })}
            <View style={[styles.head, { left: `${(100 * (shownFrame - cut.startFrame)) / duration}%` }]} />
          </Pressable>
          <FrameControl
            {...timingProps}
            control="playhead"
            clipTime={!!footage}
            frame={drag && drag.control !== "playhead" ? shownFrame : frame}
            min={cut.startFrame}
            max={cut.endFrame - 1}
          />
          <Text style={textStyles.body} accessibilityLiveRegion="polite">
            {shownText ?? "No caption here"}
          </Text>
          <View style={styles.actions}>
            <Action
              label={active ? "Edit text" : "Add here"}
              primary
              disabled={!!drag}
              testID={`${prefix}-${active ? "edit" : "add"}`}
              onPress={() => openText()}
            />
            {footage && boundaries && boundaries.endFrame.frame < boundaries.endFrame.max && (
              <Action
                label="Add after"
                accessibilityLabel="Add another caption after this one"
                testID={`${prefix}-add-after`}
                disabled={!!drag}
                onPress={() => openText("after")}
              />
            )}
            {active && captions.length === 1 && "captions" in draft && (
              <Action
                label="Whole clip"
                testID={`${prefix}-whole`}
                disabled={!!drag}
                onPress={() => openText("whole")}
              />
            )}
            {active && (
              <Action
                label="Delete"
                accessibilityLabel="Delete caption"
                testID={`${prefix}-delete`}
                disabled={!!drag}
                onPress={() => {
                  setDraft({ captions: captions.filter((cue) => cue !== active) });
                  setError(null);
                }}
              />
            )}
          </View>
          {boundaries && (
            <>
              <FrameControl {...timingProps} control="startFrame" {...boundaries.startFrame} />
              <FrameControl {...timingProps} control="endFrame" {...boundaries.endFrame} />
            </>
          )}
          <Text style={textStyles.muted}>
            {"text" in draft
              ? "Whole clip. Adjust Start or End to time this caption."
              : "Move the playhead to a gap to add a caption."}
          </Text>
          {!!hidden && (
            <Text style={textStyles.muted}>
              {hidden === 1 ? "1 caption is" : `${hidden} captions are`} outside{" "}
              {footage ? "the visible clip" : "this trim"}.
            </Text>
          )}
        </>
      ) : (
        <>
          <CaptionField
            inputRef={input}
            selectOnOpen
            showingPreview={!!preview.source}
            label="Caption"
            labelAction={
              <View style={[styles.actions, styles.fieldActions]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Caption timing"
                  accessibilityHint="Shows the caption timeline."
                  accessibilityState={{ disabled: overLimit }}
                  testID={`${prefix}-timing`}
                  disabled={overLimit}
                  onPress={openTiming}
                  style={({ pressed }) => [styles.link, (pressed || overLimit) && styles.dimmed]}
                >
                  <Text style={styles.linkLabel}>Timing</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear caption"
                  accessibilityState={{ disabled: !value }}
                  testID={`${prefix}-clear`}
                  disabled={!value}
                  onPress={() => edit("")}
                  style={({ pressed }) => [styles.link, (pressed || !value) && styles.dimmed]}
                >
                  <Text style={styles.linkLabel}>Clear</Text>
                </Pressable>
              </View>
            }
            testID={`${prefix}-input`}
            value={value}
            count={count}
            maxChars={maxChars}
            overLimit={overLimit}
            onChange={edit}
          />
          {shown && (
            <Text style={textStyles.muted}>
              {"captions" in draft
                ? `${time(Math.max(cut.startFrame, shown.startFrame) - cut.startFrame)} – ${time(Math.min(cut.endFrame, shown.endFrame) - cut.startFrame)}`
                : "Whole clip"}
            </Text>
          )}
          <View style={styles.placement}>
            <Text accessibilityRole="header" style={styles.label}>
              Position
            </Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Caption position" style={styles.segments}>
              {positions.map((option) => {
                const selected = position === option.value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityState={{ checked: selected, selected }}
                    testID={`${prefix}-position-${option.value}`}
                    onPress={() => {
                      setPosition(option.value);
                      setError(null);
                    }}
                    style={({ pressed }) => [
                      styles.segment,
                      { minWidth: 72 * fontScale },
                      selected && styles.activeSegment,
                      pressed && styles.dimmed,
                    ]}
                  >
                    <Text style={[styles.segmentLabel, selected && styles.activeLabel]}>{option.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </>
      )}
    </EditorInspector>
  );
}

function FrameControl({
  prefix,
  control,
  clipTime = false,
  frame,
  min,
  max,
  origin,
  drag,
  onDrag,
  onMove,
}: {
  prefix: string;
  control: Control;
  clipTime?: boolean;
  frame: number;
  min: number;
  max: number;
  origin: number;
  drag: Drag | null;
  onDrag: (drag: Drag) => void;
  onMove: (control: Control, frame: number) => void;
}) {
  const sliding = useRef(false);
  const label = control === "playhead" ? "Playhead" : control === "startFrame" ? "Start" : "End";
  const id = `${prefix}-${label.toLowerCase()}`;
  const shown = drag?.control === control ? drag.frame : frame;
  const disabled = min === max || (!!drag && drag.control !== control);
  const stamp = time(shown - origin);
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));

  function step(direction: "earlier" | "later") {
    const earlier = direction === "earlier";
    const atLimit = !!drag || (earlier ? frame === min : frame === max);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Move caption ${label.toLowerCase()} one frame ${direction}`}
        accessibilityState={{ disabled: atLimit }}
        testID={`${id}-${direction}`}
        disabled={atLimit}
        onPress={() => onMove(control, frame + (earlier ? -1 : 1))}
        style={({ pressed }) => [styles.step, (pressed || atLimit) && styles.dimmed]}
      >
        <Text style={styles.linkLabel}>{earlier ? "−1f" : "+1f"}</Text>
      </Pressable>
    );
  }

  return (
    <View style={styles.control}>
      <View style={styles.readout}>
        <Text style={styles.label}>{clipTime ? "Clip time" : label}</Text>
        <Text style={styles.stamp} testID={`${id}-time`}>
          {stamp}
        </Text>
      </View>
      <View style={styles.adjustments}>
        {step("earlier")}
        <View
          style={styles.slider}
          accessible
          testID={`${id}-adjustable`}
          accessibilityRole="adjustable"
          accessibilityLabel={clipTime ? "Caption playhead in clip" : `Caption ${label.toLowerCase()}`}
          accessibilityHint="Adjusts by one second. Use the frame buttons for fine adjustments."
          accessibilityValue={{ min: min - origin, max: max - origin, now: shown - origin, text: stamp }}
          accessibilityState={{ disabled }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (disabled || drag || (actionName !== "increment" && actionName !== "decrement")) return;
            const seconds = accessiblePlayheadTarget(
              (frame - origin) / canvas.fps,
              (max - origin) / canvas.fps,
              actionName,
            );
            onMove(control, clamp(origin + seconds * canvas.fps));
          }}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Slider
              accessible={false}
              testID={`${id}-slider`}
              style={styles.track}
              disabled={disabled}
              minimumValue={min}
              maximumValue={Math.max(max, min + 1)}
              value={frame}
              step={max - min > 100 ? 0 : 1}
              minimumTrackTintColor={darkColors.accent}
              maximumTrackTintColor={darkColors.border}
              thumbTintColor={darkColors.text}
              tapToSeek
              onSlidingStart={(value) => {
                sliding.current = true;
                onDrag({ control, frame: clamp(value) });
              }}
              onValueChange={(value) => {
                if (sliding.current) onDrag({ control, frame: clamp(value) });
                else onMove(control, clamp(value));
              }}
              onSlidingComplete={(value) => {
                sliding.current = false;
                onMove(control, clamp(value));
              }}
            />
          </View>
        </View>
        {step("later")}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    direction: "ltr",
    backgroundColor: darkColors.bg,
    height: MIN_HIT_TARGET,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  cue: {
    position: "absolute",
    top: 3,
    bottom: 3,
    minWidth: 2,
    overflow: "hidden",
    borderRadius: radius.sm,
    backgroundColor: darkColors.elevated,
    borderColor: darkColors.accent,
    borderWidth: 1,
    justifyContent: "center",
  },
  selectedCue: { backgroundColor: darkColors.accent },
  cueText: { ...textStyles.muted, color: darkColors.text, paddingHorizontal: space[1] },
  selectedText: { color: darkColors.onAccent },
  head: { position: "absolute", top: 0, bottom: 0, width: 3, backgroundColor: darkColors.text },
  control: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[2] },
  readout: { minWidth: 76 },
  stamp: { ...textStyles.muted, fontVariant: ["tabular-nums"] },
  slider: { flex: 1, minWidth: 64 },
  track: { height: MIN_HIT_TARGET },
  adjustments: { flexDirection: "row", alignItems: "center", flexGrow: 1, flexBasis: 160, gap: space[1] },
  step: { minWidth: MIN_HIT_TARGET, minHeight: MIN_HIT_TARGET, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[2] },
  fieldActions: { maxWidth: "70%", justifyContent: "flex-end" },
  link: { minHeight: MIN_HIT_TARGET, minWidth: MIN_HIT_TARGET, justifyContent: "center", paddingHorizontal: space[1] },
  linkLabel: { color: darkColors.accent, fontSize: fontSize.md, fontWeight: "600" },
  dimmed: { opacity: 0.55 },
  placement: { gap: space[2] },
  label: { ...textStyles.body, fontWeight: "600" },
  segments: {
    flexDirection: "row",
    flexWrap: "wrap",
    backgroundColor: darkColors.surface,
    padding: space[1],
    gap: space[1],
    borderRadius: radius.lg,
  },
  segment: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: MIN_HIT_TARGET,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "transparent",
    paddingHorizontal: space[2],
    paddingVertical: space[1],
  },
  activeSegment: { borderColor: darkColors.accent, backgroundColor: darkColors.elevated },
  segmentLabel: { color: darkColors.textMuted, fontSize: fontSize.md, fontWeight: "600" },
  activeLabel: { color: darkColors.accent },
});
