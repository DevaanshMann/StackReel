package com.stackreel.engine

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Random
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StereoDoubleSpeedTest {
  private fun render(rate: Int, floating: Boolean, frames: Int, packet: Int, sample: (Int) -> Float): FloatArray {
    val (left, right) = renderStereo(rate, floating, frames, packet, sample)
    for (i in left.indices) assertEquals("Opposite polarity at $i", -left[i], right[i], .00004f)
    return left
  }

  private fun renderStereo(rate: Int, floating: Boolean, frames: Int, packet: Int,
                           sample: (Int) -> Float, right: ((Int) -> Float)? = null): List<FloatArray> {
    val encoding = if (floating) C.ENCODING_PCM_FLOAT else C.ENCODING_PCM_16BIT
    val format = AudioProcessor.AudioFormat(rate, 2, encoding)
    val processor = StereoDoubleSpeed()
    assertEquals(format, processor.configure(format))
    processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
    val buffer = ByteBuffer.allocateDirect(packet * format.bytesPerFrame).order(ByteOrder.nativeOrder())
    val result = List(2) { FloatArray((frames + 1) / 2) }
    var count = 0
    fun consume(output: ByteBuffer) {
      fun next() = if (floating) output.float else output.short / 32768f
      while (output.hasRemaining()) {
        for (channel in result) channel[count] = next()
        count++
      }
    }
    for (start in 0 until frames step packet) {
      buffer.clear()
      for (i in start until minOf(frames, start + packet)) {
        val value = sample(i)
        if (floating) buffer.putFloat(value).putFloat(right?.invoke(i) ?: -value)
        else {
          val pcm = (value * 32768).roundToInt()
          val other = if (right == null) -pcm else (right(i) * 32768).roundToInt()
          buffer.putShort(pcm.toShort()).putShort(other.toShort())
        }
      }
      buffer.flip()
      processor.queueInput(buffer)
      val current = processor.output
      // Media3 can signal EOS while downstream still owns this output.
      if (start + packet >= frames) processor.queueEndOfStream()
      consume(current)
    }
    processor.queueInput(AudioProcessor.EMPTY_BUFFER)
    consume(processor.output)
    assertTrue(processor.isEnded)
    assertEquals(result.first().size, count)
    return result
  }

  @Test fun outputKeepsStereoPhaseAndLengthAcrossPacketBoundaries() {
    for (rate in listOf(44_100, 48_000)) for (floating in listOf(false, true)) {
      fun signal(i: Int) = (.6 * cos(2 * Math.PI * 437 * i / rate)).toFloat()
      val frames = rate + 1
      val whole = render(rate, floating, frames, frames, ::signal)
      assertArrayEquals(whole, render(rate, floating, frames, 193, ::signal), 0f)
      assertTrue(whole.last() != 0f)
    }
  }

  @Test fun aShortAttackSurvivesEitherSideOfASilentSplice() {
    for (position in listOf(0, 191, 192, 383, 384)) {
      val result = render(48_000, false, 385, 127) { if (it == position) .75f else 0f }
      assertEquals("Click at $position", 1, result.count { it == .75f })
    }
  }

  @Test fun briefBurstsCrossingASpliceRetainTheirAttack() {
    // At 48 kHz the first two 4 ms blocks meet at sample 192. A burst
    // straddling that seam can disappear if both halves fade towards silence.
    // Exercise both a short end-of-stream tail and normal streaming lookahead.
    for (frames in listOf(385, 4_800)) for (length in listOf(2, 48, 96, 192)) {
      val result = render(48_000, false, frames, 127) { i ->
        val offset = i - 191.5
        if (abs(offset) < length / 2) (.75 * cos(2 * Math.PI * offset / 48)).toFloat() else 0f
      }
      val peak = result.maxOf { abs(it) }
      assertTrue("$length-frame burst in $frames frames peaked at $peak", peak >= .5f)
    }
  }

  @Test fun similarBurstsInOneWindowRemainSeparateAtDoubleSpeed() {
    val centers = listOf(20, 54)
    val result = render(48_000, false, 4_800, 127) { i ->
      if (centers.any { abs(i - it * 48) < 48 }) (.75 * cos(2 * Math.PI * i / 48)).toFloat() else 0f
    }
    for (ms in centers) {
      val at = ms * 48 / 2
      val peak = (at - 144 until at + 144).maxOf { abs(result[it]) }
      assertTrue("Burst at $ms ms peaked at $peak after retiming", peak >= .5f)
    }
  }

  @Test fun aFinalCueShorterThanOneSpliceKeepsItsPeak() {
    val frames = 144 // 3 ms at 48 kHz, shorter than the minimum search period.
    for (silence in listOf(0, 72 * 48)) {
      val result = render(48_000, false, silence + frames, 64) { i ->
        val t = i - silence
        if (t < 0) 0f else (.75 * sin(Math.PI * t / frames) * cos(2 * Math.PI * t / 48)).toFloat()
      }
      assertEquals(.75f, result.maxOf { abs(it) }, .00004f)
    }
  }

  @Test fun shortCueSurvivesAfterCloselySpacedTones() {
    val rate = 48_000
    val end = 4_714
    val cue = end + 4 * 48
    fun sample(i: Int, right: Boolean): Float {
      if (i < end) {
        val phase = 2 * Math.PI * i / rate
        return (.1 * sin(if (right) phase * 1010 + .5 else phase * 1000)).toFloat()
      }
      if (i !in cue until cue + 96) return 0f
      val t = i - cue + .5
      val burst = .75 * sin(Math.PI * t / 96) * sin(2 * Math.PI * 3000 * t / rate)
      return (if (right) -burst else burst).toFloat()
    }
    val channels = renderStereo(rate, false, rate / 5, 517, { sample(it, false) }, { sample(it, true) })
    for (channel in channels) {
      val peak = (cue / 2 - 144 until cue / 2 + 144).maxOf { abs(channel[it]) }
      assertTrue("Cue after 4 ms of silence peaked at $peak", peak > .5f)
    }
  }

  @Test fun briefStereoCuesRemainAudibleOverContinuousBackgroundTones() {
    val rate = 48_000
    val tones = intArrayOf(440, 680)
    val centers = intArrayOf(243 * 48, 743 * 48)
    fun sample(i: Int, channel: Int): Float {
      val background = .045 * sin(2 * Math.PI * tones[channel] * i / rate)
      // A 4 ms left cue and an 8 ms right cue, both with tapered edges.
      val width = if (channel == 0) 4 * 48 else 8 * 48
      val t = i - centers[channel] + .5
      val cue = if (abs(t) < width / 2) .75 * cos(Math.PI * t / width) * sin(2 * Math.PI * 3000 * t / rate) else 0.0
      return (background + cue).toFloat()
    }
    val channels = renderStereo(rate, false, rate, 1024, { sample(it, 0) }, { sample(it, 1) })
    for ((channel, samples) in channels.withIndex()) {
      val center = centers[channel] / 2
      val window = center - 8 * 48 until center + 8 * 48
      val peak = window.maxOf { abs(samples[it]) }
      assertTrue("Channel $channel cue peaked at $peak", peak >= .45f)
      assertTrue("Channel $channel cue leaked", window.maxOf { abs(channels[1 - channel][it]) } < .05f)
      // Measure complete cycles before, between and after the cues.
      for (ms in listOf(25, 225, 425)) {
        val reading = AudioReading(tones)
        for (i in ms * 48 until (ms + 50) * 48) reading.add(samples[i].toDouble(), rate)
        assertEquals("Channel $channel background at $ms ms", .045, reading.amplitude(tones[channel]), .008)
      }
    }
  }

  @Test fun closelySpacedStereoTapsKeepTheirTimingAndChannels() {
    val rate = 48_000
    val gap = 12 * 48
    val width = 2 * 48
    val centers = IntArray(3) { rate / 8 + it * gap }
    fun sample(i: Int, channel: Int): Float {
      val hz = if (channel == 0) 440 else 680
      val background = (.045 * sin(2 * Math.PI * i * hz / rate)).toFloat()
      for (tap in channel..centers.lastIndex step 2) {
        val t = i - centers[tap] + width / 2 + .5
        if (t > 0 && t < width) {
          val burst = .65 * sin(Math.PI * t / width) * cos(2 * Math.PI * 3050 * t / rate)
          return (background + if (channel == 0) burst else -burst).toFloat()
        }
      }
      return background
    }
    val channels = renderStereo(rate, false, rate, 517, { sample(it, 0) }, { sample(it, 1) })
    for ((tap, center) in centers.withIndex()) {
      // At 2×, adjacent taps are 6 ms apart. Check disjoint 6 ms windows.
      val window = center / 2 - gap / 4 until center / 2 + gap / 4
      val channel = tap % 2
      val peak = window.maxOf { abs(channels[channel][it]) }
      val other = window.maxOf { abs(channels[1 - channel][it]) }
      assertTrue("Tap $tap peaked at $peak", peak >= .45f)
      assertTrue("Tap $tap had opposite-channel peak $other", other < .05f)
    }
  }

  @Test fun sharedClickStaysAlignedOverDifferentStereoTones() {
    val rate = 48_000
    val mark = rate / 4
    fun sample(i: Int, hz: Int, click: Float) =
      (.024 * sin(2 * Math.PI * hz * i / rate)).toFloat() + if (i == mark) click else 0f
    val (left, right) = renderStereo(rate, false, rate, 517,
      { sample(it, 1000, .75f) }, { sample(it, 1010, -.75f) })
    val hit = left.indices.maxBy { left[it] }
    assertEquals("Stereo click alignment", hit, right.indices.minBy { right[it] })
    assertTrue("Click at frame $hit", abs(hit - mark / 2) <= 8 * 48)
    assertTrue("Click levels ${left[hit]}, ${right[hit]}", left[hit] >= .5f && right[hit] <= -.5f)
  }

  @Test fun aBriefTapRemainsAudibleOverHiss() {
    val rate = 48_000
    val width = 2 * 48
    fun checkTap(hz: Int, center: Int, seed: Long) {
      val noise = Random(seed)
      fun sample(i: Int, polarity: Int): Float {
        val t = i - center + width / 2 + .5
        val tap = if (t > 0 && t < width) .65 * sin(Math.PI * t / width) * cos(2 * Math.PI * hz * t / rate) else 0.0
        return (noise.nextGaussian() * .04 + polarity * tap).toFloat()
      }
      val channels = renderStereo(rate, false, rate, 517, { sample(it, 1) }, { sample(it, -1) })
      for (channel in channels) {
        val peak = (center / 2 - 8 * 48 until center / 2 + 8 * 48).maxOf { abs(channel[it]) }
        assertTrue("$hz Hz tap over hiss peaked at $peak", peak > .45f)
      }
    }
    checkTap(3050, 3 * rate / 8, 0L)
    checkTap(500, rate / 2, 2L)
  }

  @Test fun adjacentBassTonesKeepTheirPitchAcrossLongSplices() {
    val tones = intArrayOf(71, 72)
    for (rate in listOf(44_100, 48_000)) {
      fun tone(i: Int, hz: Int) = (.2 * sin(2 * Math.PI * hz * i / rate)).toFloat()
      val channels = renderStereo(rate, false, 3 * rate, 517, { tone(it, tones[0]) }, { tone(it, tones[1]) })
      for ((channel, samples) in channels.withIndex()) {
        val reading = AudioReading(tones)
        for (i in rate / 4 until 5 * rate / 4) reading.add(samples[i].toDouble(), rate)
        assertEquals("Bass channel $channel at $rate Hz", .20, reading.amplitude(tones[channel]), .04)
      }
    }
  }

  @Test fun stereoPhaseRecoversWhenDifferentTonesBecomeTheSameWaveform() {
    val rate = 44_100
    fun tone(i: Int, hz: Int) = (.2 * sin(2 * Math.PI * hz * i / rate)).toFloat()
    val (left, right) = renderStereo(rate, false, 2 * rate, 713,
      { tone(it, 1000) }, { i -> if (i % rate < rate / 2) tone(i, 1010) else -tone(i, 1000) })
    // In the second half of each source second the channels should cancel.
    for (offset in listOf(0, rate / 2)) {
      val residual = (rate * 3 / 10 until rate * 9 / 20).maxOf { abs(left[offset + it] + right[offset + it]) }
      assertTrue("Residual after stereo rejoin: $residual", residual < .0001f)
    }
  }

  @Test fun identicalAndAdjacentTonesKeepTheirPitchInBothChannels() {
    val rate = 44_100
    for (right in listOf(440, 444)) {
      val tones = intArrayOf(440, right)
      fun tone(i: Int, frequency: Int) = (.20 * cos(2 * Math.PI * frequency * i / rate)).toFloat()
      fun process(packet: Int) = renderStereo(rate, false, 3 * rate, packet, { tone(it, 440) }, { tone(it, right) })
      val channels = process(1024)
      if (right != 440) {
        val whole = process(3 * rate)
        for (channel in 0..1) assertArrayEquals(whole[channel], channels[channel], 0f)
      }
      for ((channel, samples) in channels.withIndex()) {
        // Measure the middle second, away from startup and tail padding.
        val reading = AudioReading(intArrayOf(440, 444))
        for (i in 0 until rate) {
          val taper = 1 - cos(2 * Math.PI * i / rate)
          reading.add(samples[rate / 4 + i] * taper, rate)
        }
        val label = "440/$right Hz channel $channel"
        assertEquals(label, .20, reading.amplitude(tones[channel]), .04)
        if (right != 440) assertEquals("$label leakage", 0.0, reading.amplitude(tones[1 - channel]), .01)
      }
    }
  }
}
