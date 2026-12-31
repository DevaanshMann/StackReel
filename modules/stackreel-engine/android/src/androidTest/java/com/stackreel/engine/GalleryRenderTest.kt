package com.stackreel.engine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.effect.CanvasOverlay
import androidx.media3.effect.OverlayEffect
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class GalleryRenderTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context = instrumentation.targetContext
  private val directory = File.createTempFile("gallery-render", "", context.cacheDir).let {
    check(it.delete() && it.mkdir())
    it
  }

  @After fun cleanUp() {
    if (InstrumentationRegistry.getArguments().getString("keepRenders") == "true") {
      Log.i("GalleryRenderTest", "Retained test videos and sources in ${directory.path}")
    } else {
      directory.deleteRecursively()
    }
  }

  private fun asset(path: String): File {
    val target = File(directory, path.substringAfterLast('/'))
    if (!target.isFile) instrumentation.context.assets.open(path).use { input ->
      target.outputStream().use { output -> input.copyTo(output) }
    }
    return target
  }

  private fun reel(id: String, outputWidth: Int? = null, inputs: Map<String, File> = emptyMap()): ReelComposition {
    val source = JSONObject(asset("$id.json").readText())
    val bindings = source.getJSONObject("assets")
    for (key in bindings.keys().asSequence().toList()) {
      val name = bindings.getString(key)
      val input = inputs[key] ?: inputs[name] ?: when {
        name in setOf("short-before.mp4", "gapped.mp4", "tone.mp4", "shifted-60fps.mp4", "numbered.mp4") -> File(directory, name)
        key == "slot:item1" -> File(directory, "winner.mp4").also {
          val picture = encode(reel("winner-source"), "winner-picture.mp4")
          verifyCadence(picture, 120)
          makeAudibleSource(picture, asset("music/daybreak.m4a"), it, 4_000_000)
        }
        key == "slot:before" -> File(directory, "audible-$name").also {
          makeAudibleSource(asset("samples/$name"), asset("music/daybreak.m4a"), it, 6_000_000)
        }
        key == "slot:music" -> asset(name)
        else -> asset("samples/$name")
      }
      bindings.put(key, Uri.fromFile(input).toString())
    }
    return ReelComposition(context, source.toString(), outputWidth)
  }

  private fun export(reel: ReelComposition) = encode(reel, "render.mp4")

  private fun encode(plan: ReelComposition, name: String): File = RenderScratch(context.cacheDir).use {
    encode(plan.build(scratch = it), name)
  }

  private fun encode(composition: Composition, name: String): File {
    val target = File(directory, name)
    val done = CountDownLatch(1)
    var failure: Exception? = null
    lateinit var encoder: Transformer
    instrumentation.runOnMainSync {
      encoder = reelEncoder(context)
        .addListener(object : Transformer.Listener {
          override fun onCompleted(composition: Composition, result: ExportResult) = done.countDown()
          override fun onError(composition: Composition, result: ExportResult, error: ExportException) {
            failure = error
            done.countDown()
          }
        }).build()
      encoder.start(composition, target.path)
    }
    if (!done.await(180, TimeUnit.SECONDS)) {
      instrumentation.runOnMainSync { encoder.cancel() }
      throw AssertionError("Timed out rendering $name")
    }
    failure?.let { throw AssertionError("Gallery export failed", it) }
    return target
  }

  private fun sampleSize(original: Bitmap): Bitmap =
    Bitmap.createScaledBitmap(original, 270, 480, true).also { result ->
      if (result !== original) original.recycle()
    }

  private fun frame(file: File, timeUs: Long): Bitmap = LocalMedia.frames(file) {
    sampleSize(requireNotNull(it.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST)))
  }

  // Compare the unobstructed center of the footage, away from the caption and rank overlays.
  private fun distance(a: Bitmap, b: Bitmap): Double {
    var delta = 0L
    var channels = 0
    for (y in 182 until 258 step 2) for (x in 91 until 200 step 2) {
      val left = a.getPixel(x, y)
      val right = b.getPixel(x, y)
      delta += abs(Color.red(left) - Color.red(right)) + abs(Color.green(left) - Color.green(right)) +
        abs(Color.blue(left) - Color.blue(right))
      channels += 3
    }
    return delta.toDouble() / channels
  }

  // Project the decoded colors onto the line between the two original pictures.
  // Use the unobstructed center of the footage, so captions and edge scaling do not affect the estimate.
  private fun incomingShare(picture: Bitmap, before: Bitmap, after: Bitmap): Double {
    var projection = 0.0
    var energy = 0.0
    for (y in 182 until 258 step 2) for (x in 91 until 200 step 2) {
      val from = before.getPixel(x, y)
      val to = after.getPixel(x, y)
      val rendered = picture.getPixel(x, y)
      for (shift in 0..16 step 8) {
        val base = (from ushr shift) and 255
        val delta = ((to ushr shift) and 255) - base
        projection += (((rendered ushr shift) and 255) - base) * delta
        energy += delta * delta
      }
    }
    require(energy > 0) { "The dissolve fixture needs distinguishable pictures." }
    return projection / energy
  }

  private fun meanLuma(frame: Bitmap): Double {
    var sum = 0.0
    var count = 0
    for (y in 182 until 258 step 2) for (x in 91 until 200 step 2) {
      val color = frame.getPixel(x, y)
      sum += 0.2126 * Color.red(color) + 0.7152 * Color.green(color) + 0.0722 * Color.blue(color)
      count++
    }
    return sum / count
  }

  private fun textureEnergy(frame: Bitmap): Double {
    var change = 0L
    var channels = 0
    for (y in 182 until 258 step 2) for (x in 91 until 200 step 2) {
      val center = frame.getPixel(x, y)
      for (neighbor in listOf(frame.getPixel(x + 1, y), frame.getPixel(x, y + 1))) {
        change += abs(Color.red(center) - Color.red(neighbor)) + abs(Color.green(center) - Color.green(neighbor)) +
          abs(Color.blue(center) - Color.blue(neighbor))
        channels += 3
      }
    }
    return change.toDouble() / channels
  }

  private fun white(bitmap: Bitmap, x: Int, y: Int): Boolean {
    val c = bitmap.getPixel(x, y)
    return Color.alpha(c) > 200 && minOf(Color.red(c), Color.green(c), Color.blue(c)) > 205
  }

  private fun videoTimes(file: File, inDecodeOrder: Boolean = false): List<Long> {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(file.path)
      extractor.selectTrack((0 until extractor.trackCount).first {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
      })
      val times = mutableListOf<Long>()
      while (extractor.sampleTime >= 0) {
        times.add(extractor.sampleTime)
        extractor.advance()
      }
      return if (inDecodeOrder) times else times.sorted()
    } finally {
      extractor.release()
    }
  }

  private fun verifyCadence(file: File, frameCount: Int, fps: Int = 30) {
    val times = videoTimes(file)
    assertEquals("Expected every frame on the $fps fps timeline", frameCount, times.size)
    for ((index, time) in times.withIndex()) {
      assertTrue("Unexpected PTS $time for frame $index", abs(time - index * 1_000_000L / fps) < 1_000)
    }
  }

  @Test fun balconyExportUsesTheEditedTrimCrossfadeAndBottomCaption() {
    val output = export(reel("before-after"))
    verifyCadence(output, 240)
    val before = asset("samples/balcony-before.mp4")
    val after = asset("samples/balcony-after.mp4")
    val first = frame(output, 3_400_000)
    val firstSource = frame(before, 3_400_000)
    assertTrue("Footage immediately before the cut changed", distance(first, firstSource) < 12)

    val inputs = mapOf("balcony-before.mp4" to File(directory, "audible-balcony-before.mp4"))
    val reduced = encode(reel("before-after", 720, inputs), "balcony-720.mp4")
    val previewPlan = reel("before-after", 360, inputs)
    val playback = runBlocking {
      withContext(Dispatchers.Main) {
        PreviewMovies.prepare(context, directory.path, previewPlan)
      }
    }
    playback.copyTo(File(directory, "balcony-playback.mp4"))
    for ((name, movie) in listOf("1080p" to output, "720p" to reduced, "playback" to playback)) {
      val shares = (105..114).map { tick ->
        val time = (tick * 1_000_000.0 / 30).roundToLong()
        incomingShare(frame(movie, time), frame(before, time.coerceAtMost(3_766_667)),
          frame(after, 1_000_000 + time - 3_500_000))
      }
      verifyDissolve(name, shares)
    }

    val later = frame(output, 5_000_000)
    val selected = distance(later, frame(after, 2_500_000))
    val untrimmed = distance(later, frame(after, 1_500_000))
    assertTrue("Trimmed source error $selected vs untrimmed $untrimmed", selected < 12 && selected < untrimmed)

    // The shipped Swift-rendered gallery example contains this same caption on the 5 s frame.
    // A one-pixel neighborhood tolerates rasterizer/subpixel differences across platform fonts.
    val reference = frame(asset("previews/before-after.mp4"), 5_000_000)
    var expected = 0
    var matched = 0
    for (y in 350 until 385) for (x in 38 until 232) if (white(reference, x, y)) {
      expected++
      if ((y-1..y+1).any { row -> (x-1..x+1).any { col -> white(later, col, row) } }) matched++
    }
    assertTrue("Caption correspondence $matched of $expected", expected > 75 && matched > expected * .60)

    val (beforeTone, tone, afterTone) = audioPeaks(output,
      250_000L..750_000L, 1_250_000L..2_750_000L, 3_100_000L..3_400_000L)
    // The half-amplitude input passes through the template's -5 dB music gain and the user's 50% level.
    assertTrue("Expected muted clip and a half-level offset soundtrack, peaks $beforeTone, $tone, $afterTone",
      beforeTone < 0.002 && tone in 0.11..0.17 && afterTone < 0.002)
  }

  private fun verifyDissolve(name: String, shares: List<Double>) {
    // Decode and calibrate against the pure pictures in this rendition. Decoder color
    // conversion and quantization can shift both endpoints relative to the source file.
    assertTrue("$name did not begin with outgoing footage: ${shares.first()}", abs(shares.first()) < .15)
    assertTrue("$name did not reach incoming footage: ${shares.last()}", shares.last() > .8)
    val range = shares.last() - shares.first()
    shares.forEachIndexed { tick, share ->
      assertEquals("$name dissolved picture at tick $tick", tick.toDouble() / shares.lastIndex,
        (share - shares.first()) / range, .065)
    }
  }

  @Test fun theSecondDissolveKeepsTheOutgoingPictureOnTheOppositeLane() {
    val plan = reel("two-dissolves", 720)
    assertEquals(listOf(2, 1), plan.videoLanes.map { it.size })
    val movie = encode(plan, "two-dissolves.mp4")
    val before = asset("samples/balcony-before.mp4")
    val after = asset("samples/balcony-after.mp4")
    val shares = (60..69).map { tick ->
      val elapsed = ((tick - 60) * 1_000_000.0 / 30).roundToLong()
      incomingShare(frame(movie, 2_000_000 + elapsed), frame(after, 1_000_000 + minOf(elapsed, 266_667)),
        frame(before, elapsed))
    }
    verifyDissolve("Second dissolve", shares)
  }

  private fun colorSource(color: String, name: String, durationMs: Long = 1_500): File {
    val png = File(directory, "$name.png")
    val solid = Bitmap.createBitmap(144, 256, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.parseColor(color)) }
    png.outputStream().use { solid.compress(Bitmap.CompressFormat.PNG, 100, it) }
    solid.recycle()
    val input = MediaItem.Builder().setUri(Uri.fromFile(png)).setImageDurationMs(durationMs).build()
    val item = EditedMediaItem.Builder(input).setRemoveAudio(true).setFrameRate(30).build()
    return encode(Composition.Builder(EditedMediaItemSequence.withVideoFrom(listOf(item))).build(), name)
  }

  @Test fun bothDissolvesRenderEveryGrayStepOnTheOutputClock() {
    val dark = colorSource("#222222", "dark.mp4")
    val light = colorSource("#DDDDDD", "light.mp4")
    val middleGray = colorSource("#666666", "middle-gray.mp4")
    val shots = mapOf("gray-dissolves" to listOf(dark, light, dark),
      "light-again" to listOf(light, dark, light), "distinct-last" to listOf(dark, light, middleGray))
    for ((name, originals) in shots) {
      val (first, middle, last) = originals
      val inputs = mapOf("slot:first" to first, "slot:middle" to middle, "slot:last" to last)
      val reel = reel("two-dissolves", 360, inputs)
      val output = RenderScratch(context.cacheDir).use {
        val composition = reel.build(scratch = it)
        assertEquals("Sequential dissolves need only a clock and one footage lane", 2,
          composition.sequences.count { sequence -> C.TRACK_TYPE_VIDEO in sequence.trackTypes })
        encode(composition, "$name.mp4")
      }
      verifyCadence(output, 90)
      val gray = LocalMedia.frames(output) { reader ->
        (0 until 90).map { tick ->
          val time = (tick * 1_000_000.0 / 30).roundToLong()
          meanLuma(sampleSize(requireNotNull(reader.getFrameAtTime(time, MediaMetadataRetriever.OPTION_CLOSEST))))
        }
      }
      for ((range, source) in listOf(0..29 to first, 39..59 to middle, 69..89 to last)) {
        val expected = meanLuma(frame(source, 0))
        for (tick in range) assertEquals("$name held the wrong shot at tick $tick", expected, gray[tick], 3.0)
      }
      for (start in listOf(30, 60)) {
        val from = gray[start]
        val to = gray[start + 9]
        assertTrue("The two sources need distinguishable levels", abs(to - from) > 100)
        for (tick in 0..9) assertEquals("$name dissolve starting at $start at tick $tick", tick / 9.0,
          (gray[start + tick] - from) / (to - from), .025)
      }
    }
  }

  @Test fun leadingInteriorAndTrailingGapsKeepTheCanvasColor() {
    val reel = reel("dissolve-with-gaps", 360)
    val movie = export(reel)
    verifyCadence(movie, 120)
    val stills = ReelStill(context, reel)
    // Check both edges of all three gaps, including the final encoded picture.
    for (tick in listOf(0, 5, 66, 83, 114, 119)) {
      val time = (tick * 1_000_000.0 / 30).roundToLong()
      val paused = runBlocking { stills.render(time) }.getPixel(180, 320)
      assertEquals("Paused canvas at tick $tick", Color.rgb(66, 96, 122), paused)
      val output = frame(movie, time).getPixel(135, 240)
      for (shift in listOf(16, 8, 0)) assertTrue("Encoded canvas at tick $tick: ${Integer.toHexString(output)}",
        abs((output ushr shift and 255) - (paused ushr shift and 255)) <= 4)
    }
    for (tick in listOf(6, 35, 36, 40, 45, 65, 84, 113)) {
      val time = (tick * 1_000_000.0 / 30).roundToLong()
      val paused = sampleSize(runBlocking { stills.render(time) })
      val error = distance(paused, frame(movie, time))
      assertTrue("Footage adjoining a gap or dissolve at tick $tick differs by $error", error < 12)
    }
  }

  @Test fun fadesAndTranslucentFootageCompositeOverTheAuthoredCanvas() {
    val reel = reel("dissolve-with-gaps", 360)
    reel.videos.forEach { it.put("opacity", 0.6) }
    reel.videos.first().put("fadeInUs", 300_000)
    reel.videos.last().put("fadeOutUs", 300_000)
    val movie = export(reel)
    verifyCadence(movie, 120)
    val stills = ReelStill(context, reel)
    // Compare ordinary footage, both ends of the fades, the dissolve and its adjoining frames.
    for (tick in listOf(3, 6, 7, 10, 15, 35, 40, 45, 55, 78, 94, 105, 110, 113, 119)) {
      val time = (tick * 1_000_000.0 / 30).roundToLong()
      val paused = sampleSize(runBlocking { stills.render(time) })
      val output = frame(movie, time)
      val error = distance(paused, output)
      assertTrue("Translucent footage over the colored canvas at tick $tick differs by $error", error < 8)
    }
  }

  @Test fun cancellingDuringADissolveLeavesTheNextPreviewAndExportUsable() {
    val stills = File(context.cacheDir, "StackReelStills")
    fun snapshot() = stills.listFiles().orEmpty().associate { it.name to it.length() }
    fun report(label: String, old: Map<String, Long>, started: Long) {
      val added = snapshot().filterKeys { it !in old }
      Log.i("DissolveCache", "$label: ${SystemClock.elapsedRealtime() - started} ms, " +
        "${added.size} new retained images (${added.values.sum()} bytes)")
    }

    val full = reel("before-after")
    var old = snapshot()
    var started = SystemClock.elapsedRealtime()
    val scratch = RenderScratch(context.cacheDir)
    val fullComposition = full.build(scratch = scratch)
    assertTrue("The dissolve needs temporary pictures", scratch.bytes > 0)
    Log.i("DissolveCache", "1080p active scratch: ${scratch.bytes} bytes")
    report("1080p ordinary cut-boundary preparation", old, started)
    val prepared = snapshot()
    val entered = CountDownLatch(1)
    val probe = object : CanvasOverlay(false) {
      init { setCanvasSize(1, 1) }
      override fun onDraw(canvas: Canvas, presentationTimeUs: Long) {
        if (presentationTimeUs in 3_533_000 until 3_800_000) entered.countDown()
      }
    }
    val monitored = Composition.Builder(fullComposition.sequences)
      .setVideoCompositorSettings(fullComposition.videoCompositorSettings)
      .setHdrMode(fullComposition.hdrMode)
      .setEffects(Effects(emptyList(),
        fullComposition.effects.videoEffects + OverlayEffect(listOf(probe))))
      .build()
    val target = ExportFiles(directory)
    lateinit var encoder: Transformer
    instrumentation.runOnMainSync {
      encoder = reelEncoder(context).build()
      encoder.start(monitored, target.workingFile.path)
    }
    try {
      assertTrue("The export never reached the opening frames of the dissolve", entered.await(120, TimeUnit.SECONDS))
    } finally {
      instrumentation.runOnMainSync {
        finishCancelledExport({ encoder.cancel() }, { scratch.close(); target.workingFile.delete() }, {}, {})
      }
    }
    assertTrue("A cancelled movie was left on disk", !target.workingFile.exists())
    assertEquals("The active dissolve created disk images", prepared, snapshot())
    report("1080p overlap plus cancellation", prepared, started)

    val inputs = mapOf("balcony-before.mp4" to File(directory, "audible-balcony-before.mp4"))
    val edited = reel("before-after", 360, inputs)
    val trimmed = edited.videos.last().getJSONObject("source")
    trimmed.put("sourceStartUs", trimmed.getLong("sourceStartUs") + 33_333L)
    old = snapshot()
    started = SystemClock.elapsedRealtime()
    RenderScratch(context.cacheDir).use { working ->
      edited.build(scratch = working)
      Log.i("DissolveCache", "360p active scratch: ${working.bytes} bytes")
    }
    report("360p edited ordinary cut-boundary preparation", old, started)
    val editedBoundaryFiles = snapshot()
    fun play(): File = runBlocking {
      withContext(Dispatchers.Main) {
        PreviewMovies.prepare(context, directory.path + "-edited", edited)
      }
    }
    started = SystemClock.elapsedRealtime()
    val cold = play()
    report("360p edited play to ready", editedBoundaryFiles, started)
    verifyCadence(cold, 240)
    started = SystemClock.elapsedRealtime()
    assertEquals(cold, play())
    report("360p repeated play to ready", editedBoundaryFiles, started)
    assertEquals("Replaying the changed dissolve retained extra pictures", editedBoundaryFiles, snapshot())
    val saved = encode(edited, "after-cancel.mp4")
    verifyCadence(saved, 240)
    assertEquals("Exporting the changed dissolve retained extra pictures", editedBoundaryFiles, snapshot())
  }

  @Test fun countdownTypesOneLineAtATimeAndHoldsTheLastIncludedFrame() {
    val countdown = reel("top-5-countdown")
    val overlay = ReelOverlay(context, countdown)
    fun textFrame(time: Long) = Bitmap.createBitmap(270, 480, Bitmap.Config.ARGB_8888).also {
      overlay.onDraw(Canvas(it), time)
    }
    try {
      val early = textFrame(450_000)
      val complete = textFrame(1_300_000)
      val rows = (0 until complete.height).filter { y -> (0 until complete.width).any { x -> white(complete, x, y) } }
      val middle = (rows.first() + rows.last()) / 2
      fun count(image: Bitmap, ys: IntRange) = ys.sumOf { y -> (0 until image.width).count { x -> white(image, x, y) } }
      assertTrue("The full title needs two lines of glyphs", count(complete, middle+1..rows.last()) > 25)
      assertTrue("The first line should have begun", count(early, rows.first()..middle) > 10)
      assertEquals("A partial first line must not reveal the second", 0, count(early, middle+1..rows.last()))
    } finally {
      overlay.release()
    }

    val rendered = export(countdown)
    verifyCadence(rendered, 750)
    val held = frame(rendered, 23_000_000)
    val nearEnd = frame(rendered, 24_500_000)
    val winnerFile = File(directory, "winner.mp4")
    val retainedTime = LocalMedia.videoFrame(winnerFile, 3_999_999, 0, 4_000_000)
    assertTrue("Trim excludes the frame at 4 s, last included PTS was $retainedTime", abs(retainedTime - 3_966_667) < 100)
    val winner = frame(winnerFile, 3_966_667)
    val previous = frame(winnerFile, 3_933_333)
    val lastMoving = frame(rendered, 22_433_333)
    val heldError = distance(held, winner)
    val liveError = distance(lastMoving, previous)
    val discontinuity = distance(lastMoving, held)
    val sourceMotion = distance(previous, winner)
    val drift = distance(held, nearEnd)
    assertTrue("Live/source error $liveError, held/source error $heldError", liveError < 12 && heldError < 12 && heldError < liveError + 5)
    assertTrue("Boundary change $discontinuity vs original footage $sourceMotion, hold drift $drift",
      discontinuity < sourceMotion + 6 && drift < 2)
    LocalMedia.frames(rendered) {
      val durationMs = requireNotNull(it.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
      assertTrue("Expected a 25 s countdown, got ${durationMs} ms", abs(durationMs - 25_000) <= 40)
    }
    val (playing, silent) = audioPeaks(rendered, 20_000_000L..22_300_000L, 22_650_000L..24_700_000L)
    assertTrue("Expected audible winning footage then silence, got peaks $playing and $silent", playing > .01 && silent < .002)
  }

  @Test fun incompleteMoviesAndMusicCannotPassOnMetadataAlone() {
    for ((name, video) in listOf("samples/balcony-before.mp4" to true, "music/daybreak.m4a" to false)) {
      val complete = asset(name)
      val partial = File(directory, "partial-${complete.name}")
      val bytes = complete.readBytes()
      partial.writeBytes(bytes.copyOf(bytes.size / 2))
      val error = assertThrows(IncompleteMediaException::class.java) { LocalMedia.probe(partial, video) }
      assertEquals("This file is incomplete. Download a full copy and try again.", error.message)
      val headerSize = bytes.toString(Charsets.ISO_8859_1).indexOf("mdat") - 4
      assertTrue(headerSize > 0)
      partial.writeBytes(bytes.copyOf(headerSize))
      assertThrows(IncompleteMediaException::class.java) { LocalMedia.probe(partial, video) }
      assertTrue(LocalMedia.probe(complete, video).getValue("durationUs") > 0)
    }
  }

  @Test fun unsupportedMp4EditsKeepPlatformTiming() {
    assertNull(mp4VideoDurationUs(asset("dwell.mp4")))
  }

  @Test fun videoDurationIncludesTheFinalHoldButNotExtraMusic() {
    val held = asset("held-end.mp4")
    assertEquals(7_000_000L, mp4VideoDurationUs(held))
    assertEquals(7_000_000.0, LocalMedia.probe(held, true).getValue("durationUs"), 1.0)
    assertEquals(1_200_000L, mp4VideoDurationUs(asset("photos-cut.mp4")))

    val song = asset("music/daybreak.m4a")
    val shorterVideo = File(directory, "longer-music.mp4")
    makeAudibleSource(asset("samples/balcony-before.mp4"), song, shorterVideo, 6_000_000, videoSpeed = 2)
    assertEquals(3_000_000.0, LocalMedia.probe(shorterVideo, true).getValue("durationUs"), 20_000.0)
    assertEquals(6_000_000.0, LocalMedia.probe(shorterVideo, false).getValue("durationUs"), 90_000.0)
  }

  @Test fun photosEditSkipsPrerollAndKeepsTheLastVisiblePicture() {
    val source = asset("samples/balcony-after.mp4")
    val cut = asset("photos-cut.mp4")
    val metadata = LocalMedia.probe(cut, true)
    assertEquals(0.0, metadata.getValue("startUs"), 0.0)
    assertEquals(1_200_000.0, metadata.getValue("durationUs"), 1.0)
    assertEquals(0L, LocalMedia.videoFrame(cut, 0, 0, 1_200_000))
    assertEquals(1_166_667.0, LocalMedia.videoFrame(cut, 1_199_999, 0, 1_200_000).toDouble(), 1.0)
    val rendered = export(reel("photos-cut", 540, mapOf("photos-cut.mp4" to cut)))
    verifyCadence(rendered, 36)
    for (timeUs in listOf(0L, 600_000L, 1_166_667L)) {
      val actual = frame(rendered, timeUs)
      val expected = distance(actual, frame(source, timeUs + 1_000_000))
      val untrimmed = distance(actual, frame(source, timeUs))
      assertTrue("At $timeUs expected error $expected vs untrimmed $untrimmed", expected < 12 && expected < untrimmed)
    }
  }

  @Test fun firstTickCanBeginBetweenTwoPhotosSamples() {
    val cut = asset("photos-between.mp4")
    val reel = reel("photos-between", 540, mapOf("photos-between.mp4" to cut))
    val paused = runBlocking { ReelStill(context, reel).render(0) }
    val rendered = export(reel)
    verifyCadence(rendered, 1)
    val actual = frame(rendered, 0)
    assertTrue("The exported frame must match the inspector", distance(actual, sampleSize(paused)) < 12)
    val source = asset("samples/balcony-after.mp4")
    // One second at the adjusted 24 fps media clock starts at frame 24 of the original.
    assertTrue("The cut must not rewind to the hidden keyframe",
      distance(actual, frame(source, 800_000)) < distance(actual, frame(source, 0)))
  }

  @Test fun trimUsesAbsoluteSourceTimeAndTheProjectCadence() {
    val original = asset("samples/balcony-before.mp4")
    val shifted = File(directory, "shifted-60fps.mp4")
    makeAudibleSource(original, asset("music/daybreak.m4a"), shifted, 6_000_000, videoStartUs = 1_000_000, videoSpeed = 2)
    val metadata = LocalMedia.probe(shifted, true)
    assertEquals("Video begins one second after audio", 1_000_000.0, metadata.getValue("startUs"), 1_000.0)
    assertEquals("Three seconds of compressed 60 fps footage", 3_000_000.0, metadata.getValue("durationUs"), 20_000.0)
    val exported = export(reel("shifted-60fps"))
    verifyCadence(exported, 30)
    // A 1.5 s absolute trim minus the 1 s origin is 0.5 s into a clip retimed at twice the source speed.
    for (timeUs in listOf(200_000L, 600_000L)) {
      val expected = frame(original, 2 * (500_000 + timeUs))
      val wrongOrigin = frame(original, 2 * (1_500_000 + timeUs))
      val actual = frame(exported, timeUs)
      val error = distance(actual, expected)
      assertTrue("Wrong frame at $timeUs, expected error $error vs shifted ${distance(actual, wrongOrigin)}",
        error < 12 && error < distance(actual, wrongOrigin))
    }
  }

  @Test fun pausedSeeksStayOnTheDisplayedFrameUntilTheNextCut() {
    val cuts = reel("fractional-cuts", 270)
    val stills = ReelStill(context, cuts)
    val rendered = export(cuts)
    fun paused(time: Long) = runBlocking { stills.render(time) }
    val before = asset("samples/balcony-before.mp4")
    val after = asset("samples/balcony-after.mp4")
    val errors = mutableListOf<String>()
    // The last two samples preceding each cut must retain the outgoing shot. Source sample zero
    // from the incoming shot may first appear exactly on the cut, at output sample 2 or 105.
    for ((outputIndex, sourceIndex) in listOf(0 to 0, 1 to 1, 2 to 0, 103 to 101, 104 to 102, 105 to 0)) {
      val middle = outputIndex in 2 until 105
      val expected = frame(if (middle) after else before, (sourceIndex * 1_000_000.0 / 30).roundToLong())
      val otherShot = frame(if (middle) before else after, 0)
      val tick = (outputIndex * 1_000_000.0 / 30).roundToLong()
      for ((label, image) in listOf("export" to frame(rendered, tick), "paused" to paused(tick))) {
        val correct = distance(image, expected)
        val wrong = distance(image, otherShot)
        if (correct >= 18 || correct >= 0.5 * wrong) errors.add("$label frame $outputIndex: source $sourceIndex error $correct, other shot $wrong")
      }
    }
    assertTrue("Cut frame mismatches ${errors.joinToString()}", errors.isEmpty())
    for ((request, shown, next) in listOf(Triple(50_000L, 33_334L, 66_667L), Triple(3_490_000L, 3_466_667L, 3_500_000L))) {
      val expected = paused(shown)
      assertTrue("The cut following $shown must change the image", distance(expected, paused(next)) > 20)
      assertTrue("Paused $request should still display the frame at $shown", expected.sameAs(paused(request)))
      val output = frame(rendered, shown)
      val source = if (request < 66_667) frame(before, shown) else frame(after, shown - 66_667)
      val delta = distance(expected, output)
      // Compare with normally encoded moving footage in the same shot. Downsampling the detailed
      // planted balcony already yields roughly 12–14 RGB levels of error before the cut repair.
      val controlTime = if (request < 66_667) 0L else 3_300_000L
      val livePreview = paused(controlTime)
      val liveOutput = frame(rendered, controlTime)
      val liveDelta = distance(livePreview, liveOutput)
      val liveLumaDelta = abs(meanLuma(livePreview) - meanLuma(liveOutput))
      val lumaDelta = abs(meanLuma(expected) - meanLuma(output))
      if (InstrumentationRegistry.getArguments().getString("keepRenders") == "true") {
        for ((name, bitmap) in listOf("paused" to expected, "export" to output, "source" to source,
          "live-paused" to livePreview, "live-export" to liveOutput)) {
          File(directory, "$request-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
      }
      assertTrue("At $request us RGB $delta, live $liveDelta, luma $lumaDelta, live $liveLumaDelta, source error ${distance(output, source)}",
        delta < 18 && delta <= liveDelta + 3 && lumaDelta <= liveLumaDelta + 3)
    }
    // The source also has two distinct adjacent frames on continuous camera footage at these times.
    // Their PTS straddle a millisecond boundary in Media3's still-image extraction API.
    val moving = ReelStill(context, reel("before-after", 270))
    val (earlier, later) = runBlocking { moving.render(3_466_667) to moving.render(3_500_000) }
    assertTrue("Consecutive source frames at 3.466667 and 3.500000 s collapsed into one", !earlier.sameAs(later))
  }

  @Test fun twentyFourFpsFootageUsesTheSameSourceFrameOnEveryThirtyFpsPreviewAndExportTick() {
    val source = File(directory, "numbered.mp4")
    writeNumberedVideo(source)
    verifyCadence(source, 24, 24)
    val reel = reel("numbered-24fps", 270)
    val stills = ReelStill(context, reel)
    val rendered = export(reel)
    verifyCadence(rendered, 30)
    for (n in 0 until 24) {
      assertEquals("Physical fixture frame $n", n, sourceFrameNumber(frame(source, (n * 1_000_000.0 / 24).roundToLong())))
    }
    val expected = (0 until 30).map { (it * 24.0 / 30).roundToInt().coerceAtMost(23) }
    val previewFrames = mutableListOf<Int>()
    val exportFrames = mutableListOf<Int>()
    for (n in expected.indices) {
      val time = (n * 1_000_000.0 / 30).roundToLong()
      previewFrames.add(sourceFrameNumber(runBlocking { stills.render(time) }))
      exportFrames.add(sourceFrameNumber(frame(rendered, time)))
    }
    File(directory, "frame-numbers.txt").writeText("Source $expected\nExport $exportFrames\nPaused $previewFrames\n")
    assertEquals("Decoded source indices on the 30 fps export", expected, exportFrames)
    assertEquals("Decoded paused and exported indices on all 30 ticks", exportFrames, previewFrames)
  }

  @Test fun reorderedAvcPicturesKeepTheirPresentationOrderAfterAOneFrameTrim() {
    // AVFoundation H.264 High, 30 fps. The five bands encode the picture index, low bit first.
    val source = asset("numbered-b-frames.mp4")
    val packets = videoTimes(source, inDecodeOrder = true)
    assertTrue("Fixture needs reordered presentation times: $packets", packets.zipWithNext().any { (a, b) -> a > b })
    val plan = reel("numbered-trim-first", 270, mapOf("numbered.mp4" to source))
    assertTrue(LocalMedia.hasReorderedAvc(source, 33_333, 1_000_000))
    val mime = MediaFormat.MIMETYPE_VIDEO_AVC
    val available = MediaCodecSelector.DEFAULT.getDecoderInfos(mime, false, false).map { it.name }
    val eligible = reelDecoders.getDecoderInfos(mime, false, false).map { it.name }
    assertEquals("Keep healthy fallback order", available - "c2.goldfish.h264.decoder", eligible)
    assertEquals("Only affected players need a playback movie", "c2.goldfish.h264.decoder" !in available, plan.directPlayback)
    val first = runBlocking { ReelStill(context, plan).render(0) }
    assertEquals("First retained picture at the paused cut", 1, sourceFrameNumber(first))
    val playback = runBlocking { withContext(Dispatchers.Main) { PreviewMovies.prepare(context, source.path, plan) } }
    for (movie in listOf(export(plan), playback)) {
      verifyCadence(movie, 29)
      val pictures = videoTimes(movie).map { sourceFrameNumber(frame(movie, it)) }
      assertEquals("Pictures after trimming frame zero in ${movie.name}", (1 until 30).toList(), pictures)
    }
  }

  @Test fun directContainAndCoverShowTheAuthoredCanvasOnThePlaybackSurface() {
    val white = File(directory, "square-cropped.mp4").also { writeNumberedVideo(it, fixedNumber = 31) }
    val matte = Color.rgb(66, 96, 122)
    val whiteSample = frame(white, 200_000).getPixel(135, 240)
    val results = mutableListOf("fit,moment,source,red,green,blue")
    val mismatches = mutableListOf<String>()
    fun rgb(pixel: Int) = listOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel))
    for (fit in listOf("contain", "cover")) {
      val source = JSONObject(asset("two-dissolves.json").readText())
      val plan = source.getJSONObject("plan")
      val shot = plan.getJSONArray("layers").objects().first { it.getString("kind") == "video" }
      shot.put("fit", fit).put("endUs", 1_000_000)
      shot.getJSONObject("source").put("sourceStartUs", 0).put("sourceEndUs", 1_000_000)
      shot.getJSONObject("sourceSize").put("width", 160).put("height", 288)
      shot.getJSONObject("cropPx").put("x", 0).put("y", 64).put("width", 160).put("height", 160)
      plan.getJSONObject("canvas").put("background", "#42607A")
      plan.put("durationUs", 1_000_000).put("layers", org.json.JSONArray().put(shot))
        .put("transitions", org.json.JSONArray()).put("audio", org.json.JSONArray())
      source.getJSONObject("assets").put("slot:first", Uri.fromFile(white).toString())
      val reel = ReelComposition(context, source.toString(), 360)
      assertTrue("Single trimmed footage should use direct playback", reel.directPlayback)
      val paused = sampleSize(runBlocking { ReelStill(context, reel).render(200_000) })
      val movie = encode(reel, "direct-$fit.mp4")
      verifyCadence(movie, 30)
      val exported = frame(movie, 200_000)
      fun samples(image: Bitmap) = listOf(48, 240, 432).map { y -> image.getPixel(135, y) }
      val modes = mapOf("paused" to samples(paused), "playback" to directPreviewColors(reel), "export" to samples(exported))
      for ((mode, colors) in modes) for ((index, pixel) in colors.withIndex()) {
        val expected = if (fit == "contain" && index != 1) matte else whiteSample
        val named = listOf("top", "center", "bottom")[index]
        val actual = rgb(pixel)
        val target = rgb(expected)
        results.add("$fit,$named,$mode," + actual.joinToString(","))
        if (actual.indices.any { abs(actual[it] - target[it]) > 7 }) {
          mismatches.add("$fit $mode $named: $actual vs $target")
        }
      }
    }
    File(directory, "direct-framing.csv").writeText(results.joinToString("\n", postfix = "\n"))
    assertTrue(mismatches.joinToString(", "), mismatches.isEmpty())
  }

  @Test fun productionResolutionMaintainsColorAndTextureOnBothSidesOfCuts() {
    val full = reel("fractional-cuts")
    assertEquals(720, full.outputWidth)
    val preview = ReelStill(context, full)
    val rendered = export(full)
    verifyCadence(rendered, 120)
    val before = asset("samples/balcony-before.mp4")
    val after = asset("samples/balcony-after.mp4")
    val rows = mutableListOf("output_frame,source_frame,paused_source_rgb,export_source_rgb,paused_export_rgb,luma_bias,source_texture,paused_texture,export_texture")
    val failures = mutableListOf<String>()
    var liveRgb = 0.0
    var liveLuma = 0.0
    var liveTextureRatio = 0.0
    for (n in listOf(0, 1, 2, 99, 103, 104, 105)) {
      val middle = n in 2 until 105
      val sourceIndex = if (middle) n - 2 else if (n == 105) 0 else n
      val time = (n * 1_000_000.0 / 30).roundToLong()
      val source = frame(if (middle) after else before, (sourceIndex * 1_000_000.0 / 30).roundToLong())
      val other = frame(if (middle) before else after, 0)
      // All three arms use the same bilinear Android downsample from their 720 px images.
      val still = sampleSize(runBlocking { preview.render(time) })
      val output = frame(rendered, time)
      val rgb = distance(still, output)
      val luma = meanLuma(output) - meanLuma(still)
      val inputTexture = textureEnergy(source)
      val outputTexture = textureEnergy(output)
      val ratio = outputTexture / inputTexture
      rows.add(listOf(n, sourceIndex, distance(still, source), distance(output, source), rgb, luma,
        inputTexture, textureEnergy(still), outputTexture).joinToString(","))
      if (distance(output, source) >= distance(output, other) * 0.5) failures.add("wrong source at tick $n")
      // Frame 0 and the normally encoded moving frame 99 control the repaired ends for each shot.
      if (n == 0 || n == 99) {
        liveRgb = rgb
        liveLuma = luma
        liveTextureRatio = ratio
      } else if (n == 1 || n == 103 || n == 104) {
        if (rgb > liveRgb + 3 || abs(luma - liveLuma) > 3 || abs(ratio - liveTextureRatio) > 0.15) {
          failures.add("tick $n RGB $rgb vs $liveRgb, luma $luma vs $liveLuma, edge ratio $ratio vs $liveTextureRatio")
        }
      }
      if (InstrumentationRegistry.getArguments().getString("keepRenders") == "true" && n in listOf(99, 103, 104)) {
        for ((name, bitmap) in listOf("source" to source, "paused" to still, "export" to output)) {
          File(directory, "720p-$n-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
      }
    }
    File(directory, "720p-cut-values.csv").writeText(rows.joinToString("\n", postfix = "\n"))
    assertTrue("720p cut variation ${failures.joinToString()}", failures.isEmpty())
  }

  @Test fun quarterSpeedReorderedFootageRemainsVisibleThroughItsLastOutputTick() {
    val slow = reel("slow-tail", 270)
    val stills = ReelStill(context, slow)
    val rendered = export(slow)
    verifyCadence(rendered, 18)
    val before = asset("samples/balcony-before.mp4")
    val after = asset("samples/balcony-after.mp4")
    val errors = mutableListOf<String>()
    for (n in 0 until 18) {
      val outgoing = n < 12
      val time = (n * 1_000_000.0 / 30).roundToLong()
      val sourceIndex = if (outgoing) (n / 4.0).roundToInt().coerceAtMost(2) else n - 12
      val sourceTime = (sourceIndex * 1_000_000.0 / 30).roundToLong()
      val expected = frame(if (outgoing) before else after, sourceTime)
      val other = frame(if (outgoing) after else before, 0)
      val preview = runBlocking { stills.render(time) }
      val output = frame(rendered, time)
      val delta = distance(preview, output)
      if (delta >= 12) errors.add("tick $n paused/export RGB error $delta")
      for ((label, sample) in listOf("paused" to preview, "export" to output)) {
        val correct = distance(sample, expected)
        val wrong = distance(sample, other)
        if (correct >= 18 || correct >= 0.5 * wrong) errors.add("$label tick $n expected source $sourceIndex, error $correct, other $wrong")
      }
    }
    assertTrue("Quarter-speed cut mismatches ${errors.joinToString()}", errors.isEmpty())
  }

  @Test fun loopedVideoKeepsItsSelectedPicturesInPreviewPlaybackAndExport() {
    val source = File(directory, "numbered.mp4")
    writeNumberedVideo(source)
    val longSource = File(directory, "numbered-long.mp4")
    writeNumberedVideo(longSource, 72)
    val counters = listOf(source, longSource).associateWith { input ->
      val bands = if (input == longSource) 7 else 5
      videoTimes(input).associateWith { sourceFrameNumber(frame(input, it), bands) }
    }
    val failures = mutableListOf<String>()
    data class Loop(val length: Int, val start: Long, val end: Long, val rate: Double,
                    val fps: Int = 30, val layerStart: Long = 0)
    for ((length, start, end, rate, fps, layerStart) in listOf(Loop(45, 0, 366_667, .75),
      Loop(26, 100_000, 300_000, .25), Loop(31, 100_000, 300_000, .25),
      Loop(30, 120_000, 280_000, .75, 25, 40_000), Loop(151, 133_333, 2_633_333, 1.25))) {
      val input = if (length == 151) longSource else source
      val bands = if (input == longSource) 7 else 5
      val retained = counters.getValue(input).filterKeys { it in start until end }
      val plan = reel("shortened-video-loop-$length", 270, mapOf("numbered.mp4" to input))
      val preview = ReelStill(context, plan)
      val stills = File(context.cacheDir, "StackReelStills")
      val cached = stills.list()?.size ?: 0
      val started = SystemClock.elapsedRealtime()
      val built = plan.build()
      if (input == longSource) {
        val count = (stills.list()?.size ?: 0) - cached
        android.util.Log.i("GalleryRenderTest", "Prepared the long loop in ${SystemClock.elapsedRealtime() - started} ms using $count new boundary images")
      }
      val output = encode(built, "loop-$length.mp4")
      verifyCadence(output, length, fps)
      val proxy = if (input == longSource) {
        assertTrue("The multi-second clip streams its original media", built.sequences.any { sequence ->
          sequence.editedMediaItems.any { it.mediaItem.localConfiguration?.uri == Uri.fromFile(input) }
        })
        assertTrue("Loop playback uses the authored output clock", !plan.directPlayback)
        val movie = runBlocking { withContext(Dispatchers.Main) { PreviewMovies.prepare(context, input.path, plan) } }
        verifyCadence(movie, length, fps)
        movie.copyTo(File(directory, "loop-$length-playback.mp4"))
      } else null
      val rows = mutableListOf("tick,source,paused,exported" + if (proxy != null) ",playback" else "")
      for (tick in 0 until length) {
        val time = (tick * 1_000_000.0 / fps).roundToLong()
        val sourceTime = start + ((time - layerStart) * rate).roundToLong() % (end - start)
        val expected = if (time < layerStart) 0 else retained.getValue(retained.keys.minBy { abs(it - sourceTime) })
        val paused = sourceFrameNumber(runBlocking { preview.render(time) }, bands)
        val exported = sourceFrameNumber(frame(output, time), bands)
        val playback = proxy?.let { sourceFrameNumber(frame(it, time), bands) }
        rows.add("$tick,$expected,$paused,$exported" + (playback?.let { ",$it" } ?: ""))
        if (playback != null && playback != expected) failures.add("$length ticks, playback frame $tick: expected $expected, got $playback")
        if (paused != expected || exported != expected) failures.add("$length ticks, frame $tick: expected $expected, paused $paused, exported $exported")
      }
      File(directory, "loop-$length.csv").writeText(rows.joinToString("\n", postfix = "\n"))
    }
    assertTrue(failures.joinToString("\n"), failures.isEmpty())
  }

  @Test fun outgoingLoopWrapsUnderTheCrossfadeAtItsAuthoredOpacity() {
    val numbered = File(directory, "numbered.mp4").also { writeNumberedVideo(it) }
    val white = File(directory, "white.mp4").also { writeNumberedVideo(it, fixedNumber = 31) }
    val plan = reel("loop-dissolve", 270, mapOf("numbered.mp4" to numbered, "white.mp4" to white))
    val movie = encode(plan, "loop-dissolve.mp4")
    verifyCadence(movie, 39)
    val stills = ReelStill(context, plan)
    val pictures = videoTimes(numbered).filter { it in 100_000L until 300_000L }
      .associateWith { frame(numbered, it) }
    val incoming = frame(white, 0)
    fun red(image: Bitmap, band: Int) = Color.red(image.getPixel((2 * band + 1) * image.width / 10, image.height / 2))
    val differences = mutableListOf<String>()
    val samples = mutableListOf("tick,band,source,opacity,expected,paused,exported")
    for (tick in 19..34) {
      val time = (tick * 1_000_000.0 / 30).roundToLong()
      val wanted = 100_000L + (time * .25).roundToLong() % 200_000L
      val outgoing = pictures.getValue(pictures.keys.minBy { abs(it - wanted) })
      val opacity = ((time - 700_000) / 400_000.0).coerceIn(0.0, 1.0)
      val paused = runBlocking { stills.render(time) }
      val exported = frame(movie, time)
      for (band in 0 until 5) {
        val expected = (red(outgoing, band) * (1.0 - opacity) + red(incoming, band) * opacity).roundToInt()
        val previewValue = red(paused, band)
        val exportValue = red(exported, band)
        samples.add("$tick,$band,${sourceFrameNumber(outgoing)},$opacity,$expected,$previewValue,$exportValue")
        if (abs(previewValue - expected) > 12 || abs(exportValue - expected) > 12) {
          differences.add("tick $tick band $band expected $expected, paused $previewValue, export $exportValue")
        }
      }
    }
    File(directory, "loop-dissolve.csv").writeText(samples.joinToString("\n", postfix = "\n"))
    assertTrue(differences.joinToString("\n"), differences.isEmpty())
  }

  @Test fun retainingAPicturePreservesItsDecodedPixelsForOtherFrameReaders() {
    writeNumberedVideo(File(directory, "numbered.mp4"))
    val reel = reel("numbered-between-samples", 270)
    val shot = reel.videos.single()
    // Both trim boundaries sit between samples. The retained picture is source frame 11.
    val positionMs = 458L
    reel.frameExtractor(shot).use { inspector ->
      val shared = readFrameAt(positionMs, request = inspector::getFrame).bitmap
      val expected = shared.copy(Bitmap.Config.ARGB_8888, false)
      assertEquals(11, sourceFrameNumber(expected))
      val item = reel.build().sequences[1].editedMediaItems.single().mediaItem
      val retained = BitmapFactory.decodeFile(requireNotNull(item.localConfiguration?.uri?.path))
      assertTrue("The retained PNG must keep the original SDR samples", expected.sameAs(retained))
      assertTrue("An existing frame reader must still own a usable picture", !shared.isRecycled)
      assertTrue("Saving the PNG must leave every shared pixel intact", expected.sameAs(shared))
      val again = readFrameAt(positionMs, request = inspector::getFrame).bitmap
      assertTrue("A duplicate seek must still return the original picture", expected.sameAs(again))
    }
  }

  @Test fun oneTimelineFrameBetweenSourceSamplesUsesTheFrameVisibleAtTrimIn() {
    val source = File(directory, "numbered.mp4")
    writeNumberedVideo(source)
    assertEquals(11, sourceFrameNumber(frame(source, 458_333)))
    assertEquals(12, sourceFrameNumber(frame(source, 500_000)))
    val selection = reel("numbered-between-samples", 270)
    val output = export(selection)
    verifyCadence(output, 1)
    val exported = sourceFrameNumber(frame(output, 0))
    val paused = sourceFrameNumber(runBlocking { ReelStill(context, selection).render(0) })
    assertEquals("The selected 466,667–500,000 us interval ends before physical frame 12", 11, exported)
    assertEquals("Paused selection should match its one-frame export", exported, paused)
  }

  @Test fun halfSpeedFootageKeepsItsMovingFramesAndEmbeddedAudioCueInTime() {
    val video = File(directory, "counting.mp4")
    writeNumberedVideo(video)
    val cue = MediaItem.fromUri(Uri.fromFile(asset("speed-cue.wav")))
    val audio = EditedMediaItemSequence.withAudioFrom(listOf(EditedMediaItem.Builder(cue).setRemoveVideo(true).build()))
    val sound = encode(Composition.Builder(listOf(audio)).build(), "cue.m4a")
    val source = File(directory, "numbered.mp4")
    makeAudibleSource(video, sound, source, 1_000_000)
    val original = audioPeaks(source, 100_000L..200_000L, 380_000L..520_000L, 750_000L..900_000L)
    assertTrue("Original cue is audible only in the middle of its source: $original",
      original[0] < .02 && original[1] > .2 && original[2] < .02)

    val plan = reel("half-speed", 270)
    val stills = ReelStill(context, plan)
    val rendered = export(plan)
    verifyCadence(rendered, 60)
    val differences = mutableListOf<String>()
    for (tick in 0 until 60) {
      val time = (tick * 1_000_000.0 / 30).roundToLong()
      val expected = (tick * 24.0 / 60).roundToInt().coerceAtMost(23)
      val paused = sourceFrameNumber(runBlocking { stills.render(time) })
      val exported = sourceFrameNumber(frame(rendered, time))
      if (paused != expected || exported != expected) {
        differences.add("tick $tick expected $expected, paused $paused, exported $exported")
      }
    }
    val levels = audioPeaks(rendered, 350_000L..480_000L, 760_000L..1_030_000L, 1_400_000L..1_650_000L)
    assertTrue("Source cue at 0.3–0.6 s should play at 0.6–1.2 s at half speed: $levels",
      levels[0] < .02 && levels[1] > .2 && levels[2] < .02)
    assertTrue("Half-speed source identities disagree: ${differences.joinToString()}", differences.isEmpty())

    val faded = encode(reel("half-speed-fade", 270), "faded.mp4")
    val windows = arrayOf(740_000L..810_000L, 1_000_000L..1_070_000L)
    val baseline = audioPeaks(rendered, *windows)
    val ramped = audioPeaks(faded, *windows)
    val ratios = ramped.zip(baseline) { withFade, withoutFade -> withFade / withoutFade }
    assertTrue("A 1.6 s gain ramp should reach half volume near 0.8 s and two thirds at 1.07 s: $ratios",
      ratios[0] in .44..0.56 && ratios[1] in .59..0.73)
  }

  @Test fun changingTrimInSelectsTheCorrectSourceInBothPreviewCacheOrders() {
    val first = File(directory, "numbered.mp4")
    writeNumberedVideo(first)
    val second = first.copyTo(File(directory, "same-footage-at-another-path.mp4"))
    assertEquals(2, sourceFrameNumber(frame(first, 83_333)))
    assertEquals(3, sourceFrameNumber(frame(first, 125_000)))
    val full = encode(reel("numbered-24fps", 270), "full.mp4")
    val trimmed = encode(reel("numbered-from-100ms", 270), "trimmed.mp4")
    assertEquals(2, sourceFrameNumber(frame(full, 100_000)))
    assertEquals(3, sourceFrameNumber(frame(trimmed, 0)))

    fun read(source: File, trimmedFirst: Boolean): List<Int> {
      val input = mapOf("numbered.mp4" to source)
      val fullStill = ReelStill(context, reel("numbered-24fps", 270, input))
      val trimStill = ReelStill(context, reel("numbered-from-100ms", 270, input))
      return runBlocking {
        if (trimmedFirst) listOf(sourceFrameNumber(trimStill.render(0)), sourceFrameNumber(fullStill.render(100_000)))
        else listOf(sourceFrameNumber(fullStill.render(100_000)), sourceFrameNumber(trimStill.render(0)))
      }
    }
    val fullFirst = read(first, false)
    val trimFirst = read(second, true)
    assertEquals("Full then trimmed", listOf(2, 3), fullFirst)
    assertEquals("Trimmed then full", listOf(3, 2), trimFirst)
  }

  @Test fun offGridQuarterSpeedTrimKeepsItsOriginalFrameClockThroughTheNextCut() {
    val numbered = File(directory, "numbered.mp4")
    writeNumberedVideo(numbered)
    val plan = reel("off-grid-speed", 270)
    val stills = ReelStill(context, plan)
    val rendered = export(plan)
    verifyCadence(rendered, 54)
    val retained = videoTimes(numbered).filter { it in 100_000L until 500_000L }
      .associateWith { sourceFrameNumber(frame(numbered, it)) }
    assertEquals((3..11).toList(), retained.values.toList())
    val rows = mutableListOf("tick,output_us,source_us,retained_pts,original_id,paused_id,export_id")
    val mismatches = mutableListOf<Int>()
    for (tick in 0 until 48) {
      val time = (tick * 1_000_000.0 / 30).roundToLong()
      val target = 100_000 + (time * 0.25).roundToLong()
      // The keys are sorted, so exactly equidistant retained samples choose the earlier picture.
      val chosen = retained.keys.minBy { abs(it - target) }
      val original = retained.getValue(chosen)
      val paused = sourceFrameNumber(runBlocking { stills.render(time) })
      val produced = sourceFrameNumber(frame(rendered, time))
      rows.add("$tick,$time,$target,$chosen,$original,$paused,$produced")
      if (tick == 5) assertEquals(3, original)
      if (original != paused || original != produced) mismatches.add(tick)
    }
    File(directory, "off-grid-counters.csv").writeText(rows.joinToString("\n", postfix = "\n"))
    val after = asset("samples/balcony-after.mp4")
    for (tick in 48 until 54) {
      val time = (tick * 1_000_000.0 / 30).roundToLong()
      val reference = frame(after, time - 1_600_000)
      assertTrue("Footage after the cut at tick $tick", distance(frame(rendered, time), reference) < 18)
      assertTrue("Paused shot after the cut at tick $tick", distance(runBlocking { stills.render(time) }, reference) < 18)
    }
    assertTrue("Off-grid counters differ at $mismatches; actual source, paused and exported rows: $rows", mismatches.isEmpty())
  }

  @Test fun pausedPreviewCanLeaveAMissingShotAndShowHealthyFootageAgain() {
    val stills = ReelStill(context, reel("fractional-cuts", 270))
    fun paused(time: Long) = runBlocking { stills.render(time) }
    val first = paused(0)
    val after = File(directory, "balcony-after.mp4")
    val backup = File(directory, "after-restorable.mp4")
    check(after.renameTo(backup))
    val failure = assertThrows(IllegalArgumentException::class.java) { paused(1_000_000) }
    assertTrue(failure.message.orEmpty().contains("missing", ignoreCase = true))
    assertTrue("The opening shot should remain available after the failed seek", first.sameAs(paused(0)))
    check(backup.renameTo(after))
    assertTrue("The restored second shot must decode its own footage", distance(first, paused(1_000_000)) > 20)
  }

  @Test fun shortOutgoingClipHoldsThroughTheDissolve() {
    val outgoing = encode(reel("short-before-source"), "short-before.mp4")
    verifyCadence(outgoing, 105)
    val rendered = export(reel("held-dissolve"))
    verifyCadence(rendered, 240)
    val stills = ReelStill(context, reel("held-dissolve", 270))
    fun paused(time: Long) = runBlocking { stills.render(time) }

    val held = frame(outgoing, 3_466_667)
    val after = asset("samples/balcony-after.mp4")
    for (time in listOf(3_600_000L, 3_700_000L)) {
      val incoming = frame(after, time - 2_500_000)
      val separation = distance(held, incoming)
      val fraction = (time - 3_500_000) / 300_000.0
      val picture = frame(rendered, time)
      val preview = paused(time)
      assertTrue("Fixture sources must differ at $time", separation > 20)
      for (image in listOf(picture, preview)) {
        val fromHeld = distance(image, held)
        val fromIncoming = distance(image, incoming)
        assertTrue("Missing a dissolve input at $time: held $fromHeld, incoming $fromIncoming, separation $separation",
          fromHeld > separation * fraction * .55 && fromIncoming > separation * (1 - fraction) * .55 &&
            fromHeld + fromIncoming < separation + 14)
      }
      assertTrue("Paused dissolve differs from the exported frame at $time", distance(preview, picture) < 12)
    }
  }

  private fun tone(name: String): File {
    val media = MediaItem.fromUri(Uri.fromFile(asset("$name.wav")))
    val item = EditedMediaItem.Builder(media).setRemoveVideo(true).build()
    val audio = EditedMediaItemSequence.withAudioFrom(listOf(item))
    return encode(Composition.Builder(listOf(audio)).build(), "$name.m4a")
  }

  @Test fun aacPaddingDoesNotTurnTheEditedEndpointIntoATrim() {
    val sound = tone("first")
    val end = requireNotNull(mp4TrackDurationUs(sound, C.TRACK_TYPE_AUDIO))
    // Some platform extractors count extra AAC packets beyond the MP4 edit.
    val padded = 0L until (end + 2 * 1_024_000_000L / 44_100)
    assertTrue(includesAudioEnd(sound, padded, end))
    assertTrue(!includesAudioEnd(sound, padded, end - 1))
    assertTrue(!includesAudioEnd(sound, 1L..padded.last, end))
  }

  @Test fun clipAudioKeepsItsLastAacPacketsWithoutExtendingRealTrims() {
    val source = File(directory, "audible.mp4")
    val sound = tone("first")
    makeAudibleSource(asset("samples/balcony-before.mp4"), sound, source, 5_000_000)
    fun audioEnd(reel: ReelComposition, file: File = source): Long {
      val audio = reel.build().sequences.single { C.TRACK_TYPE_AUDIO in it.trackTypes }
      val item = audio.editedMediaItems.single { it.mediaItem.localConfiguration?.uri == Uri.fromFile(file) }
      return item.mediaItem.clippingConfiguration.endPositionUs
    }
    fun trackEnd(file: File) = LocalMedia.probe(file, false).let {
      it.getValue("startUs").toLong() + it.getValue("durationUs").toLong()
    }
    val end = trackEnd(source)
    // Neither a silent video tail nor a real trim should extend the audio item.
    assertEquals(end, audioEnd(reel("gapped-source", 270, mapOf("clip" to source))))
    assertEquals(1_000_000L, audioEnd(reel("half-speed", 270, mapOf("numbered.mp4" to source))))
    // A trim exactly at the sound's endpoint still has video after it.
    val edited = JSONObject(asset("gapped-source.json").readText())
    edited.getJSONObject("assets").put("clip", Uri.fromFile(source).toString())
    val entry = edited.getJSONObject("plan").getJSONArray("audio").getJSONObject(0)
    entry.put("endUs", end)
    entry.getJSONObject("source").put("sourceEndUs", end)
    assertEquals(end, audioEnd(ReelComposition(context, edited.toString(), 270)))
    // A complete AAC file needs its final padded packets even after the nominal duration.
    edited.getJSONObject("assets").put("audio", Uri.fromFile(sound).toString())
    val duration = trackEnd(sound)
    entry.put("endUs", duration)
    entry.getJSONObject("source").put("assetUri", "audio").put("sourceEndUs", duration)
    assertEquals(C.TIME_END_OF_SOURCE, audioEnd(ReelComposition(context, edited.toString(), 270), sound))
  }

  @Test fun silentFootageIsAllowedButDamagedEmbeddedAudioStopsComposition() {
    val video = File(directory, "silent.mp4")
    writeNumberedVideo(video, frameCount = 48)
    fun plan(file: File) = reel("half-speed", 270, mapOf("numbered.mp4" to file))
    assertTrue(plan(video).directPlayback)
    assertTrue(plan(video).build().sequences.none { C.TRACK_TYPE_AUDIO in it.trackTypes })
    val damaged = File(directory, "incomplete.mp4")
    makeAudibleSource(video, tone("first"), damaged, 2_000_000)
    assertTrue("Retimed audio needs the rendered playback clock", !plan(damaged).directPlayback)
    // A later media fragment is truncated, while the first audio and video samples remain readable.
    damaged.appendBytes(byteArrayOf(0, 0, 1, 0) + "mdat".toByteArray())
    assertThrows(IncompleteMediaException::class.java) { LocalMedia.probe(damaged, false) }
    assertThrows(IncompleteMediaException::class.java) { plan(damaged).build() }
  }

  @Test fun aRepeatedSlowShotAfterASlideEndsOnItsLastSourcePicture() {
    val source = File(directory, "numbered.mp4")
    writeNumberedVideo(source, frameCount = 120, fps = 30)
    val output = export(reel("repeated-slide", 270))
    verifyCadence(output, 288)
    // At half speed the intermediate tick can pick either neighbour. It must never jump back.
    var previous = -1
    for (tick in 280 until 288) {
      val actual = sourceFrameNumber(frame(output, (tick * 1_000_000.0 / 30).roundToLong()), 7)
      val local = tick - 48
      val last = minOf(119, (local + 1) / 2)
      assertTrue("Frame $tick after $previous showed source $actual", actual >= previous && actual in (local / 2)..last)
      previous = actual
    }
  }

  private fun audible(name: String, color: String, sound: String): File {
    val video = colorSource(color, "$name-video.mp4", 2_000)
    val source = File(directory, "$name.mp4")
    makeAudibleSource(video, tone(sound), source, 2_000_000)
    return source
  }

  @Test fun doubleSpeedPreservesBothStereoPitches() {
    val source = File(directory, "numbered.mp4")
    val video = colorSource("#555555", "picture.mp4", 4_000)
    makeAudibleSource(video, tone("stereo-pitch"), source, 4_000_000)
    val output = export(reel("double-speed", 360))
    verifyCadence(output, 60)
    // A 500 ms window exposes drift that a short peak or level check would miss.
    val tones = intArrayOf(440, 680)
    val channels = readAudioChannels(output, tones, 150_000L until 650_000L,
      750_000L until 1_250_000L, 1_350_000L until 1_850_000L)
    assertEquals(2, channels.size)
    for ((channel, windows) in channels.withIndex()) {
      for ((index, reading) in windows.withIndex()) {
        val label = "Channel $channel, window $index"
        assertTrue("$label incomplete", reading.durationUs >= 490_000)
        assertEquals("$label original pitch", .20, reading.amplitude(tones[channel]), .035)
        assertEquals("$label crosstalk", 0.0, reading.amplitude(tones[1 - channel]), .01)
      }
    }
  }

  @Test fun doubleSpeedKeepsCloselySpacedStereoTonesAndShortBursts() {
    val source = File(directory, "numbered.mp4")
    val video = colorSource("#555555", "picture.mp4", 4_000)
    makeAudibleSource(video, tone("stereo-adjacent"), source, 4_000_000)
    val output = export(reel("double-speed", 360))
    verifyCadence(output, 60)

    // Six complete beat periods separate the two pitches. Allow AAC timing variation
    // around the isolated cues, which land at 1.202 s and 1.6 s after retiming.
    val tones = intArrayOf(1000, 1010)
    val channels = readAudioChannels(output, tones, 100_000L until 700_000L,
      1_162_000L until 1_242_000L, 1_350_000L until 1_450_000L, 1_560_000L until 1_640_000L)
    assertEquals(2, channels.size)
    for ((channel, windows) in channels.withIndex()) {
      val (sustained, left, quiet, right) = windows
      val label = "Channel $channel"
      assertTrue("$label incomplete tone", sustained.durationUs >= 590_000L)
      assertEquals("$label original pitch", .20, sustained.amplitude(tones[channel]), .04)
      assertEquals("$label crosstalk", 0.0, sustained.amplitude(tones[1 - channel]), .015)
      assertTrue("$label incomplete cue windows", windows.drop(1).all { it.durationUs >= 70_000L })
      val cue = if (channel == 0) left else right
      val other = if (channel == 0) right else left
      assertTrue("$label missing short cue, peak ${cue.peak}", cue.peak > .25)
      // A single surviving spike can have a high peak but lose the tone.
      // Check the coherent amplitude of each burst over the 80 ms window.
      val expected = .65 * (if (channel == 0) 4 else 8) / 80
      assertEquals("$label short cue pitch", expected, cue.amplitude(tones[channel]), expected * .35)
      assertTrue("$label leaked opposite cue, peak ${other.peak}", other.peak < .04)
      assertTrue("$label expected silence between cues, peak ${quiet.peak}", quiet.peak < .02)
    }
  }

  @Test fun doubleSpeedKeepsShortCuesOverContinuousStereoTones() {
    val source = File(directory, "numbered.mp4")
    val video = colorSource("#555555", "picture.mp4", 4_000)
    makeAudibleSource(video, tone("stereo-layered"), source, 4_000_000)
    val output = export(reel("double-speed", 360))
    verifyCadence(output, 60)

    // Cues at 0.643 s, 1.643 s, ... move to 0.3215 s, 0.8215 s, ... at 2×.
    val tones = intArrayOf(440, 680, 3000)
    val windows = List(4) { index ->
      val center = 321_500L + index * 500_000L
      center - 50_000 until center + 50_000
    }
    val channels = readAudioChannels(output, tones, *windows.toTypedArray())
    assertEquals(2, channels.size)
    for ((channel, readings) in channels.withIndex()) {
      for ((index, reading) in readings.withIndex()) {
        val label = "Channel $channel, cue $index"
        assertTrue("$label incomplete", reading.durationUs >= 95_000L)
        assertEquals("$label background pitch", .045, reading.amplitude(tones[channel]), .015)
        if (index % 2 == channel) {
          assertTrue("$label missing cue, peak ${reading.peak}", reading.peak > .35)
          // The tapered cue averages 2/π of its peak over 4 or 8 ms in a 100 ms window.
          val expected = .75 * (2 / Math.PI) * (if (channel == 0) 4 else 8) / 100
          assertEquals("$label cue retention", expected, reading.amplitude(3000), expected * .45)
        } else {
          assertTrue("$label leaked opposite cue, peak ${reading.peak}", reading.peak < .12)
        }
      }
    }
  }

  @Test fun stereoSurvivesCutsBetweenMonoClips() {
    val mono = audible("mono", "#333333", "first")
    val stereo = audible("stereo", "#DDDDDD", "stereo")
    val inputs = mapOf("balcony-before.mp4" to mono, "balcony-after.mp4" to stereo)
    for ((id, width) in listOf("mixed-cuts" to 270, "trimmed-mixed-cuts" to 720)) {
      val output = encode(reel(id, width, inputs), "$id.mp4")
      verifyCadence(output, 90)
      for (tick in listOf(0, 1, 29, 30, 59, 60, 89)) {
        val image = frame(output, tick * 1_000_000L / 30)
        assertEquals("$id picture at frame $tick", if (tick in 30..59) 221.0 else 51.0, meanLuma(image), 12.0)
      }
      val levels = readAudioChannels(output, intArrayOf(440, 600, 900),
        400_000L until 600_000L, 1_400_000L until 1_600_000L, 2_400_000L until 2_600_000L)
      assertEquals("$id stereo AAC even when the first clip is mono", 2, levels.size)
      for ((channel, readings) in levels.withIndex()) {
        val label = "$id channel $channel"
        assertTrue("$label audio windows: ${readings.map { it.durationUs }}", readings.all { it.durationUs >= 190_000L })
        assertEquals("$label opening mono", .40, readings.first().amplitude(440), .04)
        assertEquals("$label stereo", .18, readings[1].amplitude(if (channel == 0) 600 else 900), .03)
        assertEquals("$label crosstalk", 0.0, readings[1].amplitude(if (channel == 0) 900 else 600), .01)
        assertEquals("$label closing mono", .40, readings.last().amplitude(440), .04)
      }
    }
  }

  @Test fun stereoFadesOnBothChannelsOverMonoMusic() {
    val inputs = mapOf("dark.mp4" to audible("dark", "#333333", "first"),
      "light.mp4" to audible("light", "#DDDDDD", "stereo"))
    val output = export(reel("audible-slides", 720, inputs))
    verifyCadence(output, 102)
    // Half-speed stereo fades in over a 2x mono clip, out to mute, then back in on a reused lane.
    val centers = listOf(500_000L, 800_000L, 1_100_000L, 1_400_000L, 1_700_000L, 2_000_000L, 2_300_000L,
      2_600_000L, 3_350_000L)
    val windows = centers.map { it - 50_000 until it + 50_000 }.toTypedArray()
    val levels = readAudioChannels(output, intArrayOf(110, 440, 600, 900), *windows)
    assertEquals("Stereo AAC over mono music", 2, levels.size)
    val stereo = listOf(0.0, .09, .18, .09, 0.0, .09, .18, .09, 0.0)
    val mono = listOf(.20, .10, 0.0, 0.0, 0.0, 0.0, 0.0, .10, .20)
    for ((channel, readings) in levels.withIndex()) {
      for ((i, reading) in readings.withIndex()) {
        val label = "Channel $channel at ${centers[i]} us"
        assertTrue("$label only ${reading.durationUs} us of audio", reading.durationUs >= 90_000L)
        assertEquals("$label music", .02, reading.amplitude(110), .009)
        assertEquals("$label mono", mono[i], reading.amplitude(440), .035)
        assertEquals("$label stereo", stereo[i], reading.amplitude(if (channel == 0) 600 else 900), .035)
        assertEquals("$label crosstalk", 0.0, reading.amplitude(if (channel == 0) 900 else 600), .01)
      }
    }
  }

  @Test fun slidesMoveInAllFourDirectionsAndCrossfadeRetimedClipAudioOverMusic() {
    val inputs = mapOf("dark.mp4" to audible("dark", "#333333", "first"),
      "light.mp4" to audible("light", "#DDDDDD", "second"))
    val plan = reel("audible-slides", 360, inputs)
    val output = export(plan)
    verifyCadence(output, 102)
    val stills = ReelStill(context, plan)
    val directions = listOf("left", "right", "up", "down")
    for ((index, direction) in directions.withIndex()) {
      // Sample the middle of each twelfth of the canvas along the axis of travel.
      fun checkSlide(image: Bitmap, offset: Int, label: String) {
        val horizontal = direction == "left" || direction == "right"
        val size = if (horizontal) image.width else image.height
        fun red(at: Int) = Color.red(if (horizontal) image.getPixel(at, image.height / 2)
          else image.getPixel(image.width / 2, at))
        assertTrue("$label $direction has a black gap at offset $offset", (0 until size).all { red(it) > 20 })
        for (band in 0 until 12) {
          val position = if (direction == "left" || direction == "up") 11 - band else band
          val light = if (index % 2 == 0) band < offset else band >= offset
          assertEquals("$label $direction at offset $offset, band $band", if (light) 221.0 else 51.0,
            red((2 * position + 1) * size / 24).toDouble(), 20.0)
        }
      }
      LocalMedia.frames(output) { reader ->
        for (offset in 0..12) {
          val time = ((18 * (index + 1) + offset) * 1_000_000.0 / 30).roundToLong()
          val image = requireNotNull(reader.getFrameAtTime(time, MediaMetadataRetriever.OPTION_CLOSEST))
          checkSlide(image, offset, "Export")
          image.recycle()
          if (offset % 6 == 0) checkSlide(runBlocking { stills.render(time) }, offset, "Preview")
        }
      }
    }

    // The 440 Hz clips are at half volume, the 880 Hz clips at full volume and the middle clip muted.
    // Center 100 ms windows on the solo shots and each quarter of every 400 ms crossfade.
    val centers = (0..4).flatMap { shot ->
      val solo = shot * 600_000L + 500_000
      if (shot == 4) listOf(solo) else listOf(solo, solo + 200_000, solo + 300_000, solo + 400_000)
    }
    val windows = centers.map { it - 50_000 until it + 50_000 }.toTypedArray()
    val levels = readAudio(output, intArrayOf(110, 440, 880), *windows)
    val shotLevels = listOf(.20, .18, 0.0, .18, .20)
    for ((i, reading) in levels.withIndex()) {
      val shot = i / 4
      val incoming = (i % 4) / 4.0
      val out = if (shot % 2 == 0) 440 else 880
      val label = "At ${centers[i]} us"
      assertEquals("$label background", .02, reading.amplitude(110), .009)
      assertEquals("$label outgoing", (1 - incoming) * shotLevels[shot], reading.amplitude(out), .035)
      assertEquals("$label incoming", incoming * (shotLevels.getOrNull(shot + 1) ?: 0.0),
        reading.amplitude(if (out == 440) 880 else 440), .035)
    }
    val edges = readAudio(output, intArrayOf(440), 40_000L..140_000L, 3_300_000L..3_399_999L)
    for (edge in edges) assertEquals("First and last clip pitch and gain", .20, edge.amplitude(440), .035)
  }

  @Test fun shortEmbeddedAudioKeepsItsPlacementAcrossTheNextShotAndMusic() {
    val first = File(directory, "gapped.mp4")
    val firstVideo = encode(reel("gapped-source"), "first-video.mp4")
    makeAudibleSource(firstVideo, tone("first"), first, 5_000_000, audioStartUs = 1_000_000)
    verifyCadence(first, 150)
    val next = File(directory, "tone.mp4")
    val nextVideo = encode(reel("tone-source"), "next-video.mp4")
    makeAudibleSource(nextVideo, tone("second"), next, 3_000_000)
    verifyCadence(next, 90)
    val audio = LocalMedia.probe(first, false)
    assertEquals(1_000_000.0, audio.getValue("startUs"), 50_000.0)
    assertEquals(2_000_000.0, audio.getValue("durationUs"), 90_000.0)
    val rendered = export(reel("gapped-audio"))
    verifyCadence(rendered, 240)
    val levels = readAudio(rendered, intArrayOf(110, 440, 880), 250_000L..750_000L, 1_300_000L..2_700_000L,
      3_400_000L..4_700_000L, 5_300_000L..7_700_000L)
    for ((i, reading) in levels.withIndex()) {
      val music = reading.amplitude(110)
      val firstTone = reading.amplitude(440)
      val nextTone = reading.amplitude(880)
      assertTrue("Window $i amplitudes: music $music, first shot $firstTone, next shot $nextTone",
        music in 0.025..0.055 &&
          firstTone in (if (i == 1) 0.32..0.46 else 0.0..0.01) &&
          nextTone in (if (i == 3) 0.13..0.22 else 0.0..0.01))
    }
  }
}
