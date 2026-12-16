package com.stackreel.engine

import android.graphics.Bitmap
import android.graphics.Color
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class RenderScratchTest {
  @Test fun failedFrameWritesKeepTheOriginalStorageError() {
    val frame = Bitmap.createBitmap(8, 12, Bitmap.Config.ARGB_8888)
    val full = IOException("No space left on device")
    try {
      val output = object : OutputStream() {
        override fun write(value: Int): Unit = throw full
      }
      assertSame(full, assertThrows(IOException::class.java) { frame.writeRenderPng(output) })
    } finally {
      frame.recycle()
    }
  }

  @Test fun concurrentRendersKeepTheirOwnPicturesWithoutLeavingNamedFiles() {
    val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
    val directory = File(cache, "scratch-test-${UUID.randomUUID()}").apply { check(mkdir()) }
    val red = Bitmap.createBitmap(8, 12, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
    val blue = Bitmap.createBitmap(8, 12, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.BLUE) }
    val workers = Executors.newFixedThreadPool(2)
    fun checkFiles() = assertTrue("A named temporary file survived", directory.walkTopDown().none { it.isFile })
    fun checkPicture(store: RenderScratch, offset: Long, expected: Bitmap) {
      val image = store.read(offset)
      try {
        assertEquals(expected.width, image.width)
        assertEquals(expected.height, image.height)
        assertEquals(expected.getPixel(4, 6), image.getPixel(4, 6))
      } finally { image.recycle() }
    }
    try {
      RenderScratch(directory).use { continuing ->
        val closing = RenderScratch(directory)
        val (closedOffset, blueOffset) = closing.use { first ->
          val start = CountDownLatch(1)
          val left = workers.submit<Long> {
            start.await()
            first.append(red)
          }
          val right = workers.submit<Long> {
            start.await()
            continuing.append(blue)
          }
          start.countDown()
          val firstOffset = left.get(10, TimeUnit.SECONDS)
          val secondOffset = right.get(10, TimeUnit.SECONDS)
          checkPicture(first, firstOffset, red)
          checkPicture(continuing, secondOffset, blue)
          assertTrue(first.bytes > 0 && continuing.bytes > 0)
          checkFiles()
          firstOffset to secondOffset
        }
        assertThrows(Exception::class.java) { closing.read(closedOffset) }
        checkPicture(continuing, blueOffset, blue)
        val next = continuing.append(red)
        assertTrue(next > blueOffset)
        checkPicture(continuing, next, red)
        checkPicture(continuing, blueOffset, blue)
        checkFiles()
      }
      checkFiles()
    } finally {
      workers.shutdownNow()
      red.recycle()
      blue.recycle()
      directory.deleteRecursively()
    }
  }
}
