package com.stackreel.engine

import android.content.Context
import android.media.metrics.LogSessionId
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.Clock
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.transformer.AssetLoader
import androidx.media3.transformer.Codec
import androidx.media3.transformer.DefaultAssetLoaderFactory
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.SampleConsumer
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import java.util.concurrent.ConcurrentHashMap

private const val MIN_VIDEO_BITRATE = 5_000_000
private const val DISSOLVE_PREVIEW_BITRATE = 2_500_000
private const val GOLDFISH_AVC = "c2.goldfish.h264.decoder"

// Preserve moving detail during dissolves. Media3 estimates SDR at 0.14 bits
// per pixel per frame. Never replace a higher target or a full HD encode.
internal fun needsBitrateFloor(width: Int, height: Int, fps: Float, bitrate: Int): Boolean {
  if (minOf(width, height) !in 1..720) return false
  val target = if (bitrate > 0) bitrate.toDouble()
    else width.toLong() * height * (if (fps > 0) fps else 30f).toDouble() * 0.14
  return target < MIN_VIDEO_BITRATE
}

// Limit the storage cost of independent pictures in a 360p playback movie.
// Keep more bits for larger frames or faster timelines, up to the usual floor.
internal fun dissolvePreviewBitrate(width: Int, height: Int, fps: Float, bitrate: Int): Int {
  val pixelsPerSecond = width.toDouble() * height * (if (fps > 0) fps else 30f)
  val scaled = (DISSOLVE_PREVIEW_BITRATE * pixelsPerSecond / (360 * 640 * 30)).toInt()
  return maxOf(bitrate, scaled.coerceIn(DISSOLVE_PREVIEW_BITRATE, MIN_VIDEO_BITRATE))
}

// Goldfish AVC can deliver B-frames in decode order. Media3 composites them as
// they arrive, repeating and reversing pictures even when the MP4 times are right.
// Exclude it even from fallback. Media3 re-ranks candidates for format support.
internal val reelDecoders = MediaCodecSelector { mime, secure, tunneling ->
  MediaCodecSelector.DEFAULT.getDecoderInfos(mime, secure, tunneling)
    .filterNot { it.name == GOLDFISH_AVC }
}

internal val hasGoldfishAvc by lazy {
  MediaCodecSelector.DEFAULT.getDecoderInfos(MimeTypes.VIDEO_H264, false, false)
    .any { it.name == GOLDFISH_AVC }
}

// Media3 creates the first loader of each sequence before starting any of them.
// The transparent clock image can otherwise render alone while a slower video
// decoder is still registering, leaving one or more black frames at the start.
private fun synchronizedVideoInputs(delegate: AssetLoader.Factory): AssetLoader.Factory {
  val seen = ConcurrentHashMap.newKeySet<AssetLoader.Listener>()
  val pending = ConcurrentHashMap.newKeySet<AssetLoader.Listener>()
  return AssetLoader.Factory { item, looper, listener, settings ->
    // ReelComposition separates video-only inputs from audio and its gaps.
    if (!item.removeAudio || !seen.add(listener)) {
      return@Factory delegate.createAssetLoader(item, looper, listener, settings)
    }
    pending.add(listener)
    val image = (item.mediaItem.localConfiguration?.imageDurationMs ?: 0) > 0
    val startup = object : AssetLoader.Listener by listener {
      private var registered: SampleConsumer? = null

      override fun onOutputFormat(format: Format): SampleConsumer? {
        val input = registered ?: listener.onOutputFormat(format)?.also {
          registered = it
          pending.remove(listener)
        } ?: return null
        // The image loader retries a null consumer without blocking other decoders.
        return if (image && pending.isNotEmpty()) null else input
      }
    }
    delegate.createAssetLoader(item, looper, startup, settings)
  }
}

internal fun reelEncoder(context: Context, dissolvePreview: Boolean = false): Transformer.Builder {
  val decoders = DefaultDecoderFactory.Builder(context)
    .setMediaCodecSelector(reelDecoders)
    .setEnableDecoderFallback(true)
    .build()
  val standard = DefaultEncoderFactory.Builder(context).build()
  val hd = DefaultEncoderFactory.Builder(context).setRequestedVideoEncoderSettings(
    VideoEncoderSettings.Builder().setBitrate(MIN_VIDEO_BITRATE).build()
  ).build()
  fun compact(bitrate: Int, interval: Float) = DefaultEncoderFactory.Builder(context).setRequestedVideoEncoderSettings(
    VideoEncoderSettings.Builder().setBitrate(bitrate).setiFrameIntervalSeconds(interval).build()
  ).build()
  val encoders = object : Codec.EncoderFactory by standard {
    override fun createForVideoEncoding(format: Format, logSessionId: LogSessionId?): Codec {
      if (!needsBitrateFloor(format.width, format.height, format.frameRate, format.averageBitrate)) {
        return standard.createForVideoEncoding(format, logSessionId)
      }
      if (minOf(format.width, format.height) > 360) return hd.createForVideoEncoding(format, logSessionId)
      if (dissolvePreview) {
        // Some hardware encoders skip subtle color changes between key frames.
        val bitrate = dissolvePreviewBitrate(format.width, format.height, format.frameRate, format.averageBitrate)
        try {
          return compact(bitrate, 0f).createForVideoEncoding(format, logSessionId)
        } catch (error: ExportException) {
          if (error.errorCode != ExportException.ERROR_CODE_ENCODING_FORMAT_UNSUPPORTED &&
            error.errorCode != ExportException.ERROR_CODE_ENCODER_INIT_FAILED) throw error
          android.util.Log.w("StackReel", "Retrying playback with regular key frames", error)
        }
      }
      return compact(MIN_VIDEO_BITRATE, 0.5f).createForVideoEncoding(format, logSessionId)
    }
  }
  return Transformer.Builder(context)
    .setAssetLoaderFactory(synchronizedVideoInputs(DefaultAssetLoaderFactory(context, decoders, Clock.DEFAULT, null)))
    .setEncoderFactory(encoders)
    .setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
}
