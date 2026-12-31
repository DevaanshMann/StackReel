<div align="center">

# StackReel

**Stack your clips. Ship your reel.**

A free, open-source, on-device editor for vertical video (Reels, TikTok, YouTube Shorts).
Pick a template, drop in your clips, and export. StackReel edits and renders your reel on your device.

**StackReel runs as a native development build on iOS and Android.** Open **Balcony in bloom** in Studio to edit an eight-second reel with footage included. At 0:05, tap the bottom caption or open **Text** to change its words. Choose **Trim** to adjust the second shot. Export a vertical H.264 MP4 and share it or save it to your library.

Studio shows your recent reel and example frames for all three templates. **New reel** starts from your footage. **Projects** opens saved drafts, including the last completed export.

[Run the mobile editor](#getting-started-developers) · [First export and release status](docs/mobile-release.md) · [Mobile smoke test](apps/mobile/README.md#smoke-test) · [Privacy policy](docs/privacy.md) · MIT licensed

</div>

---

## Table of contents

1. [Vision](#vision)
2. [Product principles](#product-principles)
3. [Non-goals (for now)](#non-goals-for-now)
4. [Architecture overview](#architecture-overview)
5. [Tech stack](#tech-stack)
6. [Repository layout](#repository-layout)
7. [The StackReel Template Format](#the-stackreel-template-format)
8. [Roadmap at a glance](#roadmap-at-a-glance)
9. [Detailed roadmap, step by step](#detailed-roadmap-step-by-step)
   - [Phase 0: Foundations](#phase-0-foundations)
   - [Phase 1: Template format & core model](#phase-1-template-format--core-model)
   - [Phase 2: iOS render engine](#phase-2-ios-render-engine)
   - [Phase 3: Android render engine](#phase-3-android-render-engine)
   - [Phase 4: Mobile app MVP](#phase-4-mobile-app-mvp)
   - [Phase 5: Performance system (proxies, preview tiers, caching)](#phase-5-performance-system-proxies-preview-tiers-caching)
   - [Phase 6: On-device auto-captions](#phase-6-on-device-auto-captions)
   - [Phase 7: Beta & store launch (v1.0)](#phase-7-beta--store-launch-v10)
   - [Phase 8: Web app](#phase-8-web-app)
   - [Phase 9: Desktop app](#phase-9-desktop-app)
   - [Phase 10: Pro mode (timeline, keyframes, 4K)](#phase-10-pro-mode-timeline-keyframes-4k)
   - [Phase 11: Community templates & plugins](#phase-11-community-templates--plugins)
10. [Testing strategy](#testing-strategy)
11. [Performance budgets](#performance-budgets)
12. [Risks & mitigations](#risks--mitigations)
13. [Getting started (developers)](#getting-started-developers)
14. [Contributing](#contributing)
15. [License](#license)

---

## Vision

Most people who make short-form video edit **on their phone**, want a **good-looking result in under five minutes**,
and don't want a subscription or a watermark. Existing free editors either lock features behind paywalls,
upload your footage to their servers, or bury simple tasks under a pro-editor timeline.

StackReel is built around one idea: **a video is a stack of layers described by a template.**
Users fill the template's slots with their own clips, tweak the text, choose music, and export.
Power users can open the same project in Pro mode and edit every layer on a full timeline.

## Product principles

1. **Template-first.** The default flow is _pick → fill → tweak → export_. A timeline is optional.
2. **Vertical-native.** 9:16 at 1080×1920 is the default canvas. Creators can show safe zones for TikTok, Reels, and Shorts while composing a reel.
3. **On-device and private.** No uploads, no account required, no analytics without opt-in.
4. **Hardware-accelerated.** Every platform uses its native GPU and hardware codecs. We never write our own codecs.
5. **One format, many engines.** A single JSON template format renders identically on iOS, Android, Web, and Desktop.
6. **Free forever, no watermark.** MIT licensed.

## Non-goals (for now)

- Cloud rendering, cloud storage, or accounts
- Horizontal or long-form editing (16:9 export may come later, but it is not a design target)
- Generating video from text prompts (text-to-video)
- Collaboration and multi-user editing
- Hand-written codecs or containers. We use platform APIs and well-maintained libraries.

---

## Architecture overview

The mobile editor resolves edits into a shared TypeScript render plan. On iOS, Swift builds an AVFoundation composition. On Android, Kotlin builds a Media3 composition for preview and export. The diagram also shows the planned web and desktop engines.

```mermaid
flowchart TB
    subgraph Shared["Shared TypeScript (packages/)"]
        Schema["template-schema<br/>Zod → JSON Schema"]
        Core["core<br/>timeline resolver · time math · undo/redo"]
        UI["ui<br/>design tokens"]
    end

    subgraph Mobile["apps/mobile (Expo + React Native)"]
        RNUI["Screens & state"]
        Bridge["Expo Module API"]
    end

    subgraph Engines["Native render engines (modules/stackreel-engine)"]
        IOS["iOS<br/>AVFoundation + Metal<br/>VideoToolbox"]
        AND["Android<br/>Media3 Transformer + GL<br/>MediaCodec"]
    end

    subgraph Web["apps/web (Vite + React)"]
        WebUI["Screens & state"]
        WebEngine["Web engine<br/>WebCodecs + WebGL/WebGPU<br/>Mediabunny (mux/demux)"]
    end

    Desktop["apps/desktop<br/>Tauri shell around apps/web"]

    Schema --> Core
    Core --> RNUI
    Core --> WebUI
    UI --> RNUI
    UI --> WebUI
    RNUI --> Bridge
    Bridge -- "Render plan (JSON)" --> IOS
    Bridge -- "Render plan (JSON)" --> AND
    WebUI -- "Render plan" --> WebEngine
    Desktop --> WebUI
```

**How a video gets made:**

1. A **template** (JSON) defines the canvas, slots, tracks, text, transitions, and music.
2. The user fills the slots, which produces a **project**: the template plus asset bindings and edits.
3. `@stackreel/core` **resolves** the project into a flat **render plan**: every layer with absolute times, transforms, and effects.
4. A **platform engine** turns the render plan into preview frames in real time, then into an encoded MP4 on export.
5. iOS tests check rendered frames. Android instrumented tests decode exports to check shot timing, held frames and caption placement.

---

## Tech stack

The table includes tools chosen for future roadmap phases.

| Layer             | Choice                                                                                                               | Why                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Monorepo          | **pnpm workspaces + Turborepo**                                                                                      | Fast, simple, works well with Expo and Vite                                   |
| Language (shared) | **TypeScript** (strict)                                                                                              | Team strength. One language for UI and core logic.                            |
| Schema            | **Zod**, exported to **JSON Schema**                                                                                 | Runtime validation in TS. Codegen for Swift and Kotlin.                       |
| Mobile UI         | **Expo (React Native)**, Expo Router, Reanimated, Gesture Handler                                                    | One UI codebase for iOS and Android, native-quality gestures                  |
| Mobile state      | **Zustand** + **Immer**                                                                                              | Small and predictable, fits undo/redo                                         |
| Mobile storage    | **expo-sqlite** + app sandbox files                                                                                  | Offline project library                                                       |
| iOS engine        | **Swift**, AVFoundation (`AVMutableComposition`, custom `AVVideoCompositing`), **Metal**, Core Text, VideoToolbox    | Hardware decode and encode, GPU compositing                                   |
| Android engine    | **Kotlin**, **AndroidX Media3** (`Transformer`, `Composition`, `CompositionPlayer`, `Effect`), OpenGL ES, MediaCodec | Google's supported path for on-device editing                                 |
| Native bridge     | **Expo Modules API** (Swift and Kotlin)                                                                              | Typed, modern, no hand-written JSI                                            |
| Web UI            | **Vite + React**                                                                                                     | Fast dev loop, shares components and logic with mobile                        |
| Web engine        | **WebCodecs**, **WebGL2 → WebGPU**, **Mediabunny** (demux/mux), Web Workers, OPFS                                    | Hardware codecs in the browser, off-main-thread rendering, local file storage |
| Desktop           | **Tauri 2**                                                                                                          | Small binaries. Reuses `apps/web`. Rust side available for native file I/O.   |
| Captions (ASR)    | **WhisperKit** (iOS), **whisper.cpp** (Android, Web via WASM)                                                        | On-device speech-to-text                                                      |
| Testing           | Vitest, Jest (RN), XCTest, JUnit/Robolectric, Playwright, golden-frame diffing                                       | See [Testing strategy](#testing-strategy)                                     |
| CI                | GitHub Actions (+ EAS Build for mobile binaries)                                                                     | Standard and free for open source                                             |
| Crash reporting   | Opt-in only, self-hostable (e.g. Sentry or GlitchTip)                                                                | Privacy principle                                                             |

---

## Repository layout

```
StackReel/
├── apps/
│   ├── mobile/            # Shared Expo editor for iOS and Android
│   ├── web/               # Planned browser editor
│   └── desktop/           # Planned desktop app
├── packages/
│   ├── template-schema/   # The template format: Zod schema, JSON Schema, migrations
│   ├── core/              # Timeline resolver, time math, undo/redo, project model
│   └── ui/                # Design tokens and safe-zone overlays
├── modules/
│   └── stackreel-engine/  # Expo native module, Swift and Kotlin render engines
├── templates/
│   └── examples/          # Template JSON examples used by the shared tests
├── docs/
│   └── adr/               # Architecture Decision Records
├── .github/               # Issue & PR templates, CI workflows
├── package.json
└── pnpm-workspace.yaml
```

---

## The StackReel Template Format

The template format is the **most important design decision in the project**. Every engine renders it, and every
feature (text, transitions, captions, music) is expressed in it.

**Rules:**

- **Time is integer microseconds** (`startUs`, `durationUs`). There are no floats for time. Media3 uses µs natively, and iOS converts to `CMTime(value:timescale: 1_000_000)`.
- **Positions are normalized** (0–1 relative to the canvas), so templates scale from 720p to 4K.
- **Slots** are placeholders that the user fills (`video`, `image`, `audio`, `text`).
- **Tracks** are ordered bottom to top. `video` tracks hold media. `overlay` tracks hold text, stickers, and shapes.
- **`schemaVersion`** is required. Breaking changes ship with a migration in `packages/template-schema/src/migrate.ts`.

Full example: [`templates/examples/hook-and-reveal.json`](templates/examples/hook-and-reveal.json)

```jsonc
{
  "schemaVersion": 1,
  "id": "hook-and-reveal",
  "canvas": { "width": 1080, "height": 1920, "fps": 30 },
  "durationUs": 9000000,
  "slots": [{ "id": "clip1", "kind": "video", "label": "Your hook shot" }],
  "tracks": [
    {
      "id": "main",
      "type": "video",
      "items": [{ "slot": "clip1", "startUs": 0, "durationUs": 3000000, "fit": "cover" }],
    },
    {
      "id": "text",
      "type": "overlay",
      "items": [
        {
          "kind": "text",
          "startUs": 200000,
          "durationUs": 2600000,
          "text": { "default": "Wait for it…", "editable": true },
          "animation": { "in": "pop", "out": "fade" },
        },
      ],
    },
  ],
}
```

---

## Roadmap at a glance

Estimates assume a **small team (2–5 people)** working part-time to full-time. Phases overlap where noted.

| Phase | Name                          | Est. duration | Depends on            | Ships                                     |
| ----- | ----------------------------- | ------------- | --------------------- | ----------------------------------------- |
| 0     | Foundations                   | 1–2 weeks     |                       | Repo, tooling, CI, design basics          |
| 1     | Template format & core model  | 3–4 weeks     | 0                     | `template-schema` v1, `core` resolver     |
| 2     | iOS render engine             | 5–6 weeks     | 1                     | Preview and export on iPhone              |
| 3     | Android render engine         | 5–6 weeks     | 1 (parallel with 2)   | Preview and export on Android             |
| 4     | Mobile app MVP                | 6 weeks       | 2, 3                  | Internal alpha: full template flow        |
| 5     | Performance system            | 3–4 weeks     | 4                     | Proxies, preview tiers, caching           |
| 6     | On-device auto-captions       | 3–4 weeks     | 4                     | Animated captions from speech             |
| 7     | Beta & store launch           | 3–4 weeks     | 5, 6                  | **v1.0 on App Store & Google Play**       |
| 8     | Web app                       | 6–8 weeks     | 1 (can start after 4) | Browser editor                            |
| 9     | Desktop app                   | 2–3 weeks     | 8                     | macOS / Windows / Linux builds            |
| 10    | Pro mode                      | 8+ weeks      | 7                     | Multi-track timeline, keyframes, 4K tiers |
| 11    | Community templates & plugins | ongoing       | 7                     | Template sharing, plugin API              |

**Planned milestones**

- **M1, "First frame"** (end of Phase 2/3): a hard-coded template renders to MP4 on both phones.
- **M2, "Internal alpha"** (end of Phase 4): the team uses StackReel to make real reels.
- **M3, "v1.0 public"** (end of Phase 7): live on both app stores.
- **M4, "Everywhere"** (end of Phase 9): web and desktop.
- **M5, "Pro"** (Phase 10): full timeline editing.

---

## Detailed roadmap, step by step

Each phase lists a **goal**, **numbered steps**, **deliverables**, and **exit criteria**.
A phase is done only when every exit criterion is met.

---

### Phase 0: Foundations

**Goal:** A clean, automated repo that any contributor can clone and run in under 15 minutes.

**Steps**

1. **Repo & governance**
   - [x] Create the GitHub repo `StackReel`, MIT license, README roadmap
   - [x] Add `CONTRIBUTING.md`, issue and PR templates
   - [x] Write ADR 0001 (build from scratch rather than fork OpenCut)
   - [ ] Enable branch protection on `main`: require PR, 1 review, passing CI, linear history
   - [ ] Create GitHub Project board with columns _Backlog → Ready → In progress → Review → Done_
   - [ ] Create labels: `phase:0`…`phase:11`, `area:schema`, `area:ios`, `area:android`, `area:web`, `area:ui`, `good first issue`
   - [ ] Turn every unchecked step in this README into an issue linked to its phase
   - [x] Add the **status rule** automation: `/claim` and `/unclaim` on issues, overlapping-PR warnings, stale-claim release (see [CONTRIBUTING.md](CONTRIBUTING.md#status-rule-claim-work-before-starting))
   - [ ] Create the `status: in progress` label (the claim bot also adds it automatically)
2. **Toolchain**
   - [x] Pin Node 22 LTS (`.nvmrc`) and pnpm 9 (`packageManager` field, Corepack)
   - [x] Add Turborepo with `build`, `dev`, `lint`, `test`, `typecheck` pipelines
   - [x] Shared `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
   - [x] ESLint (flat config) + Prettier
   - [ ] SwiftLint and ktlint for the native code (lands with Phases 2 and 3)
   - [x] Husky + lint-staged pre-commit hook. Add commitlint for Conventional Commits.
3. **CI (GitHub Actions)**
   - [x] `ci.yml`: install → lint → typecheck → unit tests on every PR
   - [x] Cache the pnpm store and Turborepo outputs
   - [ ] macOS runner job for iOS build and test (added in Phase 2)
   - [x] Generate the Android project on Ubuntu and compile the engine and its instrumentation tests when build inputs change.
   - [ ] Execute Android instrumentation tests on an emulator in CI.
4. **Release tooling**
   - [x] Changesets for versioning packages and the changelog
   - [ ] Expo EAS account (free tier) for mobile builds
5. **Legal & identity**
   - [ ] Reserve the **StackReel** name in App Store Connect (create the app record) and the Google Play Console
   - [ ] Run a trademark search (USPTO / WIPO) for "StackReel" in class 9 (software)
   - [ ] Register a domain (e.g. `stackreel.app` or `getstackreel.com`)
   - [x] [Draft a privacy policy](docs/privacy.md) covering on-device editing and opt-in crash reporting
6. **Design basics**
   - [ ] Figma file with user flows: _Home → Template gallery → Fill slots → Preview/Tweak → Export → Share_
   - [x] Design tokens (color, type scale, spacing, radii, motion durations) in `packages/ui`
   - [x] [App icon and wordmark v0](assets/brand/)
   - [x] Safe-zone overlays for TikTok, Reels, and Shorts (top and bottom UI, right-side buttons)

**Deliverables:** working monorepo, green CI, project board, name reserved.

**Exit criteria**

- `pnpm install && pnpm test` passes on a fresh clone (macOS, Linux, Windows)
- CI runs on every PR in under 5 minutes
- Every Phase 1 step has an issue

---

### Phase 1: Template format & core model

**Goal:** Define the template format and the logic that turns _template + user clips_ into a _render plan_.
This phase has no video code. It is pure, fully tested TypeScript.

**Steps**

1. **Write the spec first**
   - [x] Write the [template format reference](docs/template-format.md), including field units, defaults, and an example
   - [x] Decide the [v1 feature set](docs/template-format.md#v1-feature-set)
   - [x] Write [ADR 0002: integer microseconds for all time values](docs/adr/0002-integer-microseconds.md)
   - [x] Write [ADR 0003: normalized coordinates and anchor points](docs/adr/0003-normalized-coordinates-and-anchors.md)
2. **Implement `@stackreel/template-schema`**
   - [x] Zod schema for `Template`, `Slot`, `Track`, `Item` (`MediaItem`, `TextItem`, `StickerItem`), `Transition`, `Animation`, `Style`
   - [x] Strong types exported via `z.infer`
   - [x] Generate `stackreel-template.v1.json` (JSON Schema) at build time with Zod's built-in `z.toJSONSchema`
   - [x] `validate(json)`: returns typed errors with JSON paths for the UI
   - [x] `migrate(json)`: no-op for v1, but the pipeline and tests exist from day one
3. **Implement `@stackreel/core`**
   - [x] `Project` model: `template` + `bindings` (slot → asset URI, trim in and out, crop) + `overrides` (text edits, style tweaks)
   - [x] **Slot fitting:** when a user clip is longer than the slot, pick the best trim window (default: start, later "smart" via motion and faces). If it's shorter, freeze the last frame or slow it down, as the template's `shortClipPolicy` says.
   - [x] **Resolver:** `resolve(project) → RenderPlan`, a flat, time-sorted list of layers with absolute `startUs`/`endUs`, source time ranges, transform matrices, opacity, effects, and transition pairs
   - [x] **Time utilities:** frame-snapping (`usToFrame`, `frameToUs` for 24/25/30/60 fps), range math
   - [x] **Command stack:** undo/redo with Immer patches. Every edit is a command (`ReplaceSlotAsset`, `EditText`, `SetTrim`, …).
   - [x] **Serialization:** save and load projects as JSON with `schemaVersion`
4. **Sample templates**
   - [x] Create 10 built-in templates in `templates/examples/` covering every v1 feature
   - [ ] Each template ships with a `.thumb.jpg` and a short `.preview.mp4` (generated in Phase 4)
5. **Testing**
   - [x] Unit tests for every schema rule (valid and invalid fixtures)
   - [x] Property-based tests (fast-check) for the resolver: no negative durations, layers stay in bounds, transitions never overlap more than two clips
   - [x] Snapshot tests: the render plan for each sample template
   - [x] Export `fixtures/` so Swift and Kotlin tests use **the exact same JSON**

**Deliverables:** `@stackreel/template-schema@0.1.0`, `@stackreel/core@0.1.0`, 10 templates, spec doc.

**Exit criteria**

- 100% of sample templates validate and resolve
- At least 90% line coverage on `core` and `template-schema`
- JSON Schema is published as a [CI build artifact](packages/template-schema/README.md#ci-artifact) for the native teams

---

### Phase 2: iOS render engine

**Goal:** Given a render plan, play a real-time preview and export an H.264 or HEVC MP4 on iPhone, fully hardware-accelerated.
_Runs in parallel with Phase 3._

**Steps**

1. **Module scaffold**
   - [ ] Create an Expo module in `modules/stackreel-engine` (`npx create-expo-module --local`)
   - [ ] Swift package layout: `Plan/` (Codable models generated from JSON Schema), `Composition/`, `Compositor/`, `Text/`, `Export/`, `Preview/`
   - [ ] Generate Swift `Codable` types from `stackreel-template.v1.json` (quicktype) and check them in CI
   - [x] Decode RenderPlan v1 in Swift and test the shared plans in macOS CI
2. **Composition builder**
   - [x] Map the render plan to `AVMutableComposition`: insert trimmed video on separate A/B tracks when transitions overlap
   - [x] Audio: `AVMutableAudioMix` with clip and music gain, fades, and ducking
   - [x] Apply video playback rates via `scaleTimeRange`
   - [x] Preserve each clip's `preferredTransform` so the compositor can apply portrait rotation
3. **Metal compositor**
   - [x] Schedule custom AVFoundation video composition instructions with the layers and transitions active in each time range
   - [x] Render video cuts and crossfades from those instructions with `AVVideoCompositing`
   - [x] Render directional video slides with `AVVideoCompositing`
   - [ ] Metal pipeline: YUV → RGB conversion, per-layer transform (fit/crop/scale/rotate), opacity, blend
   - [ ] Transitions as Metal fragment shaders (crossfade, whip-pan blur, zoom-punch, slide, spin)
   - [ ] Pool `CVPixelBuffer`s and textures. Allocate nothing per frame.
4. **Text & overlays**
   - [x] Render text to textures with Core Text (stroke, shadow, background pill), cached per text and style
   - [x] Evaluate pop, fade, scale, slide, and bounce animations per frame in the compositor
   - [x] Reveal and remove text by grapheme cluster with the typewriter animation
   - [ ] Bundle fonts with the app (Inter, Montserrat, Bebas Neue, Poppins, all under the OFL license)
5. **Preview**
   - [ ] `AVPlayer` + `AVPlayerItem` with `videoComposition`, shown in a native `StackReelPreviewView` exposed to React Native
   - [ ] Seek, play, pause, loop, and a current-time event stream to JS
   - [ ] Preview at reduced `renderSize` (see Phase 5) when the device tier requires it
6. **Export**
   - [ ] `AVAssetReader` → compositor → `AVAssetWriter` for full control over bitrate, profile, and color
   - [ ] Presets: 1080×1920 @30 H.264 high (default), HEVC option, 60 fps option
   - [ ] Progress events, cancellation, background-safe temp files
   - [ ] Save to Photos (`PHPhotoLibrary`) and the share sheet
7. **Tests**
   - [ ] XCTest: decode each shared fixture plan, export it, and compare sampled frames to golden PNGs (SSIM ≥ 0.98)
   - [ ] Benchmarks on the oldest supported device (iPhone XS / A12): preview fps and export speed

**Exit criteria (M1, iOS)**

- All 10 sample templates export correctly on iPhone 12 or newer
- Preview holds ≥ 30 fps at 1080p on iPhone 12, with no dropped frames during transitions
- Exporting a 30 s 1080p30 video takes ≤ 15 s on iPhone 12

---

### Phase 3: Android render engine

**Goal:** Same contract as Phase 2, on Android, using AndroidX Media3.

The Android engine runs the shared editor and exports H.264 video with mixed audio. Measured first exports, supported workflows and simulator results are in the [mobile editor acceptance record](docs/mobile-release.md).

**Steps**

1. **Module scaffold**
   - [x] Register the Kotlin Expo module and read the versioned JSON render plan. The module inherits the app’s Android SDK settings.
   - [ ] Generate Kotlin data classes from the JSON Schema.
2. **Composition builder**
   - [x] Build Media3 sequences for trimmed footage, speed changes and held frames.
   - [x] Composite overlapping sequences for slides and crossfades.
   - [x] Mix clip audio and music with gain, fades and ducking.
3. **GL effects**
   - [x] Apply fit and crop to gallery footage.
   - [ ] Extend the transition set and verify HDR-to-SDR tone mapping.
4. **Text & overlays**
   - [x] Draw timed captions with bundled fonts, `StaticLayout` and Media3 `CanvasOverlay`. Evaluate text animations at the frame timestamp.
5. **Preview**
   - [x] Expose `CompositionPlayer` through the shared preview view with playback, seeking and position events.
6. **Export**
   - [x] Render H.264 MP4 with Media3 `Transformer`, including AAC when the composition has audio. Report progress and support cancellation.
   - [x] Save a completed MP4 to the media library on Android 11 and later. On Android 10 and earlier, choose a destination folder. Open the system share sheet to send the video to another app.
   - [ ] Add optional HEVC encoding and a foreground service for long exports.
7. **Device matrix**
   - [ ] Test on at least 6 devices: Pixel (recent and 3-year-old), Samsung flagship and A-series, Xiaomi/Redmi, a low-end Android Go device
   - [ ] Track codec quirks in `docs/android-device-quirks.md`
8. **Tests**
   - [x] Exercise template exports with instrumented tests for trimming, transitions, captions and frame cadence.
   - [ ] Extend coverage to every shared fixture and compare against iOS golden frames (SSIM ≥ 0.97).

**Exit criteria (M1, Android)**

- All sample templates export correctly on a Pixel 7-class device and a mid-range Samsung A-series
- Golden frames match iOS within tolerance
- The bridge API is **identical** to iOS (same TS types)

---

### Phase 4: Mobile app MVP

**Goal:** The full user flow, _pick a template → fill → tweak → export → share_, works end to end on both platforms.

The checkboxes below track implementation in the shared editor. Device acceptance is tracked separately in the [mobile release guide](docs/mobile-release.md).

**Steps**

1. **App scaffold**
   - [ ] `apps/mobile` with Expo SDK (latest), Expo Router, TypeScript strict, development build (not Expo Go, because we need native modules)
   - [ ] Navigation: tabs _Templates_ / _Projects_ / _Settings_
   - [ ] Theme from `packages/ui` tokens. Dark mode by default.
2. **Template gallery**
   - [x] Watch a bundled example of each mobile gallery template before importing footage
   - [x] Open an editable Before / After sample from Studio and export it with bundled footage
   - [ ] Grid of templates with auto-playing muted previews (lazy, at most 2 playing at once)
   - [ ] Categories and filters: _Trending style_, _Travel_, _Food_, _Fitness_, _Talking head_, _Product_
   - [ ] Template detail: preview, slot count, duration, "Use template"
3. **Fill slots**
   - [x] See the remaining shots and their minimum clip lengths in the iOS storyboard, pick videos in order from Photos, and replace an invalid pick within the same import
   - [x] Fill Android template slots from the system video or file picker. Multi-select imports use the order returned by the video picker.
   - [x] Select a storyboard shot and trim, reframe, adjust volume, or add missing footage from its bottom toolbar
   - [x] Arrange template footage by thumbnail, drag it into shot order, and undo the arrangement in one step
   - [x] Mobile trim sheet with a source filmstrip and a draggable window for longer clips. Clips that meet the template minimum can hold their last frame through the rest of the slot.
   - [x] Trim either end of a single video before preview and export
   - [x] Cut out a section of one take and preview the join before applying it
   - [x] Start a separate reel from an edited single clip and keep the original draft
   - [x] Insert videos after a clip or append them to a saved reel in one edit
   - [x] Split footage at the playhead, duplicate clips with or without captions, and adjust Fit or Fill per clip
   - [x] Relink a shared source once to recover all its clips and their individual edits
   - [x] Remove a shot and its caption from a multi-clip footage reel and close the gap
   - [x] See the first or last retained video frame while dragging a trim boundary in the template and single-clip editors
   - [x] Fit a single clip inside the reel or fill the vertical frame and adjust the crop with drag and zoom
   - [x] Reframe a single clip or template shot at the paused playhead and review the crop at that same moment
   - [ ] Crop and reframe: pinch and drag inside the 9:16 frame, with face-centered auto-reframe as a stretch goal
4. **Preview & tweak**
   - [x] Full-screen reel preview with play/pause and a scrubber
   - [x] Scrub the footage filmstrip in the template and single-clip editors. The timeline highlights the shot at the playhead.
   - [x] Select a template shot directly on the filmstrip and edit the footage at the playhead
   - [x] Play a template rough cut from the first video and locate unfilled shots on the filmstrip
   - [x] Mobile template preview safe-zone toggle for TikTok, Reels, and Shorts
   - [x] Preview unsaved template captions and labels on their reel frames from the storyboard toolbar
   - [x] Write, position and time multiple captions on a single clip, with gaps between captions
   - [x] Adjust individual clips from 0.5× to 2× in a multi-clip footage reel
   - [x] Blend adjacent clips with a crossfade or directional slide and fade between their audio tracks
   - [x] Time multiple captions per clip and keep them aligned through trims, speed changes and reordering
   - [x] Open the caption inspector from the preview or the Text tool.
   - [ ] Choose a caption style preset, color and font.
   - [x] Import background music from Files, choose where the song starts, and adjust its volume
   - [x] Add the bundled CC0 instrumental **Daybreak** to a mobile template and export it offline
   - [ ] Additional starter tracks
   - [x] Original-audio volume and mute for template clips and single-clip reels
   - [x] Undo and redo applied edits in open template and single-clip drafts
5. **Projects**
   - [x] Keep multiple single-clip drafts and reopen each reel with its saved trim, framing, and volume
   - [ ] Auto-save every edit (debounced) to SQLite and the app sandbox
   - [x] Find drafts by footage, shot progress, and missing-media status in Projects. Duplicate, rename, or delete template drafts from their menu.
   - [x] Relink unavailable footage from Photos or Files in template and single-clip drafts and keep the saved edits
   - [x] Restore missing template soundtracks with their saved start point and volume
6. **Export & share**
   - [x] Open Export from the template or single-clip editor to review the file settings, render the MP4, and save or share it
   - [x] Choose 720p or 1080p for single-clip and multi-clip footage exports
   - [ ] Resolution choices for templates, frame rate (30/60 fps), and quality (standard/high)
   - [x] Mobile MP4 export progress with cancel and screen sleep prevention during export
   - [x] Save or share the last completed export when reopening a template or single-clip draft
   - [ ] Quick-share buttons that open TikTok, Instagram, or YouTube via their share intents.
7. **Polish**
   - [ ] Haptics on key actions. Skeleton loaders.
   - [ ] Accessibility: Dynamic Type, VoiceOver/TalkBack labels, minimum 44 pt hit targets
   - [ ] Localization scaffold (i18next), English first
   - [ ] Permission flows with clear explanations (Photos, Microphone later for voiceover)
8. **Internal alpha**
   - [ ] EAS internal distribution to the team
   - [ ] Every team member makes and posts 5 real reels and files issues

**Exit criteria (M2)**

- A new user goes from opening the app to an exported reel in **under 3 minutes** without help
- No crashes across 50 consecutive exports on the test devices
- Cold start under 2 s on mid-range devices

---

### Phase 5: Performance system (proxies, preview tiers, caching)

**Goal:** Smooth editing on mid-range phones and with heavy source footage (4K HEVC, 60 fps, HDR). This is the same approach
Premiere and CapCut use.

**Steps**

1. **Device tiering**
   - [ ] On first launch, run a 3-second benchmark (decode plus composite) and combine it with device model and RAM to assign a tier: **High / Mid / Low**
   - [ ] Each tier sets the preview resolution (1080 / 720 / 540), max simultaneous decoders, max overlay layers, and max export resolution
   - [ ] Settings screen lets users override the tier
2. **Preview resolution**
   - [ ] The engine renders preview at the tier resolution. Export always renders at full resolution.
   - [ ] Drop to a lower resolution automatically while scrubbing, then restore it on pause
3. **Proxies**
   - [ ] When a clip is ≥ 4K, ≥ 60 fps, HDR, or an expensive codec on a Low/Mid tier, generate a 720p H.264 proxy in the background
   - [ ] Preview uses the proxy. Export uses the original. Show the proxy status on each slot.
   - [ ] Proxy cache with LRU eviction and a user-visible size limit (default 2 GB)
4. **Caching**
   - [ ] Thumbnail and filmstrip cache (disk + memory)
   - [ ] Pre-rendered text textures and transition frames
   - [ ] Audio waveform cache
5. **Memory & thermal**
   - [ ] Respond to memory warnings (iOS) and `onTrimMemory` (Android) by flushing caches and lowering the preview tier
   - [ ] Watch thermal state. Show "Device is hot, export may be slower" and throttle background proxy generation.
6. **Instrumentation (local only)**
   - [ ] Developer overlay: preview fps, dropped frames, decoder count, memory, tier
   - [ ] Benchmark suite in CI for the engines (simulator/emulator), tracking regressions

**Exit criteria**

- 4K60 HEVC source clips preview at ≥ 30 fps on a 3-year-old mid-range phone (via proxies)
- No out-of-memory crashes with 10 × 4K clips in one project

---

### Phase 6: On-device auto-captions

**Goal:** Turn speech into styled, animated, word-by-word captions without any network calls. This is the top requested short-form feature.

**Steps**

1. **Speech-to-text**
   - [ ] iOS: **WhisperKit** (Core ML) with the `tiny`/`base` models. Download the model on demand (opt-in, about 40–150 MB) or bundle `tiny`.
   - [ ] Android: **whisper.cpp** via JNI (CPU/NNAPI). Same model family so results match.
   - [ ] Word-level timestamps. Language auto-detect plus a manual language picker.
2. **Caption data model**
   - [ ] Add a `captions` track type to the template schema (v1 → v2 with a migration): `words[] { text, startUs, endUs }`, grouped into lines
   - [ ] Line-breaking rules: max characters per line, max 2 lines, break on pauses longer than 300 ms
3. **Caption styles**
   - [ ] 8–10 presets: _Bold pop_, _Karaoke highlight_, _Word-by-word_, _Boxed_, _Minimal_, _Emoji emphasis_, …
   - [ ] Highlight the active word (color, scale, or background)
   - [ ] Position with safe-zone awareness (never under platform UI)
4. **Caption editor**
   - [ ] Transcript view: edit words, merge or split lines, fix timing by dragging
   - [ ] Find and replace. Profanity filter toggle.
5. **Export**
   - [ ] Burn captions into the video (default)
   - [ ] Optional `.srt` / `.vtt` sidecar export

**Exit criteria**

- Captions for a 60 s clip are generated in ≤ 20 s on iPhone 12 / Pixel 7
- Word timing accuracy within ±100 ms on the internal test set

---

### Phase 7: Beta & store launch (v1.0)

**Goal:** Ship StackReel v1.0 publicly on the App Store and Google Play.

**Steps**

1. **Hardening**
   - [ ] Bug bash. Fix every P0/P1 issue.
   - [ ] Crash reporting (opt-in) wired up. Crash-free sessions ≥ 99.5% in beta.
   - [ ] Edge cases: phone call during export, app backgrounded, low disk space, iCloud-only photos (download on demand), very long clips, variable frame rate footage
2. **Public beta**
   - [ ] TestFlight external beta (up to 10k testers) and the Google Play open testing track
   - [x] Open an editable GitHub issue from **Studio → Help** with no automatic data.
   - [ ] Community: GitHub Discussions + Discord
3. **Store assets**
   - [ ] App Store and Play listings: title, subtitle, keywords ("reels editor", "tiktok editor", "shorts maker", "no watermark")
   - [ ] Screenshots for every required device size, plus an app preview video (made with StackReel)
   - [ ] Privacy nutrition label: _Data Not Collected_
   - [ ] Age rating questionnaires. Export compliance (uses only standard encryption).
4. **Compliance**
   - [ ] Verify the licenses of bundled fonts (OFL), music (CC0), and models (MIT)
   - [x] Generate an offline third-party notices screen from dependency licenses.
   - [ ] Final privacy policy and terms on the website
5. **Launch**
   - [ ] Landing page (stackreel.app) with download links and the GitHub repo
   - [ ] Launch posts: Product Hunt, Hacker News (Show HN), r/opensource, r/NewTubers, X/Threads. Make the launch video with StackReel itself.
   - [ ] Tag `v1.0.0` and publish release notes from Changesets

**Exit criteria (M3)**

- Live on both stores
- Crash-free sessions ≥ 99.5% over the first week
- First 1,000 exports with no P0 bugs

---

### Phase 8: Web app

**Goal:** The same template experience in a modern browser, with no install and still on-device.

**Steps**

1. **Scaffold**
   - [ ] `apps/web` with Vite + React + TypeScript. Reuse `core`, `template-schema`, and `ui`.
   - [ ] Feature detection: require WebCodecs, OffscreenCanvas, and WebGL2. Show a friendly unsupported-browser page otherwise.
   - [ ] Installable PWA (manifest + service worker for offline app shell)
2. **Media I/O**
   - [ ] Import via the File System Access API / `<input type=file>`. Store projects and media in **OPFS** (origin-private file system).
   - [ ] Demux with **Mediabunny** → `VideoDecoder` / `AudioDecoder`
3. **Web engine**
   - [ ] Render worker: decode → upload `VideoFrame` to a WebGL2 texture → composite → present on `OffscreenCanvas`
   - [ ] Port the transition and text shaders to GLSL ES 3.0 (shared with Android). Plan a WebGPU/WGSL path later.
   - [ ] Text rendering via Canvas 2D → texture, with cached glyph runs
   - [ ] Frame scheduler synced to `AudioContext` time for A/V sync
   - [ ] Decoder pool limits per device (browsers fail hard when too many decoders are open)
4. **Export**
   - [ ] `VideoEncoder` (H.264 `avc1`, hardware when available) + `AudioEncoder` (AAC/Opus) → Mediabunny MP4 muxer
   - [ ] Export progress, cancel, and download via `showSaveFilePicker` or a Blob URL
5. **UI**
   - [ ] Responsive layout: phone-sized browsers get the mobile flow. Desktop gets a side-by-side gallery and preview.
   - [ ] Keyboard shortcuts (space = play, ⌘Z = undo, J/K/L shuttle)
6. **Tests**
   - [ ] Playwright E2E in Chromium (plus WebKit and Firefox where WebCodecs is supported)
   - [ ] Golden-frame tests in headless Chromium against the shared fixtures

**Exit criteria**

- All sample templates export correctly in the latest Chrome, Edge, and Safari
- 30 s 1080p export in ≤ 30 s on an M1 MacBook Air

---

### Phase 9: Desktop app

**Goal:** Native desktop builds for macOS, Windows, and Linux with minimal extra code.

**Steps**

1. [ ] `apps/desktop` with **Tauri 2** loading the `apps/web` build
2. [ ] Native file dialogs and direct filesystem access (no OPFS copy needed for large files)
3. [ ] Check WebCodecs support in each platform webview (WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux). Where it is missing, add a **Rust-side export path** with FFmpeg or GStreamer bindings behind a Tauri command.
4. [ ] Code signing: Apple Developer ID + notarization, Windows signing, Linux AppImage/Flatpak
5. [ ] Auto-update via the Tauri updater with GitHub Releases
6. [ ] CI matrix builds on tags

**Exit criteria (M4)**

- Signed installers for all three OSes attached to a GitHub Release
- Feature parity with the web app

---

### Phase 10: Pro mode (timeline, keyframes, 4K)

**Goal:** Give power users full control. It uses the same project format, so a template project opens straight into Pro mode.

**Steps**

1. [ ] **Multi-track timeline UI**: unlimited video, overlay, and audio tracks. Pinch-zoom. Snapping to playhead, clip edges, and beats.
2. [ ] **Edit operations**: split, ripple delete, slip, slide, roll, duplicate, and copy/paste across projects
3. [ ] **Keyframes** for position, scale, rotation, opacity, and volume, with easing curves (linear, ease, bezier)
4. [ ] **Effects & adjustments**: color (exposure, contrast, saturation, temperature), LUT import (.cube), blur, vignette
5. [ ] **Masks & chroma key** (green screen)
6. [ ] **Beat sync**: on-device beat detection on the music track (onset detection). Auto-cut clips to beats.
7. [ ] **Voiceover**: record in-app with ducking
8. [ ] **4K export** on High-tier devices, 60 fps, and HDR (HLG/Dolby Vision passthrough where the platform supports it)
9. [ ] **Save as template**: turn any Pro project into a reusable template with slots

**Exit criteria (M5)**

- A 3-minute, 8-track, 4K project edits smoothly (via proxies) and exports correctly on High-tier devices

---

### Phase 11: Community templates & plugins

**Goal:** Let the community grow the template library without us running servers.

**Steps**

1. [ ] **Template packages**: a `.stackreel` file (zip: `template.json` + thumbnails + bundled fonts and stickers) that you can share by file, link, or AirDrop
2. [ ] **Community index**: a GitHub repo (`StackReel/templates`) where people submit templates by PR. CI validates the schema and renders previews automatically. The app reads the static index.
3. [ ] **Template creator** (web): a visual editor that writes template JSON
4. [ ] **Plugin API (exploratory)**: sandboxed JS plugins for new transitions and text animations, with shader-based effects running in the engine's shader pipeline
5. [ ] **Headless renderer**: a CLI (`stackreel render template.json --bind clip1=a.mp4 -o out.mp4`) using the desktop engine, for automation

---

## Testing strategy

| Level            | Tooling                                                 | What it covers                                   |
| ---------------- | ------------------------------------------------------- | ------------------------------------------------ |
| Unit             | Vitest                                                  | Schema validation, resolver, time math, commands |
| Property-based   | fast-check                                              | Resolver invariants across random templates      |
| Native unit      | XCTest, JUnit                                           | Plan decoding, composition building              |
| **Golden-frame** | Engine export → sample frames → SSIM vs. reference PNGs | Visual parity across iOS, Android, and Web       |
| Component        | React Native Testing Library                            | Screens and interactions                         |
| E2E mobile       | Maestro                                                 | Full flows on simulator and emulator             |
| E2E web          | Playwright                                              | Full flows in browsers                           |
| Performance      | Custom benchmark harness                                | Preview fps, export time, memory per tier        |

**Shared fixtures:** [`fixtures/`](fixtures/README.md) holds the templates, projects and expected render plans (later also
small CC0 media clips), generated from `@stackreel/core`. Every engine consumes the same files, so a new feature is
"done" only when its fixture passes on every engine.

## Performance budgets

| Metric                    | Target (mid-range phone, 1080p)               |
| ------------------------- | --------------------------------------------- |
| Cold start                | < 2 s                                         |
| Template gallery scroll   | 60 fps                                        |
| Preview playback          | ≥ 30 fps, 0 dropped frames during transitions |
| Seek latency              | < 150 ms                                      |
| Export 30 s @ 1080p30     | ≤ 20 s                                        |
| Peak memory during export | < 600 MB                                      |
| App download size         | < 60 MB (models downloaded on demand)         |

## Risks & mitigations

| Risk                                       | Impact                                     | Mitigation                                                                           |
| ------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| iOS and Android render output drifts apart | Templates look different per platform      | Shared golden-frame fixtures. Shader math defined once in docs and ported carefully. |
| Android codec fragmentation                | Crashes or corrupt exports on some devices | Device matrix, quirks doc, fallback to software or lower-resolution encode           |
| Template format needs breaking changes     | Old projects stop opening                  | `schemaVersion` + migrations from day one                                            |
| Scope creep toward a "pro editor"          | MVP never ships                            | Pro mode is Phase 10, after v1.0                                                     |
| Web codec support varies by browser        | Web app fails for some users               | Feature detection, clear unsupported page, desktop app as fallback                   |
| Music copyright                            | Store rejection, takedowns                 | Only CC0 bundled music. Users import their own.                                      |
| Small team burnout                         | Stalled project                            | Phases sized to 3–6 weeks with clear exit criteria. Cut scope rather than slip.      |

---

## Getting started (developers)

### Set up the workspace

Use Node.js 22.22.1 or a later 22.x release, the release line used in CI. With Corepack enabled, the repository
selects pnpm 9.15.0 from `package.json`.

```bash
git clone https://github.com/DevaanshMann/StackReel.git
cd StackReel
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
```

### Run the iOS editor

On macOS, install Xcode and CocoaPods and set up an iOS Simulator or connect an iPhone. Run the following command
from the repository root to build the native app and start Metro.

```bash
pnpm --filter @stackreel/mobile ios
```

### Run the Android editor

Install JDK 17 and the Android SDK with platform API 37 and build-tools 37.0.0. Start an Android emulator with graphics acceleration or connect a device with USB debugging enabled. From the repository root, build the native app and start Metro.

```bash
pnpm --filter @stackreel/mobile android
```

Both development builds open in Studio. For a first export, open **Balcony in bloom**, choose **Export**, then **Export MP4**. To check the edit against the finished file, follow the [first-export walkthrough](docs/mobile-release.md#balcony-in-bloom).

For later JavaScript or TypeScript edits, start Metro with `pnpm --filter @stackreel/mobile start`. Rebuild the native app after changing the engine or native dependencies.

---

## Contributing

StackReel is early and moving fast. Read [CONTRIBUTING.md](CONTRIBUTING.md), then pick an issue labeled `good first issue`
or the current phase.

**Status rule:** comment `/claim` on an issue before you start working on it. If someone already holds it, the bot tells you who to
coordinate with. Open a draft PR early: a bot warns both authors when two open PRs change the same files. Architecture decisions are recorded in [`docs/adr/`](docs/adr/).

## License

[MIT](LICENSE) © 2026 Devaansh Mann and StackReel contributors.
