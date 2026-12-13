package com.stackreel.engine

import androidx.media3.common.AudioAttributes
import androidx.media3.common.Player

// A transient interruption suppresses playback while playWhenReady stays true.
internal fun audioFocusStoppedPreview(playWhenReady: Boolean, reason: Int): Boolean =
  !playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS

// The interruption callback has already picked the exact cue and started decoding its still.
// A final audio timestamp can arrive later. Pause and release must keep that same picture.
internal val Player.holdingForAudio: Boolean
  get() = playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS

// The still renderer uses exact microsecond cues. Media3 reports only whole milliseconds.
internal fun retainedPreviewPositionUs(
  cueUs: Long, clockMs: Long, wantedPlayback: Boolean, playbackState: Int, durationUs: Long
): Long = when {
  !wantedPlayback || playbackState == Player.STATE_IDLE -> cueUs
  playbackState == Player.STATE_ENDED -> durationUs
  clockMs == cueUs / 1000 -> cueUs
  else -> (clockMs * 1000).coerceIn(0, durationUs)
}

/** Both editor playback paths use Media3's focus manager and retain their prepared frame on Pause. */
internal fun Player.setPreviewPlaying(playing: Boolean) {
  if (playing) {
    setAudioAttributes(AudioAttributes.DEFAULT, true)
    play()
  } else {
    pause()
    // A prepared Media3 player normally retains focus after Pause, including at the end of a reel.
    setAudioAttributes(AudioAttributes.DEFAULT, false)
  }
}

internal fun Player.preparePreview(wantsPlayback: () -> Boolean) {
  // CompositionPlayer requests focus only after leaving its initial IDLE state.
  prepare()
  if (wantsPlayback()) setPreviewPlaying(true)
}
