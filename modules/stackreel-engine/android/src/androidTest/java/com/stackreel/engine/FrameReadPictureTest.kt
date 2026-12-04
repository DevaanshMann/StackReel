package com.stackreel.engine

import android.net.Uri
import androidx.media3.common.GlObjectsProvider
import androidx.media3.common.GlTextureInfo
import androidx.media3.common.MediaItem
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.effect.GlEffect
import androidx.media3.effect.PassthroughShaderProgram
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.inspector.frame.FrameExtractor
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameReadPictureTest {
  @Test fun aRealProcessingErrorLeavesTheNextNumberedReadUsableInTheSameProcess() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val file = File.createTempFile("frame-error-", ".mp4", context.cacheDir)
    try {
      writeNumberedVideo(file)
      val media = MediaItem.fromUri(Uri.fromFile(file))
      val badEffect = GlEffect { _, _ ->
        object : PassthroughShaderProgram() {
          override fun queueInputFrame(provider: GlObjectsProvider, texture: GlTextureInfo, timeUs: Long) {
            onError(VideoFrameProcessingException("Frame effect failed"))
          }
        }
      }
      FrameExtractor.Builder(context, media).setEffects(listOf(badEffect)).build().use { faulty ->
        val error = assertThrows(ExecutionException::class.java) {
          readFrameAt<FrameExtractor.Frame>(0, request = faulty::getFrame)
        }
        assertTrue(generateSequence(error.cause) { it.cause }.any { it is VideoFrameProcessingException })
      }
      FrameExtractor.Builder(context, media).setSeekParameters(SeekParameters.EXACT).build().use { healthy ->
        val sample = LocalMedia.videoFrame(file, 291_667L, 0, 1_000_000L)
        val picture = readFrameAt(sample / 1000, request = healthy::getFrame).bitmap
        assertEquals(7, sourceFrameNumber(picture))
      }
    } finally { file.delete() }
  }

  @Test fun retryDecodesTheSameNumberedSourcePictureAsAnUninterruptedRead() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val file = File.createTempFile("numbered-frame-", ".mp4", context.cacheDir)
    try {
      writeNumberedVideo(file)
      val media = MediaItem.fromUri(Uri.fromFile(file))
      FrameExtractor.Builder(context, media).setSeekParameters(SeekParameters.EXACT).build().use { extractor ->
        val selectedMs = LocalMedia.videoFrame(file, 291_667L, 0, 1_000_000L) / 1000
        val expected = extractor.getFrame(selectedMs).get(20, TimeUnit.SECONDS).bitmap
        assertEquals(7, sourceFrameNumber(expected))
        extractor.getFrame(0).get(20, TimeUnit.SECONDS)
        val times = mutableListOf<Long>()
        val actual = readFrameAt(selectedMs) { time ->
          times.add(time)
          if (times.size == 1) FutureTask<FrameExtractor.Frame> {
            throw VideoFrameProcessingException(TimeoutException())
          }.apply { run() } else extractor.getFrame(time)
        }.bitmap
        assertEquals(listOf(selectedMs, selectedMs), times)
        assertEquals(7, sourceFrameNumber(actual))
        assertTrue("The recovered picture must retain every decoded pixel", expected.sameAs(actual))
      }
    } finally { file.delete() }
  }
}
