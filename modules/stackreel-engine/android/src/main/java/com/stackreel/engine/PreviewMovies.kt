package com.stackreel.engine

import android.content.Context
import androidx.media3.common.MimeTypes
import androidx.media3.transformer.Composition
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Playback-only cache. Pausing, scrubbing and editing never enqueue an encode. */
internal object PreviewMovies {
  suspend fun prepare(context: Context, source: String, reel: ReelComposition): File {
    val directory = File(context.cacheDir, "StackReelPlayback").apply { mkdirs() }
    val hash = MessageDigest.getInstance("SHA-256").digest(source.toByteArray()).joinToString("") { "%02x".format(it) }
    val target = File(directory, "v1-$hash.mp4")
    if (target.isFile && target.length() > 0) {
      target.setLastModified(System.currentTimeMillis())
      return target
    }
    val composition = withContext(Dispatchers.IO) { reel.build() }
    val temporary = File.createTempFile("preview-", ".mp4", directory)
    try {
      suspendCancellableCoroutine { continuation ->
        val transformer = Transformer.Builder(context).setVideoMimeType(MimeTypes.VIDEO_H264)
          .setAudioMimeType(MimeTypes.AUDIO_AAC).addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, result: ExportResult) {
              if (continuation.isActive) continuation.resume(Unit)
            }
            override fun onError(composition: Composition, result: ExportResult, error: ExportException) {
              if (continuation.isActive) continuation.resumeWithException(error)
            }
          }).build()
        transformer.start(composition, temporary.path)
        continuation.invokeOnCancellation {
          android.os.Handler(android.os.Looper.getMainLooper()).post { transformer.cancel(); temporary.delete() }
        }
      }
      check(temporary.renameTo(target) || target.isFile)
      // Old proxy removal never touches footage, drafts, or retained exports.
      val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
      directory.listFiles()?.filter { it != target && it.lastModified() < cutoff }?.forEach { it.delete() }
      return target
    } finally {
      temporary.delete()
    }
  }
}
