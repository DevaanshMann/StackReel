package com.stackreel.engine

import android.content.Context
import android.graphics.SurfaceTexture
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.Size
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.transformer.CompositionPlayer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import java.util.Collections
import java.util.WeakHashMap
import kotlin.math.roundToLong

internal class ReelPreview(context: Context, appContext: AppContext) : ExpoView(context, appContext),
  TextureView.SurfaceTextureListener {
  companion object {
    // Views and encoders are owned by the Android main thread.
    private val attachedViews = Collections.newSetFromMap(WeakHashMap<ReelPreview, Boolean>())
    fun activeMoviePaths() = attachedViews.mapNotNull {
      (it.player as? ExoPlayer)?.currentMediaItem?.localConfiguration?.uri?.path
    }.toSet()
    var activeExports = 0
      private set
    fun beginExport() {
      activeExports++
      attachedViews.toList().forEach { it.releasePlayback() }
    }
    fun endExport() {
      activeExports--
      if (activeExports == 0) attachedViews.toList().forEach { view ->
        releaseReelResource("preview suspension") { view.restoreAfterExport() }
      }
    }
  }

  override val shouldUseAndroidLayout = true
  private val onReady by EventDispatcher()
  private val onError by EventDispatcher()
  private val onPositionChange by EventDispatcher()
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val handler = Handler(Looper.getMainLooper())
  private val stack = FrameLayout(context)
  private val texture = TextureView(context)
  private val still = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_XY }
  private var surface: Surface? = null
  private var boundSurface: Surface? = null
  private var reel: ReelComposition? = null
  private var renderer: ReelStill? = null
  private var player: Player? = null
  private var frameJob: Job? = null
  private var playbackJob: Job? = null
  private var pendingSeek: Promise? = null
  private var positionUs = 0L
  private var lastShownUs = 0L
  private var playedFrame = false
  private var disposed = false
  private val tick = object : Runnable {
    override fun run() {
      val value = player ?: return
      if (playing && value.isPlaying) {
        if (pendingSeek == null) {
          capturePlaybackPosition(value, wantedPlayback = true)
          reportPosition()
        }
        handler.postDelayed(this, 70)
      }
    }
  }

  init {
    stack.addView(texture, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    stack.addView(still, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    addView(stack, LayoutParams(MATCH_PARENT, MATCH_PARENT))
    texture.surfaceTextureListener = this
  }

  var source: String? = null
    set(value) { if (field != value) { field = value; load(sourceChanged = true) } }

  var playing = false
    set(value) {
      if (field == value) return
      field = value
      if (value) play()
      else {
        val current = player
        if (current != null && pendingSeek == null && !current.holdingForAudio) {
          capturePlaybackPosition(current, wantedPlayback = true)
          reportPosition()
        }
        playbackJob?.cancel()
        current?.setPreviewPlaying(false)
        handler.removeCallbacks(tick)
      }
    }
  var looping = false
    set(value) { field = value; player?.repeatMode = if (value) Player.REPEAT_MODE_ALL else Player.REPEAT_MODE_OFF }

  override fun onAttachedToWindow() { super.onAttachedToWindow(); attachedViews.add(this); load() }
  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (isAttachedToWindow) {
      if (visibility != VISIBLE) releasePlayback() else if (playing) play()
    }
  }
  override fun onDetachedFromWindow() { attachedViews.remove(this); reset(); super.onDetachedFromWindow() }

  private fun load(sourceChanged: Boolean = false) {
    reset()
    if (sourceChanged) {
      abandonSeek()
      positionUs = 0
      lastShownUs = 0
      still.setImageDrawable(null)
      still.visibility = View.VISIBLE
    }
    val input = source ?: return
    if (!isAttachedToWindow || disposed) return
    try {
      val plan = ReelComposition(context, input, maxOutputWidth = 360)
      reel = plan
      positionUs = positionUs.coerceIn(0, plan.durationUs)
      renderer = ReelStill(context.applicationContext, plan)
      onReady(mapOf("durationSeconds" to plan.durationUs / 1_000_000.0))
      showFrame()
      if (playing) play()
    } catch (error: Exception) {
      pendingSeek?.reject("ERR_PREVIEW_SEEK", error.message, error)
      pendingSeek = null
      failure(error)
    }
  }

  fun seekTo(seconds: Double, promise: Promise) {
    val plan = reel
    if (!seconds.isFinite() || source == null || disposed) {
      promise.reject("ERR_PREVIEW_SEEK", "The preview is not ready.", null)
      return
    }
    pendingSeek?.reject("ERR_PREVIEW_SEEK", "The seek was superseded.", null)
    pendingSeek = promise
    positionUs = (seconds * 1_000_000).roundToLong().coerceAtLeast(0)
    // React can reattach this same native view when an editing sheet closes. Keep the
    // requested moment and complete the promise when that frame is visible again.
    if (plan == null) return
    positionUs = positionUs.coerceAtMost(plan.durationUs)
    player?.seekTo(positionUs / 1000)
    showFrame()
  }

  private fun showFrame(interrupted: Player? = null) {
    frameJob?.cancel()
    val decoder = renderer ?: return
    val target = positionUs
    frameJob = scope.launch {
      try {
        val image = decoder.render(target)
        // Focus can return, or the creator can seek, while the still is decoding.
        if (interrupted != null && (player !== interrupted || interrupted.isPlaying ||
            pendingSeek != null || positionUs != target)) return@launch
        still.setImageBitmap(image)
        still.visibility = View.VISIBLE
        if (interrupted != null) return@launch
        positionUs = target
        reportPosition()
        // Notify JS only once the frame for its requested time is in the view hierarchy.
        pendingSeek?.resolve(null)
        pendingSeek = null
      } catch (error: CancellationException) { throw error }
      catch (error: Exception) {
        if (interrupted != null) {
          android.util.Log.w("StackReel", "Could not replace the interrupted playback frame.")
          return@launch
        }
        val seek = pendingSeek
        pendingSeek = null
        if (seek != null) {
          // A rejected seek never moved the visible editor frame. Play and future
          // seeks must start from that same confirmed position.
          releasePlayback()
          positionUs = lastShownUs
          seek.reject("ERR_PREVIEW_SEEK", renderErrorMessage(error), error)
          if (target != lastShownUs) showFrame()
        } else failure(error, recoverable = true)
      }
    }
  }

  private fun play() {
    val plan = reel ?: return
    val input = source ?: return
    if (activeExports > 0 || !isAttachedToWindow || windowVisibility != VISIBLE) return
    player?.let {
      if (it.playbackState == Player.STATE_ENDED || positionUs >= plan.durationUs) {
        positionUs = 0
        it.seekTo(0)
      }
      it.setPreviewPlaying(true)
      return
    }
    if (positionUs >= plan.durationUs) positionUs = 0
    if (playbackJob?.isActive == true) return
    playbackJob = scope.launch {
      try {
        val composition = runInterruptible(Dispatchers.IO) {
          if (plan.directPlayback) plan.build(direct = true) else null
        }
        val value: Player = if (composition != null) {
          plan.directPlayer().apply { setComposition(composition, positionUs / 1000) }
        } else {
          // Overlaps and reordered footage on affected decoders use the export compositor.
          // Scrubbing, typing and trim gestures still use individual decoded frames.
          val movie = stack.withPreviewNotice { PreviewMovies.prepare(context, input, plan) }
          val renderers = DefaultRenderersFactory(context).setMediaCodecSelector(reelDecoders)
          ExoPlayer.Builder(context, renderers).build().apply {
            setSeekParameters(SeekParameters.EXACT)
            setMediaItem(MediaItem.fromUri(Uri.fromFile(movie)), positionUs / 1000)
          }
        }
        player = value
        value.addListener(object : Player.Listener {
          override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (value === player && playing && audioFocusStoppedPreview(playWhenReady, reason)) {
              playing = false
              if (pendingSeek == null) showFrame(interrupted = value)
              onError(mapOf("message" to "Playback paused because audio focus is unavailable.", "recoverable" to true))
            }
          }
          override fun onPlaybackSuppressionReasonChanged(reason: Int) {
            if (value !== player || !playing || pendingSeek != null ||
                reason != Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS) return
            // The display can drain queued video after the audio clock stops.
            capturePlaybackPosition(value, wantedPlayback = true)
            reportPosition()
            showFrame(interrupted = value)
          }
          override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (value !== player) return
            handler.removeCallbacks(tick)
            if (isPlaying) handler.post(tick)
          }
          override fun onRenderedFirstFrame() { if (value === player) playedFrame = true }
          override fun onPlaybackStateChanged(state: Int) {
            if (value === player && state == Player.STATE_ENDED && pendingSeek == null) {
              playing = false
              positionUs = plan.durationUs
              reportPosition()
            }
          }
          override fun onPlayerError(error: PlaybackException) {
            if (value === player) {
              releasePlayback()
              failure(error, recoverable = true)
            }
          }
        })
        bindSurface()
        value.repeatMode = if (looping) Player.REPEAT_MODE_ALL else Player.REPEAT_MODE_OFF
        value.preparePreview { value === player && playing }
      } catch (error: CancellationException) { throw error }
      catch (error: Exception) { failure(error, recoverable = true) }
    }
  }

  private fun bindSurface() {
    val output = surface ?: return
    val value = player ?: return
    if (texture.width <= 0 || texture.height <= 0) return
    if (value is CompositionPlayer) value.setVideoSurface(output, Size(texture.width, texture.height))
    else value.setVideoSurface(output)
    boundSurface = output
  }

  override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
    surface = Surface(texture)
    bindSurface()
  }
  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = bindSurface()
  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {
    if (playing && player?.isPlaying == true && playedFrame && pendingSeek == null) still.visibility = View.INVISIBLE
  }
  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
    boundSurface?.let { player?.clearVideoSurface(it) }
    boundSurface = null
    surface?.release()
    surface = null
    return true
  }

  private fun reportPosition() {
    lastShownUs = positionUs
    onPositionChange(mapOf("positionSeconds" to positionUs / 1_000_000.0))
  }
  private fun capturePlaybackPosition(current: Player, wantedPlayback: Boolean) {
    val durationUs = reel?.durationUs ?: return
    positionUs = retainedPreviewPositionUs(positionUs, current.currentPosition, wantedPlayback, current.playbackState, durationUs)
  }
  private fun failure(error: Exception, recoverable: Boolean = false) = onError(mapOf(
    "message" to (renderErrorMessage(error) ?: "Preview unavailable."),
    "recoverable" to recoverable
  ))

  private fun restoreAfterExport() {
    if (!isAttachedToWindow || windowVisibility != VISIBLE || reel == null) return
    showFrame()
    if (playing) play()
  }

  private fun releasePlayback() {
    playbackJob?.cancel()
    playbackJob = null
    handler.removeCallbacks(tick)
    val current = player
    if (current != null && pendingSeek == null && !current.holdingForAudio) {
      capturePlaybackPosition(current, wantedPlayback = playing)
    }
    player = null
    boundSurface = null
    releaseReelResource("playback decoder") { current?.release() }
    playedFrame = false
  }

  private fun reset() {
    frameJob?.cancel()
    releasePlayback()
    reel = null
    renderer = null
  }

  private fun abandonSeek() {
    pendingSeek?.reject("ERR_PREVIEW_CLOSED", "This preview is no longer active.", null)
    pendingSeek = null
  }

  fun dispose() {
    disposed = true
    reset()
    abandonSeek()
    scope.cancel()
  }
}
