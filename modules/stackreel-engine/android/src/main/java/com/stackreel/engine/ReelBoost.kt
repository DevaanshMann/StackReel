package com.stackreel.engine

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.UnhandledAudioFormatException
import androidx.media3.common.audio.BaseAudioProcessor
import java.nio.ByteBuffer
import kotlin.math.roundToInt

/** Media3 gain envelopes attenuate. Apply any positive track trim explicitly before its envelope. */
internal class ReelBoost(private val gain: Double) : BaseAudioProcessor() {
  override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat {
    if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT) {
      throw UnhandledAudioFormatException(inputAudioFormat)
    }
    return inputAudioFormat
  }

  override fun queueInput(inputBuffer: ByteBuffer) {
    val output = replaceOutputBuffer(inputBuffer.remaining())
    if (inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT) {
      while (inputBuffer.hasRemaining()) output.putFloat((inputBuffer.float * gain).toFloat().coerceIn(-1f, 1f))
    } else {
      while (inputBuffer.hasRemaining()) {
        val value = (inputBuffer.short * gain).roundToInt()
        output.putShort(value.coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
      }
    }
    output.flip()
  }
}
