import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { FootagePlaybackEditor } from "../src/FootagePlaybackEditor";
import { FootageCaptionEditor } from "../src/SingleClipCaptionEditor";
import { TemplateShotToolDock } from "../src/TemplateShotToolDock";
import { frameToUs } from "@stackreel/core";

// Render the actual controls with the native views replaced by their children.
const { buttons, inspector } = vi.hoisted(() => ({ buttons: new Map(), inspector: vi.fn() }));
vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  Keyboard: { metrics: () => undefined },
  StyleSheet: { create: (styles) => styles },
  useWindowDimensions: () => ({ height: 640, width: 320, fontScale: 1 }),
  View: ({ children }) => children,
  ScrollView: ({ children }) => children,
  Text: ({ children }) => children,
  Pressable: (props) => {
    buttons.set(props.testID, props);
    return props.children;
  },
}));
vi.mock("@react-native-community/slider", () => ({ default: () => null }));
vi.mock("@stackreel/engine", () => ({ StackReelPreviewView: () => null }));
vi.mock("../src/Screen", () => ({ textStyles: {}, Action: () => null }));
vi.mock("../src/TemplateTrim", () => ({ trimTimeLabel: (microseconds) => String(microseconds) }));
vi.mock("../src/single-clip-draft", () => ({ createSingleClipSource: vi.fn() }));
vi.mock("../src/EditorInspector", () => ({
  EditorInspector: (props) => {
    inspector(props);
    return props.children;
  },
}));
vi.mock("../src/ClipPreview", () => ({
  ClipPreview: () => null,
  PreviewFrame: ({ children }) => children,
  timeLabel: (seconds) => String(seconds),
  tryPreviewSource: (create) => ({ source: create() }),
}));
vi.mock("../src/template-drafts", () => ({ createFootagePlaybackPreview: () => "preview" }));

it("distinguishes clip time from reel time and seeks the correct frame across rounded boundaries", () => {
  const markup = renderToStaticMarkup(
    createElement(FootageCaptionEditor, {
      canvas: { width: 720, height: 1280, fps: 30 },
      label: "Clip 2",
      frameCount: 90,
      initialEdit: { captions: [{ startFrame: 2, endFrame: 5, position: "top", text: "Next" }] },
      timelineStartUs: frameToUs(31, 30),
      cueUs: frameToUs(1, 30),
      createPreview: () => "preview",
    }),
  );
  const { preview } = inspector.mock.lastCall[0];
  expect(markup).toContain("Clip time");
  expect(markup).toContain(String(frameToUs(1, 30)));
  expect(preview.props.cueUs).toBe(frameToUs(32, 30));
  expect(renderToStaticMarkup(preview)).toContain("Reel time");
});

function renderEditor(kind, second, cueFrame = 96) {
  buttons.clear();
  const first = { id: "shot-1", frames: 90 };
  const draft = { footageShots: [first, { id: "shot-2", ...second }], exportResolution: 1080 };
  const onApply = vi.fn();
  const markup = renderToStaticMarkup(
    createElement(FootagePlaybackEditor, {
      kind,
      draft,
      slotId: "shot-2",
      cueUs: frameToUs(cueFrame, 30),
      onApply,
      onCancel: vi.fn(),
    }),
  );
  const sheet = inspector.mock.lastCall[0];
  return { markup, sheet, player: sheet.preview.props, onApply, draft };
}

it("opens at the actual blend and plays from the outgoing clip, preserving the requested duration", () => {
  const transition = { type: "slide", direction: "up", frames: 18 };
  const { markup, sheet, player, onApply, draft } = renderEditor("transition", { frames: 24, speed: 2, transition });
  expect(markup).toContain("Limited to 6 frames");
  expect(player.trimOut).toEqual({ stillUs: 2_916_666, playFromUs: frameToUs(69, 30) });
  expect(player.canvas.width).toBe(1080);
  for (const id of ["slide", "up", "18"]) {
    expect(buttons.get(`footage-transition-${id}`).accessibilityState.selected).toBe(true);
  }
  expect(buttons.get("footage-transition-cut").accessibilityLabel).toContain("no transition");
  sheet.onApply();
  expect(onApply).toHaveBeenCalledWith(draft.footageShots);
});

it("offers a cut if an incoming transition cannot fit", () => {
  const { markup, sheet, onApply } = renderEditor("transition", {
    frames: 1,
    transition: { type: "crossfade", frames: 12 },
  });
  expect(markup).toContain("too short");
  expect(sheet.applyDisabled).toBe(true);
  sheet.onApply();
  expect(onApply).not.toHaveBeenCalled();
});

it("shows the live playback length and the normal speed option", () => {
  const { markup, player } = renderEditor("speed", { frames: 120, speed: 2 });
  expect(markup).toContain("2 s at 2×");
  expect(player.trimOut.stillUs).toBe(3_216_666);
  expect(buttons.get("footage-speed-1").accessibilityLabel).toBe("Normal speed");
  expect(buttons.get("footage-speed-2").accessibilityState.selected).toBe(true);
});

it("holds the second occurrence of a slow-motion picture when opening Speed", () => {
  const { player } = renderEditor("speed", { frames: 120, speed: 0.5 }, 97);
  expect(player.trimOut.stillUs).toBe(3_250_000);
});

it("only exposes transitions into ready footage after the first shot", () => {
  function dock(number, freeTrim, status) {
    buttons.clear();
    renderToStaticMarkup(
      createElement(TemplateShotToolDock, {
        shot: { number, status, slot: { id: "take", label: "Take", freeTrim } },
        onSpeed: vi.fn(),
        onTransition: vi.fn(),
        busy: false,
      }),
    );
    return ["speed", "transition"].filter((id) => buttons.has(`template-shot-${id}-take`));
  }
  expect(dock(1, true, "Ready")).toEqual(["speed"]);
  expect(dock(2, true, "Ready")).toEqual(["speed", "transition"]);
  expect(dock(2, true, "Missing")).toEqual([]);
  expect(dock(2, false, "Ready")).toEqual([]);
});
