package com.stackreel.engine

import android.content.Context
import android.graphics.Bitmap
import androidx.media3.effect.BitmapOverlay
import androidx.media3.inspector.frame.FrameExtractor
import org.json.JSONObject
import kotlin.math.roundToLong

/** Stage only overlap ticks before the encoder opens its GL pipeline. The drawing
 * callback reads finished pictures from the job's scratch file and never seeks a video. */
internal class TransitionOverlay(
  context: Context,
  private val reel: ReelComposition,
  windows: List<JSONObject>,
  private val scratch: RenderScratch
) : BitmapOverlay() {
  private val transparent = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
  private val offsets = mutableMapOf<Long, Long>()
  private var previous: Bitmap? = null
  private var previousTick = -1L

  init {
    val still = ReelStill(context, reel)
    for (window in windows) {
      fun time(tick: Long) = (tick * 1_000_000.0 / reel.fps).roundToLong()
      var tick = window.start * reel.fps / 1_000_000L
      if (time(tick) < window.start) tick++
      val extractors = mutableMapOf<JSONObject, FrameExtractor>()
      try {
        while (time(tick) < window.end) {
          if (Thread.currentThread().isInterrupted) throw InterruptedException("Transition preparation was cancelled.")
          val bitmap = still.footageAt(time(tick), extractors)
          try { offsets[tick] = scratch.append(bitmap) }
          finally { bitmap.recycle() }
          tick++
        }
      } finally {
        extractors.values.forEach { it.close() }
      }
    }
  }

  override fun getBitmap(presentationTimeUs: Long): Bitmap {
    val tick = (presentationTimeUs * reel.fps / 1_000_000.0).roundToLong()
    previous?.takeIf { tick == previousTick }?.let { return it }
    previous?.recycle()
    previous = null
    previousTick = tick
    val offset = offsets[tick] ?: return transparent
    // An SDR bitmap overlay uses video code values directly.
    return scratch.read(offset).also { previous = it }
  }

  override fun release() {
    try { super.release() }
    finally {
      previous?.recycle()
      previous = null
    }
  }
}
