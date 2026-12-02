# Mobile editor acceptance

| Platform | Scope                                               | Acceptance                                                                                                                                                                     |
| -------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| iOS      | Studio, project library and template editing        | The time, edit and MP4 checks below passed on iPhone 17. Multi-clip creation from Photos and Files is tracked in [#234](https://github.com/DevaanshMann/StackReel/issues/234). |
| Android  | Shared editor and native preview, import and export | In testing in [#232](https://github.com/DevaanshMann/StackReel/issues/232).                                                                                                    |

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
