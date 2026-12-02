# Mobile editor acceptance

| Platform | Scope                                               | Acceptance                                                                                                                             |
| -------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| iOS      | Template and multi-clip footage editing             | Passed the sample, blank-template and original-footage journeys on iPhone 17. The measured runs and decoded files are described below. |
| Android  | Shared editor and native preview, import and export | In testing in [#232](https://github.com/DevaanshMann/StackReel/issues/232).                                                            |

## Balcony in bloom

Start from a terminated app in portrait. Open **Balcony in bloom**, seek to **0:05.0**, change the bottom caption to “Summer on the balcony,” move the second shot’s 4.5-second source window, then export. Compare the edited words and footage against the frame at the same timestamp in the MP4. Both sample clips are silent. Use **Daybreak** for a separate soundtrack check.

| iPhone 17, iOS 27.2             | Original `a28fb5c`       | Studio `6e7189d`         |
| ------------------------------- | ------------------------ | ------------------------ |
| Cold launch to shareable MP4    | 50.80 s                  | 48.08 s                  |
| Export button to file ready     | 12.54 s                  | 7.48 s                   |
| Taps, excluding typing          | 11                       | 9                        |
| Additional gestures             | 1 trim drag              | 1 trim drag              |
| Workspace changes               | 6                        | 6                        |
| Playhead after applying caption | 0:06.0                   | 0:05.0                   |
| Playhead after applying trim    | 0:03.8                   | 0:05.0                   |
| Edited shot’s source range      | 1.07–5.57 s              | 1.03–5.53 s              |
| Output                          | 8 s, 1080 × 1920, 30 fps | 8 s, 1080 × 1920, 30 fps |

A workspace change counts entry into or return from the editor, an editing sheet or the export sheet. Both times include XCTest synchronization, screenshot capture and encoding. The baseline opened a fresh copy of the sample in an existing library. Studio started with an empty library. An earlier Studio build took 228.31 seconds during concurrent builds and media processing. After the rendering context was shared, the next result was 59.96 seconds. The final 48.08-second run also included the accessibility layout correction.

VoiceOver announced the playhead and moved it from 0:00.0 to 0:00.8 and back. At the largest Dynamic Type size, the editor scrolls vertically through footage and full-width tools. On the simulator, selecting the second shot, adjusting its trim by a frame, opening its text controls and returning to the timeline all succeeded. The saved draft survived cold launch, both inspectors discarded cancelled edits, and Undo and Redo restored the captions and trim. Export was disabled with a missing shot and recovered after relinking the original through Photos. The system share sheet opened, and saving to Photos preserved the MP4 bytes.

[Original editor](ios-editor-baseline.jpg) · [Studio](ios-studio-home.jpg) · [Edited frame and timeline](ios-studio-editor.jpg) · [Caption inspector](ios-studio-caption.jpg) · [Maximum Dynamic Type](ios-studio-accessible.jpg)

## Starting with original footage

| iPhone 17, iOS 27.2             | Cold launch to shareable MP4 | On-device result                                                                                                                                                                 |
| ------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two original videos from Photos | 92.27 s                      | Changed trim, original audio and caption, added Daybreak, rearranged the shots, undid and redid an edit, then saved and shared the cut. Reopening restored the draft and export. |
| Empty Before / After template   | 43.34 s                      | Both empty slots identified the missing clips and disabled export. Ordered selection filled them. At five seconds, tapping the bottom caption opened it directly.                |

The multi-clip export decoded all 269 frames at 720 × 1280 and 30 fps. The two shots ran for 210 and 59 frames in the selected order. Settled editor previews differed from the decoded cut frames by 1.17 and 0.81 RGB levels out of 255 on average. Both Apple Photos playback and decoded audio checks passed. At one and five seconds the soundtrack correlated with its Daybreak source above 0.998.

The filled template exported 240 frames at 1080 × 1920 and 30 fps. At frame 150 the decoded video showed “AFTER” and the edited words “Our balcony blooms.” The reopened project retained the export, and the native share sheet offered Save to Files.

[Photos selection, editing and export](ios-footage-reels.jpg) · [Edited footage and Photos playback](ios-footage-playback.jpg) · [Blank template, preview and export](ios-template-first-export.jpg)
