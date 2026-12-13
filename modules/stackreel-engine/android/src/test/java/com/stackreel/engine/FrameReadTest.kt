package com.stackreel.engine

import androidx.media3.common.VideoFrameProcessingException
import java.io.IOException
import java.util.concurrent.CancellationException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameReadTest {
  private fun failed(cause: Throwable) = CompletableFuture<Int>().apply { completeExceptionally(cause) }
  private fun graphicsTimeout() = IllegalStateException("Renderer failed", VideoFrameProcessingException(TimeoutException()))

  @Test fun aPictureSpanningTheEditOriginIsReadAtZero() {
    assertEquals(0L, readFrameAt(-4L) { time -> CompletableFuture.completedFuture(time) })
  }

  @Test fun aNormalReadRequestsOnlyTheSelectedInstant() {
    val times = mutableListOf<Long>()
    val result = readFrameAt(291L) { time ->
      times.add(time)
      CompletableFuture.completedFuture(7)
    }
    assertEquals(listOf(291L), times)
    assertEquals(7, result)
  }

  @Test fun aTransientGraphicsTimeoutRequestsTheIdenticalPictureAgain() {
    val times = mutableListOf<Long>()
    val result = readFrameAt(291L) { time ->
      times.add(time)
      if (times.size == 1) failed(graphicsTimeout()) else CompletableFuture.completedFuture(7)
    }
    assertEquals(listOf(291L, 291L), times)
    assertEquals(7, result)
  }

  @Test fun aSecondFailurePropagatesWithoutAnotherRequest() {
    for (last in listOf(graphicsTimeout(), IOException("Missing footage"))) {
      var calls = 0
      val error = assertThrows(ExecutionException::class.java) {
        readFrameAt<Int>(291L) { failed(if (++calls == 1) graphicsTimeout() else last) }
      }
      assertSame(last, error.cause)
      assertEquals(2, calls)
    }
  }

  @Test fun otherFailuresPropagateOnTheFirstRequest() {
    for (cause in listOf(IOException("Missing footage"), TimeoutException(), VideoFrameProcessingException("Invalid image"))) {
      var calls = 0
      val error = assertThrows(ExecutionException::class.java) {
        readFrameAt<Int>(291L) { calls++; failed(cause) }
      }
      assertSame(cause, error.cause)
      assertEquals(1, calls)
    }
  }

  @Test fun aLostCallbackEndsTheWaitAndCancelsItsPendingFuture() {
    val pending = CompletableFuture<Int>()
    var calls = 0
    val error = assertThrows(IOException::class.java) {
      readFrameAt<Int>(291L, timeoutMs = 40) { calls++; pending }
    }
    assertTrue(error.message!!.contains("Try again"))
    assertTrue(pending.isCancelled)
    assertEquals(1, calls)
  }

  @Test fun anInterruptedWaitCancelsItsPendingRequest() {
    val pending = CompletableFuture<Int>()
    var calls = 0
    try {
      assertThrows(InterruptedException::class.java) {
        readFrameAt<Int>(291L) {
          calls++
          Thread.currentThread().interrupt()
          pending
        }
      }
      assertTrue(pending.isCancelled)
      assertEquals(1, calls)
    } finally { Thread.interrupted() }
  }

  @Test fun cancellationAndInterruptionNeverStartAnotherRequest() {
    var calls = 0
    assertThrows(CancellationException::class.java) {
      readFrameAt<Int>(291L) { calls++; CompletableFuture<Int>().apply { cancel(false) } }
    }
    assertEquals(1, calls)

    calls = 0
    try {
      assertThrows(InterruptedException::class.java) {
        readFrameAt<Int>(291L) {
          calls++
          Thread.currentThread().interrupt()
          failed(graphicsTimeout())
        }
      }
      assertTrue(Thread.currentThread().isInterrupted)
      assertEquals(1, calls)
    } finally { Thread.interrupted() }
  }
}
