package com.stackreel.engine

import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.SystemClock
import java.io.File
import kotlin.math.roundToLong

/** Encode each 24 fps source index in vertical black/white bands, low bit first. */
internal fun writeNumberedVideo(file: File, frameCount: Int = 24, fixedNumber: Int? = null) {
  val width = 160
  val height = 288
  val fps = 24
  val bands = maxOf(5, Int.SIZE_BITS - Integer.numberOfLeadingZeros(frameCount - 1))
  val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
    setInteger(MediaFormat.KEY_FRAME_RATE, fps)
    setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
    setInteger(MediaFormat.KEY_BIT_RATE, 600_000)
    setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
  }
  val encoder = MediaCodec.createByCodecName(checkNotNull(MediaCodecList(MediaCodecList.REGULAR_CODECS).findEncoderForFormat(format)))
  val muxer = MediaMuxer(file.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
  var track = -1
  try {
    encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    encoder.start()
    val info = MediaCodec.BufferInfo()
    var frame = 0
    val deadline = SystemClock.elapsedRealtime() + 60_000
    while (SystemClock.elapsedRealtime() < deadline) {
      if (frame <= frameCount) {
        val input = encoder.dequeueInputBuffer(10_000)
        if (input >= 0) {
          val end = frame == frameCount
          if (!end) {
            checkNotNull(encoder.getInputImage(input)).use { image ->
              for ((index, plane) in image.planes.withIndex()) {
                val cols = if (index == 0) width else width / 2
                val rows = if (index == 0) height else height / 2
                val pixels = plane.buffer
                for (y in 0 until rows) for (x in 0 until cols) {
                  val value = if (index > 0) 128 else if (((fixedNumber ?: frame) shr (bands * x / width)) and 1 == 1) 224 else 32
                  pixels.put(y * plane.rowStride + x * plane.pixelStride, value.toByte())
                }
              }
            }
          }
          encoder.queueInputBuffer(input, 0, if (end) 0 else width * height * 3 / 2,
            (frame * 1_000_000.0 / fps).roundToLong(), if (end) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
          frame++
        }
      }
      when (val output = encoder.dequeueOutputBuffer(info, 10_000)) {
        MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
          track = muxer.addTrack(encoder.outputFormat)
          muxer.start()
        }
        in 0..Int.MAX_VALUE -> {
          if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
            muxer.writeSampleData(track, checkNotNull(encoder.getOutputBuffer(output)), info)
          }
          encoder.releaseOutputBuffer(output, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
            muxer.stop()
            return
          }
        }
      }
    }
    error("Timed out encoding the numbered 24 fps source")
  } finally {
    encoder.release()
    muxer.release()
  }
}

internal fun sourceFrameNumber(image: Bitmap, bands: Int = 5): Int {
  var number = 0
  for (bit in 0 until bands) {
    val x = (bit * 2 + 1) * image.width / (2 * bands)
    if (Color.red(image.getPixel(x, image.height / 2)) > 128) number = number or (1 shl bit)
  }
  return number
}
