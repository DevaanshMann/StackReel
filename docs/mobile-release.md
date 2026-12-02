# Mobile editor acceptance

| Platform | Scope                                               | Acceptance                                                                                                                                                                     |
| -------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| iOS      | Studio, project library and template editing        | The time, edit and MP4 checks below passed on iPhone 17. Multi-clip creation from Photos and Files is tracked in [#234](https://github.com/DevaanshMann/StackReel/issues/234). |
| Android  | Shared editor and native preview, import and export | In testing in [#232](https://github.com/DevaanshMann/StackReel/issues/232).                                                                                                    |

## Balcony in bloom

Start from a terminated app in portrait. Open **Balcony in bloom**, seek to **0:05.0**, change the bottom caption to “Summer on the balcony,” move the second shot’s 4.5-second source window, then export. Compare the edited words and footage against the frame at the same timestamp in the MP4. Both sample clips are silent. Use **Daybreak** for a separate soundtrack check.

| iPhone 17, iOS 27.2             | Original `a28fb5c`       | Studio `6d5b011`         |
| ------------------------------- | ------------------------ | ------------------------ |
| Cold launch to shareable MP4    | 50.80 s                  | 59.96 s                  |
| Export button to file ready     | 12.54 s                  | 16.61 s                  |
| Taps, excluding typing          | 11                       | 9                        |
| Additional gestures             | 1 trim drag              | 1 trim drag              |
| Workspace changes               | 6                        | 6                        |
| Playhead after applying caption | 0:06.0                   | 0:05.0                   |
| Playhead after applying trim    | 0:03.8                   | 0:05.0                   |
| Edited shot’s source range      | 1.07–5.57 s              | 1.07–5.57 s              |
| Output                          | 8 s, 1080 × 1920, 30 fps | 8 s, 1080 × 1920, 30 fps |

A workspace change counts entry into or return from the editor, an editing sheet or the export sheet. Both times include XCTest synchronization, screenshot capture and encoding. The baseline opened a fresh copy of the sample in an existing library. Studio started with an empty library. An earlier Studio build took 228.31 seconds during concurrent builds and media processing. The final retest followed the change to reuse the iOS rendering context.

[Original editor](ios-editor-baseline.jpg) · [Studio](ios-studio-home.jpg) · [Edited frame and timeline](ios-studio-editor.jpg) · [Caption inspector](ios-studio-caption.jpg)
