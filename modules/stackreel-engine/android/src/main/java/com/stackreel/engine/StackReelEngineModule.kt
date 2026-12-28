package com.stackreel.engine

import android.net.Uri
import android.util.Log
import android.os.Handler
import android.os.Looper
import androidx.media3.transformer.Composition
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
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
import kotlinx.coroutines.runInterruptible
import java.io.File

class StackReelEngineModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val jobs = mutableMapOf<String, Export>()
  private class Export(val output: ExportFiles, val scratch: RenderScratch, val promise: Promise) {
    var prepare: Job? = null
    var encoder: Transformer? = null
  }

  override fun definition() = ModuleDefinition {
    Name("StackReelEngine")
    Events("onExportProgress")
    OnCreate {
      appContext.reactContext?.cacheDir?.let {
        ExportFiles.recover(File(it, "StackReelExports"))
        ExportFiles.recover(File(it, "StackReelPlayback"))
      }
    }
    AsyncFunction("probeVideo") { uri: String, promise: Promise -> probe(uri, true, promise) }
    AsyncFunction("probeAudio") { uri: String, promise: Promise -> probe(uri, false, promise) }
    AsyncFunction("saveExportToDirectory") Coroutine { sourceUri: String, treeUri: String, baseName: String ->
      val context = requireNotNull(appContext.reactContext).applicationContext
      runInterruptible(Dispatchers.IO) { ScopedExportFile.save(context, sourceUri, treeUri, baseName) }
    }
    AsyncFunction("getVideoThumbnails") Coroutine { uri: String, timesUs: List<Double> ->
      runThumbnailBatch { LocalMedia.thumbnails(LocalMedia.file(uri), timesUs) }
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

  private fun probe(uri: String, video: Boolean, promise: Promise) {
    try {
      promise.resolve(LocalMedia.probe(LocalMedia.file(uri), video))
    } catch (error: IncompleteMediaException) {
      // A thrown exception adds native function and class names to the import alert.
      promise.reject("ERR_INCOMPLETE_MEDIA", error.message, error)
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
    val job = Export(ExportFiles(File(context.cacheDir, "StackReelExports")), RenderScratch(context.cacheDir), promise)
    ReelPreview.beginExport()
    jobs[id] = job
    job.prepare = scope.launch {
      try {
        val composition = runInterruptible(Dispatchers.IO) { ReelComposition(context, source).build(scratch = job.scratch) }
        val encoder = reelEncoder(context)
          .addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, result: ExportResult) {
              if (jobs[id] !== job) return
              val movie = try {
                job.output.publish()
              } catch (error: Exception) {
                fail(id, job, error)
                return
              }
              jobs.remove(id)
              job.scratch.close()
              ReelPreview.endExport()
              progress(id, 1.0)
              promise.resolve(mapOf("uri" to Uri.fromFile(movie).toString()))
            }
            override fun onError(composition: Composition, result: ExportResult, error: ExportException) {
              fail(id, job, error)
            }
          }).build()
        job.encoder = encoder
        encoder.start(composition, job.output.workingFile.path)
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
    job.scratch.close()
    ReelPreview.endExport()
    job.output.workingFile.delete()
    job.promise.reject("ERR_EXPORT_FAILED", renderErrorMessage(error), error)
  }

  private fun cancel(id: String) {
    val job = jobs.remove(id) ?: return
    finishCancelledExport(
      stop = { job.prepare?.cancel(); job.encoder?.cancel() },
      discard = { job.scratch.close(); job.output.workingFile.delete() },
      restore = { ReelPreview.endExport() },
      settle = { job.promise.reject("ERR_EXPORT_CANCELLED", "The export was cancelled.", null) }
    )
  }
}

// Keep a single retriever active without making soundtrack imports wait on Expo's shared queue.
private val thumbnailDispatcher = Dispatchers.IO.limitedParallelism(1)

internal suspend fun <T> runThumbnailBatch(read: () -> T): T = runInterruptible(thumbnailDispatcher, read)

// Drivers can throw while releasing an encoder that has already entered an error state.
// The remaining cleanup and the caller's completion still belong to this cancellation.
internal fun finishCancelledExport(stop: () -> Unit, discard: () -> Unit, restore: () -> Unit, settle: () -> Unit) {
  releaseReelResource("export encoder", stop)
  releaseReelResource("partial movie", discard)
  releaseReelResource("editing preview", restore)
  settle()
}

internal fun releaseReelResource(resource: String, release: () -> Unit) {
  try { release() }
  catch (error: RuntimeException) { Log.w("StackReelEngine", "Could not release $resource", error) }
}
