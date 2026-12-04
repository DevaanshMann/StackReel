package com.stackreel.engine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.util.LruCache
import androidx.media3.inspector.FrameExtractor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import org.json.JSONObject
import kotlin.math.roundToInt
import kotlin.math.roundToLong

internal fun JSONObject.videoSourceTime(timelineTimeUs: Long): Long {
  val source = getJSONObject("source")
  val mediaStart = source.getLong("sourceStartUs")
  val mediaEnd = source.getLong("sourceEndUs")
  val elapsed = ((timelineTimeUs - start) * source.getDouble("rate")).roundToLong()
  return when {
    mediaStart + elapsed < mediaEnd -> mediaStart + elapsed
    source.getString("afterEnd") == "loop" -> mediaStart + elapsed % (mediaEnd - mediaStart)
    else -> mediaEnd - 1
  }
}

/** Decode only the footage under the playhead. Caption changes reuse its cached pixels. */
internal class ReelStill(private val context: Context, private val reel: ReelComposition) {
  companion object {
    private val frames = object : LruCache<String, Bitmap>(12 * 1024 * 1024) {
      override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
    }
  }

  suspend fun render(requestedUs: Long) = runInterruptible(Dispatchers.IO) {
    val position = requestedUs.coerceIn(0, reel.durationUs - 1)
    var frame = position * reel.fps / 1_000_000L
    fun frameStart(index: Long) = (index * 1_000_000.0 / reel.fps).roundToLong()
    if (frameStart(frame + 1) <= position) frame++
    val time = frameStart(frame)
    val bitmap = footageAt(time)
    ReelOverlay(context, reel).drawCaptions(Canvas(bitmap), time)
    bitmap
  }

  fun footageAt(time: Long, extractors: MutableMap<JSONObject, FrameExtractor>? = null): Bitmap {
    val bitmap = Bitmap.createBitmap(reel.outputWidth, reel.outputHeight, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawColor(reel.background)
    for (lane in reel.videoLanes.indices.reversed()) {
      val shot = reel.videoLanes[lane].firstOrNull { time in it.start until it.end } ?: continue
      val settings = reel.compositor.getOverlaySettings(lane + 1, time)
      if (settings.alphaScale <= 0f) continue
      val anchor = settings.backgroundFrameAnchor
      val x = anchor.first * canvas.width / 2f
      val y = -anchor.second * canvas.height / 2f
      val image = footage(shot, time, extractors)
      val bounds = RectF(x, y, x + canvas.width, y + canvas.height)
      val paint = Paint(Paint.FILTER_BITMAP_FLAG).apply { alpha = (settings.alphaScale * 255).roundToInt() }
      canvas.drawBitmap(image, null, bounds, paint)
    }
    return bitmap
  }

  private fun footage(shot: JSONObject, time: Long, extractors: MutableMap<JSONObject, FrameExtractor>?): Bitmap {
    val asset = reel.file(shot)
    val source = shot.getJSONObject("source")
    val start = source.getLong("sourceStartUs")
    val end = source.getLong("sourceEndUs")
    val sourceUs = shot.videoSourceTime(time)
    val key = listOf(asset.path, asset.length(), asset.lastModified(), start, end, sourceUs, shot.getString("fit"),
      shot.getJSONObject("cropPx"), reel.outputWidth, reel.outputHeight).joinToString("|")
    frames.get(key)?.let { return it }
    // The inspector seeks in milliseconds. Approach the chosen sample from below.
    val sampleUs = LocalMedia.videoFrame(asset, sourceUs, start, end)
    fun read(extractor: FrameExtractor): Bitmap {
      val future = extractor.getFrame(sampleUs / 1000)
      try {
        return future.get().bitmap.also { frames.put(key, it) }
      } finally { future.cancel(false) }
    }
    return if (extractors == null) reel.frameExtractor(shot).use(::read)
      else read(extractors.getOrPut(shot) { reel.frameExtractor(shot) })
  }
}
