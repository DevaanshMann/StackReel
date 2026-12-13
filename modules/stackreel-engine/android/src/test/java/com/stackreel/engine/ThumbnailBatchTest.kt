package com.stackreel.engine

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ThumbnailBatchTest {
  @Test fun slowReadsLeaveTheCallingQueueFreeAndRunOneBatchAtATime() = runBlocking {
    val started = CompletableDeferred<Unit>()
    val release = CountDownLatch(1)
    val finished = AtomicBoolean(false)
    val nextStarted = CountDownLatch(1)
    val first = async {
      runThumbnailBatch {
        started.complete(Unit)
        check(release.await(5, TimeUnit.SECONDS)) { "The calling queue stalled during a thumbnail read" }
        finished.set(true)
        listOf("first", null, "last")
      }
    }
    try {
      withTimeout(5_000) { started.await() }
      val second = async(start = CoroutineStart.UNDISPATCHED) {
        runThumbnailBatch {
          nextStarted.countDown()
          finished.get()
        }
      }
      // This coroutine shares the single calling thread with both thumbnail requests.
      val foreground = async { release.count }
      assertEquals(1L, withTimeout(5_000) { foreground.await() })
      assertFalse("Thumbnail reads overlapped", nextStarted.await(200, TimeUnit.MILLISECONDS))
      release.countDown()
      assertTrue("The second read started before the first finished", second.await())
      assertEquals(listOf("first", null, "last"), first.await())
    } finally { release.countDown() }
  }

  @Test fun cancellingTheCallerInterruptsAnActiveReadAndFreesTheNextBatch() = runBlocking {
    val started = CompletableDeferred<Unit>()
    val interrupted = CountDownLatch(1)
    val read = launch {
      runThumbnailBatch {
        started.complete(Unit)
        try {
          CountDownLatch(1).await(5, TimeUnit.SECONDS)
        } catch (error: InterruptedException) {
          interrupted.countDown()
          throw error
        }
      }
    }
    withTimeout(5_000) { started.await() }
    read.cancelAndJoin()
    assertTrue("The cancelled read kept its worker", interrupted.count == 0L)
    assertEquals("next", runThumbnailBatch { "next" })
  }
}
