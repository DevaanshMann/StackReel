package com.stackreel.engine

import android.content.Context
import androidx.media3.transformer.Composition
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Playback-only cache. Pausing, scrubbing and editing never enqueue an encode. */
internal object PreviewMovies {
  internal const val VERSION = 17
  private const val DIRECTORY = "StackReelPlayback"
  private const val LIMIT_BYTES = 64L * 1024 * 1024
  private val movieName = Regex("""v([0-9]+)-[0-9a-fA-F]{64}\.mp4""")
  private val cacheLock = Mutex()

  // Snapshot players on the main thread and keep lookups and eviction serialized
  // on disk. The encoder runs outside this lock.
  private suspend fun <T> withCache(block: (Set<String>) -> T): T = cacheLock.withLock {
    val activePaths = ReelPreview.activeMoviePaths()
    withContext(Dispatchers.IO) { block(activePaths) }
  }

  private fun File.checkedPath() = try { canonicalFile } catch (error: IOException) {
    Log.w("StackReel", "Skipping unreadable playback cache entry", error)
    null
  }

  // Only finished playback movies are eligible. Keep live views and the requested
  // target even when they alone exceed the cache budget.
  internal fun trimCache(target: File, activePaths: Set<String>, limitBytes: Long? = null) {
    val directory = target.parentFile ?: return
    val root = directory.parentFile ?: return
    val canonical = File(root.checkedPath() ?: return, DIRECTORY)
    if (directory.name != DIRECTORY || directory.checkedPath() != canonical) return
    val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
    var retained = target.length()
    fun discard(file: File) {
      if (!file.delete() && file.exists()) {
        Log.w("StackReel", "Could not remove an old playback movie")
        retained += file.length()
      }
    }
    val candidates = mutableListOf<File>()
    for (file in directory.listFiles().orEmpty()) {
      val version = movieName.matchEntire(file.name)?.groupValues?.get(1)?.toIntOrNull() ?: continue
      if (file == target || version > VERSION || !file.isFile || file.checkedPath() != File(canonical, file.name)) continue
      when {
        file.path in activePaths -> retained += file.length()
        version < VERSION || file.lastModified() < cutoff -> discard(file)
        limitBytes != null -> candidates.add(file)
      }
    }
    if (limitBytes == null) return
    for (file in candidates.sortedByDescending { it.lastModified() }) {
      if (retained + file.length() > limitBytes) discard(file)
      else retained += file.length()
    }
  }

  suspend fun prepare(context: Context, source: String, reel: ReelComposition): File {
    val (target, output) = withCache { active ->
      val directory = File(context.cacheDir, DIRECTORY).apply { mkdirs() }
      ExportFiles.recover(directory)
      val version = source + reel.assetVersions()
      val hash = MessageDigest.getInstance("SHA-256").digest(version.toByteArray()).joinToString("") { "%02x".format(it) }
      val movie = File(directory, "v$VERSION-$hash.mp4")
      if (movie.isFile && movie.length() > 0) {
        movie.setLastModified(System.currentTimeMillis())
        movie to null
      } else {
        trimCache(movie, active)
        movie to ExportFiles(directory)
      }
    }
    if (output == null) return target
    val temporary = output.workingFile
    val scratch = RenderScratch(context.cacheDir)
    try {
      val composition = runInterruptible(Dispatchers.IO) { reel.build(scratch = scratch) }
      suspendCancellableCoroutine { continuation ->
        val dissolve = reel.transitions.any { it.getString("type") == "crossfade" }
        val transformer = reelEncoder(context, dissolvePreview = dissolve).addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, result: ExportResult) {
              if (continuation.isActive) continuation.resume(Unit)
            }
            override fun onError(composition: Composition, result: ExportResult, error: ExportException) {
              if (continuation.isActive) continuation.resumeWithException(error)
            }
          }).build()
        transformer.start(composition, temporary.path)
        continuation.invokeOnCancellation {
          val cancel = Runnable {
            try {
              transformer.cancel()
            } catch (error: RuntimeException) {
              android.util.Log.w("StackReel", "Could not release the playback encoder cleanly.", error)
            } finally {
              temporary.delete()
            }
          }
          if (Looper.myLooper() == Looper.getMainLooper()) cancel.run()
          else Handler(Looper.getMainLooper()).post(cancel)
        }
      }
      withCache { active ->
        output.publish(target.name)
        trimCache(target, active, LIMIT_BYTES)
      }
      return target
    } finally {
      scratch.close()
      temporary.delete()
    }
  }
}
