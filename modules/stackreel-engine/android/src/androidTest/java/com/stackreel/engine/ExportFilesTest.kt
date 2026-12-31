package com.stackreel.engine

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.UUID

class ExportFilesTest {
  @Test fun previewCleanupRemovesOnlyObsoleteAndExpiredMoviesBeforeRendering() {
    val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
    val root = File(cache, "proxy-test-${UUID.randomUUID()}")
    val directory = File(root, "StackReelPlayback")
    val version = PreviewMovies.VERSION
    val expired = System.currentTimeMillis() - 25 * 60 * 60 * 1000L
    fun name(digit: String, revision: Int = version) = "v$revision-${digit.repeat(64)}.mp4"
    fun movie(name: String) = File(directory, name).apply { writeText("ready") }
    try {
      directory.mkdirs()
      val old = movie(name("1", version - 1))
      val stale = movie(name("2")).apply { setLastModified(expired) }
      val active = movie(name("3")).apply { setLastModified(expired) }
      val target = movie(name("4")).apply { setLastModified(expired) }
      val fresh = movie(name("5"))
      val future = movie(name("6", version + 1))
      val other = movie("v2-private.mp4").apply { setLastModified(expired) }
      val folder = File(directory, name("7", version - 1)).apply { mkdir() }
      val partial = ExportFiles(directory).workingFile.apply { writeText("partial") }
      val exported = File(root, "StackReelExports/${old.name}").apply { parentFile!!.mkdirs(); writeText("saved") }
      PreviewMovies.trimCache(target, setOf(active.path))
      PreviewMovies.trimCache(File(exported.parentFile, target.name), emptySet())
      assertFalse(old.exists())
      assertFalse(stale.exists())
      for (keep in listOf(active, target, fresh, future, other, folder, partial, exported)) {
        assertTrue("Unexpectedly removed ${keep.name}", keep.exists())
      }
    } finally {
      root.deleteRecursively()
    }
  }

  @Test fun previewBudgetCountsPlayingAndPublishedMoviesBeforeKeepingNewest() {
    val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
    val root = File(cache, "proxy-test-${UUID.randomUUID()}")
    val directory = File(root, "StackReelPlayback")
    fun movie(digit: String) = File(directory, "v${PreviewMovies.VERSION}-${digit.repeat(64)}.mp4").apply {
      writeText("ready")
    }
    try {
      directory.mkdirs()
      val active = movie("1")
      val target = movie("2")
      val older = movie("3").apply { setLastModified(System.currentTimeMillis() - 60_000L) }
      val recent = movie("4")
      PreviewMovies.trimCache(target, setOf(active.path), limitBytes = 3 * target.length())
      assertTrue(active.exists() && target.exists() && recent.exists())
      assertFalse(older.exists())
    } finally {
      root.deleteRecursively()
    }
  }

  @Test fun playbackRecoveryRemovesPartialsAndReusesFinishedMovies() {
    val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
    val root = File(cache, "proxy-test-${UUID.randomUUID()}")
    val directory = File(root, "StackReelPlayback")
    try {
      directory.mkdirs()
      val oldPartial = File(directory, "preview-interrupted.mp4").apply { writeText("partial") }
      val cached = File(directory, "v2-old.mp4").apply { writeText("ready") }
      val output = ExportFiles(directory)
      assertFalse(oldPartial.exists())
      assertTrue(cached.exists())
      output.workingFile.writeText("new")
      val next = output.publish("v2-new.mp4")
      assertTrue(next.name == "v2-new.mp4" && next.readText() == "new")
    } finally {
      root.deleteRecursively()
    }
  }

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
