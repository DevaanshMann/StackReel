package com.stackreel.engine

import android.app.Activity
import android.content.Intent
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.os.SystemClock
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.transformer.Composition
import androidx.media3.transformer.CompositionPlayer
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.FutureTask
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewFocusTestActivity : Activity()

@SdkSuppress(minSdkVersion = 26)
class PreviewFocusInterruptionTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context = instrumentation.targetContext

  private fun <T> main(block: () -> T): T {
    val result = FutureTask(block)
    instrumentation.runOnMainSync(result)
    return result.get()
  }

  private fun awaitState(description: String, matches: () -> Boolean) {
    val deadline = SystemClock.elapsedRealtime() + 10_000
    while (SystemClock.elapsedRealtime() < deadline) {
      if (main(matches)) return
      SystemClock.sleep(25)
    }
    assertTrue(description, main(matches))
  }

  @Test fun directCompositionRespondsToSystemFocus() = checkFocus(direct = true)
  @Test fun renderedMovieRespondsToSystemFocus() = checkFocus(direct = false)

  private fun checkFocus(direct: Boolean) {
    // Android 15+ requires the requesting app to be in the foreground.
    val screen = instrumentation.startActivitySync(Intent(context, PreviewFocusTestActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    val manager = context.getSystemService(AudioManager::class.java)
    val file = File.createTempFile("preview-focus-", ".m4a", context.cacheDir)
    var player: Player? = null
    var otherOwner: AudioFocusRequest? = null
    try {
      instrumentation.context.assets.open("music/daybreak.m4a").use { input ->
        file.outputStream().use { input.copyTo(it) }
      }
      val media = MediaItem.fromUri(Uri.fromFile(file))
      val durationUs = LocalMedia.probe(file, video = false).getValue("durationUs").toLong()
      val interrupted = AtomicBoolean()
      val held = AtomicBoolean()
      val value = main {
        val created = if (direct) {
          val item = EditedMediaItem.Builder(media).setDurationUs(durationUs).build()
          val sequence = EditedMediaItemSequence.withAudioFrom(listOf(item))
          CompositionPlayer.Builder(context).build().apply {
            setComposition(Composition.Builder(sequence).build(), 2000)
          }
        } else ExoPlayer.Builder(context).build().apply { setMediaItem(media, 2000) }
        player = created
        created.volume = 0f
        created.addListener(object : Player.Listener {
          override fun onPlaybackSuppressionReasonChanged(reason: Int) {
            held.set(reason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS)
          }
          override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (audioFocusStoppedPreview(playWhenReady, reason)) interrupted.set(true)
          }
        })
        created.preparePreview { true }
        created
      }

      fun takeFocus(gain: Int) {
        val request = AudioFocusRequest.Builder(gain)
          .setOnAudioFocusChangeListener { }
          .build()
        otherOwner = request
        assertEquals("The competing OS focus client must actually own focus",
          AudioManager.AUDIOFOCUS_REQUEST_GRANTED, manager.requestAudioFocus(request))
      }

      fun returnFocus() {
        manager.abandonAudioFocusRequest(checkNotNull(otherOwner))
        otherOwner = null
      }

      fun interruptTemporarily(): Long {
        takeFocus(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        awaitState("Transient focus loss must stop the running clock") {
          held.get() && value.holdingForAudio && !value.isPlaying && value.playWhenReady
        }
        // CompositionPlayer can report suppression before its audio thread posts
        // the last timestamp. Check that the clock settles, then stays fixed.
        val positions = mutableListOf(main { value.currentPosition })
        repeat(4) {
          SystemClock.sleep(25)
          positions.add(main { value.currentPosition })
        }
        val stopped = positions.last()
        assertEquals("Audio clock did not settle: $positions", positions[positions.lastIndex - 1], stopped)
        SystemClock.sleep(250)
        assertEquals("Audio clock moved during focus loss: $positions", stopped, main { value.currentPosition })
        assertTrue(main { !value.isPlaying && value.playWhenReady })
        return stopped
      }

      awaitState("The selected two-second cue must start playing") { value.isPlaying && value.currentPosition > 2000 }
      val stopped = interruptTemporarily()
      returnFocus()
      awaitState("Regaining focus must resume from the held cue") {
        !held.get() && !value.holdingForAudio && value.isPlaying && value.currentPosition in (stopped + 1)..(stopped + 1500)
      }
      interruptTemporarily()
      main { value.setPreviewPlaying(false) }
      returnFocus()
      SystemClock.sleep(250)
      assertTrue("Explicit Pause during an interruption must survive regain", main { !value.playWhenReady && !value.isPlaying })
      val pausedAt = main { value.currentPosition }
      main { value.setPreviewPlaying(true) }
      // isPlaying can change before Media3's playback thread has requested focus.
      // Wait for actual playback so the competing request is always the later one.
      awaitState("An explicit Play must resume the same player") {
        value.isPlaying && value.currentPosition > pausedAt + 100
      }
      takeFocus(AudioManager.AUDIOFOCUS_GAIN)
      awaitState("Permanent loss must clear Play intent and notify the editor") { interrupted.get() && !value.playWhenReady }
      returnFocus()
      SystemClock.sleep(250)
      assertTrue("Permanent focus loss must wait for an explicit Play", main { !value.playWhenReady && !value.isPlaying })
    } finally {
      main { player?.release() }
      otherOwner?.let(manager::abandonAudioFocusRequest)
      main { screen.finish() }
      file.delete()
    }
  }
}
