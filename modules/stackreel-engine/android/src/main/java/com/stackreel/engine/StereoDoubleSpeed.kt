package com.stackreel.engine

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.StreamMetadata
import androidx.media3.common.audio.AudioProcessor.UnhandledAudioFormatException
import androidx.media3.common.audio.BaseAudioProcessor
import java.nio.ByteBuffer
import kotlin.math.roundToInt

/** At 2×, overlap two consecutive, similar blocks into one. Sonic's short
 * mono pitch search can miss a longer period shared by both channels. Score
 * the channels separately but always splice them at the same sample. */
internal class StereoDoubleSpeed : BaseAudioProcessor() {
  private var samples = FloatArray(0)
  private var frames = 0
  private var minimum = 0
  private var maximum = 0
  private var floating = false

  override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat {
    if (inputAudioFormat.channelCount != 2 ||
      (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT)) {
      throw UnhandledAudioFormatException(inputAudioFormat)
    }
    return inputAudioFormat
  }

  override fun getDurationAfterProcessorApplied(durationUs: Long) = durationUs / 2

  override fun onFlush(streamMetadata: StreamMetadata) {
    frames = 0
    floating = inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT
    minimum = (inputAudioFormat.sampleRate * 4 / 1000).coerceAtLeast(1)
    maximum = (inputAudioFormat.sampleRate * 36 / 1000).coerceAtLeast(minimum)
    samples = FloatArray(maximum * 4)
  }

  override fun queueInput(inputBuffer: ByteBuffer) {
    if (!inputBuffer.hasRemaining()) return
    val bytes = inputAudioFormat.bytesPerFrame
    val available = frames + inputBuffer.remaining() / bytes
    val output = replaceOutputBuffer(available / 2 * bytes)
    while (inputBuffer.hasRemaining()) {
      samples[2 * frames] = if (floating) inputBuffer.float else inputBuffer.short.toFloat()
      samples[2 * frames + 1] = if (floating) inputBuffer.float else inputBuffer.short.toFloat()
      frames++
      if (frames == 2 * maximum) overlap(output)
    }
    output.flip()
  }

  // Keep a fixed amount of lookahead regardless of decoder packet boundaries.
  // Each splice consumes exactly twice as many frames as it emits.
  private fun overlap(output: ByteBuffer) {
    val length = bestMatch(frames / 2)
    // A brief attack beside digital silence has no matching waveform to blend.
    // Keep it intact, even when it falls exactly on a splice boundary.
    val firstSilent = (0 until 2 * length).all { samples[it] == 0f }
    val secondSilent = (2 * length until 4 * length).all { samples[it] == 0f }
    for (i in 0 until length) {
      val mix = when {
        firstSilent -> 1f
        secondSilent -> 0f
        else -> (i + 0.5f) / length
      }
      for (channel in 0..1) {
        val index = 2 * i + channel
        val sample = samples[index] * (1 - mix) + samples[index + 2 * length] * mix
        if (floating) output.putFloat(sample) else output.putShort(sample.roundToInt().toShort())
      }
    }
    frames -= 2 * length
    samples.copyInto(samples, 0, 4 * length, 4 * length + 2 * frames)
  }

  private fun bestMatch(limit: Int): Int {
    var best = limit
    var lowest = Float.POSITIVE_INFINITY
    for (length in minimum..limit) {
      var error = 0f
      var energy = 0f
      // Sample across the entire block to bound the cost at high sample rates.
      val stride = 2 * (length / 64).coerceAtLeast(1)
      var i = 0
      while (i < 2 * length) {
        for (channel in 0..1) {
          val a = samples[i + channel]
          val b = samples[i + channel + 2 * length]
          error += (a - b) * (a - b)
          energy += a * a + b * b
        }
        i += stride
      }
      if (error == 0f) return length
      val score = error / energy
      if (score < lowest) {
        lowest = score
        best = length
      }
    }
    return best
  }

  // The pipeline may still hold the last output buffer at end-of-stream.
  // Wait until it asks for more data before reusing that buffer for the tail.
  override fun isEnded() = super.isEnded() && frames == 0

  override fun getOutput(): ByteBuffer {
    if (super.isEnded() && frames > 0) drainTail()
    return super.getOutput()
  }

  private fun drainTail() {
    val output = replaceOutputBuffer((frames + 1) / 2 * inputAudioFormat.bytesPerFrame)
    while (frames >= 2) overlap(output)
    if (frames == 1) {
      for (i in 0..1) {
        if (floating) output.putFloat(samples[i]) else output.putShort(samples[i].toInt().toShort())
      }
      frames = 0
    }
    output.flip()
  }
}
