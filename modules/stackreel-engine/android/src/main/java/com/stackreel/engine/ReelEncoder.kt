package com.stackreel.engine

import android.content.Context
import android.media.metrics.LogSessionId
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.Clock
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.transformer.Codec
import androidx.media3.transformer.DefaultAssetLoaderFactory
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings

private const val MIN_VIDEO_BITRATE = 5_000_000
private const val GOLDFISH_AVC = "c2.goldfish.h264.decoder"

// Preserve moving detail during dissolves. Media3 estimates SDR at 0.14 bits
// per pixel per frame. Never replace a higher target or a full HD encode.
internal fun needsBitrateFloor(width: Int, height: Int, fps: Float, bitrate: Int): Boolean {
  if (minOf(width, height) !in 1..720) return false
  val target = if (bitrate > 0) bitrate.toDouble()
    else width.toLong() * height * (if (fps > 0) fps else 30f).toDouble() * 0.14
  return target < MIN_VIDEO_BITRATE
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

internal fun reelEncoder(context: Context): Transformer.Builder {
  val decoders = DefaultDecoderFactory.Builder(context)
    .setMediaCodecSelector(reelDecoders)
    .setEnableDecoderFallback(true)
    .build()
  val standard = DefaultEncoderFactory.Builder(context).build()
  val hd = DefaultEncoderFactory.Builder(context).setRequestedVideoEncoderSettings(
    VideoEncoderSettings.Builder().setBitrate(MIN_VIDEO_BITRATE).build()
  ).build()
  val compact = DefaultEncoderFactory.Builder(context).setRequestedVideoEncoderSettings(
    VideoEncoderSettings.Builder().setBitrate(MIN_VIDEO_BITRATE).setiFrameIntervalSeconds(0.5f).build()
  ).build()
  val encoders = object : Codec.EncoderFactory by standard {
    override fun createForVideoEncoding(format: Format, logSessionId: LogSessionId?): Codec {
      val encoder = when {
        !needsBitrateFloor(format.width, format.height, format.frameRate, format.averageBitrate) -> standard
        minOf(format.width, format.height) <= 360 -> compact
        else -> hd
      }
      return encoder.createForVideoEncoding(format, logSessionId)
    }
  }
  return Transformer.Builder(context)
    .setAssetLoaderFactory(DefaultAssetLoaderFactory(context, decoders, Clock.DEFAULT, null))
    .setEncoderFactory(encoders)
    .setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
}
