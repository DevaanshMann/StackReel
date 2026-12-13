package com.stackreel.engine

import androidx.media3.common.Player
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewAudioFocusTest {
  @Test fun releasingAParkedPlayerPreservesTheExactFrameBoundary() {
    val cueUs = 33_333L
    assertEquals(cueUs, retainedPreviewPositionUs(cueUs, 33, false, Player.STATE_READY, 66_667))
    assertEquals(cueUs, retainedPreviewPositionUs(cueUs, 32, false, Player.STATE_READY, 66_667))
    assertEquals(cueUs, retainedPreviewPositionUs(cueUs, 33, true, Player.STATE_READY, 66_667))
  }

  @Test fun aSuspendedOrEndedPlayerRetainsItsAdvancedPositionAndExactEnd() {
    assertEquals(41_000L, retainedPreviewPositionUs(33_333, 41, true, Player.STATE_READY, 66_667))
    assertEquals(66_667L, retainedPreviewPositionUs(64_000, 66, true, Player.STATE_ENDED, 66_667))
    assertEquals(66_667L, retainedPreviewPositionUs(66_667, 66, false, Player.STATE_ENDED, 66_667))
  }

  @Test fun deniedOrPermanentlyLostFocusStopsTheEditorWhileTransientAndUserEventsDoNot() {
    assertTrue(audioFocusStoppedPreview(false, Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS))
    assertFalse(audioFocusStoppedPreview(true, Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS))
    assertFalse(audioFocusStoppedPreview(false, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST))
    assertFalse(audioFocusStoppedPreview(false, Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM))
  }
}
