package com.stackreel.engine

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max

/** Preserve actual camera samples and music while controlling track start, frame cadence, and length. */
internal fun makeAudibleSource(
  video: File, music: File, output: File, durationUs: Long, videoStartUs: Long = 0, videoSpeed: Int = 1,
  audioStartUs: Long = 0,
) {
  val sources = listOf(MediaExtractor(), MediaExtractor())
  val muxer = MediaMuxer(output.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
  try {
    val tracks = sources.mapIndexed { index, input ->
      input.setDataSource(if (index == 0) video.path else music.path)
      val prefix = if (index == 0) "video/" else "audio/"
      val track = (0 until input.trackCount).first { input.getTrackFormat(it).getString(MediaFormat.KEY_MIME)!!.startsWith(prefix) }
      input.selectTrack(track)
      muxer.addTrack(input.getTrackFormat(track))
    }
    muxer.start()
    val buffer = ByteBuffer.allocateDirect(1 shl 20)
    for ((index, input) in sources.withIndex()) {
      val info = MediaCodec.BufferInfo()
      while (input.sampleTime in 0L until durationUs) {
        val size = input.readSampleData(buffer, 0)
        if (size < 0) break
        val flags = if (input.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
        val timeUs = if (index == 0) videoStartUs + input.sampleTime / videoSpeed else audioStartUs + input.sampleTime
        info.set(0, size, timeUs, flags)
        muxer.writeSampleData(tracks[index], buffer, info)
        input.advance()
      }
    }
    muxer.stop()
  } finally {
    sources.forEach { it.release() }
    muxer.release()
  }
}

/** Decode peaks in the requested intervals. A track ending before a window represents silence. */
internal fun audioPeaks(file: File, vararg windows: LongRange): DoubleArray {
  val input = MediaExtractor()
  var codec: MediaCodec? = null
  try {
    input.setDataSource(file.path)
    val track = (0 until input.trackCount).first { input.getTrackFormat(it).getString(MediaFormat.KEY_MIME)!!.startsWith("audio/") }
    val format = input.getTrackFormat(track)
    input.selectTrack(track)
    input.seekTo(windows.first().first, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
    codec = decoder
    decoder.configure(format, null, null, 0)
    decoder.start()
    val info = MediaCodec.BufferInfo()
    var eof = false
    val peaks = DoubleArray(windows.size)
    val deadline = android.os.SystemClock.elapsedRealtime() + 30_000
    while (android.os.SystemClock.elapsedRealtime() < deadline) {
      if (!eof) {
        val id = decoder.dequeueInputBuffer(10_000)
        if (id >= 0) {
          val size = input.readSampleData(decoder.getInputBuffer(id)!!, 0)
          eof = size < 0
          decoder.queueInputBuffer(id, 0, max(0, size), if (eof) 0L else input.sampleTime,
            if (eof) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
          if (!eof) input.advance()
        }
      }
      val id = decoder.dequeueOutputBuffer(info, 10_000)
      if (id < 0) continue
      if (info.size > 0) {
        val bytes = decoder.getOutputBuffer(id)!!.order(ByteOrder.nativeOrder())
        val outputFormat = decoder.outputFormat
        val floating = outputFormat.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
          outputFormat.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
        var peak = 0.0
        while (bytes.remaining() >= if (floating) 4 else 2) {
          peak = max(peak, if (floating) abs(bytes.float.toDouble()) else abs(bytes.short.toDouble()) / 32768.0)
        }
        for ((w, window) in windows.withIndex()) {
          if (info.presentationTimeUs in window) peaks[w] = max(peaks[w], peak)
        }
      }
      decoder.releaseOutputBuffer(id, false)
      if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0 || info.presentationTimeUs > windows.last().last) return peaks
    }
    error("Timed out decoding audio windows from ${file.name}")
  } finally {
    codec?.release()
    input.release()
  }
}
