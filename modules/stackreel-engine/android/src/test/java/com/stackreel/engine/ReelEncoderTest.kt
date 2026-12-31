package com.stackreel.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReelEncoderTest {
  @Test fun keepsDetailForPortraitAndLandscapeDissolves() {
    assertTrue(needsBitrateFloor(720, 1280, 30f, -1))
    assertTrue(needsBitrateFloor(1280, 720, -1f, -1))
    assertTrue(needsBitrateFloor(360, 640, 30f, 2_000_000))
  }

  @Test fun preservesHigherRatesAndFullHdSettings() {
    assertFalse(needsBitrateFloor(720, 1280, 60f, -1))
    assertFalse(needsBitrateFloor(1280, 720, 30f, 6_000_000))
    assertFalse(needsBitrateFloor(360, 640, 30f, 5_000_000))
    assertFalse(needsBitrateFloor(1080, 1920, 30f, 4_000_000))
  }

  @Test fun compactDissolvesUseLessSpaceWithoutReducingHigherTargets() {
    assertEquals(2_500_000, dissolvePreviewBitrate(360, 640, 30f, -1))
    assertEquals(2_500_000, dissolvePreviewBitrate(640, 360, -1f, -1))
    assertEquals(2_500_000, dissolvePreviewBitrate(270, 480, 24f, -1))
    assertEquals(4_000_000, dissolvePreviewBitrate(360, 640, 30f, 4_000_000))
    assertEquals(5_000_000, dissolvePreviewBitrate(360, 640, 60f, -1))
    assertEquals(5_000_000, dissolvePreviewBitrate(360, 640, 120f, -1))
  }
}
