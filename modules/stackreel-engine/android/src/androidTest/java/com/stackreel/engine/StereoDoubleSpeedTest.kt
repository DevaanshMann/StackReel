package com.stackreel.engine

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.cos
import kotlin.math.roundToInt
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StereoDoubleSpeedTest {
  private fun render(rate: Int, floating: Boolean, frames: Int, packet: Int, sample: (Int) -> Float): FloatArray {
    val encoding = if (floating) C.ENCODING_PCM_FLOAT else C.ENCODING_PCM_16BIT
    val format = AudioProcessor.AudioFormat(rate, 2, encoding)
    val processor = StereoDoubleSpeed()
    assertEquals(format, processor.configure(format))
    processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
    val buffer = ByteBuffer.allocateDirect(packet * format.bytesPerFrame).order(ByteOrder.nativeOrder())
    val result = FloatArray((frames + 1) / 2)
    var count = 0
    fun consume(output: ByteBuffer) {
      fun next() = if (floating) output.float else output.short / 32768f
      while (output.hasRemaining()) {
        val left = next()
        assertEquals("Opposite polarity at $count", -left, next(), .00004f)
        result[count++] = left
      }
    }
    for (start in 0 until frames step packet) {
      buffer.clear()
      for (i in start until minOf(frames, start + packet)) {
        val value = sample(i)
        if (floating) buffer.putFloat(value).putFloat(-value)
        else {
          val pcm = (value * 32768).roundToInt()
          buffer.putShort(pcm.toShort()).putShort((-pcm).toShort())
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
    assertEquals(result.size, count)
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
}
