package com.stackreel.engine

import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MimeTypes
import androidx.media3.transformer.Composition
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

class StackReelEngineModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val jobs = mutableMapOf<String, Export>()
  private class Export(val file: File, val promise: Promise) {
    var prepare: Job? = null
    var encoder: Transformer? = null
  }

  override fun definition() = ModuleDefinition {
    Name("StackReelEngine")
    Events("onExportProgress")
    AsyncFunction("probeVideo") { uri: String -> LocalMedia.probe(LocalMedia.file(uri), true) }
    AsyncFunction("probeAudio") { uri: String -> LocalMedia.probe(LocalMedia.file(uri), false) }
    AsyncFunction("getVideoThumbnails") { uri: String, timesUs: List<Double> ->
      LocalMedia.thumbnails(LocalMedia.file(uri), timesUs)
    }
    AsyncFunction("exportMP4") { source: String, id: String, promise: Promise ->
      start(source, id, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancelExport") { id: String -> cancel(id) }.runOnQueue(Queues.MAIN)
    OnDestroy {
      main.post { jobs.keys.toList().forEach(::cancel); scope.cancel() }
    }
    View(ReelPreview::class) {
      Events("onReady", "onPositionChange", "onError")
      Prop("source") { view: ReelPreview, value: String? -> view.source = value }
      Prop("playing") { view: ReelPreview, value: Boolean -> view.playing = value }
      Prop("looping") { view: ReelPreview, value: Boolean -> view.looping = value }
      AsyncFunction("seekTo") { view: ReelPreview, seconds: Double, promise: Promise ->
        view.seekTo(seconds, promise)
      }.runOnQueue(Queues.MAIN)
      OnViewDestroys { view: ReelPreview -> view.dispose() }
    }
  }

  private fun progress(id: String, fraction: Double) {
    sendEvent("onExportProgress", mapOf("exportId" to id, "progress" to fraction))
  }

  private fun start(source: String, id: String, promise: Promise) {
    val context = requireNotNull(appContext.reactContext).applicationContext
    if (jobs.containsKey(id)) {
      promise.reject("ERR_DUPLICATE_EXPORT", "An export with that ID is already active.", null)
      return
    }
    val directory = File(context.cacheDir, "StackReelExports").apply { mkdirs() }
    val job = Export(File(directory, "${UUID.randomUUID()}.mp4"), promise)
    jobs[id] = job
    job.prepare = scope.launch {
      try {
        val composition = withContext(Dispatchers.IO) { ReelComposition(context, source).build() }
        val encoder = Transformer.Builder(context).setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
          .addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, result: ExportResult) {
              if (jobs[id] !== job) return
              jobs.remove(id)
              progress(id, 1.0)
              promise.resolve(mapOf("uri" to Uri.fromFile(job.file).toString()))
            }
            override fun onError(composition: Composition, result: ExportResult, error: ExportException) {
              fail(id, job, error)
            }
          }).build()
        job.encoder = encoder
        encoder.start(composition, job.file.path)
        val holder = ProgressHolder()
        main.post(object : Runnable {
          override fun run() {
            if (jobs[id] !== job) return
            if (encoder.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) progress(id, holder.progress / 100.0)
            main.postDelayed(this, 150)
          }
        })
      } catch (error: CancellationException) { throw error }
      catch (error: Exception) { fail(id, job, error) }
    }
  }

  private fun fail(id: String, job: Export, error: Exception) {
    if (jobs[id] !== job) return
    jobs.remove(id)
    job.file.delete()
    job.promise.reject("ERR_EXPORT_FAILED", error.cause?.message ?: error.message, error)
  }

  private fun cancel(id: String) {
    val job = jobs.remove(id) ?: return
    job.prepare?.cancel()
    job.encoder?.cancel()
    job.file.delete()
    job.promise.reject("ERR_EXPORT_CANCELLED", "The export was cancelled.", null)
  }
}
