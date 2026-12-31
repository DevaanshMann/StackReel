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
  private var slopeSpan = 0
  private var floating = false
  private var precedingPeak = 0f
  private var useLevel = false
  private var attack: LayeredAttack? = null
  private var saved = FloatArray(0)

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
    slopeSpan = 2 * (inputAudioFormat.sampleRate / 10_000).coerceAtLeast(1)
    samples = FloatArray(maximum * 4)
    saved = FloatArray(maximum * 2)
    attack = null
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
    val start = if (attack == null) isolatedAttack(frames / 2) else -1
    val previous = attack
    if (start < 0 && previous == null) {
      attack = layeredAttack(lengths[0])
    } else if (previous != null && previous.remaining == null) {
      // The next tap may have just entered the lookahead.
      previous.remaining = beforeNext(previous.last, previous.threshold, lengths[0])
    }
    val cue = attack
    if (start < 0) selectLengths(cue?.remaining ?: lengths[0], cue)
    for (channel in 0..1) {
      if (pending[channel] > 0) continue
      val count = lengths[channel]
      for (i in 0 until count) {
        val index = 2 * i + channel
        mixed[channel][i] = if (start >= 0) samples[index + 2 * start] else {
          // Use the other half of the overlap under the saved sound. This
          // keeps the background moving without playing the attack twice.
          val mix = when {
            cue != null && cue.channels[channel] && cue.contains(i) -> 1f
            cue != null && cue.channels[channel] && cue.contains(i + count) -> 0f
            else -> (i + 0.5f) / count
          }
          samples[index] * (1 - mix) + samples[index + 2 * count] * mix
        }
      }
      pending[channel] = count
    }
    val length = minOf(pending[0], pending[1])
    for (i in 0 until length) {
      for (channel in 0..1) {
        var sample = mixed[channel][i]
        if (cue != null && cue.channels[channel]) {
          val t = i - cue.target
          if (t in 0 until cue.width) {
            val weight = cue.weight(t)
            sample = sample * (1 - weight) + saved[2 * t + channel] * weight
          }
        }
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
    if (cue != null && cue.advance(length)) attack = null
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

  // An attack can span multiple pitch periods. Track its source and output
  // positions separately so both channels restore it on the same sample.
  private class LayeredAttack(
    private var start: Int, private var end: Int, limit: Int, private val margin: Int,
    var last: Int, val threshold: Float, var remaining: Int?,
  ) {
    val width = end - start
    var target = (start - (start + end) / 4).coerceIn(0, limit - width)
      private set
    val channels = BooleanArray(2)
    private val atHead = start == 0
    private val atTail = end == 2 * limit

    fun contains(frame: Int) = frame in start until end

    fun canMatch(length: Int) = 2 * length <= start || length >= width + margin

    fun weight(t: Int): Float {
      val fadeIn = if (atHead) margin else t + 1
      val fadeOut = if (atTail) margin else width - t
      return minOf(margin, fadeIn, fadeOut).toFloat() / margin
    }

    fun advance(length: Int): Boolean {
      start -= 2 * length
      end -= 2 * length
      last -= 2 * length
      target -= length
      remaining = remaining?.minus(length)
      return remaining == 0 || (end <= 0 && target + width <= 0)
    }
  }

  // Single steps catch clicks. Across 0.1 ms a rising attack stands out
  // more clearly against the small, rapid changes of background hiss.
  private fun strength(i: Int): Float {
    val step = abs(samples[i] - samples[i - 2])
    val delta = if (i < slopeSpan) step else maxOf(step, abs(samples[i] - samples[i - slopeSpan]))
    return if (useLevel) maxOf(abs(samples[i]), delta) else delta
  }

  private fun frameStrength(frame: Int) = maxOf(strength(2 * frame), strength(2 * frame + 1))

  // Stop halfway across the gap, in output frames. Otherwise a long match
  // could consume the following tap before it has its own protected window.
  private fun beforeNext(last: Int, threshold: Float, limit: Int): Int? {
    var next = maxOf(1, last + minimum)
    while (next < 2 * limit && frameStrength(next) < threshold) next++
    if (next >= 2 * limit) return null
    return maxOf(1, (last + 1 + next) / 4)
  }

  private fun layeredAttack(limit: Int): LayeredAttack? {
    if (limit < minimum / 2) return null
    useLevel = false
    var peak = 0f
    var power = 0f
    var level = 0f
    for (i in 1 until 2 * limit) {
      peak = maxOf(peak, frameStrength(i))
      val amplitude = maxOf(abs(samples[2 * i]), abs(samples[2 * i + 1]))
      power += amplitude * amplitude
      level = maxOf(level, amplitude)
    }
    // Low thumps can rise more slowly than hiss. Include their level only
    // above four times the window RMS, so a loud bed won't hide sharper taps.
    // Keep the same measure while looking for the next tap across packets.
    useLevel = level * level * (2 * limit - 1) > 16f * power
    if (useLevel) peak = maxOf(peak, level)
    if (peak == 0f || !peak.isFinite()) return null
    val threshold = peak * .4f
    var first = 1
    while (frameStrength(first) < threshold) first++
    var last = first
    for (i in first + 1 until 2 * limit) {
      if (frameStrength(i) >= threshold) last = i
      if (last - first >= 3 * minimum) return null
      if (i - last >= minimum) break
    }
    val remaining = beforeNext(last, threshold, limit)
    val available = remaining ?: limit
    val margin = maxOf(1, minOf(minimum / 2, (available - (last - first + 1)) / 2))
    val start = maxOf(0, first - margin)
    val end = minOf(2 * available, last + margin + 1)
    if (end - start > available) return null
    // An onset at the edge of the lookahead may still be growing. Leave it
    // for the next block so its peak isn't split across two fades.
    if (end == 2 * limit && limit == maximum && start > limit) {
      lengths.fill(start / 2)
      return null
    }
    val cue = LayeredAttack(start, end, available, margin, last, threshold, remaining)
    for (channel in 0..1) {
      cue.channels[channel] = (first..last).any { strength(2 * it + channel) >= threshold }
    }
    samples.copyInto(saved, 0, 2 * start, 2 * end)
    return cue
  }

  private fun selectLengths(limit: Int, cue: LayeredAttack?) {
    var best = limit
    var lowest = Float.POSITIVE_INFINITY
    var left = Float.POSITIVE_INFINITY
    var right = Float.POSITIVE_INFINITY
    for (length in minimum..limit) {
      if (cue != null && !cue.canMatch(length)) continue
      var leftError = 0f
      var leftEnergy = 0f
      var rightError = 0f
      var rightEnergy = 0f
      // Sample across the entire block to bound the cost at high sample rates.
      val stride = 2 * (length / 64).coerceAtLeast(1)
      var i = 0
      while (i < 2 * length) {
        val j = i + 2 * length
        // Two consecutive strides avoid repeatedly sampling the same phase.
        val step = if (i < length) stride else stride + 2
        if (cue != null && (cue.contains(i / 2) || cue.contains(j / 2))) {
          i += step
          continue
        }
        val a = samples[i]
        val b = samples[j]
        val c = samples[i + 1]
        val d = samples[j + 1]
        leftError += (a - b) * (a - b)
        leftEnergy += a * a + b * b
        rightError += (c - d) * (c - d)
        rightEnergy += c * c + d * d
        i += step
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
    // A long shared period can span a whole attack. Keep it within codec
    // noise unless the independent matches are clean (e.g. adjacent bass notes).
    val floor = if (separate >= .00004f && best >= 3 * minimum) .001f else .00004f
    if (separate < .01f && lowest > maxOf(floor, 3 * separate)) return
    // Finish any unmatched output before returning to a shared splice. The
    // two channels must start the next correlated block on the same frame.
    val rest = maxOf(pending[0], pending[1])
    lengths.fill(if (rest > 0) minOf(rest, limit) else best)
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
