package com.stackreel.engine

import android.net.Uri
import androidx.media3.common.MediaItem
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.inspector.FrameExtractor
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameReadPictureTest {
  @Test fun retryDecodesTheSameNumberedSourcePictureAsAnUninterruptedRead() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val file = File.createTempFile("numbered-frame-", ".mp4", context.cacheDir)
    try {
      writeNumberedVideo(file)
      val media = MediaItem.fromUri(Uri.fromFile(file))
      FrameExtractor.Builder(context, media).setSeekParameters(SeekParameters.EXACT).build().use { extractor ->
        val selectedMs = LocalMedia.videoFrame(file, 291_667L, 0, 1_000_000L) / 1000
        val expected = extractor.getFrame(selectedMs).get().bitmap
        assertEquals(7, sourceFrameNumber(expected))
        extractor.getFrame(0).get()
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
