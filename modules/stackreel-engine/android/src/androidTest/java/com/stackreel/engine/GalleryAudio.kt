package com.stackreel.engine

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sin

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
      val format = input.getTrackFormat(track)
      if (index == 0 && format.containsKey(MediaFormat.KEY_ROTATION)) muxer.setOrientationHint(format.getInteger(MediaFormat.KEY_ROTATION))
      muxer.addTrack(format)
    }
    muxer.start()
    val buffer = ByteBuffer.allocateDirect(1 shl 20)
    for ((index, input) in sources.withIndex()) {
      val info = MediaCodec.BufferInfo()
      while (input.sampleTrackIndex >= 0 && input.sampleTime < durationUs) {
        // The AAC encoder can emit negative timestamps for its priming samples.
        if (input.sampleTime < 0) {
          input.advance()
          continue
        }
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

/** Measure a sample window's peak and the amplitudes of its known test tones by quadrature correlation. */
internal class AudioReading(private val frequencies: IntArray) {
  private val real = DoubleArray(frequencies.size)
  private val imaginary = DoubleArray(frequencies.size)
  private var count = 0
  var durationUs = 0L
    private set
  var peak = 0.0
    private set

  fun add(sample: Double, sampleRate: Int) {
    peak = max(peak, abs(sample))
    // Use timestamps to select the window, but correlate the decoded samples on
    // their PCM clock. An AAC padding adjustment can shift the last packet's PTS.
    val seconds = count.toDouble() / sampleRate
    count++
    durationUs = count * 1_000_000L / sampleRate
    for (i in frequencies.indices) {
      val phase = 2 * PI * frequencies[i] * seconds
      real[i] += sample * cos(phase)
      imaginary[i] += sample * sin(phase)
    }
  }

  fun amplitude(frequency: Int): Double {
    val i = frequencies.indexOf(frequency)
    return if (count == 0) 0.0 else 2 * hypot(real[i], imaginary[i]) / count
  }
}

internal fun audioPeaks(file: File, vararg windows: LongRange): List<Double> =
  readAudio(file, intArrayOf(), *windows).map { it.peak }

/** A track ending before a window represents silence. */
internal fun readAudio(file: File, frequencies: IntArray, vararg windows: LongRange): List<AudioReading> =
  readAudioChannels(file, frequencies, *windows).first()

internal fun readAudioChannels(file: File, frequencies: IntArray, vararg windows: LongRange): List<List<AudioReading>> {
  val input = MediaExtractor()
  var codec: MediaCodec? = null
  try {
    input.setDataSource(file.path)
    val track = (0 until input.trackCount).first { input.getTrackFormat(it).getString(MediaFormat.KEY_MIME)!!.startsWith("audio/") }
    val format = input.getTrackFormat(track)
    input.selectTrack(track)
    // Decode a few AAC packets before measuring so decoder priming cannot shorten the first window.
    input.seekTo((windows.first().first - 100_000L).coerceAtLeast(0L), MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
    codec = decoder
    decoder.configure(format, null, null, 0)
    decoder.start()
    val info = MediaCodec.BufferInfo()
    var eof = false
    val readings = List(format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)) { windows.map { AudioReading(frequencies) } }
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
        val channels = outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
        val rate = outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        check(channels == readings.size) { "Expected ${readings.size} channels, decoder returned $channels" }
        val frameSize = channels * (if (floating) 4 else 2)
        var frame = 0
        while (bytes.remaining() >= frameSize) {
          // A decoded AAC buffer can straddle a short fade measurement window.
          val timeUs = info.presentationTimeUs + frame * 1_000_000.0 / rate
          val window = windows.indexOfFirst { timeUs.toLong() in it }
          for (channel in readings) {
            val sample = if (floating) bytes.float.toDouble() else bytes.short.toDouble() / 32768.0
            if (window >= 0) channel[window].add(sample, rate)
          }
          frame++
        }
      }
      decoder.releaseOutputBuffer(id, false)
      if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0 || info.presentationTimeUs > windows.last().last) return readings
    }
    error("Timed out decoding audio windows from ${file.name}")
  } finally {
    codec?.release()
    input.release()
  }
}
