package com.stackreel.engine

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.StreamMetadata
import androidx.media3.common.audio.AudioProcessor.UnhandledAudioFormatException
import androidx.media3.common.audio.BaseAudioProcessor
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.roundToInt

/** Overlap two similar blocks into one. Use a shared splice for stereo unless
 * each side repeats cleanly at a different period. Both keep the same 2× clock. */
internal class StereoDoubleSpeed : BaseAudioProcessor() {
  private var samples = FloatArray(0)
  private var mixed = Array(2) { FloatArray(0) }
  private val pending = IntArray(2)
  private val lengths = IntArray(2)
  private var frames = 0
  private var minimum = 0
  private var maximum = 0
  private var floating = false
  private var precedingPeak = 0f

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
    mixed = Array(2) { FloatArray(maximum) }
    pending.fill(0)
    precedingPeak = 0f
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

  // Retain any extra output from the longer match. Advancing by the shorter
  // one keeps the next splice on the same input clock, even across packets.
  private fun overlap(output: ByteBuffer) {
    lengths.fill(frames / 2)
    val start = isolatedAttack(frames / 2)
    if (start < 0) selectLengths(lengths[0])
    for (channel in 0..1) {
      if (pending[channel] > 0) continue
      val count = lengths[channel]
      for (i in 0 until count) {
        val index = 2 * i + channel
        mixed[channel][i] = if (start >= 0) samples[index + 2 * start] else {
          val mix = (i + 0.5f) / count
          samples[index] * (1 - mix) + samples[index + 2 * count] * mix
        }
      }
      pending[channel] = count
    }
    val length = minOf(pending[0], pending[1])
    for (i in 0 until length) {
      for (channel in 0..1) {
        val sample = mixed[channel][i]
        if (floating) output.putFloat(sample) else output.putShort(sample.roundToInt().toShort())
      }
    }
    for (channel in 0..1) {
      if (pending[channel] > length) mixed[channel].copyInto(mixed[channel], 0, length, pending[channel])
      pending[channel] -= length
    }
    // Distinguish a brief final cue after silence from a continuing waveform.
    precedingPeak = 0f
    for (i in maxOf(0, 4 * length - 2 * minimum) until 4 * length) {
      precedingPeak = maxOf(precedingPeak, abs(samples[i]))
    }
    frames -= 2 * length
    samples.copyInto(samples, 0, 4 * length, 4 * length + 2 * frames)
  }

  // A short sound surrounded by silence has no repeating block to blend.
  // Keep it contiguous and center it at half its source time. Ignore low
  // level codec noise around the attack when locating its edges.
  private fun isolatedAttack(limit: Int): Int {
    if (pending[0] != 0 || pending[1] != 0) return -1
    var peak = 0
    for (i in 1 until 4 * limit) if (abs(samples[i]) > abs(samples[peak])) peak = i
    if (samples[peak] == 0f) return 0
    val floor = abs(samples[peak]) * .02f
    fun quiet(frame: Int) = abs(samples[2 * frame]) < floor && abs(samples[2 * frame + 1]) < floor
    var first = 0
    while (quiet(first)) first++
    var last = first
    for (i in first + 1 until 2 * limit) {
      if (!quiet(i)) last = i
      if (i - last >= minimum) break
    }
    // Split the quiet gap so two similar attacks won't be mistaken for a
    // single repeating waveform and folded on top of each other.
    var next = last + 1
    while (next < 2 * limit && quiet(next)) next++
    val count = if (next == 2 * limit) limit else ((last + 1 + next) / 4).coerceAtLeast(1)
    // Bound the pitch search at this gap even when the first sound needs
    // blending. Allow a little codec ringing around a short attack.
    lengths.fill(count)
    val width = last - first + 1
    if (width > 3 * minimum) return -1
    if (width > count) {
      // A final cue can be longer than the remaining output. Keep the portion
      // around its peak unless it continues the previous waveform.
      if (precedingPeak >= floor || count != limit) return -1
      return (peak / 2 - limit / 2).coerceIn(0, limit)
    }
    val center = (first + last + 1) / 4
    return center.coerceIn(maxOf(0, last + 1 - count), minOf(first, count))
  }

  private fun selectLengths(limit: Int) {
    var best = limit
    var lowest = Float.POSITIVE_INFINITY
    var left = Float.POSITIVE_INFINITY
    var right = Float.POSITIVE_INFINITY
    for (length in minimum..limit) {
      var leftError = 0f
      var leftEnergy = 0f
      var rightError = 0f
      var rightEnergy = 0f
      // Sample across the entire block to bound the cost at high sample rates.
      val stride = 2 * (length / 64).coerceAtLeast(1)
      var i = 0
      while (i < 2 * length) {
        val j = i + 2 * length
        val a = samples[i]
        val b = samples[j]
        val c = samples[i + 1]
        val d = samples[j + 1]
        leftError += (a - b) * (a - b)
        leftEnergy += a * a + b * b
        rightError += (c - d) * (c - d)
        rightEnergy += c * c + d * d
        // Two consecutive strides avoid sampling the same phase repeatedly
        // when the signal period is an exact multiple of the sample step.
        i += if (i < length) stride else stride + 2
      }
      if (leftError + rightError == 0f) {
        best = length
        lowest = 0f
        break
      }
      if (leftEnergy > 0 && leftError / leftEnergy < left) {
        left = leftError / leftEnergy
        lengths[0] = length
      }
      if (rightEnergy > 0 && rightError / rightEnergy < right) {
        right = rightError / rightEnergy
        lengths[1] = length
      }
      val score = (leftError + rightError) / (leftEnergy + rightEnergy)
      if (score < lowest) {
        lowest = score
        best = length
      }
    }
    // Nearby tones can have a joint period longer than the lookahead. Only
    // separate them if each match leaves under 1% residual energy and drops
    // the shared error at least threefold, above the codec noise floor.
    val separate = maxOf(left, right)
    if (separate < .01f && lowest > maxOf(.00004f, 3 * separate)) return
    // Finish any unmatched output before returning to a shared splice. The
    // two channels must start the next correlated block on the same frame.
    val rest = maxOf(pending[0], pending[1])
    lengths.fill(if (rest > 0) rest else best)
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
