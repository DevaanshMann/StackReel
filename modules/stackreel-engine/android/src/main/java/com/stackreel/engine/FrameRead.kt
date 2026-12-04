package com.stackreel.engine

import androidx.media3.common.VideoFrameProcessingException
import java.util.concurrent.ExecutionException
import java.util.concurrent.Future
import java.util.concurrent.TimeoutException

/** Media3 rebuilds its failed player on the next frame request. Re-submit the same
 * timestamp once when its video processor times out, keeping the authored picture. */
internal fun <T> readFrameAt(positionMs: Long, request: (Long) -> Future<T>): T {
  fun read(): T {
    val future = request(positionMs)
    try { return future.get() }
    finally { future.cancel(false) }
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
