package com.stackreel.engine

import android.content.Context
import android.graphics.Bitmap
import androidx.media3.effect.BitmapOverlay
import androidx.media3.inspector.FrameExtractor
import org.json.JSONObject
import kotlin.math.roundToLong

/** Paint the same footage as a paused frame at the output clock, before captions.
 * A secondary decoder can repeat a texture independently of this clock during a dissolve. */
internal class DissolveOverlay(
  context: Context,
  private val reel: ReelComposition,
  private val windows: List<JSONObject>
) : BitmapOverlay() {
  private val still = ReelStill(context, reel)
  private val transparent = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
  private val extractors = mutableMapOf<JSONObject, FrameExtractor>()
  private var window: JSONObject? = null
  private var previous: Bitmap? = null
  private var previousTime = -1L

  override fun getBitmap(presentationTimeUs: Long): Bitmap {
    val tick = (presentationTimeUs * reel.fps / 1_000_000.0).roundToLong()
    val time = (tick * 1_000_000.0 / reel.fps).roundToLong()
    val active = windows.firstOrNull { time in it.start until it.end }
    if (active !== window) {
      releaseWindow()
      window = active
    }
    if (active == null) return transparent
    previous?.takeIf { previousTime == time }?.let { return it }
    previous?.recycle()
    previous = null
    previousTime = time
    try {
      // A Media3 SDR bitmap overlay blends video code values directly.
      return still.footageAt(time, extractors).also { previous = it }
    } catch (failure: Throwable) {
      releaseWindow()
      throw failure
    }
  }

  private fun releaseWindow() {
    extractors.values.forEach { it.close() }
    extractors.clear()
    previous?.recycle()
    previous = null
  }

  override fun release() {
    try {
      super.release()
    } finally {
      releaseWindow()
      window = null
    }
  }
}
