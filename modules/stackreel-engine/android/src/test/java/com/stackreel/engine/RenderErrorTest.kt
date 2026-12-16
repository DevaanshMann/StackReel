package com.stackreel.engine

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Test

class RenderErrorTest {
  @Test fun aWrappedWriteFailureReportsFullStorageWithoutExposingPaths() {
    for (detail in listOf("write failed: ENOSPC", "/data/user/0/movie.mp4: No space left on device")) {
      val failure = IOException("Muxer error", IOException("Failed to finish writing data", IOException(detail)))
      assertEquals("No space left on device.", renderErrorMessage(failure))
    }
  }

  @Test fun unrelatedEncoderErrorsKeepTheirExistingDetail() {
    assertEquals("Missing video.", renderErrorMessage(IOException("Missing video.")))
    assertEquals("Decoder unavailable.", renderErrorMessage(IOException("Failed", IOException("Decoder unavailable."))))
  }
}
