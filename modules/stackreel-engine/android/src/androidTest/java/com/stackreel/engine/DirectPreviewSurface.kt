package com.stackreel.engine

import android.graphics.Color
import android.graphics.PixelFormat
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.Size
import androidx.media3.transformer.CompositionPlayer
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Sample the same output surface that the mobile editor attaches during direct playback. */
internal fun directPreviewColors(plan: ReelComposition): List<Int> {
  val instrumentation = InstrumentationRegistry.getInstrumentation()
  val width = plan.outputWidth
  val height = plan.outputHeight
  val frames = HandlerThread("direct-preview-surface").apply { start() }
  val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)
  val ready = CountDownLatch(1)
  val observed = AtomicReference<List<Int>>()
  val error = AtomicReference<PlaybackException>()
  var player: CompositionPlayer? = null
  try {
    reader.setOnImageAvailableListener({ input ->
      input.acquireLatestImage()?.use { image ->
        val plane = image.planes.single()
        val colors = listOf(height / 10, height / 2, height * 9 / 10).map { y ->
          val offset = y * plane.rowStride + (width / 2) * plane.pixelStride
          val pixels = plane.buffer
          Color.rgb(pixels.get(offset).toInt() and 255, pixels.get(offset + 1).toInt() and 255,
            pixels.get(offset + 2).toInt() and 255)
        }
        // Wait for the white footage to reach the output after the initial cleared surface.
        if (Color.red(colors[1]) > 128 && observed.compareAndSet(null, colors)) ready.countDown()
      }
    }, Handler(frames.looper))
    val composition = plan.build(direct = true)
    instrumentation.runOnMainSync {
      val value = plan.directPlayer()
      player = value
      value.addListener(object : Player.Listener {
        override fun onPlayerError(failure: PlaybackException) {
          error.set(failure)
          ready.countDown()
        }
      })
      value.setComposition(composition, 200)
      value.setVideoSurface(reader.surface, Size(width, height))
      value.prepare()
      value.play()
    }
    check(ready.await(30, TimeUnit.SECONDS)) { "Direct playback never displayed the footage" }
    error.get()?.let { throw AssertionError("Direct playback failed", it) }
    return checkNotNull(observed.get())
  } finally {
    instrumentation.runOnMainSync { player?.release() }
    reader.setOnImageAvailableListener(null, null)
    frames.quitSafely()
    frames.join()
    reader.close()
  }
}
