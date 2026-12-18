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

private const val COMPACT_BITRATE = 5_000_000
private const val GOLDFISH_AVC = "c2.goldfish.h264.decoder"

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
  val compact = DefaultEncoderFactory.Builder(context).setRequestedVideoEncoderSettings(
    VideoEncoderSettings.Builder().setBitrate(COMPACT_BITRATE).setiFrameIntervalSeconds(0.5f).build()
  ).build()
  val encoders = object : Codec.EncoderFactory by standard {
    override fun createForVideoEncoding(format: Format, logSessionId: LogSessionId?): Codec {
      // A low-resolution reel still needs enough detail immediately after a cut.
      // Media3's normal SDR estimate is 0.14 bits per pixel per frame. Keep a
      // higher rate for unusually wide or fast compact pictures and for HD output.
      val fps = if (format.frameRate > 0) format.frameRate else 30f
      val normalBitrate = if (format.averageBitrate > 0) format.averageBitrate.toDouble()
        else format.width.toLong() * format.height * fps.toDouble() * 0.14
      val encoder = if (minOf(format.width, format.height) in 1..360 && normalBitrate < COMPACT_BITRATE)
        compact else standard
      return encoder.createForVideoEncoding(format, logSessionId)
    }
  }
  return Transformer.Builder(context)
    .setAssetLoaderFactory(DefaultAssetLoaderFactory(context, decoders, Clock.DEFAULT, null))
    .setEncoderFactory(encoders)
    .setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
}
