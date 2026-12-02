package com.stackreel.engine

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.media3.common.MimeTypes
import androidx.media3.transformer.Composition
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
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
      android.util.Log.i("GalleryRenderTest", "Retained test videos and sources in ${directory.path}")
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

  private fun reel(id: String): ReelComposition {
    val source = JSONObject(asset("$id.json").readText())
    val bindings = source.getJSONObject("assets")
    for (key in bindings.keys().asSequence().toList()) {
      val name = bindings.getString(key)
      val input = when (key) {
        "slot:item1", "slot:before" -> File(directory, "audible-$name").also {
          makeAudibleSource(asset("samples/$name"), asset("music/daybreak.m4a"), it,
            if (key == "slot:item1") 4_000_000 else 6_000_000)
        }
        "slot:music" -> asset(name)
        "clip" -> File(directory, name)
        else -> asset("samples/$name")
      }
      bindings.put(key, Uri.fromFile(input).toString())
    }
    return ReelComposition(context, source.toString())
  }

  private fun export(reel: ReelComposition): File {
    val composition = reel.build()
    val target = File(directory, "render.mp4")
    val done = CountDownLatch(1)
    var failure: Exception? = null
    lateinit var encoder: Transformer
    instrumentation.runOnMainSync {
      encoder = Transformer.Builder(context)
        .setVideoMimeType(MimeTypes.VIDEO_H264)
        .setAudioMimeType(MimeTypes.AUDIO_AAC)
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
      throw AssertionError("Timed out rendering the ${reel.durationUs}-microsecond gallery reel")
    }
    failure?.let { throw AssertionError("Gallery export failed", it) }
    return target
  }

  private fun frame(file: File, timeUs: Long): Bitmap = LocalMedia.frames(file) {
    val original = requireNotNull(it.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST))
    Bitmap.createScaledBitmap(original, 270, 480, true).also { result ->
      if (result !== original) original.recycle()
    }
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

  private fun white(bitmap: Bitmap, x: Int, y: Int): Boolean {
    val c = bitmap.getPixel(x, y)
    return Color.alpha(c) > 200 && minOf(Color.red(c), Color.green(c), Color.blue(c)) > 205
  }

  private fun verifyCadence(file: File, frameCount: Int) {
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
      assertEquals("Expected every frame on the 30 fps timeline", frameCount, times.size)
      for ((index, time) in times.sorted().withIndex()) {
        assertTrue("Unexpected PTS $time for frame $index", abs(time - index * 1_000_000L / 30) < 1_000)
      }
    } finally {
      extractor.release()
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

    // At 3.6333 s the 300 ms dissolve has substantial contributions from both moving shots.
    val mid = frame(output, 3_633_333)
    val outgoing = frame(before, 3_633_333)
    val incoming = frame(after, 1_133_333)
    val separation = distance(outgoing, incoming)
    assertTrue("Fixture shots must be distinguishable", separation > 10)
    assertTrue("Missing outgoing footage in dissolve", distance(mid, incoming) > separation * .16)
    assertTrue("Missing incoming footage in dissolve", distance(mid, outgoing) > separation * .16)
    val fromIncoming = distance(mid, incoming)
    val fromOutgoing = distance(mid, outgoing)
    assertTrue("Dissolve distances outgoing=$fromOutgoing incoming=$fromIncoming sources=$separation",
      fromIncoming + fromOutgoing < separation + 14)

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
      beforeTone < .002 && tone in .11.. .17 && afterTone < .002)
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
    val winnerFile = asset("samples/balcony-before.mp4")
    val retainedTime = LocalMedia.lastVideoFrameBefore(winnerFile, 4_000_000)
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
}
