package com.stackreel.engine

import org.junit.Assert.assertEquals
import org.junit.Test

class ExportCancellationTest {
  @Test fun aThrowingEncoderStillRemovesThePartialMovieAndResumesEditing() {
    val actions = mutableListOf<String>()
    finishCancelledExport(
      stop = { actions.add("stop"); throw IllegalStateException("Codec is already stopped") },
      discard = { actions.add("discard") },
      restore = { actions.add("restore preview") },
      settle = { actions.add("reject cancelled export") }
    )
    assertEquals(listOf("stop", "discard", "restore preview", "reject cancelled export"), actions)
  }
}
