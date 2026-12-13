package com.stackreel.engine

import androidx.media3.common.VideoFrameProcessingException
import java.io.IOException
import java.util.concurrent.ExecutionException
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/** Media3 rebuilds its failed player on the next frame request. Both attempts share
 * one deadline so a lost callback cannot leave the editor or an export waiting forever. */
internal fun <T> readFrameAt(positionMs: Long, timeoutMs: Long = 20_000, request: (Long) -> Future<T>): T {
  val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
  fun read(): T {
    // A picture spanning an MP4 edit origin can start before zero. Ask the decoder
    // for the visible start of that picture, never for a negative seek position.
    val future = request(positionMs.coerceAtLeast(0))
    try {
      return future.get((deadline - System.nanoTime()).coerceAtLeast(0), TimeUnit.NANOSECONDS)
    } catch (_: TimeoutException) {
      throw IOException("The video decoder took too long to read this frame. Try again.")
    } finally { future.cancel(false) }
  }

  try {
    return read()
  } catch (failure: ExecutionException) {
    val timedOut = generateSequence(failure.cause) { it.cause }.any {
      it is VideoFrameProcessingException && it.cause is TimeoutException
    }
    if (!timedOut) throw failure
    if (Thread.currentThread().isInterrupted) throw InterruptedException("Frame reading was interrupted.")
    return read()
  }
}
