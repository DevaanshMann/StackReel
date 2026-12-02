package com.stackreel.engine

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.UUID

class ExportFilesTest {
  @Test fun recoveryKeepsFinishedMoviesAndConcurrentWork() {
    val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
    val directory = File(cache, "export-test-${UUID.randomUUID()}")
    val unfinished = File(directory, "in-progress/interrupted.mp4")
    val existing = File(directory, "previous.mp4")
    val bytes = byteArrayOf(1, 2, 3)
    try {
      unfinished.parentFile!!.mkdirs()
      unfinished.writeBytes(bytes)
      existing.writeBytes(bytes)
      val next = ExportFiles(directory)
      assertFalse(unfinished.exists())
      assertArrayEquals(bytes, existing.readBytes())

      next.workingFile.writeBytes(bytes)
      val concurrent = ExportFiles(directory)
      concurrent.workingFile.writeBytes(bytes)
      ExportFiles.recover(directory)
      val published = next.publish()
      assertFalse(next.workingFile.exists())
      assertTrue(concurrent.workingFile.exists())
      assertTrue(published.parentFile == directory)
      assertArrayEquals(bytes, published.readBytes())
    } finally {
      directory.deleteRecursively()
    }
  }
}
