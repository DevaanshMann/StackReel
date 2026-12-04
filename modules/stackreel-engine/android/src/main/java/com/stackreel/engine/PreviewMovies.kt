package com.stackreel.engine

import android.content.Context
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.VideoEncoderSettings
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.runInterruptible
import android.os.Handler
import android.os.Looper
import java.io.File
import java.security.MessageDigest
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Playback-only cache. Pausing, scrubbing and editing never enqueue an encode. */
internal object PreviewMovies {
  suspend fun prepare(context: Context, source: String, reel: ReelComposition): File {
    val directory = File(context.cacheDir, "StackReelPlayback").apply { mkdirs() }
    ExportFiles.recover(directory)
    val version = source + reel.assetVersions()
    val hash = MessageDigest.getInstance("SHA-256").digest(version.toByteArray()).joinToString("") { "%02x".format(it) }
    val target = File(directory, "v8-$hash.mp4")
    if (target.isFile && target.length() > 0) {
      target.setLastModified(System.currentTimeMillis())
      return target
    }
    val output = ExportFiles(directory)
    val temporary = output.workingFile
    val scratch = RenderScratch(context.cacheDir)
    try {
      val composition = runInterruptible(Dispatchers.IO) { reel.build(scratch = scratch) }
      suspendCancellableCoroutine { continuation ->
        // A dissolve or fade changes every pixel at once. Keep the compact playback
        // movie detailed through those frames, including on conservative device encoders.
        val settings = VideoEncoderSettings.Builder().setBitrate(5_000_000).setiFrameIntervalSeconds(0.5f).build()
        val encoder = DefaultEncoderFactory.Builder(context).setRequestedVideoEncoderSettings(settings)
          .setEnableFallback(true).build()
        val transformer = reelEncoder(context).setEncoderFactory(encoder).addListener(object : Transformer.Listener {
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
      output.publish(target.name)
      // Old proxy removal never touches footage, drafts, or retained exports.
      val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
      var retained = target.length()
      for (file in directory.listFiles().orEmpty().filter { it != target && it.name.startsWith("v") }.sortedByDescending { it.lastModified() }) {
        if (file.lastModified() < cutoff || retained + file.length() > 64L * 1024 * 1024) file.delete()
        else retained += file.length()
      }
      return target
    } finally {
      scratch.close()
      temporary.delete()
    }
  }
}
