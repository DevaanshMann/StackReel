# Mobile editor acceptance

| Platform | Scope                                               | Acceptance                                                                                                                             |
| -------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| iOS      | Template and multi-clip footage editing             | Passed the sample, blank-template and original-footage journeys on iPhone 17. The measured runs and decoded files are described below. |
| Android  | Shared editor and native preview, import and export | Passed sample, blank-template and original-footage first exports on Pixel 7. Android 10 folder saving has its own result below.        |

## Last picture on iPhone, December 30, 2026

Open **Balcony in bloom**, tap 0:05, then drag the playhead to the far right and release. Wait at least four seconds. The balcony should stay dimly visible behind **AFTER**. The sample fades over its final 300 ms. Compare the [previous preview](ios-last-frame-before.jpg) with the [corrected preview](ios-last-frame.jpg).

The paused picture should match the last exported frame, which starts at 239/30 seconds. **Video position** should still report 0:08.0 and **End of video**. Press **Play** to restart from the first shot. Pause, return to 0:05 and check that the lower caption opens on the second shot.

## Adjusting the playhead with a screen reader on December 30, 2026

Open **Balcony in bloom** and focus **Video position** at the start. Use the screen reader’s increment action five times. The playhead should land at 0:05.0. Move forward to 0:06.0 and back to 0:05.0. The earlier duration-based steps skipped from 0:04.8 to 0:05.6.

Open the lower caption and cancel. Check that the editor stays at 0:05.0. Apply a replacement, trim the second shot, preview and export. Reopen the saved project and verify the new caption at 0:05 and the retained MP4.

After a touch seek between seconds, adjusting forward goes to the next whole second and adjusting backward goes to the previous one. The exact end stays reachable on clips with a partial final second. Clips shorter than one second use tenths.

| Device              | Before, seven increments              | After, five increments         |
| ------------------- | ------------------------------------- | ------------------------------ |
| iPhone 17 simulator | [0:05.6](ios-playhead-before.jpg)     | [0:05.0](ios-playhead.jpg)     |
| Pixel 7 emulator    | [0:05.6](android-playhead-before.jpg) | [0:05.0](android-playhead.jpg) |

Both devices reached 0:05.0 again after reversing direction. Activating **Edit caption, Three pots, one summer** opened the lower caption. The iPhone comparison used UIKit accessibility actions with a test hook to open the sample in Studio. The Pixel comparison used Android accessibility actions on the installed APK. These checks cover control behavior and reported values. Listening to spoken feedback is a separate check.

## Correcting a caption at 0:05 on December 27, 2026

Open **Balcony in bloom**, seek to 0:05 and tap the lower caption. The keyboard should open with the wording selected. Type a replacement longer than 40 characters. The frame stays at 0:05 with the last valid wording. The warning shows how many characters to remove and **Apply** stays disabled.

| Device              | Before                                             | With the keyboard open                               |
| ------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| iPhone 17 simulator | [Preview hidden](ios-caption-limit-before.jpg)     | [Correct six characters](ios-caption-limit.jpg)      |
| Pixel 7 emulator    | [Preview hidden](android-caption-limit-before.jpg) | [Correct nine characters](android-caption-limit.jpg) |

Delete down to 41 characters, then 40. Check that the warning changes to one character, then clears and enables **Apply**. **Cancel** should leave the original draft at the same moment. Repeat with **Apply**, export and reopen the draft. Check the new wording in the preview and the exported movie.

On the Pixel at 130% text size, type enough to wrap. Check that [both lines remain intact](android-caption-wrap.jpg), tap in the middle of the first line and press Backspace. Only the character before the cursor should disappear. In **Text**, switch away from a layer that is over the limit. **Shorten Caption** should return to that layer and **Apply** should remain disabled until the text is valid.

## Recent reel in Studio on December 27, 2026

Open **Balcony in bloom**, return to Studio and relaunch the app. The large **Continue editing** card should show the table and railing at 1.90 seconds in the first shot. Tap the picture to reopen the same draft. The entire card remains one button. The smaller thumbnail stays in place while the frame loads or if the source cannot be decoded.

| Device              | Before                                                | After                                    | Brightness correlation with the source frame |
| ------------------- | ----------------------------------------------------- | ---------------------------------------- | -------------------------------------------- |
| iPhone 17 simulator | [Enlarged thumbnail](ios-studio-cover-before.jpg)     | [Paused frame](ios-studio-cover.jpg)     | 0.9262 → 0.9985                              |
| Pixel 7 emulator    | [Enlarged thumbnail](android-studio-cover-before.jpg) | [Paused frame](android-studio-cover.jpg) | 0.8863 → 0.9982                              |

The comparison uses the same central crop of each screenshot and the decoded source. The picture stayed still across paired screenshots on both phones. The Pixel showed the selected frame on five cold launches. Play, fast-forward and rewind left it paused there. Opening the template example handed playback to the example, and closing it restored the still.

## Incomplete Android media on December 27, 2026

On a Pixel 7 emulator running Android 16, save a copy of the six-second Balcony clip with only the first 343,377 of 686,755 bytes. Android still lists six seconds. On `ef337f3`, Photos and Files both saved the shortened movie as a draft. After a cold launch it opened again and failed at export. A 3,002-byte copy containing just the headers opened a [black preview](android-incomplete-preview.jpg) with Export enabled.

With the update, both pickers reject the short movie. Selecting the complete file and then the short one [identifies clip 2 of 2](android-incomplete-selection.jpg) and asks for a full copy. All 19 existing files stayed identical across these attempts and the header-only test. No temporary picker copies remained.

Retrying with the complete file opened Share in 20.45 seconds. All 180 frames matched the December 20 export and played through six seconds. A cold launch [restored the shareable MP4](android-incomplete-retry.jpg).

In **Balcony in bloom**, change the caption at 0:05, trim shot two one frame later, set Daybreak to 39% and play the preview. The 1080p export reached Share in 96.92 seconds from cold launch. The preview and export had matching timestamps across 240 frames and identical audio data. Trying to [replace the music](android-incomplete-music.jpg) with half an M4A and then the first shot with half an MP4 preserved both the draft and its exported movie.

The checks catch missing samples and MP4 media data that extends past the file. A file with a readable first sample and no declared media length can still hide damage. Replace incomplete media in older drafts with a complete copy.

## Android Files transfers on December 20, 2026

On a Pixel 7 emulator running Android 16, choose **New reel → Files** and select a six-second MP4 from a local test provider. The provider advertised 686,755 bytes and stopped after 343,377. On `d33530b` the editor saved the incomplete movie as a draft. After a cold launch the draft still opened, but [export failed](android-files-broken-export.jpg).

The [updated picker](android-files-interrupted.jpg) rejected the short transfer. It also rejected a stream with no declared length that reported a read error and a stream that reported an error after delivering all expected bytes. Selecting a complete movie followed by a failed one left the existing drafts and cached export unchanged. No part of that selection remained in the picker cache.

A ten-second transfer previously blocked the screen and skipped 601 frames. [Studio now stays responsive](android-files-waiting.jpg). Cancel returned control immediately. A new selection with no declared size opened before the cancelled provider finished. Its six-second export played through all 180 frames and remained shareable after a cold launch. The cancelled transfer's temporary copy disappeared when the provider returned.

After a successful two-clip retry, add music from Files and export. Attempt to replace the music and then the first shot with interrupted streams. Both attempts preserved the saved timeline, soundtrack and exact bytes of the cached export. The project reopened with Share available. The MP4 played through all 360 pictures with a non-silent soundtrack.

The test provider exercised Android's system picker locally. A silent short stream with no reliable length or error cannot be detected by the transfer check. Reimport previously incomplete files from a complete local copy. When upgrading Expo, recheck the Android patch against the provider and run `:expo-document-picker:testDebugUnitTest`.

## Android frame order on December 17, 2026

Import two numbered H.264 clips, trim one frame from Harbor, add a caption and move Garden first. At 0:05 the [paused editor](android-cut-preview.jpg) shows Harbor 001. On a Pixel 7 emulator running Android 16, the [original export](android-cut-original.jpg) from `4e14905` showed 002. Only 21 of 269 pictures matched the timeline even though all timestamps were correct.

After reopening the same draft and choosing **Export again**, the [new MP4](android-cut-export.jpg) showed Garden 000–149 followed by Harbor 001–119. All 269 pictures matched at 30 fps. “First light, last shot” appeared on all 119 Harbor pictures and none of Garden. Existing MP4s need a new export to receive the correction.

The editor recording went from three backward steps to zero. On this emulator the first change in the counter took 2.30 seconds after the Pause icon appeared, up from 0.73 seconds. The extra preparation applies to reordered footage on the affected decoder. Other devices keep direct playback for ordinary cuts.

The same test pass exposed a compression issue in the 720p Balcony dissolve on both the earlier build and the decoder fix. At 3.70 seconds, the incoming shot contributed about 60% of the measured picture against an intended 67%. A 5 Mbps minimum raised that to 68% and reduced the worst deviation across ten samples from 6.84 to 3.62 percentage points. The eight-second 720p file grew from 4.31 to 5.51 MB. The 1080p video packets were unchanged.

## Export recovery on December 16, 2026

On a Pixel 7 emulator running Android 16, a second Balcony export with 2,296 KiB available on the data volume showed “Check failed” alongside “MP4 ready” on `40069b8`. At the same free space, the [updated export screen](android-storage-recovery.jpg) explained how to free space and offered **Export again**. The previous MP4 kept its SHA-256 digest. No partial export remained. After freeing space, the same process finished a retry in 62.55 seconds. All 240 decoded pictures matched the original, and the movie played through eight seconds.

Saving to Photos with 3,292 KiB free published no movie. After space was restored, Photos contained one byte-identical MP4. The project reopened with Share available after a cold launch. Cancelling a retry with the earlier movie temporarily moved out of the cache hid both Share and Save. Separate Android tests rejected truncated folder saves from file and stream providers before publishing them.

The upgraded Redmi Note 9 Pro reopened **Balcony in bloom 2**. Cancel showed **Previous MP4** with Share and Save available. Retry restored **MP4 ready** in 30.91 seconds. The iPhone 17 simulator preserved the previous movie across two cancellations and opened the native share sheet for the completed retry. Both iPhone movies decoded all 240 frames.

A separate Android 16 emulator on `40069b8` received two simulated calls. During playback the picture and music paused at 0:07.6 and resumed after hang-up. During export the phone rang for 7.3 seconds. The same process finished the export, all 240 frames decoded and both audio channels matched the Daybreak reference sample for sample.

## Beta checks on December 13, 2026

The endurance runs used the starting release at `bc768d0`. Each platform kept a single app process alive through 50 completed exports. Separate checks after the streak cancelled an active export, retried it and sent the app to the background during another export.

| Platform                      | Endurance result                                                                                                                                                                      | Recovery and upgrade checks                                                                                                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| iPhone 17 simulator, iOS 27.2 | 50 new eight-second Balcony MP4s at 1080 × 1920. Export 44 outlasted a 100-second test wait under host load. The same process completed it and continued through 50.                  | Cancel kept the last completed movie. Retry and background return published new files. The upgraded app reopened the existing draft. A new Balcony edit returned to five seconds after both caption and trim changes and reached MP4 ready in 32.74 seconds from opening the sample. |
| Pixel 7 emulator, API 36      | 50 different captions over a 1.2-second cut at 720 × 1280. All 1,800 frames decoded at 30 fps. The driver tapped again on run 48 after missing the button during the sheet animation. | Retry and background return produced playable files. The upgraded release reopened the original failed Photos edit and exported it without replacing the source.                                                                                                                     |

Before the Android streak, a separate 1.2-second source trimmed with AVFoundation failed to export. The original keyframe was one second before the visible edit. Android treated this negative presentation timestamp as the end of the stream. The fix follows the selected track through the hidden frames. All 36 frames from the reopened draft matched the moving source with luminance correlation above 0.995. Native tests also cover an edit that begins between two 24 fps pictures and lasts one 30 fps tick.

On both upgraded apps, **Studio → Help** showed local notices and opened external links without submitting a report. A simulated storage failure during a draft write left no partial project, and the same clips imported after retry. The Android release APK had no camera, microphone, media library, external storage or overlay permissions.

The initial five iOS first-responsive-frame measurements averaged 2.86 seconds. Five Android Activity launches had a median of 2.63 seconds. These measure different milestones under shared host load.

[iOS Help](ios-help.jpg) · [Licenses](ios-notices.jpg) · [Android Help](android-help.jpg) · [Failed Photos cut](android-photos-before.jpg) · [Same draft after upgrade](android-photos-ready.jpg)

### Redmi Note 9 Pro, Android 12

On `6784502`, the first captured Studio screen to MP4 ready took **108.61 seconds**. The edit changed the bottom caption at five seconds and moved the second shot’s source window to 1.03–5.53 seconds. The share sheet opened. One saved 1080 × 1920 movie played through all 240 frames at 30 fps. The five-second picture matched the preview with 0.99563 luminance correlation. Another 50 exports reached Share in the same process over 26 minutes 14.5 seconds, with a median of 27.316 seconds each. Only the first saved movie was independently decoded.

After upgrading to `145b38c`, all five cold launches accepted a Continue editing tap sent 1.65–1.66 seconds after launch. Each opened the right draft. The test measured when a tap worked. The first drawn frame was not timed. Cancelling a new export and killing the app during another both left the previous Share action available. A retry reached MP4 ready after a trip to the background. Android memory warnings in the editor and in the background during Trim preserved the selected shot, caption and return to 0:05.0 after Cancel.

With Daybreak added to a second Balcony draft, the Redmi showed 0% for over 20 seconds while encoding. The updated [Android export sheet](android-export-progress.jpg) showed activity for that interval and exposed one focusable “MP4 export, In progress” status. Cancel kept the previous Share action. Retry reached MP4 ready in 29.90 seconds and returned to 0:05.0. The five-second previews before and after the upgrade each matched the saved movie from the earlier build with 0.99552 luminance correlation. All 240 pictures decoded and the stereo soundtrack matched the Pixel export sample for sample.

The [iPhone simulator](ios-export-progress.jpg) reported measured progress, then “Cancelling”. All 24 accessibility samples during retry contained the export status. The native share sheet opened 21.39 seconds after test start, and the resulting eight-second movie played through its end.

The Android 16 emulator separately exercised both native preview players against a competing audio owner. Transient loss held the clock and allowed automatic resume. Pausing during the interruption prevented resume. Lasting loss required another Play. Android 11 and later build the pinned Expo media library from source to check completed writes before publication. Its transaction tests simulate full storage, short writes, cancellation, failed publication and filename collisions. Recheck the patch and run `:expo-media-library:testDebugUnitTest` when upgrading Expo.

Physical iPhone startup and endurance, real phone calls, cloud-only media, full storage on physical devices and team-signed distribution remain open.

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

A workspace change counts entry into or return from the editor, an editing sheet or the export sheet. Both times include XCTest synchronization, screenshot capture and encoding. The baseline opened a fresh copy of the sample in an existing library. Studio started with an empty library. An earlier Studio build took 228.31 seconds during concurrent builds and media processing. After the rendering context was shared, the next result was 59.96 seconds. The 48.08-second Studio run also included the accessibility layout correction. After the native trim and hold correction, a second clean iPhone completed the same nine-tap edit in 145.62 seconds, including 96.49 seconds of encoding. Both edits returned to 0:05.0. These are individual simulator runs with different host loads.

VoiceOver announced the playhead and moved it from 0:00.0 to 0:00.8 and back. At the largest Dynamic Type size, the editor scrolls vertically through footage and full-width tools. On the simulator, selecting the second shot, adjusting its trim by a frame, opening its text controls and returning to the timeline all succeeded. The saved draft survived cold launch, both inspectors discarded cancelled edits, and Undo and Redo restored the captions and trim. Export was disabled with a missing shot and recovered after relinking the original through Photos. The system share sheet opened, and saving to Photos preserved the MP4 bytes.

[Original editor](ios-editor-baseline.jpg) · [Studio](ios-studio-home.jpg) · [Edited frame and timeline](ios-studio-editor.jpg) · [Caption inspector](ios-studio-caption.jpg) · [Maximum Dynamic Type](ios-studio-accessible.jpg)

## Starting with original footage

| iPhone 17, iOS 27.2             | Cold launch to shareable MP4 | On-device result                                                                                                                                                                 |
| ------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two original videos from Photos | 92.27 s                      | Changed trim, original audio and caption, added Daybreak, rearranged the shots, undid and redid an edit, then saved and shared the cut. Reopening restored the draft and export. |
| Empty Before / After template   | 43.34 s                      | Both empty slots identified the missing clips and disabled export. Ordered selection filled them. At five seconds, tapping the bottom caption opened it directly.                |

The multi-clip export decoded all 269 frames at 720 × 1280 and 30 fps. The two shots ran for 210 and 59 frames in the selected order. Settled editor previews differed from the decoded cut frames by 1.17 and 0.81 RGB levels out of 255 on average. Both Apple Photos playback and decoded audio checks passed. At one and five seconds the soundtrack correlated with its Daybreak source above 0.998.

A second original-footage test used numbered source frames. At the five-second cut, the iOS MP4 shows the first retained Harbor frame, 037, and its edited caption. All 233 frames matched the original source counters, and Photos saved a byte-identical copy. [Decoded first frame at the cut](ios-trimmed-cut.jpg)

The filled template exported 240 frames at 1080 × 1920 and 30 fps. At frame 150 the decoded video showed “AFTER” and the edited words “Our balcony blooms.” The reopened project retained the export, and the native share sheet offered Save to Files.

[Photos selection, editing and export](ios-footage-reels.jpg) · [Edited footage and Photos playback](ios-footage-playback.jpg) · [Blank template, preview and export](ios-template-first-export.jpg)

## Android

The original Android entry displayed an unsupported-platform screen. It had no sample editor or export to time.

On a Pixel 7 emulator running API 36, a clean user profile opened Balcony in bloom from a terminated app. Tapping the painted words at five seconds opened the bottom caption. QA changed its text, advanced the second shot’s source trim by one frame, added Daybreak and produced a shareable MP4 in **95.32 seconds**, including **10.64 seconds** to encode it. The Android chooser received a video, and the media library contained the finished 8,885,229-byte file.

All 240 H.264 frames decoded at 1080 × 1920 and 30 fps. The silent-source sample acquired an AAC track after Daybreak was added. Its decoded waveform correlated with the selected track at 0.9994. Both the reopened inline and expanded preview showed the edited After shot at five seconds, with luma correlation of 0.988 against the exported frame. Playback reached the final After frame and a second Play restarted the Before shot. In the editor audition, the unmuted recording matched Daybreak and the muted interval was silent.

A full comparison paired all 240 presentation timestamps in the 360 × 640 playback movie with the 1080 × 1920 export. A higher playback bitrate reduced the mean RGB difference from 7.42 to 4.75 levels out of 255 and improved the worst-frame luma correlation from 0.888 to 0.947. Both audio tracks decoded to the same 353,216 stereo sample frames.

A timed original-footage run reached a shareable MP4 in **119.90 seconds** from cold launch and opened the Android chooser at **123.28 seconds**. An earlier run took 192.37 seconds to the file and 195.59 to the chooser, including a first-use keyboard tutorial and re-entering the caption. Both runs included the system media picker, editing and encoding. A subsequent first launch on a fresh guest, including the Photos notice, trim, reorder, caption and Daybreak, reached MP4 ready in **97.97 seconds** and the system chooser in **100.98 seconds**.

The original-footage run used two videos selected in the system picker. The editor moved the empty balcony before the planted one, trimmed one frame from the planted shot, added its caption and mixed Daybreak. All 389 exported frames matched the selected order and source trim. The MP4 cut from empty-balcony frame 179 to planted-balcony frame 1 at exactly six seconds. The 0:09.0 preview in the reopened draft showed the saved caption, and the MP4 retained its soundtrack.

On the empty Before / After template, two separate Photos selections filled the blank shots. A cold run reached MP4 ready in **52.48 seconds** and opened the chooser at **55.26 seconds**. An earlier attempt included an Android system dialog and a guest reboot and reached the chooser at 244.54 seconds.

A separately tested duplicate detected a missing clip, kept the warning when replacement was cancelled, and rejected a source too short for the saved range. Relinking the original preserved the trim through cold launch. Force-stopping a re-export during encoding also preserved the previous MP4 byte for byte.

With TalkBack and touch exploration enabled, real swipes on the focused playhead moved it from 0:05.0 to 0:05.8 and back. At 2× font scale, the editor, trim controls and export actions remained reachable. Opening caption, trim and music controls and applying or cancelling at 0:05.0 preserved the visible moment.

On Android 10, **Save to folder** used the selected directory with broad storage access denied. Force-stopping a 256 MiB copy left only a partial staging file. A retry removed it and published a byte-identical video without replacing existing movies. This legacy emulator rejected standalone H.264 encoding at 720p and 1080p, so the folder test used a retained Android-rendered MP4. The complete edit and encode runs above used API 36.

The 720p hard-cut test checked both sides of each cut against the originals. All 120 frames showed the correct shot. The quarter-speed fixture retained the outgoing picture through output frame 11 and began the incoming shot on frame 12. A numbered 24 fps input also matched the paused frame on every tick of the 30 fps export.

[Android Studio](android-studio-home.jpg) · [Paused Android editor](android-reel-editor.jpg) · [Android video chooser](android-share-reel.jpg)
